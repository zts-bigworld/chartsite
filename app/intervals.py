"""Interval parsing, planning, and OHLCV resampling."""
from __future__ import annotations

import datetime as dt
import re
from zoneinfo import ZoneInfo

from .universe import YAHOO_MARKETS

BINANCE_NATIVE = {
    "1m", "3m", "5m", "15m", "30m",
    "1h", "2h", "4h", "6h", "8h", "12h",
    "1d", "3d", "1w", "1M",
}
EARLY_SPLICED_CRYPTO = {"BTCUSDT", "ETHUSDT"}

UNIT_BOUNDS = {
    "m": (1, 1440),
    "h": (1, 720),
    "d": (1, 365),
    "w": (1, 104),
    "M": (1, 120),
    "y": (1, 20),
}

UNIT_ALIAS = {"Y": "y", "H": "h", "D": "d", "W": "w"}
INTERVAL_RE = re.compile(r"^([1-9]\d*)([mhdwMy])$")

CN_TZ = ZoneInfo("Asia/Shanghai")
TP_TZ = ZoneInfo("Asia/Taipei")
JP_TZ = ZoneInfo("Asia/Tokyo")
NY_TZ = ZoneInfo("America/New_York")


def parse_interval(raw: str) -> tuple[int, str, str]:
    s = (raw or "").strip()
    if len(s) >= 2 and s[-1] in UNIT_ALIAS:
        s = s[:-1] + UNIT_ALIAS[s[-1]]
    m = INTERVAL_RE.fullmatch(s)
    if not m:
        raise ValueError(f"invalid interval: {raw}")
    count = int(m.group(1))
    unit = m.group(2)
    lo, hi = UNIT_BOUNDS[unit]
    if not (lo <= count <= hi):
        raise ValueError(f"interval out of range: {s}")
    return count, unit, f"{count}{unit}"


def interval_seconds(interval: str) -> int:
    count, unit, _ = parse_interval(interval)
    return count * {"m": 60, "h": 3600, "d": 86400, "w": 604800, "M": 2592000, "y": 31536000}[unit]


def resolve_plan(item: dict, raw_interval: str) -> dict:
    count, unit, canonical = parse_interval(raw_interval)
    market = item["market"]
    source = item.get("source") or ""
    native_list = item.get("intervals") or []

    if source in {"FRED", "EODHD"} or market == "macro":
        if unit in ("m", "h"):
            raise ValueError("该品种仅支持日线及以上周期")
        if canonical == "1d":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": False, "factor": 1}
        factor = count if unit == "d" else count * 5 if unit == "w" else count * 22 if unit == "M" else count * 250
        return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": True, "factor": factor}

    if source == "Twelve Data":
        if canonical in ("15m", "30m"):
            return {"canonical": canonical, "count": count, "unit": unit, "base": canonical, "resample": False, "factor": 1}
        if canonical in ("1h", "60m"):
            return {"canonical": canonical, "count": 1, "unit": "h", "base": "1h", "resample": False, "factor": 1}
        if unit == "h":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1h", "resample": True, "factor": count}
        if unit == "m":
            if count % 15:
                raise ValueError("该品种分钟周期仅支持 15 的倍数")
            return {"canonical": canonical, "count": count, "unit": unit, "base": "15m", "resample": True, "factor": count // 15}
        if canonical == "1d":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": False, "factor": 1}
        factor = count if unit == "d" else count * 5 if unit == "w" else count * 22 if unit == "M" else count * 250
        return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": True, "factor": factor}

    if market in {"crypto", "crypto_perp"}:
        if item["symbol"] in EARLY_SPLICED_CRYPTO and unit in ("w", "M", "y"):
            factor = count * 7 if unit == "w" else count * 30 if unit == "M" else count * 365
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": True, "factor": factor}
        if canonical in BINANCE_NATIVE:
            return {"canonical": canonical, "count": count, "unit": unit, "base": canonical, "resample": False, "factor": 1}
        if unit == "m":
            for b in (30, 15, 5, 1):
                if count % b == 0:
                    return {"canonical": canonical, "count": count, "unit": unit, "base": f"{b}m", "resample": True, "factor": count // b}
        elif unit == "h":
            for b in (12, 6, 4, 2, 1):
                if count % b == 0:
                    return {"canonical": canonical, "count": count, "unit": unit, "base": f"{b}h", "resample": True, "factor": count // b}
        elif unit == "d":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": True, "factor": count}
        elif unit == "w":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1w", "resample": True, "factor": count}
        elif unit == "M":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1M", "resample": True, "factor": count}
        elif unit == "y":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1M", "resample": True, "factor": count * 12}

    if market == "cn" or source == "BaoStock":
        has_intraday = "60m" in native_list or "30m" in native_list
        if canonical == "30m":
            if not has_intraday:
                raise ValueError("该品种仅支持日线及以上周期")
            return {"canonical": canonical, "count": count, "unit": unit, "base": "30m", "resample": False, "factor": 1}
        if canonical in ("60m", "1h"):
            if not has_intraday:
                raise ValueError("该品种仅支持日线及以上周期")
            return {"canonical": canonical, "count": count, "unit": unit, "base": "60m", "resample": False, "factor": 1}
        if unit == "m":
            if not has_intraday:
                raise ValueError("该品种仅支持日线及以上周期")
            if count % 30 != 0:
                raise ValueError("A股分钟周期仅支持 30 的倍数")
            return {"canonical": canonical, "count": count, "unit": unit, "base": "30m", "resample": True, "factor": count // 30}
        if unit == "h":
            if not has_intraday:
                raise ValueError("该品种仅支持日线及以上周期")
            return {"canonical": canonical, "count": count, "unit": unit, "base": "60m", "resample": True, "factor": count}
        if canonical == "1d":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": False, "factor": 1}
        if canonical == "1w":
            if "1w" in native_list:
                return {"canonical": canonical, "count": count, "unit": unit, "base": "1w", "resample": False, "factor": 1}
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": True, "factor": 5}
        if unit == "d":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": True, "factor": count}
        if unit == "w":
            base = "1w" if "1w" in native_list else "1d"
            factor = count if base == "1w" else count * 5
            return {"canonical": canonical, "count": count, "unit": unit, "base": base, "resample": True, "factor": factor}
        if unit == "M":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": True, "factor": count * 22}
        if unit == "y":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": True, "factor": count * 250}

    if market in YAHOO_MARKETS or market == "cn_futures":
        if canonical in ("15m", "30m"):
            return {"canonical": canonical, "count": count, "unit": unit, "base": canonical, "resample": False, "factor": 1}
        if canonical in ("1h", "60m"):
            return {"canonical": canonical, "count": 1, "unit": "h", "base": "1h", "resample": False, "factor": 1}
        if unit == "h":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1h", "resample": True, "factor": count}
        if unit == "m":
            if count % 15:
                raise ValueError("该品种分钟周期仅支持 15 的倍数")
            return {"canonical": canonical, "count": count, "unit": unit, "base": "15m", "resample": True, "factor": count // 15}
        if canonical == "1d":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": False, "factor": 1}
        if unit == "d":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": True, "factor": count}
        if unit == "w":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": True, "factor": count * 5}
        if unit == "M":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": True, "factor": count * 22}
        if unit == "y":
            return {"canonical": canonical, "count": count, "unit": unit, "base": "1d", "resample": True, "factor": count * 250}

    if canonical in native_list:
        return {"canonical": canonical, "count": count, "unit": unit, "base": canonical, "resample": False, "factor": 1}
    raise ValueError(f"unsupported interval: {raw_interval}")


def resample_bars(bars: list[dict], count: int, unit: str, market: str) -> list[dict]:
    if not bars:
        return []
    tz = (
        CN_TZ if market in {"cn", "cn_futures", "hk"}
        else TP_TZ if market in {"twse", "tpex"}
        else JP_TZ if market == "jp"
        else NY_TZ if market == "us"
        else dt.timezone.utc
    )
    epoch_day = dt.date(1970, 1, 1)
    epoch_monday = dt.date(1970, 1, 5)

    out: list[dict] = []
    cur_key = None
    cur_bar: dict | None = None

    for idx, b in enumerate(bars):
        ts_sec = b["timestamp"] // 1000
        local_dt = dt.datetime.fromtimestamp(ts_sec, tz=tz)
        local_date = local_dt.date()

        if unit == "m":
            key = ts_sec // (count * 60)
        elif unit == "h":
            if market == "cn":
                if count == 2:
                    session = 0 if (local_dt.hour < 12 or (local_dt.hour == 12 and local_dt.minute == 0)) else 1
                    key = (local_date.toordinal(), session)
                elif count == 4:
                    key = local_date.toordinal()
                else:
                    key = idx // count
            else:
                key = ts_sec // (count * 3600)
        elif unit == "d":
            key = (local_date - epoch_day).days // count
        elif unit == "w":
            key = (local_date - epoch_monday).days // 7 // count
        elif unit == "M":
            key = (local_date.year * 12 + (local_date.month - 1)) // count
        elif unit == "y":
            key = local_date.year // count
        else:
            key = idx

        if key != cur_key:
            if cur_bar is not None:
                out.append(cur_bar)
            cur_key = key
            cur_bar = {
                "timestamp": b["timestamp"],
                "open": b["open"],
                "high": b["high"],
                "low": b["low"],
                "close": b["close"],
                "volume": b.get("volume", 0) or 0,
                "turnover": b.get("turnover", 0) or 0,
            }
        else:
            if b["high"] > cur_bar["high"]:
                cur_bar["high"] = b["high"]
            if b["low"] < cur_bar["low"]:
                cur_bar["low"] = b["low"]
            cur_bar["close"] = b["close"]
            cur_bar["volume"] += b.get("volume", 0) or 0
            cur_bar["turnover"] += b.get("turnover", 0) or 0

    if cur_bar is not None:
        out.append(cur_bar)
    return out
