"""Deterministic, next-open backtests and cached multi-timeframe signals.

Stops fill at the open on a gap, otherwise at their trigger price. If both
intrabar targets are touched, the stop wins. Positions use one times equity;
fees apply on both fills, including shorts. No intrabar re-entry after a stop.
"""
from __future__ import annotations

import copy
import datetime as dt
import math
import statistics
import threading
import time
from zoneinfo import ZoneInfo

from .alerts import _calc_cci_at, evaluate_dif_cci_latest
from .config import intervals_for
from .history import load_bars
from .intervals import resolve_plan
from .universe import resolve_instrument


def ema_series(values: list[float], length: int) -> list[float | None]:
    """EMA seeded with the first length values' SMA, matching alerts."""
    if length < 1:
        raise ValueError("EMA length must be positive")
    out: list[float | None] = [None] * len(values)
    if len(values) >= length:
        out[length - 1] = sum(values[:length]) / length
        for i in range(length, len(values)):
            out[i] = (2 * values[i] + (length - 1) * out[i - 1]) / (length + 1)
    return out


def _trend(values: list[float | None]) -> str:
    if any(v is None for v in values):
        return "inside"
    a, b, c, d = values
    return "above" if min(a, b) > max(c, d) else "below" if max(a, b) < min(c, d) else "inside"


def tunnel_trend(bars: list[dict]) -> str:
    closes = [float(b["close"]) for b in bars]
    return _trend([ema_series(closes, n)[-1] if closes else None for n in (8, 13, 144, 169)])


def _number(value, name: str, minimum: float = 0.0, maximum: float | None = None) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a finite number") from None
    if not math.isfinite(number) or number < minimum or (maximum is not None and number > maximum):
        raise ValueError(f"{name} out of range")
    return number


def _length(params, key, default):
    value = _number(params.get(key, default), key, 1, 5000)
    if value != int(value):
        raise ValueError(f"{key} must be an integer")
    return int(value)


def _signals(bars, strategy, params):
    closes = [b["close"] for b in bars]
    signals = [None] * len(bars)
    if strategy == "dif_cci_resonance":
        fast, slow = _length(params, "fastEma", 89), _length(params, "slowEma", 144)
        cf, cs = _length(params, "cciFast", 13), _length(params, "cciSlow", 89)
        threshold = _number(params.get("threshold", 100), "threshold")
        ef, es = ema_series(closes, fast), ema_series(closes, slow)
        typical = [(b["high"] + b["low"] + b["close"]) / 3 for b in bars]
        for i in range(max(fast, slow, cf, cs) - 1, len(bars)):
            c1, c2 = _calc_cci_at(typical, i, cf), _calc_cci_at(typical, i, cs)
            # DIF is informational; the resonance rule is the two CCIs.
            if ef[i] is not None and es[i] is not None:
                signals[i] = (1 if c1 > threshold and c2 > threshold else -1 if c1 < -threshold and c2 < -threshold else None,
                              c1 < -threshold)
        warmup = max(fast, slow, cf, cs)
    elif strategy == "ema_tunnel_breakout":
        lengths = (8, 13, 144, 169)
        series = [ema_series(closes, n) for n in lengths]
        warmup = max(lengths)
        for i in range(warmup - 1, len(bars)):
            trend = _trend([s[i] for s in series])
            signals[i] = (1 if trend == "above" else -1 if trend == "below" else None, trend == "below")
    elif strategy == "rsi_mean_reversion":
        length = _length(params, "rsiLength", 14)
        low = _number(params.get("oversold", 30), "oversold", 0, 100)
        high = _number(params.get("overbought", 70), "overbought", 0, 100)
        if low >= high:
            raise ValueError("oversold must be below overbought")
        warmup = length + 1
        gain = loss = 0.0
        for i in range(1, len(bars)):
            change = closes[i] - closes[i - 1]
            if i <= length:
                gain += max(change, 0) / length
                loss += max(-change, 0) / length
            else:
                gain = (gain * (length - 1) + max(change, 0)) / length
                loss = (loss * (length - 1) + max(-change, 0)) / length
            if i >= length:
                rsi = 100 - 100 / (1 + gain / loss) if loss else (100 if gain else 50)
                signals[i] = (1 if rsi < low else -1 if rsi > high else None, rsi > high)
    elif strategy == "donchian_breakout":
        entry = _length(params, "entryLength", 20)
        exit_length = _length(params, "exitLength", 10)
        warmup = max(entry, exit_length) + 1
        for i in range(warmup - 1, len(bars)):
            up = closes[i] > max(b["high"] for b in bars[i - entry:i])
            down = closes[i] < min(b["low"] for b in bars[i - exit_length:i])
            signals[i] = (1 if up else -1 if down else None, down)
    else:
        raise ValueError(f"Unknown strategy: {strategy}")
    return signals, warmup


def _market_tz(item):
    market = "cn" if item.get("source") == "BaoStock" else item.get("market")
    name = {"cn": "Asia/Shanghai", "cn_futures": "Asia/Shanghai", "hk": "Asia/Hong_Kong",
            "twse": "Asia/Taipei", "tpex": "Asia/Taipei", "jp": "Asia/Tokyo", "us": "America/New_York"}.get(market, "UTC")
    return dt.timezone.utc if name == "UTC" else ZoneInfo(name)


def run_backtest(symbol: str, interval: str = "1d", strategy: str = "dif_cci_resonance",
                 params: dict | None = None, start_date: str = "", end_date: str = "",
                 initial_capital: float = 100000., fee_bps: float = 5.,
                 side_mode: str = "long_short", stop_loss_pct: float = 0.,
                 take_profit_pct: float = 0.) -> dict:
    """Return metrics, a sampled equity curve, and the most recent 300 trades."""
    item = resolve_instrument(symbol)
    if item is None:
        raise ValueError(f"Unknown symbol: {symbol}")
    resolve_plan(item, interval)
    if side_mode not in ("long_only", "long_short"):
        raise ValueError("side_mode must be long_only or long_short")
    if params is not None and not isinstance(params, dict):
        raise ValueError("params must be an object")
    capital = _number(initial_capital, "initial_capital", 0.01)
    fee = _number(fee_bps, "fee_bps", 0, 10000) / 10000
    stop = _number(stop_loss_pct, "stop_loss_pct", 0, 100) / 100
    take = _number(take_profit_pct, "take_profit_pct", 0, 10000) / 100
    try:
        start = dt.date.fromisoformat(start_date) if start_date else None
        end = dt.date.fromisoformat(end_date) if end_date else None
        if (start and start.isoformat() != start_date) or (end and end.isoformat() != end_date):
            raise ValueError("Dates must use YYYY-MM-DD")
    except (ValueError, TypeError):
        raise ValueError("Dates must use YYYY-MM-DD") from None
    if start and end and start > end:
        raise ValueError("start_date must not exceed end_date")
    raw, stale = load_bars(item, interval, 10000)
    bars = []
    for raw_bar in sorted(raw, key=lambda b: b["timestamp"]):
        bar = {key: _number(raw_bar[key], key, 0.000000000001) for key in ("open", "high", "low", "close")}
        bar["timestamp"] = int(_number(raw_bar["timestamp"], "timestamp"))
        if bar["high"] < max(bar["open"], bar["close"], bar["low"]) or bar["low"] > min(bar["open"], bar["close"]):
            raise ValueError("Invalid OHLC bar")
        bars.append(bar)
    signals, warmup = _signals(bars, strategy, params or {})
    tz = _market_tz(item)
    selected = [i for i, b in enumerate(bars) if
                (not start or dt.datetime.fromtimestamp(b["timestamp"] / 1000, tz).date() >= start) and
                (not end or dt.datetime.fromtimestamp(b["timestamp"] / 1000, tz).date() <= end)]
    if len(bars) < warmup + 1 or len(selected) < 2 or selected[-1] < warmup:
        raise ValueError(f"Insufficient history: need {warmup} warmup bars and at least two bars in the date range")
    first, last = selected[0], selected[-1]
    cash, position, peak = capital, None, capital
    curve, trades = [], []
    benchmark_open = bars[first]["open"]

    def close_position(price, i, reason):
        nonlocal cash, position
        p = position
        gross = p["side"] * p["qty"] * (price - p["price"])
        exit_fee = p["qty"] * price * fee
        cash += gross - exit_fee
        pnl = gross - exit_fee - p["entryFee"]
        trades.append({"entryTs": p["ts"], "entryPrice": p["price"], "exitTs": bars[i]["timestamp"],
                       "exitPrice": price, "side": "long" if p["side"] == 1 else "short",
                       "pnlPct": pnl / p["capital"] * 100, "pnl": pnl,
                       "holdBars": i - p["index"], "reason": reason})
        position = None

    for i in range(first, last + 1):
        b = bars[i]
        previous = signals[i - 1] if i > first else None
        # An out-of-range close never places an order on the first selected bar.
        if previous:
            desired, exit_long = previous
            if side_mode == "long_only":
                desired = 0 if exit_long or desired == -1 else desired
            if position and desired is not None and desired != position["side"]:
                close_position(b["open"], i, "signal")
            if not position and desired in (-1, 1) and cash > 0:
                qty = cash / (b["open"] * (1 + fee))
                entry_fee = qty * b["open"] * fee
                position = {"side": desired, "qty": qty, "price": b["open"], "ts": b["timestamp"],
                            "index": i, "entryFee": entry_fee, "capital": cash}
                cash -= entry_fee
        if position:
            p = position
            stop_price = p["price"] * (1 - p["side"] * stop)
            take_price = p["price"] * (1 + p["side"] * take)
            stop_gap = stop and (b["open"] <= stop_price if p["side"] == 1 else b["open"] >= stop_price)
            take_gap = take and (b["open"] >= take_price if p["side"] == 1 else b["open"] <= take_price)
            hit_stop = stop and (b["low"] <= stop_price if p["side"] == 1 else b["high"] >= stop_price)
            hit_take = take and (b["high"] >= take_price if p["side"] == 1 else b["low"] <= take_price)
            if stop_gap or take_gap:
                close_position(b["open"], i, "stop_loss" if stop_gap else "take_profit")
            elif hit_stop or hit_take:
                close_position(stop_price if hit_stop else take_price, i, "stop_loss" if hit_stop else "take_profit")
        if position and i == last:
            close_position(b["close"], i, "eod")
        equity = cash + (position["side"] * position["qty"] * (b["close"] - position["price"]) if position else 0)
        peak = max(peak, equity)
        curve.append({"ts": b["timestamp"], "equity": equity, "benchmark": capital * b["close"] / benchmark_open,
                      "drawdownPct": (peak - equity) / peak * 100})
    final = curve[-1]["equity"]
    years = (bars[last]["timestamp"] - bars[first]["timestamp"]) / (365.25 * 86400000)
    # Annualize using observed bar spacing; this also works for irregular sessions.
    returns, prior = [], capital
    for point in curve:
        if prior > 0:
            returns.append(point["equity"] / prior - 1)
        prior = point["equity"]
    volatility = statistics.stdev(returns) if len(returns) > 1 else 0
    sharpe = statistics.mean(returns) / volatility * math.sqrt((len(curve) - 1) / years) if volatility and years else 0
    wins = sum(t["pnl"] > 0 for t in trades)
    gains = sum(max(0, t["pnl"]) for t in trades)
    losses = -sum(min(0, t["pnl"]) for t in trades)
    try:
        cagr = (math.pow(final / capital, 1 / years) - 1) * 100 if final > 0 and years else -100.0
    except OverflowError:
        cagr = None
    metrics = {"totalReturnPct": (final / capital - 1) * 100, "cagrPct": cagr,
               "benchmarkReturnPct": (curve[-1]["benchmark"] / capital - 1) * 100,
               "winRatePct": wins / len(trades) * 100 if trades else 0,
               "profitFactor": gains / losses if losses else None,
               "maxDrawdownPct": max(p["drawdownPct"] for p in curve), "sharpe": sharpe,
               "tradeCount": len(trades), "avgHoldBars": statistics.mean(t["holdBars"] for t in trades) if trades else 0,
               "finalEquity": final, "barsCount": len(curve), "startTs": bars[first]["timestamp"], "endTs": bars[last]["timestamp"]}
    sample = sorted({round(i * (len(curve) - 1) / 359) for i in range(360)}) if len(curve) > 360 else range(len(curve))
    return _finite({"symbol": item["symbol"], "name": item.get("name", symbol), "interval": interval,
                    "strategy": strategy, "metrics": metrics, "equityCurve": [curve[i] for i in sample],
                    "trades": trades[-300:], "stale": bool(stale)})


def _finite(value):
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {k: _finite(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_finite(v) for v in value]
    return value


_MTF_CACHE = {}
_MTF_LOCK = threading.Lock()


def compute_mtf_signals(symbol: str) -> dict:
    """Cache complete snapshots for 60 seconds; callers always own their copy."""
    with _MTF_LOCK:
        cached = _MTF_CACHE.get(symbol)
        if cached and time.monotonic() - cached[0] < 60:
            return copy.deepcopy(cached[1])
        item = resolve_instrument(symbol)
        if item is None:
            raise ValueError(f"Unknown symbol: {symbol}")
        planned_item = dict(item)
        planned_item.setdefault("intervals", intervals_for(item["market"]))
        items = []
        for interval, label in (("1h", "1时"), ("4h", "4时"), ("1d", "日"), ("1w", "周")):
            row = {"interval": interval, "label": label, "supported": False, "state": "neutral",
                   "stateLabel": "中性", "emaTrend": "inside", "bigDIF": None, "cci13": None,
                   "cci89": None, "close": None, "ts": None}
            try:
                resolve_plan(planned_item, interval)
            except ValueError as exc:
                row.update(error=str(exc), stateLabel="不支持")
                items.append(row)
                continue
            row["supported"] = True
            try:
                bars, stale = load_bars(planned_item, interval, 300)
                signal = evaluate_dif_cci_latest(bars)
                if not signal or signal["bigDIF"] is None or signal["cci89"] is None:
                    raise ValueError("Insufficient history for DIF/CCI")
                trend = tunnel_trend(bars)
                state = ("bull_full" if signal["longConfirm"] else "bear_full" if signal["shortConfirm"]
                         else "bull_pre" if signal["longPrepare"] else "bear_pre" if signal["shortPrepare"] else "neutral")
                row.update({k: signal[k] for k in ("bigDIF", "cci13", "cci89", "close")})
                row.update(state=state, stateLabel={"bull_full": "多头共振", "bull_pre": "多头预备", "bear_full": "空头共振",
                                                    "bear_pre": "空头预备", "neutral": "中性"}[state],
                           emaTrend=trend, ts=signal["timestamp"], stale=bool(stale))
            except Exception as exc:
                row.update(error=str(exc), stateLabel="加载失败")
            items.append(row)
        result = _finite({"symbol": item["symbol"], "name": item.get("name", symbol), "items": items})
        _MTF_CACHE[symbol] = (time.monotonic(), result)
        return copy.deepcopy(result)
