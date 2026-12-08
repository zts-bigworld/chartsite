"""Bounded radar scans and optional background webhook notifications.

``hit_ts`` is the signal bar's opening timestamp in milliseconds. ``scanned``
counts distinct symbols attempted; ``errors`` identifies failed symbol/interval
pairs. Notifications contain only newly persisted hits.
"""
from __future__ import annotations

import html
import json
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.parse import parse_qs, urlsplit

import requests

from . import db
from .alerts import evaluate_dif_cci_latest
from .backtest import tunnel_trend
from .history import load_bars
from .intervals import resolve_plan
from .preset_groups import get_preset_group
from .security import webhook_error
from .universe import resolve_instrument

log = logging.getLogger(__name__)
CONDITIONS = ("dif_cci_bull", "dif_cci_bear", "ema_tunnel_break", "breakout20_vol")
CHANNELS = ("webhook", "feishu", "dingtalk", "wecom", "telegram")
_HIT_LOCK = threading.Lock()
_WORKER_LOCK = threading.Lock()
_WORKER_THREAD: threading.Thread | None = None


def _list_input(value, default):
    if value is None:
        return list(default)
    if isinstance(value, str):
        value = json.loads(value)
    if not isinstance(value, list) or any(not isinstance(v, str) for v in value):
        raise ValueError("Expected a list of strings")
    return list(dict.fromkeys(value))


def _scan_symbols(universe: str) -> list[str]:
    if universe == "watchlist":
        payload = db.load_watchlists() or {}
        lists = payload.get("lists", [])
        active = next((row for row in lists if row.get("id") == payload.get("activeListId")), None)
        selected = [active] if active else lists
        symbols = [item.get("symbol") for row in selected
                   for section in row.get("sections", []) for item in section.get("items", [])]
    elif universe == "us_sector_etf":
        symbols = ["US:" + code for code in
                   "XLK XLF XLV XLE XLI XLY XLP XLC XLU XLB XLRE".split()]
    elif universe in ("spx_top", "hs300_top"):
        group = get_preset_group("us_spx500" if universe == "spx_top" else "cn_hs300") or {}
        symbols = [item["symbol"] for item in group.get("items", [])[:25]]
    elif universe == "crypto_top":
        symbols = "BTCUSDT ETHUSDT SOLUSDT BNBUSDT XRPUSDT DOGEUSDT ADAUSDT AVAXUSDT LINKUSDT SUIUSDT".split()
    else:
        raise ValueError("Unknown radar universe")
    return list(dict.fromkeys(symbol for symbol in symbols if symbol))[:40]


def _signals(bars: list[dict], conditions: list[str]) -> list[tuple[str, str]]:
    if not bars:
        return []
    signals = []
    if any(c in conditions for c in ("dif_cci_bull", "dif_cci_bear")):
        value = evaluate_dif_cci_latest(bars) or {}
        if "dif_cci_bull" in conditions and value.get("longConfirm"):
            signals.append(("dif_cci_bull", "DIF CCI bullish confirmation: CCI13/89 > 100"))
        if "dif_cci_bear" in conditions and value.get("shortConfirm"):
            signals.append(("dif_cci_bear", "DIF CCI bearish confirmation: CCI13/89 < -100"))
    if "ema_tunnel_break" in conditions and len(bars) >= 170:
        trend, previous = tunnel_trend(bars), tunnel_trend(bars[:-1])
        if trend in ("above", "below") and trend != previous:
            signals.append(("ema_tunnel_break", f"EMA8/13 crossed {trend} EMA144/169 tunnel"))
    if "breakout20_vol" in conditions and len(bars) >= 21:
        previous = bars[-21:-1]
        mean_volume = sum(float(b.get("volume", 0)) for b in previous) / 20
        if (float(bars[-1]["close"]) > max(float(b["high"]) for b in previous)
                and mean_volume > 0 and float(bars[-1].get("volume", 0)) >= 1.5 * mean_volume):
            signals.append(("breakout20_vol", "Close broke prior 20-bar high with volume >= 1.5x prior average"))
    return signals


def _scan_pair(symbol: str, interval: str, conditions: list[str], rule_id: str) -> list[dict]:
    item = resolve_instrument(symbol)
    if item is None:
        raise ValueError("Unknown instrument")
    interval = resolve_plan(item, interval)["canonical"]
    bars, _stale = load_bars(item, interval, 500)
    return [dict(rule_id=rule_id, symbol=symbol, name=item.get("name") or symbol,
                 interval=interval, signal_type=signal, message=f"{symbol} ({interval}): {detail}",
                 price=float(bars[-1]["close"]), hit_ts=int(bars[-1]["timestamp"]))
            for signal, detail in _signals(bars, conditions)]


def _save_new_hit(row: dict) -> dict | None:
    # Lock the read/write pair across concurrent manual and scheduled scans.
    # Query the exact key, rather than only the last 100 hits, so busy scans and
    # process restarts cannot resend an older, still-current bar.
    with _HIT_LOCK:
        with db.connect() as conn:
            exists = conn.execute(
                "SELECT 1 FROM radar_hits WHERE rule_id=? AND symbol=? AND interval=?"
                " AND signal_type=? AND hit_ts=? LIMIT 1",
                (row["rule_id"], row["symbol"], row["interval"], row["signal_type"], row["hit_ts"]),
            ).fetchone()
        if exists:
            return None
        saved = db.add_radar_hit(row)
        return {**row, "id": saved} if not isinstance(saved, dict) else saved


def scan_radar(universe="us_sector_etf", intervals=None, conditions=None, rule_id="manual") -> dict:
    started = time.monotonic()
    periods = _list_input(intervals, ["1d"])
    selected = _list_input(conditions, CONDITIONS)
    if any(condition not in CONDITIONS for condition in selected):
        raise ValueError("Unknown radar condition")
    symbols = _scan_symbols(universe)
    hits, errors = [], []
    with ThreadPoolExecutor(max_workers=4, thread_name_prefix="radar-scan") as pool:
        jobs = {pool.submit(_scan_pair, symbol, period, selected, rule_id): (symbol, period)
                for symbol in symbols for period in periods}
        for future in as_completed(jobs):
            symbol, period = jobs[future]
            try:
                for row in future.result():
                    saved = _save_new_hit(row)
                    if saved is not None:
                        hits.append(saved)
            except Exception as exc:
                errors.append({"symbol": symbol, "interval": period, "error": type(exc).__name__})
    hits.sort(key=lambda row: (row["symbol"], row["interval"], row["signal_type"]))
    return {"hits": hits, "scanned": len(symbols) if periods else 0,
            "elapsedMs": round((time.monotonic() - started) * 1000), "errors": errors}


def _notification_payload(channel_type: str, text: str, hits: list[dict]) -> dict:
    if channel_type == "feishu":
        return {"msg_type": "text", "content": {"text": text}}
    if channel_type == "dingtalk":
        return {"msgtype": "markdown", "markdown": {"title": "ChartSite Radar", "text": text}}
    if channel_type == "wecom":
        return {"msgtype": "markdown", "markdown": {"content": text}}
    if channel_type == "telegram":
        return {"text": html.escape(text), "parse_mode": "HTML"}
    return {"text": text, "hits": hits}


def send_notification(url: str, channel_type: str = "webhook", *, text: str,
                      hits: list[dict] | None = None) -> dict:
    """Send synchronously; never return or log a URL/token or raw HTTP error."""
    url = (url or "").strip()
    try:
        reason = webhook_error(url)
    except Exception:
        return {"ok": False, "error": "Webhook validation failed"}
    if reason:
        return {"ok": False, "error": reason}
    if not url:
        return {"ok": False, "error": "Webhook URL is required"}
    if channel_type not in CHANNELS:
        return {"ok": False, "error": "Unknown notification channel"}
    if channel_type == "telegram":
        parts = urlsplit(url)
        if (parts.scheme != "https" or parts.hostname != "api.telegram.org"
                or not parts.path.startswith("/bot") or not parts.path.endswith("/sendMessage")
                or not parse_qs(parts.query).get("chat_id")):
            return {"ok": False, "error": "Telegram requires a complete HTTPS sendMessage URL with chat_id"}
    try:
        response = requests.post(url, json=_notification_payload(channel_type, text, hits or []),
                                 timeout=10, allow_redirects=False)
        status = response.status_code
        if not 200 <= status < 300:
            return {"ok": False, "status": status, "error": "Webhook HTTP request failed"}
        if channel_type != "webhook":
            payload = response.json()
            if not isinstance(payload, dict):
                return {"ok": False, "status": status, "error": "Invalid channel response"}
            if channel_type == "telegram":
                success = payload.get("ok") is True
            elif channel_type == "feishu":
                success = payload.get("code", payload.get("StatusCode")) == 0
            else:
                success = payload.get("errcode") == 0
            if not success:
                return {"ok": False, "status": status, "error": "Notification platform rejected message"}
        return {"ok": True, "status": status}
    except Exception:
        return {"ok": False, "error": "Webhook request or response failed"}


def test_webhook(url: str, channel_type: str = "webhook") -> dict:
    return send_notification(url, channel_type, text="ChartSite Radar test notification")


def _evaluate_once() -> None:
    for rule in db.list_radar_rules(enabled_only=True):
        try:
            now = int(time.time() * 1000)
            if now - int(rule.get("last_run_at") or 0) < max(60, int(rule.get("interval_sec") or 300)) * 1000:
                continue
            # Claim this cadence before scanning, including failures.
            db.update_radar_rule(rule["id"], {"last_run_at": now})
            result = scan_radar(rule.get("universe") or "us_sector_etf", rule.get("intervals"),
                                rule.get("conditions"), rule_id=rule["id"])
            if result["hits"] and rule.get("webhook_url"):
                sent = send_notification(rule["webhook_url"], rule.get("channel_type") or "webhook",
                                         text="ChartSite Radar\n" + "\n".join(h["message"] for h in result["hits"]),
                                         hits=result["hits"])
                if not sent["ok"]:
                    log.warning("Radar notification failed")
        except Exception:
            log.warning("Radar rule evaluation failed")


def start_radar_worker() -> None:
    global _WORKER_THREAD
    with _WORKER_LOCK:
        if _WORKER_THREAD is not None and _WORKER_THREAD.is_alive():
            return

        def run():
            while True:
                try:
                    _evaluate_once()
                except Exception:
                    log.warning("Radar worker cycle failed")
                time.sleep(60)

        _WORKER_THREAD = threading.Thread(target=run, name="chartsite-radar", daemon=True)
        _WORKER_THREAD.start()
