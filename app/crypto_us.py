"""Kraken 数据源：在美国 IP 下替代 Binance 的现货与永续行情。

启用方式：环境变量 CRYPTO_PROVIDER=kraken（默认 binance，未设置时行为完全不变）。
覆盖范围：Kraken 现货（含 USDT/USD 计价）与 Kraken Futures 永续；Kraken 无对应交易对的
标的自动回落成库里已存的历史行，与原有降级路径一致。
"""
from __future__ import annotations

import os
import re
import threading
import time

import requests

from .config import intervals_for

SPOT_TICKER = "https://api.kraken.com/0/public/Ticker"
SPOT_OHLC = "https://api.kraken.com/0/public/OHLC"
SPOT_PAIRS = "https://api.kraken.com/0/public/AssetPairs"
FUT_TICKERS = "https://futures.kraken.com/derivatives/api/v3/tickers"
FUT_INSTRUMENTS = "https://futures.kraken.com/derivatives/api/v3/instruments"
FUT_CANDLES = "https://futures.kraken.com/api/charts/v1/trade/{symbol}/{resolution}"

_HEADERS = {"User-Agent": "chartsite/1.0"}
_HTTP_TIMEOUT = (4, 12)

# Kraken 的资产代号与市场惯例不同。
_ASSET_ALIAS = {"BTC": "XBT", "DOGE": "XDG"}
_REVERSE_ALIAS = {"XBT": "BTC", "XDG": "DOGE"}
# （Kraken 现货 OHLC 原生粒度, 聚合倍数）
_SPOT_INTERVALS = {
    "1m": ("1m", 1), "3m": ("1m", 3), "5m": ("5m", 1), "15m": ("15m", 1), "30m": ("30m", 1),
    "1h": ("1h", 1), "2h": ("1h", 2), "4h": ("4h", 1), "6h": ("1h", 6), "8h": ("4h", 2),
    "12h": ("4h", 3), "1d": ("1d", 1), "3d": ("1d", 3), "1w": ("1w", 1), "1M": ("1w", 4),
}
_SPOT_MINUTES = {"1m": 1, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "4h": 240, "1d": 1440, "1w": 10080}
_FUT_INTERVALS = {
    "1m": ("1m", 1), "3m": ("1m", 3), "5m": ("5m", 1), "15m": ("15m", 1), "30m": ("30m", 1),
    "1h": ("1h", 1), "2h": ("1h", 2), "4h": ("4h", 1), "6h": ("1h", 6), "8h": ("4h", 2),
    "12h": ("12h", 1), "1d": ("1d", 1), "3d": ("1d", 3), "1w": ("1w", 1), "1M": ("1w", 4),
}
_FUT_SECONDS = {"1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600,
                "4h": 14400, "12h": 43200, "1d": 86400, "1w": 604800}

_QUOTE_SUFFIX = ("USDT", "USDC", "USD", "BTC", "ETH", "EUR")
_SCALE_PREFIX = re.compile(r"^(?:1000000|100000|10000|1000)")

_LOCK = threading.Lock()
_PAIR_CACHE: tuple[float, dict[str, str]] = (0.0, {})
_PAIR_WS_CACHE: dict[str, str] = {}
_FUT_CACHE: tuple[float, dict[str, str]] = (0.0, {})
_TICK_CACHE: dict[str, tuple[float, dict]] = {}


def enabled() -> bool:
    return os.environ.get("CRYPTO_PROVIDER", "binance").strip().lower() == "kraken"


def _asset(base: str) -> str:
    return _ASSET_ALIAS.get(base.upper(), base.upper())


def _norm_asset(asset: str) -> str:
    return _REVERSE_ALIAS.get(asset.upper(), asset.upper())


def _split_code(code: str) -> tuple[str, str] | None:
    upper = code.upper()
    for suffix in _QUOTE_SUFFIX:
        if upper.endswith(suffix) and len(upper) > len(suffix):
            return upper[: -len(suffix)], suffix
    return None


def _refresh_pairs() -> tuple[dict[str, str], dict[str, str]]:
    global _PAIR_CACHE, _PAIR_WS_CACHE
    data = requests.get(SPOT_PAIRS, headers=_HEADERS, timeout=_HTTP_TIMEOUT).json()
    result = data.get("result")
    if data.get("error") or not result:
        raise RuntimeError(f"Kraken spot pairs unavailable: {data.get('error') or 'empty result'}")
    mapping: dict[str, str] = {}
    ws_names: dict[str, str] = {}
    for key, row in result.items():
        if key.endswith(".d") or row.get("status") not in (None, "online"):
            continue
        wsname = row.get("wsname") or ""
        raw_base, sep, raw_quote = wsname.partition("/")
        if sep and raw_base and raw_quote:
            base, quote = _norm_asset(raw_base), _norm_asset(raw_quote)
            ws_names[key] = f"{base}/{quote}"
            mapping.setdefault(f"{base}{quote}", key)
        for name in (wsname.replace("/", ""), row.get("altname"), key):
            if name:
                mapping.setdefault(name.upper(), key)
    with _LOCK:
        _PAIR_WS_CACHE = ws_names
        _PAIR_CACHE = (time.monotonic(), mapping)
    return mapping, ws_names


def _load_pairs() -> dict[str, str]:
    stamp, cached = _PAIR_CACHE
    if cached and time.monotonic() - stamp < 3600:
        return cached
    try:
        return _refresh_pairs()[0]
    except Exception:
        return cached


def _refresh_futures() -> dict[str, str]:
    global _FUT_CACHE
    data = requests.get(FUT_INSTRUMENTS, headers=_HEADERS, timeout=_HTTP_TIMEOUT).json()
    rows = data.get("instruments")
    if not rows:
        raise RuntimeError("Kraken futures instruments unavailable: empty result")
    mapping: dict[str, str] = {}
    for row in rows:
        symbol = row.get("symbol") or ""
        if symbol.startswith("PF_") and symbol.endswith("USD") and row.get("tradeable", True):
            base = _norm_asset(symbol[3:-3])
            if base:
                mapping.setdefault(base, symbol)
    with _LOCK:
        _FUT_CACHE = (time.monotonic(), mapping)
    return mapping


def _load_futures() -> dict[str, str]:
    stamp, cached = _FUT_CACHE
    if cached and time.monotonic() - stamp < 3600:
        return cached
    try:
        return _refresh_futures()
    except Exception:
        return cached


def spot_pair(code: str) -> str | None:
    parts = _split_code(code)
    if not parts:
        return None
    base, quote = parts
    pairs = _load_pairs()
    for asset in (base, _SCALE_PREFIX.sub("", base)):
        for currency in (quote, "USD") if quote == "USDT" else (quote,):
            key = pairs.get(f"{_norm_asset(asset)}{currency}") or pairs.get(f"{_asset(asset)}{currency}")
            if key:
                return key
    return None


def futures_symbol(code: str) -> str | None:
    parts = _split_code(code)
    if not parts:
        return None
    base, _ = parts
    futures = _load_futures()
    return futures.get(_norm_asset(base)) or futures.get(_norm_asset(_SCALE_PREFIX.sub("", base)))


def supports(code: str, market: str = "crypto") -> bool:
    return bool(futures_symbol(code) if market == "crypto_perp" else spot_pair(code))


def spot_ws_symbol(code: str) -> str | None:
    pair = spot_pair(code)
    return _PAIR_WS_CACHE.get(pair) if pair is not None else None


def spot_catalog() -> list[dict]:
    from .universe import instrument

    _, ws_names = _refresh_pairs()
    items = {}
    for wsname in ws_names.values():
        base, quote = wsname.split("/", 1)
        if quote not in _QUOTE_SUFFIX:
            continue
        code = f"{base}{quote}"
        items[code] = instrument(code, wsname, "crypto", "Kraken", intervals_for("crypto"), code=code)
    return list(items.values())


def futures_catalog() -> list[dict]:
    from .universe import instrument

    return [
        instrument(f"BINANCE-PERP:{base}USDT", f"{base}/USDT 永续", "crypto_perp", "Kraken Futures",
                   intervals_for("crypto"), code=f"{base}USDT")
        for base in _refresh_futures()
    ]


def _number(value):
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out


def spot_ticks(codes: list[str]) -> dict[str, dict]:
    """一次请求覆盖多对，返回 code -> Kraken ticker 字段。"""
    pairs = {code: spot_pair(code) for code in codes}
    wanted = sorted({p for p in pairs.values() if p})
    if not wanted:
        return {}
    result: dict[str, dict] = {}
    for start in range(0, len(wanted), 30):
        chunk = wanted[start:start + 30]
        try:
            payload = requests.get(SPOT_TICKER, params={"pair": ",".join(chunk)},
                                   headers=_HEADERS, timeout=_HTTP_TIMEOUT).json()
            result.update(payload.get("result") or {})
        except Exception:
            continue
    out: dict[str, dict] = {}
    for code, pair in pairs.items():
        row = result.get(pair) if pair else None
        if row and row.get("c"):
            out[code] = row
    return out


def futures_ticks(codes: list[str]) -> dict[str, dict]:
    wanted = {code: futures_symbol(code) for code in codes}
    try:
        payload = requests.get(FUT_TICKERS, headers=_HEADERS, timeout=_HTTP_TIMEOUT).json()
    except Exception:
        return {}
    rows = {row.get("symbol"): row for row in payload.get("tickers") or []}
    return {code: rows[sym] for code, sym in wanted.items() if sym and sym in rows}


def quotes(items, market):
    """与 quotes.binance 同语义：返回 symbol -> snapshot。"""
    from . import quotes as quote_mod

    now = time.monotonic()
    stamp, cached = _TICK_CACHE.get(market, (float("-inf"), {}))
    codes = [item["code"] for item in items]
    missing = [code for code in codes if code not in cached]
    if now - stamp >= 6 or missing:
        fresh = spot_ticks(codes) if market == "crypto" else futures_ticks(codes)
        if now - stamp >= 6:
            cached = fresh
            _TICK_CACHE[market] = (time.monotonic(), fresh)
        else:
            cached = {**cached, **fresh}
            _TICK_CACHE[market] = (stamp, cached)

    out = {}
    for item in items:
        row = cached.get(item["code"])
        if not row:
            out[item["symbol"]] = quote_mod.stored(item)
            continue
        if market == "crypto":
            last = _number((row.get("c") or [None])[0])
            raw_open = row.get("o")
            opening = _number(raw_open[0] if isinstance(raw_open, list) else raw_open)
            high = _number((row.get("h") or [None, None])[1])
            low = _number((row.get("l") or [None, None])[1])
            volume = _number((row.get("v") or [None, None])[1])
        else:
            last = _number(row.get("last"))
            opening = _number(row.get("open24h"))
            high = _number(row.get("high24h"))
            low = _number(row.get("low24h"))
            volume = _number(row.get("vol24h"))
        if last is None:
            out[item["symbol"]] = quote_mod.stored(item)
            continue
        out[item["symbol"]] = quote_mod.snapshot(
            item["symbol"], price=last, prev=opening, high=high, low=low, opening=opening,
            updated=int(time.time() * 1000), source="Kraken", )
        out[item["symbol"]]["volume"] = volume
    return out


def _resample(rows, factor: int, step: int):
    if factor <= 1:
        return rows
    buckets: dict[int, list] = {}
    for row in rows:
        buckets.setdefault(row[0] - row[0] % (step * factor), []).append(row)
    out = []
    for bucket in sorted(buckets):
        group = buckets[bucket]
        out.append((bucket, group[0][1], max(r[2] for r in group), min(r[3] for r in group),
                    group[-1][4], sum(r[5] for r in group), 0.0))
    return out


def spot_klines(code: str, interval: str, since: int | None, limit: int):
    pair = spot_pair(code)
    native, factor = _SPOT_INTERVALS.get(interval, ("1h", 1))
    if not pair:
        return []
    params = {"pair": pair, "interval": _SPOT_MINUTES[native]}
    if since:
        params["since"] = max(0, int(since) - _SPOT_MINUTES[native] * 60 * 3)
    payload = requests.get(SPOT_OHLC, params=params, headers=_HEADERS, timeout=_HTTP_TIMEOUT).json()
    if payload.get("error"):
        return []
    result = payload.get("result") or {}
    rows = []
    for key, value in result.items():
        if key == "last" or not isinstance(value, list):
            continue
        for bar in value:
            rows.append((int(bar[0]), float(bar[1]), float(bar[2]), float(bar[3]),
                         float(bar[4]), float(bar[6]), 0.0))
    rows.sort()
    return _resample(rows, factor, _SPOT_MINUTES[native] * 60)[-limit:]


def futures_klines(code: str, interval: str, since: int | None, limit: int):
    symbol = futures_symbol(code)
    native, factor = _FUT_INTERVALS.get(interval, ("1h", 1))
    if not symbol:
        return []
    step = _FUT_SECONDS[native]
    params = {}
    if since:
        params["from"] = int(since) - step * 3
    payload = requests.get(FUT_CANDLES.format(symbol=symbol, resolution=native),
                           params=params or None, headers=_HEADERS, timeout=_HTTP_TIMEOUT).json()
    rows = [(int(bar["time"]) // 1000, float(bar["open"]), float(bar["high"]), float(bar["low"]),
             float(bar["close"]), float(bar.get("volume") or 0), 0.0)
            for bar in payload.get("candles") or []]
    rows.sort()
    return _resample(rows, factor, step)[-limit:]


def klines(code: str, interval: str, watermark: int | None, limit: int = 1000, market: str = "crypto"):
    if market == "crypto_perp":
        return futures_klines(code, interval, watermark, limit)
    return spot_klines(code, interval, watermark, limit)
