"""Macro dashboard built from the existing FRED and market history providers."""
from __future__ import annotations

import math
import threading
import time
from bisect import bisect_right
from copy import deepcopy

from .history import load_bars
from .universe import resolve_instrument

_CACHE: tuple[float, dict] | None = None
_LOCK = threading.Lock()
_DAY = 86400000
_MATURITIES = ("1M", "3M", "6M", "1Y", "2Y", "5Y", "10Y", "20Y", "30Y")
_RISK = (("YIELD:US10Y2Y", "美债10年-2年利差"), ("YIELD:US_HY_OAS", "高收益债信用利差"),
         ("YIELD:US10Y_TIPS", "10年实际利率"), ("INDEX:DXY", "美元指数"), ("INDEX:VIX", "波动率指数"))


def _series(symbol: str, limit: int = 280) -> list[tuple[int, float]]:
    item = resolve_instrument(symbol)
    if not item:
        raise ValueError(f"无法识别品种: {symbol}")
    bars, _ = load_bars(item, "1d", limit)
    values = {}
    for bar in bars:
        value = float(bar["close"])
        if math.isfinite(value):
            values[int(bar["timestamp"])] = value
    return sorted(values.items())


def _asof(series: list[tuple[int, float]], stamps: list[int], ts: int) -> float | None:
    i = bisect_right(stamps, ts) - 1
    return series[i][1] if i >= 0 else None


def _billions(series: list[tuple[int, float]], symbol: str) -> list[tuple[int, float]]:
    # FRED: WALCL/WTREGEN are millions; RRPONTSYD is billions.
    # https://fred.stlouisfed.org/series/WALCL
    # https://fred.stlouisfed.org/series/WTREGEN
    # https://fred.stlouisfed.org/series/RRPONTSYD
    # Infer a single scale from the whole series, avoiding per-point unit jumps
    # near zero. This also accepts locally stored series already converted to B.
    largest = max((abs(v) for _, v in series), default=0)
    cutoff = 1e6 if symbol == "MACRO:WALCL" else 10000
    scale = 1000.0 if symbol != "MACRO:RRP" and largest > cutoff else 1.0
    return [(ts, value / scale) for ts, value in series]


def _liquidity(series: dict[str, list[tuple[int, float]]]) -> dict:
    symbols = ("MACRO:WALCL", "MACRO:TGA", "MACRO:RRP")
    values = [_billions(series.get(s, []), s) for s in symbols]
    if any(not v for v in values):
        return {"unit": "B", "series": [], "latest": None}
    stamps = [[ts for ts, _ in v] for v in values]
    # Weekly grid anchored to the last observation, so the final point uses the
    # latest valid value of each series. Carry values forward, never backward.
    end = max(s[-1] for s in stamps)
    points = []
    for ts in range(end - 155 * 7 * _DAY, end + 1, 7 * _DAY):
        walcl, tga, rrp = [_asof(v, s, ts) for v, s in zip(values, stamps)]
        if any(v is None for v in (walcl, tga, rrp)):
            continue
        points.append({"ts": ts, "walcl": walcl, "tga": tga, "rrp": rrp,
                       "netLiquidity": walcl - tga - rrp})
    latest = None
    if points:
        latest = dict(points[-1])
        previous = points[-2]["netLiquidity"] if len(points) > 1 else None
        latest["change"] = latest["netLiquidity"] - previous if previous is not None else None
        latest["changePct"] = 100 * latest["change"] / abs(previous) if previous else None
        latest["asOf"] = dict(zip(("walcl", "tga", "rrp"), (s[-1] for s in stamps)))
    return {"unit": "B", "series": points, "latest": latest}


def _latest(symbol: str, name: str, values: list[tuple[int, float]]) -> dict:
    ts, value = values[-1] if values else (None, None)
    previous = values[-2][1] if len(values) > 1 else None
    change = value - previous if previous is not None else None
    return {"symbol": symbol, "name": name, "value": value, "ts": ts,
            "change": change, "changePct": 100 * change / abs(previous) if previous else None}


def _ratio(numerator: list[tuple[int, float]], denominator: list[tuple[int, float]], scale: float) -> list[tuple[int, float]]:
    # Last common date, rather than dividing a fresh quote by a stale future or
    # missing-day observation. Preserve each market's last quote for that date.
    num = {ts // _DAY: (ts, v) for ts, v in numerator}
    den = {ts // _DAY: v for ts, v in denominator}
    return [(num[day][0], num[day][1] / den[day] * scale)
            for day in sorted(num.keys() & den.keys()) if den[day] != 0]


def get_macro_dashboard() -> dict:
    global _CACHE
    with _LOCK:
        if _CACHE and time.monotonic() - _CACHE[0] < 600:
            return deepcopy(_CACHE[1])
    liquidity_symbols = ("MACRO:WALCL", "MACRO:TGA", "MACRO:RRP")
    yield_symbols = ["YIELD:US" + term for term in _MATURITIES]
    risk_symbols = [s for s, _ in _RISK]
    symbols = list(dict.fromkeys([*liquidity_symbols, *yield_symbols, *risk_symbols,
                                 "CMDTY:HG", "CMDTY:XAUUSD", "CMDTY:USOUSD", "INDEX:NDX"]))
    data, errors = {}, []
    for symbol in symbols:
        try:
            # 156 weekly points require ~1,100 daily observations for RRP; WALCL
            # and WTREGEN are weekly observations even when loaded as 1d bars.
            data[symbol] = _series(symbol, 1200 if symbol in liquidity_symbols else 280)
            if not data[symbol]:
                errors.append({"symbol": symbol, "error": "缺少历史数据"})
        except Exception as exc:
            data[symbol] = []
            errors.append({"symbol": symbol, "error": str(exc)})
    curve = []
    for term, symbol in zip(_MATURITIES, yield_symbols):
        values = data[symbol]
        curve.append({"symbol": symbol, "term": term, "latest": values[-1][1] if values else None,
                      "monthAgo": values[-22][1] if len(values) >= 22 else None,
                      "yearAgo": values[-253][1] if len(values) >= 253 else None,
                      "ts": values[-1][0] if values else None})
    risk = [_latest(symbol, name, data[symbol]) for symbol, name in _RISK]
    for symbol, name, numerator, multiplier in (
        ("CMDTY:HG/CMDTY:XAUUSD*1000", "铜金比", "CMDTY:HG", 1000),
        ("CMDTY:USOUSD/CMDTY:XAUUSD*100", "油金比", "CMDTY:USOUSD", 100),
        ("INDEX:NDX/CMDTY:XAUUSD", "纳指黄金比", "INDEX:NDX", 1),
    ):
        # Formula expressions are accepted by the existing chart formula UI;
        # componentSymbols also lets consumers choose either underlying chart.
        item = _latest(numerator, name, _ratio(data[numerator], data["CMDTY:XAUUSD"], multiplier))
        item.update({"expression": symbol, "componentSymbols": [numerator, "CMDTY:XAUUSD"]})
        risk.append(item)
    result = {"netLiquidity": _liquidity(data), "yieldCurve": curve, "riskIndicators": risk,
              "errors": errors, "updatedAt": int(time.time() * 1000)}
    with _LOCK:
        _CACHE = (time.monotonic(), deepcopy(result))
    return result
