"""Market data providers.

Binance: public REST, no credentials.
baostock: free protocol client, no registration / token.
Yahoo Finance / Bitstamp / Bitfinex: public REST OHLC feeds.
All return rows as (ts_epoch_seconds, open, high, low, close, volume, amount).
"""
from __future__ import annotations

import datetime as dt
import json
import math
import os
import re
import threading
import time
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo

import requests

BINANCE_KLINES = "https://api.binance.com/api/v3/klines"
CN_TZ = ZoneInfo("Asia/Shanghai")

CN_INTRADAY_SCALES = {"5m": 5, "15m": 15, "30m": 30, "60m": 60}
BS_FREQ = {**{interval: str(scale) for interval, scale in CN_INTRADAY_SCALES.items()}, "1d": "d", "1w": "w"}
# baostock rejects the "time" field for daily/weekly/monthly frequencies.
BS_FIELDS_INTRADAY = "date,time,open,high,low,close,volume,amount"
BS_FIELDS_DAILY = "date,open,high,low,close,volume,amount"

YAHOO_HOSTS = ("https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com")
YAHOO_HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}
SINA_HEADERS = {"User-Agent": YAHOO_HEADERS["User-Agent"], "Referer": "https://finance.sina.com.cn/"}

_ENV_LOCK = threading.Lock()
_ENV_CACHE: dict[str, str] | None = None
_TD_LOCK = threading.Lock()
_TD_IDX = 0
_SEARCH_CACHE_LOCK = threading.Lock()
_SEARCH_CACHE: dict[str, tuple[float, list[dict]]] = {}


def _load_env_file() -> dict[str, str]:
    global _ENV_CACHE
    with _ENV_LOCK:
        if _ENV_CACHE is not None:
            return _ENV_CACHE
        configured_env = os.environ.get("CHARTSITE_ENV")
        default_env = Path("/opt/chartsite/.env")
        local_env = Path(__file__).resolve().parent.parent / ".env"
        env_path = Path(configured_env) if configured_env else (default_env if default_env.is_file() else local_env)
        loaded: dict[str, str] = {}
        if env_path.is_file():
            for raw in env_path.read_text(encoding="utf-8").splitlines():
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                loaded[k.strip()] = v.strip().strip('"').strip("'")
        _ENV_CACHE = loaded
        return _ENV_CACHE


def get_secret(name: str) -> str:
    val = os.environ.get(name, "").strip()
    if val:
        return val
    return _load_env_file().get(name, "").strip()


def twelvedata_keys() -> list[str]:
    raw = get_secret("TWELVEDATA_API_KEYS") or get_secret("TWELVEDATA_API_KEY")
    return [k.strip() for k in raw.split(",") if k.strip()]


def twelvedata_get(path: str, params: dict | None = None, timeout: int = 20) -> dict:
    global _TD_IDX
    keys = twelvedata_keys()
    if not keys:
        raise ProviderError("Twelve Data API key missing")
    last_err = "request failed"
    with _TD_LOCK:
        start_idx = _TD_IDX % len(keys)
        _TD_IDX = (_TD_IDX + 1) % len(keys)

    for offset in range(len(keys)):
        key = keys[(start_idx + offset) % len(keys)]
        q = dict(params or {}, apikey=key)
        resp = requests.get(f"https://api.twelvedata.com{path}", params=q, timeout=timeout)
        if resp.status_code == 429:
            last_err = "rate limited (HTTP 429)"
            continue
        data = resp.json() if resp.content else {}
        if isinstance(data, dict) and data.get("code") == 429:
            last_err = str(data.get("message") or "rate limited (429)")
            continue
        if resp.status_code != 200 or (isinstance(data, dict) and data.get("status") == "error"):
            msg = data.get("message") if isinstance(data, dict) else resp.text[:160]
            raise ProviderError(f"twelvedata {path}: HTTP {resp.status_code} {msg}")
        return data
    raise ProviderError(f"twelvedata {path}: all {len(keys)} keys throttled ({last_err})")


class ProviderError(RuntimeError):
    pass


def fetch_binance(
    symbol: str,
    interval: str,
    limit: int = 1000,
    start_ms: int | None = None,
    end_ms: int | None = None,
) -> list[tuple]:
    params = {"symbol": symbol, "interval": interval, "limit": limit}
    if start_ms is not None:
        params["startTime"] = start_ms
    if end_ms is not None:
        params["endTime"] = end_ms
    resp = requests.get(BINANCE_KLINES, params=params, timeout=25)
    if resp.status_code != 200:
        raise ProviderError(f"binance {symbol} {interval}: HTTP {resp.status_code} {resp.text[:120]}")
    rows = []
    for k in resp.json():
        rows.append(
            (
                int(k[0]) // 1000,
                float(k[1]),
                float(k[2]),
                float(k[3]),
                float(k[4]),
                float(k[5]),
                float(k[7]),
            )
        )
    return rows


def fetch_yahoo(
    ticker: str,
    interval: str,
    *,
    start_ts: int | None = None,
    end_ts: int | None = None,
    adjust_dividends: bool = False,
    require_positive: bool = True,
) -> list[tuple]:
    yf_iv = interval if interval in ("15m", "30m") else "60m" if interval in ("1h", "60m") else "1d"
    now_ts = int(time.time())
    if yf_iv in ("15m", "30m"):
        if start_ts is None:
            params = {"range": "60d", "interval": yf_iv}
        else:
            params = {"period1": max(int(start_ts), now_ts - 58 * 86400),
                      "period2": int(end_ts) if end_ts is not None else now_ts + 3600,
                      "interval": yf_iv}
    elif yf_iv == "60m":
        if start_ts is None:
            params = {"range": "730d", "interval": "60m"}
        else:
            p1 = max(int(start_ts), now_ts - 725 * 86400)
            params = {"period1": p1, "period2": now_ts + 3600, "interval": "60m"}
    else:
        p1 = int(start_ts) if start_ts is not None else 946684800
        p2 = int(end_ts) if end_ts is not None else now_ts + 86400
        params = {"period1": p1, "period2": p2, "interval": "1d"}

    last_err = None
    data = None
    encoded = quote(ticker, safe="")
    for host in YAHOO_HOSTS:
        url = f"{host}/v8/finance/chart/{encoded}"
        try:
            resp = requests.get(url, params=params, headers=YAHOO_HEADERS, timeout=20)
            if resp.status_code in (429, 500, 502, 503, 504):
                last_err = f"HTTP {resp.status_code}"
                continue
            if resp.status_code != 200:
                raise ProviderError(f"yahoo {ticker} {yf_iv}: HTTP {resp.status_code} {resp.text[:120]}")
            data = resp.json()
            break
        except ProviderError:
            raise
        except Exception as exc:
            last_err = str(exc)

    if data is None:
        raise ProviderError(f"yahoo {ticker} {yf_iv}: {last_err}")

    chart = data.get("chart") or {}
    results = chart.get("result")
    if not results:
        err = chart.get("error")
        raise ProviderError(f"yahoo {ticker} {yf_iv}: {err or 'empty result'}")

    res = results[0]
    timestamps = res.get("timestamp") or []
    indicators = res.get("indicators") or {}
    quote_list = indicators.get("quote") or []
    if not quote_list or not timestamps:
        return []
    q = quote_list[0]
    opens = q.get("open") or []
    highs = q.get("high") or []
    lows = q.get("low") or []
    closes = q.get("close") or []
    volumes = q.get("volume") or []
    adj_list = indicators.get("adjclose") or []
    adjs = adj_list[0].get("adjclose") if adj_list and isinstance(adj_list[0], dict) else None

    # Yahoo appends a latest-trade snapshot after native candles. Its changing
    # seconds must not become independent bars. If it repeats a native timestamp,
    # skip only intraday snapshots; daily snapshots update the native date bucket.
    market_time = (res.get("meta") or {}).get("regularMarketTime")
    live_tail = len(timestamps) - 1 if timestamps and market_time is not None and timestamps[-1] == market_time else None
    try:
        ex_tz = ZoneInfo((res.get("meta") or {}).get("exchangeTimezoneName") or "UTC")
    except Exception:
        ex_tz = dt.timezone.utc
    prev_daily_date = prev_daily_ts = prev_local_tod = None
    dedup: dict[int, tuple] = {}
    for idx, ts_raw in enumerate(timestamps):
        if idx == live_tail and yf_iv != "1d":
            continue
        if ts_raw is None:
            continue
        o = opens[idx] if idx < len(opens) else None
        h = highs[idx] if idx < len(highs) else None
        l = lows[idx] if idx < len(lows) else None
        c = closes[idx] if idx < len(closes) else None
        if o is None or h is None or l is None or c is None:
            continue
        o, h, l, c = float(o), float(h), float(l), float(c)
        if not (math.isfinite(o) and math.isfinite(h) and math.isfinite(l) and math.isfinite(c)):
            continue
        if require_positive and c <= 0:
            continue

        if adjust_dividends and adjs is not None and idx < len(adjs) and adjs[idx] is not None and c > 0:
            adj = float(adjs[idx])
            if math.isfinite(adj) and adj > 0:
                ratio = adj / c
                if 0.001 < ratio < 1000:
                    o *= ratio
                    h *= ratio
                    l *= ratio
                    c *= ratio

        hi = max(o, h, l, c)
        lo = min(o, h, l, c)
        v_raw = volumes[idx] if idx < len(volumes) else 0
        vol = float(v_raw) if (v_raw is not None and math.isfinite(float(v_raw))) else 0.0
        ts = int(ts_raw)
        if yf_iv == "1d":
            local = dt.datetime.fromtimestamp(ts, tz=ex_tz)
            if idx == live_tail:
                ts = (prev_daily_ts if prev_daily_ts is not None and local.date() == prev_daily_date
                      else int(dt.datetime.combine(local.date(), prev_local_tod or dt.time(0, 0),
                                                   tzinfo=ex_tz).timestamp()))
            else:
                prev_daily_date, prev_daily_ts, prev_local_tod = local.date(), ts, local.time()
        dedup[ts] = (ts, o, hi, lo, c, vol, 0.0)

    return [dedup[k] for k in sorted(dedup)]


def fetch_bitstamp_daily(pair: str, start_ts: int, end_ts: int) -> list[tuple]:
    dedup: dict[int, tuple] = {}
    cur = int(start_ts)
    for _ in range(6):
        if cur >= end_ts:
            break
        resp = requests.get(
            f"https://www.bitstamp.net/api/v2/ohlc/{pair}/",
            params={"step": 86400, "limit": 1000, "start": cur},
            headers=YAHOO_HEADERS,
            timeout=20,
        )
        if resp.status_code != 200:
            raise ProviderError(f"bitstamp {pair}: HTTP {resp.status_code} {resp.text[:120]}")
        rows = (resp.json().get("data") or {}).get("ohlc") or []
        if not rows:
            break
        last_ts = cur
        for r in rows:
            ts = int(r["timestamp"])
            last_ts = max(last_ts, ts)
            if ts >= end_ts:
                continue
            o, h, l, c = float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"])
            vol = float(r.get("volume") or 0)
            dedup[ts] = (ts, o, max(o, h, l, c), min(o, h, l, c), c, vol, 0.0)
        if len(rows) < 1000 or last_ts >= end_ts or last_ts < cur:
            break
        cur = last_ts + 86400
    return [dedup[k] for k in sorted(dedup)]


def fetch_bitfinex_daily(symbol: str, start_ts: int, end_ts: int) -> list[tuple]:
    dedup: dict[int, tuple] = {}
    cur_ms = int(start_ts) * 1000
    end_ms = int(end_ts) * 1000
    for _ in range(4):
        if cur_ms >= end_ms:
            break
        resp = requests.get(
            f"https://api-pub.bitfinex.com/v2/candles/trade:1D:{symbol}/hist",
            params={"start": cur_ms, "end": end_ms, "sort": 1, "limit": 1000},
            headers=YAHOO_HEADERS,
            timeout=20,
        )
        if resp.status_code != 200:
            raise ProviderError(f"bitfinex {symbol}: HTTP {resp.status_code} {resp.text[:120]}")
        rows = resp.json()
        if not isinstance(rows, list) or not rows:
            break
        last_ms = cur_ms
        for r in rows:
            mts = int(r[0])
            last_ms = max(last_ms, mts)
            ts = mts // 1000
            if ts >= end_ts:
                continue
            # Bitfinex format: [MTS, OPEN, CLOSE, HIGH, LOW, VOLUME]
            o, c, h, l, vol = float(r[1]), float(r[2]), float(r[3]), float(r[4]), float(r[5] or 0)
            dedup[ts] = (ts, o, max(o, h, l, c), min(o, h, l, c), c, vol, 0.0)
        if len(rows) < 1000 or last_ms >= end_ms or last_ms <= cur_ms:
            break
        cur_ms = last_ms + 86400000
    return [dedup[k] for k in sorted(dedup)]


class BaostockSession:
    """baostock is stateful (login/logout) and not thread safe."""

    def __init__(self) -> None:
        import baostock as bs

        self._bs = bs
        self._logged_in = False

    def __enter__(self):
        lg = self._bs.login()
        if lg.error_code != "0":
            raise ProviderError(f"baostock login failed: {lg.error_code} {lg.error_msg}")
        self._logged_in = True
        return self

    def __exit__(self, *exc):
        if self._logged_in:
            self._bs.logout()
            self._logged_in = False

    def fetch(self, code: str, interval: str, start_date: dt.date, end_date: dt.date) -> list[tuple]:
        freq = BS_FREQ.get(interval)
        if freq is None:
            raise ProviderError(f"unsupported cn interval: {interval}")
        intraday = interval.endswith("m")
        rs = self._bs.query_history_k_data_plus(
            code,
            BS_FIELDS_INTRADAY if intraday else BS_FIELDS_DAILY,
            start_date=start_date.isoformat(),
            end_date=end_date.isoformat(),
            frequency=freq,
            adjustflag="2",  # forward adjusted, keeps indicators continuous
        )
        if rs.error_code != "0":
            raise ProviderError(f"baostock {code} {interval}: {rs.error_code} {rs.error_msg}")
        rows = []
        while rs.next():
            raw = rs.get_row_data()
            if intraday:
                d, t, o, h, l, c, v, a = raw
            else:
                d, o, h, l, c, v, a = raw
                t = ""
            ts = _cn_ts(d, t, intraday=intraday)
            if ts is None:
                continue
            rows.append((ts, float(o), float(h), float(l), float(c), float(v or 0), float(a or 0)))
        return rows


def _cn_ts(date_str: str, time_str: str, intraday: bool) -> int | None:
    try:
        if intraday and time_str:
            # baostock time: YYYYMMDDHHMMSSsss
            stamp = dt.datetime.strptime(time_str[:12], "%Y%m%d%H%M").replace(tzinfo=CN_TZ)
        else:
            stamp = dt.datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=CN_TZ)
    except (ValueError, TypeError):
        return None
    return int(stamp.timestamp())


def _cn_intraday_row(stamp, opening, high, low, close, volume, amount=0):
    # Both feeds label each bar with its local closing minute, as BaoStock does.
    ts = int(dt.datetime.fromisoformat(stamp).replace(tzinfo=CN_TZ).timestamp())
    values = tuple(map(float, (opening, high, low, close, volume, amount)))
    if not all(map(math.isfinite, values)):
        raise ValueError("non-finite A-share intraday values")
    return (ts, *values)


def fetch_cn_intraday(code: str, interval: str) -> list[tuple]:
    """Fetch recent A-share minute bars, preferring Sina over Eastmoney."""
    scale = CN_INTRADAY_SCALES.get(interval)
    match = re.fullmatch(r"(sh|sz)\.?([0-9]{6})", code.lower())
    if scale is None or match is None:
        raise ProviderError(f"unsupported A-share intraday request: {code} {interval}")
    exchange, digits = match.groups()
    try:
        response = requests.get(
            "https://quotes.sina.cn/cn/api/jsonp_v2.php/var%20_=/CN_MarketDataService.getKLineData",
            params={"symbol": exchange + digits, "scale": scale, "ma": "no", "datalen": 240},
            headers=SINA_HEADERS, timeout=8,
        )
        response.raise_for_status()
        body = response.text.partition("=")[2] if "=" in response.text else response.text
        data, _ = json.JSONDecoder().raw_decode(body.lstrip(" \t\r\n("))
        if data:
            return sorted(_cn_intraday_row(
                row["day"], row["open"], row["high"], row["low"], row["close"],
                row["volume"], row.get("amount") or 0,
            ) for row in data)
    except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError):
        pass

    response = requests.get(
        "https://push2his.eastmoney.com/api/qt/stock/kline/get",
        params={"secid": f"{int(exchange == 'sh')}.{digits}", "klt": scale, "fqt": 1, "lmt": 240,
                "end": "20500101", "fields1": "f1", "fields2": "f51,f52,f53,f54,f55,f56,f57"},
        headers=YAHOO_HEADERS, timeout=8,
    )
    response.raise_for_status()
    rows = []
    for line in (response.json().get("data") or {}).get("klines", []):
        stamp, opening, close, high, low, lots, amount = line.split(",")
        rows.append(_cn_intraday_row(stamp, opening, high, low, close, float(lots) * 100, amount))
    return sorted(rows)


def fetch_sina_futures(code: str, interval: str) -> list[tuple]:
    """Fetch China domestic commodity / CFFEX futures OHLCV from Sina Finance."""
    if interval == "1d":
        url = (
            "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/"
            f"var%20_x=/InnerFuturesNewService.getDailyKLine?symbol={quote(code, safe='')}"
        )
        fmt = "%Y-%m-%d"
    else:
        minute_map = {"15m": 15, "30m": 30, "1h": 60, "60m": 60}
        mtype = minute_map.get(interval)
        if mtype is None:
            raise ProviderError(f"unsupported sina futures interval: {interval}")
        url = (
            "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/"
            f"var%20_x=/InnerFuturesNewService.getFewMinLine?symbol={quote(code, safe='')}&type={mtype}"
        )
        fmt = "%Y-%m-%d %H:%M:%S"

    resp = requests.get(url, headers=SINA_HEADERS, timeout=20)
    if resp.status_code != 200:
        raise ProviderError(f"sina futures {code} {interval}: HTTP {resp.status_code}")

    m = re.search(r"(\[.*\])", resp.text, re.S)
    arr = json.loads(m.group(1)) if m else []
    if not arr and interval == "1d":
        # Fallback endpoint for CFFEX contracts if needed
        alt_url = (
            "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/"
            f"var%20_x=/CffexFuturesService.getCffexFuturesDailyKLine?symbol={quote(code, safe='')}"
        )
        alt_resp = requests.get(alt_url, headers=SINA_HEADERS, timeout=15)
        if alt_resp.status_code == 200:
            am = re.search(r"(\[.*\])", alt_resp.text, re.S)
            arr = json.loads(am.group(1)) if am else []

    dedup: dict[int, tuple] = {}
    for row in arr:
        try:
            if isinstance(row, dict):
                d_str = row.get("d") or ""
                o, h, l, c = float(row["o"]), float(row["h"]), float(row["l"]), float(row["c"])
                vol = float(row.get("v") or 0)
            elif isinstance(row, list) and len(row) >= 5:
                d_str = str(row[0])
                o, h, l, c = float(row[1]), float(row[2]), float(row[3]), float(row[4])
                vol = float(row[5]) if len(row) > 5 and row[5] not in (None, "") else 0.0
            else:
                continue
            if not (math.isfinite(o) and math.isfinite(h) and math.isfinite(l) and math.isfinite(c)) or c <= 0:
                continue
            stamp = dt.datetime.strptime(d_str.strip(), fmt).replace(tzinfo=CN_TZ)
            ts = int(stamp.timestamp())
            dedup[ts] = (ts, o, max(o, h, l, c), min(o, h, l, c), c, vol if math.isfinite(vol) else 0.0, 0.0)
        except Exception:
            continue
    return [dedup[k] for k in sorted(dedup)]


def fetch_sina_global_spot(code: str, interval: str) -> list[tuple]:
    """Sina London spot history, returned with bar-open epoch seconds."""
    encoded = quote(code, safe="")
    daily = interval == "1d"
    mtype = {"15m": 15, "30m": 30, "1h": 60, "60m": 60}.get(interval)
    if not daily and mtype is None:
        raise ProviderError(f"unsupported Sina spot interval: {interval}")
    url = (
        "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_x=/"
        f"GlobalFuturesService.getGlobalFuturesDailyKLine?symbol={encoded}"
        if daily else
        "https://gu.sina.cn/ft/api/jsonp.php/var%20_x=/"
        f"GlobalService.getMink?symbol={encoded}&type={mtype}"
    )
    last_error = None
    for _ in range(2):
        try:
            response = requests.get(url, headers=SINA_HEADERS, timeout=18 if daily else 15)
            response.raise_for_status()
            match = re.search(r"(\[.*\])", response.text, re.S)
            values = json.loads(match.group(1)) if match else []
            if not isinstance(values, list):
                raise ValueError("invalid Sina spot array")
            dedup = {}
            for row in values:
                try:
                    if daily:
                        stamp = dt.datetime.strptime(str(row["date"])[:10], "%Y-%m-%d").replace(tzinfo=dt.timezone.utc)
                        o, h, l, c = (float(row[k]) for k in ("open", "high", "low", "close"))
                    else:
                        stamp = dt.datetime.strptime(row["d"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=CN_TZ)
                        stamp -= dt.timedelta(minutes=mtype)
                        o, h, l, c = (float(row[k]) for k in ("o", "h", "l", "c"))
                    if not all(math.isfinite(v) for v in (o, h, l, c)) or c <= 0:
                        continue
                    try:
                        vol = float(row.get("v", row.get("volume")) or 0)
                        if not math.isfinite(vol):
                            vol = 0.0
                    except (TypeError, ValueError):
                        vol = 0.0
                    ts = int(stamp.timestamp())
                    dedup[ts] = (ts, o, max(o, h, l, c), min(o, h, l, c), c, vol, 0.0)
                except (KeyError, TypeError, ValueError, OverflowError):
                    continue
            if dedup:
                return [dedup[k] for k in sorted(dedup)]
            last_error = "empty valid history"
        except Exception as exc:
            last_error = str(exc)
    raise ProviderError(f"Sina spot {code} {interval}: {last_error}")


def fetch_sina_global_spot_quotes(codes: list[str]) -> dict[str, dict]:
    if not codes:
        return {}
    response = requests.get("https://hq.sinajs.cn/list=" + ",".join(f"hf_{c}" for c in codes),
                            headers=SINA_HEADERS, timeout=(3, 6))
    response.raise_for_status()
    response.encoding = "gbk"
    out = {}
    for match in re.finditer(r'var\s+hq_str_hf_([^=\s]+)="([^"]*)"', response.text):
        code, raw = match.groups()
        fields = raw.split(",")
        if code not in codes:
            continue
        fields += [""] * max(0, 13 - len(fields))
        def num(value):
            try:
                parsed = float(value)
                return parsed if math.isfinite(parsed) else None
            except (TypeError, ValueError):
                return None
        price = num(fields[0])
        if price is None or price <= 0:
            continue
        try:
            stamp = dt.datetime.fromisoformat(f"{fields[12]}T{fields[6]}").replace(tzinfo=CN_TZ)
            updated = int(stamp.timestamp() * 1000)
        except ValueError:
            updated = int(time.time() * 1000)
        out[code] = dict(price=price, prev=num(fields[7]), high=num(fields[4]),
                         low=num(fields[5]), opening=num(fields[8]), updated=updated)
    return out


def search_yahoo_remote(query: str, count: int = 12) -> list[dict]:
    """Live Yahoo Finance symbol lookup for stocks/ETFs/indices outside built-in dirs."""
    q_clean = (query or "").strip()
    if len(q_clean) < 2:
        return []
    key = q_clean.lower()
    now = time.monotonic()
    with _SEARCH_CACHE_LOCK:
        cached = _SEARCH_CACHE.get(key)
        if cached and now - cached[0] < 60.0:
            return list(cached[1])

    out: list[dict] = []
    for host in YAHOO_HOSTS:
        try:
            resp = requests.get(
                f"{host}/v1/finance/search",
                params={"q": q_clean, "quotesCount": count, "newsCount": 0, "enableFuzzyQuery": "true"},
                headers=YAHOO_HEADERS,
                timeout=(3, 6),
            )
            if resp.status_code != 200:
                continue
            quotes = (resp.json().get("quotes") or [])
            for row in quotes:
                sym = (row.get("symbol") or "").strip()
                qtype = (row.get("quoteType") or "").upper()
                if not sym or qtype not in {"EQUITY", "ETF", "FUTURE", "INDEX", "CURRENCY"}:
                    continue
                if not re.fullmatch(r"[A-Za-z0-9._^=-]{1,20}", sym):
                    continue
                name = (row.get("longname") or row.get("shortname") or sym).strip()
                exch = (row.get("exchDisp") or row.get("exchange") or "").strip()
                label = f"{sym} {name}" + (f" ({exch})" if exch else "")
                out.append(
                    {
                        "symbol": f"YF:{sym}",
                        "name": label,
                        "label": label,
                        "market": "yf",
                        "source": "Yahoo Finance",
                        "intervals": ["15m", "30m", "1h", "1d"],
                        "code": sym,
                        "chart": "candles",
                        "unit": None,
                        "remote": True,
                    }
                )
            break
        except Exception:
            continue

    with _SEARCH_CACHE_LOCK:
        if len(_SEARCH_CACHE) > 200:
            _SEARCH_CACHE.clear()
        _SEARCH_CACHE[key] = (time.monotonic(), list(out))
    return out


_TD_INTERVAL_MAP = {
    "15m": "15min",
    "30m": "30min",
    "1h": "1h",
    "60m": "1h",
    "1d": "1day",
}


def _parse_td_rows(values: list[dict]) -> list[tuple]:
    rows: list[tuple] = []
    for row in values:
        d_str = (row.get("datetime") or "").strip()
        if not d_str:
            continue
        fmt = "%Y-%m-%d %H:%M:%S" if " " in d_str else "%Y-%m-%d"
        ts = int(dt.datetime.strptime(d_str, fmt).replace(tzinfo=dt.timezone.utc).timestamp())
        o = float(row["open"])
        h = float(row["high"])
        l = float(row["low"])
        c = float(row["close"])
        v_raw = row.get("volume")
        vol = float(v_raw) if v_raw not in (None, "", "None") else 0.0
        if not (math.isfinite(o) and math.isfinite(h) and math.isfinite(l) and math.isfinite(c)) or c <= 0:
            continue
        rows.append((ts, o, max(o, h, l, c), min(o, h, l, c), c, vol if math.isfinite(vol) else 0.0, 0.0))
    return rows


def fetch_twelvedata(code: str, interval: str, start_ts: int | None = None) -> list[tuple]:
    """Fetch OHLCV from Twelve Data (rotates free-tier keys and paginates 1d back to 2000)."""
    td_iv = _TD_INTERVAL_MAP.get(interval)
    if td_iv is None:
        raise ProviderError(f"unsupported twelvedata interval: {interval}")

    dedup: dict[int, tuple] = {}
    if interval == "1d" and (start_ts is None or start_ts <= 978307200):
        # Full historical pull back to 2000-01-01 using at most 2 paginated calls (5000 bars each)
        end_date = None
        for _ in range(2):
            params = {
                "symbol": code,
                "interval": td_iv,
                "outputsize": 5000,
                "start_date": "2000-01-01",
                "timezone": "UTC",
            }
            if end_date:
                params["end_date"] = end_date
            data = twelvedata_get("/time_series", params, timeout=25)
            values = data.get("values") or []
            if not values:
                break
            parsed = _parse_td_rows(values)
            for r in parsed:
                dedup[r[0]] = r
            if len(values) < 4900:
                break
            oldest_str = (values[-1].get("datetime") or "")[:10]
            try:
                oldest_dt = dt.datetime.strptime(oldest_str, "%Y-%m-%d").date() - dt.timedelta(days=1)
            except Exception:
                break
            if oldest_dt < dt.date(2000, 1, 1):
                break
            end_date = oldest_dt.isoformat()
    else:
        params = {
            "symbol": code,
            "interval": td_iv,
            "outputsize": 5000 if start_ts is None else 1000,
            "timezone": "UTC",
        }
        if start_ts:
            since = dt.datetime.fromtimestamp(max(0, start_ts - 5 * 86400), dt.timezone.utc)
            params["start_date"] = since.strftime("%Y-%m-%d" if interval == "1d" else "%Y-%m-%d %H:%M:%S")
        data = twelvedata_get("/time_series", params, timeout=20)
        for r in _parse_td_rows(data.get("values") or []):
            dedup[r[0]] = r
    return [dedup[k] for k in sorted(dedup)]


def fetch_twelvedata_quote(code: str) -> dict:
    return twelvedata_get("/quote", {"symbol": code}, timeout=12)


def fetch_eodhd(code: str, start_date: str = "2000-01-01") -> list[tuple]:
    """Fetch EOD OHLCV from EODHD (free tier returns trailing ~1y cleanly)."""
    token = get_secret("EODHD_API_KEY")
    if not token:
        raise ProviderError("EODHD API key missing")
    resp = requests.get(
        f"https://eodhd.com/api/eod/{quote(code, safe='')}",
        params={"api_token": token, "fmt": "json", "from": start_date},
        timeout=20,
    )
    if resp.status_code != 200:
        raise ProviderError(f"eodhd {code}: HTTP {resp.status_code} {resp.text[:120]}")
    arr = resp.json()
    if not isinstance(arr, list):
        raise ProviderError(f"eodhd {code}: unexpected payload")
    dedup: dict[int, tuple] = {}
    for row in arr:
        d_str = (row.get("date") or "").strip()
        if not d_str:
            continue
        c = row.get("close")
        if c is None:
            continue
        c_f = float(c)
        o_f = float(row["open"]) if row.get("open") is not None else c_f
        h_f = float(row["high"]) if row.get("high") is not None else c_f
        l_f = float(row["low"]) if row.get("low") is not None else c_f
        vol = float(row.get("volume") or 0.0)
        if not (math.isfinite(o_f) and math.isfinite(h_f) and math.isfinite(l_f) and math.isfinite(c_f)) or c_f <= 0:
            continue
        ts = int(dt.datetime.strptime(d_str[:10], "%Y-%m-%d").replace(tzinfo=dt.timezone.utc).timestamp())
        dedup[ts] = (ts, o_f, max(o_f, h_f, l_f, c_f), min(o_f, h_f, l_f, c_f), c_f, vol if math.isfinite(vol) else 0.0, 0.0)
    return [dedup[k] for k in sorted(dedup)]


def fetch_fred(series_id: str, start_date: str = "2000-01-01") -> list[tuple]:
    """Fetch St. Louis Fed FRED macro/yield observations synthesized into clean OHLC candles."""
    key = get_secret("FRED_API_KEY")
    if not key:
        raise ProviderError("FRED API key missing")
    resp = requests.get(
        "https://api.stlouisfed.org/fred/series/observations",
        params={
            "series_id": series_id,
            "api_key": key,
            "file_type": "json",
            "observation_start": start_date,
            "sort_order": "asc",
        },
        timeout=25,
    )
    if resp.status_code != 200:
        raise ProviderError(f"fred {series_id}: HTTP {resp.status_code} {resp.text[:120]}")
    obs = (resp.json().get("observations") or [])
    out: list[tuple] = []
    prev_close: float | None = None
    seen_ts: set[int] = set()
    for row in obs:
        raw_val = (row.get("value") or "").strip()
        if not raw_val or raw_val == ".":
            continue
        try:
            val = float(raw_val)
            d_str = (row.get("date") or "").strip()[:10]
            ts = int(dt.datetime.strptime(d_str, "%Y-%m-%d").replace(tzinfo=dt.timezone.utc).timestamp())
        except Exception:
            continue
        if not math.isfinite(val) or ts in seen_ts:
            continue
        seen_ts.add(ts)
        o_f = prev_close if prev_close is not None else val
        c_f = val
        out.append((ts, o_f, max(o_f, c_f), min(o_f, c_f), c_f, 0.0, 0.0))
        prev_close = c_f
    return out
