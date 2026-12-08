"""Background alert evaluator & webhook dispatcher for price & DIF CCI signals."""
from __future__ import annotations

import logging
import math
import threading
import time

import requests

from . import db
from .history import load_bars
from .security import webhook_error
from .quotes import get_quotes
from .universe import resolve_instrument

log = logging.getLogger(__name__)

VALID_CONDITIONS = (
    "price_above",
    "price_below",
    "dif_cci_long_confirm",
    "dif_cci_short_confirm",
    "dif_cci_long_prepare",
    "dif_cci_short_prepare",
)

CONDITION_LABELS = {
    "price_above": "价格上穿",
    "price_below": "价格下穿",
    "dif_cci_long_confirm": "DIF CCI 多头完全共振",
    "dif_cci_short_confirm": "DIF CCI 空头完全共振",
    "dif_cci_long_prepare": "DIF CCI 多头预备",
    "dif_cci_short_prepare": "DIF CCI 空头预备",
}

POLL_INTERVAL = {
    "crypto": 20.0,
    "crypto_perp": 20.0,
    "cn_futures": 30.0,
    "cn": 300.0,
    "yield": 1800.0,
    "macro": 1800.0,
}
DEFAULT_POLL_SECONDS = 60.0

_WORKER_LOCK = threading.Lock()
_WORKER_THREAD: threading.Thread | None = None


def _calc_cci_at(hlc3: list[float], idx: int, length: int) -> float | None:
    if length < 1 or idx < length - 1:
        return None
    window = hlc3[idx - length + 1 : idx + 1]
    ma = sum(window) / length
    mean_dev = sum(abs(v - ma) for v in window) / length
    return (hlc3[idx] - ma) / (0.015 * mean_dev) if mean_dev != 0.0 else 0.0


def evaluate_dif_cci_latest(
    bars: list[dict],
    fast_ema: int = 89,
    slow_ema: int = 144,
    cci_fast: int = 13,
    cci_slow: int = 89,
    threshold: float = 100.0,
) -> dict | None:
    """Match TradingView Pine Script v6 / frontend DIF_CCI_SIGNAL indicator exactly."""
    if not bars:
        return None

    sum_fast = 0.0
    sum_slow = 0.0
    ema_fast: float | None = None
    ema_slow: float | None = None
    hlc3: list[float] = []

    for i, bar in enumerate(bars):
        high = float(bar["high"])
        low = float(bar["low"])
        close = float(bar["close"])
        hlc3.append((high + low + close) / 3.0)

        sum_fast += close
        if i == fast_ema - 1:
            ema_fast = sum_fast / fast_ema
        elif i > fast_ema - 1 and ema_fast is not None:
            ema_fast = (2.0 * close + (fast_ema - 1) * ema_fast) / (fast_ema + 1)

        sum_slow += close
        if i == slow_ema - 1:
            ema_slow = sum_slow / slow_ema
        elif i > slow_ema - 1 and ema_slow is not None:
            ema_slow = (2.0 * close + (slow_ema - 1) * ema_slow) / (slow_ema + 1)

    last_idx = len(bars) - 1
    big_dif = (ema_fast - ema_slow) if (ema_fast is not None and ema_slow is not None) else None
    c13 = _calc_cci_at(hlc3, last_idx, cci_fast)
    c89 = _calc_cci_at(hlc3, last_idx, cci_slow)

    cci13_long = c13 is not None and c13 > threshold
    cci89_long = c89 is not None and c89 > threshold
    cci13_short = c13 is not None and c13 < -threshold
    cci89_short = c89 is not None and c89 < -threshold

    return {
        "bigDIF": big_dif,
        "cci13": c13,
        "cci89": c89,
        "longConfirm": cci13_long and cci89_long,
        "shortConfirm": cci13_short and cci89_short,
        "longPrepare": cci13_long or cci89_long,
        "shortPrepare": cci13_short or cci89_short,
        "close": float(bars[-1]["close"]),
        "timestamp": bars[-1].get("timestamp"),
    }


def _send_webhook_async(url: str, payload: dict) -> None:
    # Re-validate at dispatch time: the target may have been stored before the
    # policy tightened, and DNS may now point somewhere private.
    reason = webhook_error(url)
    if reason:
        log.warning("alert webhook rejected: %s (%s)", reason, url)
        return

    def _run() -> None:
        try:
            requests.post(url, json=payload, timeout=5, allow_redirects=False)
        except Exception as exc:
            log.warning("alert webhook failed (%s): %s", url, exc)

    threading.Thread(target=_run, name="chartsite-webhook", daemon=True).start()


def _fire_alert(alert: dict, price: float | None, detail: str) -> None:
    now_ms = int(time.time() * 1000)
    cond = alert["condition_type"]
    cond_label = CONDITION_LABELS.get(cond, cond)
    note_part = f" · {alert['note']}" if alert.get("note") else ""
    price_part = f" @ {price:.6g}" if price is not None and math.isfinite(price) else ""
    msg = f"{alert['symbol']} ({alert['interval']}) {cond_label}{price_part}{detail}{note_part}"

    db.update_alert(
        alert["id"],
        {
            "enabled": False,
            "triggered_at": now_ms,
            "trigger_price": price,
        },
    )
    db.add_alert_log(
        {
            "alert_id": alert["id"],
            "symbol": alert["symbol"],
            "interval": alert["interval"],
            "condition_type": cond,
            "message": msg,
            "price": price,
            "triggered_at": now_ms,
            "read": False,
        }
    )

    webhook_url = (alert.get("webhook_url") or "").strip()
    if webhook_url:
        _send_webhook_async(
            webhook_url,
            {
                "id": alert["id"],
                "symbol": alert["symbol"],
                "interval": alert["interval"],
                "condition_type": cond,
                "condition_label": cond_label,
                "target_value": alert.get("target_value"),
                "price": price,
                "note": alert.get("note", ""),
                "message": msg,
                "triggered_at": now_ms,
            },
        )


def _evaluate_once(last_checked: dict[str, float]) -> None:
    active = db.list_alerts(enabled_only=True)
    if not active:
        return

    now_mono = time.monotonic()
    due_price: list[dict] = []
    due_ind: list[dict] = []

    for alert in active:
        item = resolve_instrument(alert["symbol"])
        if not item:
            continue
        cadence = 14400.0 if item.get("source") == "EODHD" else POLL_INTERVAL.get(item["market"], DEFAULT_POLL_SECONDS)
        if now_mono - last_checked.get(alert["id"], 0.0) < cadence:
            continue
        last_checked[alert["id"]] = now_mono
        if alert["condition_type"] in ("price_above", "price_below"):
            due_price.append(alert)
        else:
            due_ind.append(alert)

    if due_price:
        syms = list({a["symbol"] for a in due_price})
        quotes = get_quotes(syms)
        for alert in due_price:
            q = quotes.get(alert["symbol"])
            price = q.get("price") if q else None
            target = alert.get("target_value")
            if price is None or target is None or not math.isfinite(price):
                continue
            cond = alert["condition_type"]
            if (cond == "price_above" and float(price) >= float(target)) or (
                cond == "price_below" and float(price) <= float(target)
            ):
                _fire_alert(alert, float(price), f"（目标 {target:g}）")

    if due_ind:
        ind_cache: dict[tuple[str, str], dict | None] = {}
        cond_key_map = {
            "dif_cci_long_confirm": "longConfirm",
            "dif_cci_short_confirm": "shortConfirm",
            "dif_cci_long_prepare": "longPrepare",
            "dif_cci_short_prepare": "shortPrepare",
        }
        for alert in due_ind:
            key = (alert["symbol"], alert["interval"])
            if key not in ind_cache:
                item = resolve_instrument(alert["symbol"])
                if not item:
                    ind_cache[key] = None
                else:
                    try:
                        bars, _ = load_bars(item, alert["interval"], 500)
                        ind_cache[key] = evaluate_dif_cci_latest(bars)
                    except Exception as exc:
                        log.warning("alert indicator load %s failed: %s", key, exc)
                        ind_cache[key] = None
            res = ind_cache.get(key)
            if not res:
                continue
            flag_name = cond_key_map.get(alert["condition_type"])
            if flag_name and res.get(flag_name):
                c13 = res.get("cci13")
                c89 = res.get("cci89")
                c13_s = f"{c13:.1f}" if c13 is not None else "-"
                c89_s = f"{c89:.1f}" if c89 is not None else "-"
                _fire_alert(alert, res.get("close"), f" [CCI13={c13_s}, CCI89={c89_s}]")


def _worker_loop() -> None:
    last_checked: dict[str, float] = {}
    time.sleep(3.0)
    while True:
        try:
            _evaluate_once(last_checked)
        except Exception as exc:  # noqa: BLE001
            log.warning("alert worker cycle error: %s", exc)
        time.sleep(5.0)


def start_alert_worker() -> None:
    global _WORKER_THREAD
    with _WORKER_LOCK:
        if _WORKER_THREAD is not None and _WORKER_THREAD.is_alive():
            return
        _WORKER_THREAD = threading.Thread(
            target=_worker_loop, name="chartsite-alerts", daemon=True
        )
        _WORKER_THREAD.start()
