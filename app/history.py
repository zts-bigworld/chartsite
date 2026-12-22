"""Backfill and refresh the requested instrument without bulk downloading the catalog."""
from __future__ import annotations

import datetime as dt
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from zoneinfo import ZoneInfo

from . import db
from . import crypto_us
from .intervals import interval_seconds, resample_bars, resolve_plan
from .providers import (
    BaostockSession,
    CN_INTRADAY_SCALES,
    fetch_binance,
    fetch_bitfinex_daily,
    fetch_bitstamp_daily,
    fetch_cn_intraday,
    fetch_eodhd,
    fetch_fred,
    fetch_sina_futures,
    fetch_sina_global_spot,
    fetch_twelvedata,
    fetch_yahoo,
)
from .universe import FIXED, FUTURES, get_json

log = logging.getLogger(__name__)
TAIPEI = ZoneInfo("Asia/Taipei")
SHANGHAI = ZoneInfo("Asia/Shanghai")
LOCKS = tuple(threading.Lock() for _ in range(32))
BAO_LOCK = threading.Lock()
PROVIDER_SLOTS = threading.BoundedSemaphore(4)
ATTEMPTS = {}
BACKFILL_FLOOR: set[tuple[str, str]] = set()
EARLY_SPLICED: set[tuple[str, str]] = set()

HISTORY_START_DATE = dt.date(2000, 1, 1)
HISTORY_START_TS = 946684800
CN_FLOOR_CHECK_TS = 949363200  # 2000-02-01 UTC

EARLY_CRYPTO_DAILY = {
    "BTCUSDT": ("bitstamp", "btcusd", 1313625600),
    "ETHUSDT": ("bitfinex", "tETHUSD", 1451606400),
}

REFRESH_SECONDS = {
    "crypto": 45,
    "crypto_perp": 45,
    "fx": 300,
    "commodity": 300,
    "index": 300,
    "us": 300,
    "eu": 300,
    "hk": 300,
    "jp": 300,
    "asia": 300,
    "americas": 300,
    "yf": 300,
    "cn_futures": 180,
    "cn": 1800,
    "twse": 1800,
    "tpex": 1800,
    "yield": 1800,
    "macro": 3600,
}

QUOTA_REFRESH_SECONDS = {"Twelve Data": 300, "EODHD": 14400, "FRED": 3600}


def _effective_refresh_seconds(item, base_interval):
    market, source = item["market"], item.get("source")
    if market == "cn" or source == "BaoStock":
        now = dt.datetime.now(SHANGHAI)
        minute = now.time().replace(second=0, microsecond=0)
        if now.weekday() < 5 and (dt.time(9, 15) <= minute <= dt.time(11, 35)
                                  or dt.time(12, 55) <= minute <= dt.time(15, 10)):
            return 60
        return REFRESH_SECONDS["cn"]
    if market in {"twse", "tpex"}:
        now = dt.datetime.now(TAIPEI)
        minute = now.time().replace(second=0, microsecond=0)
        if now.weekday() < 5 and dt.time(8, 55) <= minute <= dt.time(13, 35):
            return 120
        return REFRESH_SECONDS[market]
    if source in QUOTA_REFRESH_SECONDS:
        return QUOTA_REFRESH_SECONDS[source]
    if market == "fx" and base_interval in FX_INTRADAY_STEPS:
        return REFRESH_SECONDS[market]
    if source == "Sina Spot":
        return 180
    return REFRESH_SECONDS.get(market, 3600)


def day_timestamp(day, tz=dt.timezone.utc):
    return int(dt.datetime.combine(day, dt.time(), tz).timestamp())


def binance_perp(code, interval, watermark, end_ms=None, limit=800):
    params = {"symbol": code, "interval": interval, "limit": limit}
    if watermark is not None:
        params["startTime"] = watermark * 1000
    if end_ms is not None:
        params["endTime"] = end_ms
    raw = get_json(FUTURES + "/fapi/v1/klines", **params)
    return [(row[0] // 1000, *map(float, row[1:6]), float(row[7])) for row in raw]


def month_key(day):
    return day.year * 12 + day.month - 1


def get_taiwan_month(code, market, month):
    year, offset = divmod(month, 12)
    if market == "twse":
        data = get_json("https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY",
                        stockNo=code, date=f"{year:04d}{offset + 1:02d}01", response="json")
        rows = data.get("data", [])
        if not rows and data.get("stat") not in {"OK", "很抱歉，沒有符合條件的資料!"}:
            if "沒有" not in str(data.get("stat", "")):
                raise ValueError(f"TWSE {code}: {data.get('stat', 'missing status')}")
        multiplier = 1
    else:
        data = get_json("https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock",
                        code=code, date=f"{year:04d}/{offset + 1:02d}/01", response="json")
        if data.get("stat") != "ok" and "tables" not in data:
            raise ValueError(f"TPEx {code}: {data.get('stat', 'missing status')}")
        rows = next((table.get("data", []) for table in data.get("tables", []) if table.get("data")), [])
        multiplier = 1000
    out = []
    for trade_date, volume, turnover, opening, high, low, close, *_ in rows:
        if any(price.strip() in {"", "--", "---"} for price in (opening, high, low, close)):
            continue
        roc, month_num, day = map(int, trade_date.split("/"))
        timestamp = day_timestamp(dt.date(roc + 1911, month_num, day), TAIPEI)
        values = (opening, high, low, close, volume, turnover)
        prices = [float(v.replace(",", "")) for v in values]
        prices[-2] *= multiplier
        prices[-1] *= multiplier
        out.append((timestamp, *prices))
    return out


def taiwan_bars(code, market, watermark):
    today = dt.datetime.now(TAIPEI).date()
    end = month_key(today)
    start = month_key(dt.datetime.fromtimestamp(watermark, TAIPEI).date()) if watermark else end - 5
    months = range(max(start, end - 5), end + 1)
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = pool.map(lambda month: get_taiwan_month(code, market, month), months)
        return [row for response in responses for row in response]


def _download_baostock(code, interval, watermark):
    today = dt.datetime.now(SHANGHAI).date()
    intraday = interval in CN_INTRADAY_SCALES
    if watermark:
        start = dt.datetime.fromtimestamp(watermark, SHANGHAI).date() - dt.timedelta(days=3)
    else:
        start = dt.date(2020, 1, 1) if intraday else HISTORY_START_DATE
    baseline_error = None
    try:
        with BAO_LOCK, BaostockSession() as session:
            baseline = session.fetch(code, interval, start, today)
    except Exception as exc:
        if not intraday:
            raise
        log.warning("BaoStock %s %s history: %s", code, interval, exc)
        baseline = []
        baseline_error = exc
    if not intraday:
        return baseline
    try:
        live = fetch_cn_intraday(code, interval)
    except Exception as exc:
        if baseline_error is not None:
            raise exc from baseline_error
        log.warning("Live A-share %s %s history: %s", code, interval, exc)
        return baseline
    if not live and baseline_error is not None:
        raise baseline_error
    merged = {row[0]: row for row in baseline}
    merged.update((row[0], row) for row in live)
    return [merged[ts] for ts in sorted(merged)]


FX_INTRADAY_STEPS = {"15m": 900, "30m": 1800, "1h": 3600}


def _download_fx(code, interval, watermark):
    start_ts = watermark - 5 * 86400 if watermark else None
    ticker = code.replace("/", "")
    if interval == "1d":
        try:
            rows = fetch_twelvedata(code, "1d", start_ts=start_ts)
            if rows:
                return rows
        except Exception as exc:
            log.warning("Twelve Data %s daily history: %s", code, exc)
        start_date = "2000-01-01"
        if watermark:
            start_date = (dt.datetime.fromtimestamp(watermark, dt.timezone.utc).date()
                          - dt.timedelta(days=5)).isoformat()
        rows = fetch_eodhd(ticker + ".FOREX", start_date=start_date)
        if not rows:
            raise ValueError(f"No daily Forex history for {code}")
        return rows

    step = FX_INTRADAY_STEPS[interval]
    try:
        rows = fetch_yahoo(ticker + "=X", interval, start_ts=start_ts, adjust_dividends=False)
        aligned = [row for row in rows if row[0] % step == 0]
        if aligned:
            return aligned
    except Exception as exc:
        log.warning("Yahoo %s %s history: %s", code, interval, exc)
    return [row for row in fetch_twelvedata(code, interval, start_ts=start_ts) if row[0] % step == 0]


def download(item, interval, watermark):
    code, market, source = item["code"], item["market"], item.get("source") or ""
    if market == "fx":
        return _download_fx(code, interval, watermark)
    if source == "Twelve Data":
        try:
            return fetch_twelvedata(code, interval, start_ts=watermark)
        except Exception as exc:
            if code != "XAU/USD":
                raise
            log.warning("Twelve Data spot gold history: %s; falling back to Sina", exc)
            return fetch_sina_global_spot("XAU", interval)
    if source == "Sina Spot":
        return fetch_sina_global_spot(code, interval)
    if source == "EODHD":
        start_d = (
            (dt.datetime.fromtimestamp(watermark, dt.timezone.utc).date() - dt.timedelta(days=5)).isoformat()
            if watermark else "2000-01-01"
        )
        return fetch_eodhd(code, start_date=start_d)
    if source == "FRED":
        return fetch_fred(code, start_date="2000-01-01")
    if source == "BaoStock":
        return _download_baostock(code, interval, watermark)
    if market == "crypto":
        if crypto_us.enabled():
            return crypto_us.klines(code, interval, watermark, 1000, market="crypto")
        return fetch_binance(code, interval, limit=1000, start_ms=watermark * 1000 if watermark else None)
    if market == "crypto_perp":
        if crypto_us.enabled():
            return crypto_us.klines(code, interval, watermark, 1000, market="crypto_perp")
        return binance_perp(code, interval, watermark, limit=1000)
    if market in {"twse", "tpex"}:
        ticker = f"{code}.TW" if market == "twse" else f"{code}.TWO"
        start_ts = (watermark - 5 * 86400) if watermark else (HISTORY_START_TS if interval == "1d" else None)
        try:
            rows = fetch_yahoo(ticker, interval, start_ts=start_ts, adjust_dividends=True)
            if rows or interval != "1d":
                return rows
        except Exception as exc:
            if interval != "1d":
                raise
            log.warning("yahoo %s %s failed, falling back to exchange: %s", ticker, interval, exc)
        return taiwan_bars(code, market, watermark)
    if market in {"commodity", "index"}:
        start_ts = (watermark - 5 * 86400) if watermark else (HISTORY_START_TS if interval == "1d" else None)
        return fetch_yahoo(code, interval, start_ts=start_ts, adjust_dividends=False,
                           require_positive=market != "commodity")
    if market in {"us", "eu", "hk", "jp", "asia", "americas", "yf"}:
        start_ts = (watermark - 5 * 86400) if watermark else (HISTORY_START_TS if interval == "1d" else None)
        return fetch_yahoo(code, interval, start_ts=start_ts, adjust_dividends=(interval == "1d"))
    if market == "cn_futures":
        return fetch_sina_futures(code, interval)
    if market == "yield":
        start_ts = (watermark - 5 * 86400) if watermark else (HISTORY_START_TS if interval == "1d" else None)
        return fetch_yahoo(code, interval, start_ts=start_ts, adjust_dividends=False, require_positive=False)

    return _download_baostock(code, interval, watermark)


def _backfill_crypto(item, base_interval, target_bars):
    symbol, code, market = item["symbol"], item["code"], item["market"]
    key = (symbol, base_interval)
    if crypto_us.enabled():
        if not crypto_us.supports(code, market):
            return True
        BACKFILL_FLOOR.add(key)
        return False
    if key in BACKFILL_FLOOR:
        return False
    count_now = db.count_bars(symbol, base_interval)
    if count_now >= target_bars and not (base_interval == "1d" and symbol in EARLY_CRYPTO_DAILY):
        return False
    stale = False
    for _ in range(6):
        earliest = db.first_ts(symbol, base_interval)
        if earliest is None:
            break
        try:
            with PROVIDER_SLOTS:
                end_ms = earliest * 1000 - 1
                if market == "crypto":
                    rows = fetch_binance(code, base_interval, limit=1000, end_ms=end_ms)
                else:
                    rows = binance_perp(code, base_interval, None, end_ms=end_ms, limit=1000)
            if not rows:
                BACKFILL_FLOOR.add(key)
                break
            db.upsert_bars(symbol, base_interval, rows)
            new_earliest = db.first_ts(symbol, base_interval)
            if len(rows) < 1000 or new_earliest is None or new_earliest >= earliest:
                BACKFILL_FLOOR.add(key)
                break
            count_now = db.count_bars(symbol, base_interval)
            if count_now >= target_bars and not (base_interval == "1d" and symbol in EARLY_CRYPTO_DAILY):
                break
        except Exception as exc:
            stale = True
            log.warning("backfill %s %s: %s", symbol, base_interval, exc)
            break
    return stale


def _splice_early_crypto(item, base_interval):
    symbol = item["symbol"]
    key = (symbol, base_interval)
    if key in EARLY_SPLICED or base_interval != "1d" or symbol not in EARLY_CRYPTO_DAILY:
        return False
    source, pair, early_start = EARLY_CRYPTO_DAILY[symbol]
    earliest = db.first_ts(symbol, base_interval)
    if earliest is None:
        return False
    if earliest <= early_start + 7 * 86400:
        EARLY_SPLICED.add(key)
        return False
    try:
        with PROVIDER_SLOTS:
            if source == "bitstamp":
                rows = fetch_bitstamp_daily(pair, early_start, earliest)
            else:
                rows = fetch_bitfinex_daily(pair, early_start, earliest)
        if rows:
            db.upsert_bars(symbol, base_interval, rows)
        EARLY_SPLICED.add(key)
        return False
    except Exception as exc:
        log.warning("early splice %s (%s): %s", symbol, source, exc)
        return True


def _backfill_cn_history(item, base_interval):
    symbol, code, market = item["symbol"], item["code"], item["market"]
    key = (symbol, base_interval)
    if market != "cn" or base_interval not in ("1d", "1w") or key in BACKFILL_FLOOR:
        return False
    earliest = db.first_ts(symbol, base_interval)
    if earliest is None:
        return False
    if earliest <= CN_FLOOR_CHECK_TS:
        BACKFILL_FLOOR.add(key)
        return False
    end_date = dt.datetime.fromtimestamp(earliest, SHANGHAI).date() - dt.timedelta(days=1)
    if end_date < HISTORY_START_DATE:
        BACKFILL_FLOOR.add(key)
        return False
    try:
        with PROVIDER_SLOTS, BAO_LOCK, BaostockSession() as session:
            rows = session.fetch(code, base_interval, HISTORY_START_DATE, end_date)
        if rows:
            db.upsert_bars(symbol, base_interval, rows)
        BACKFILL_FLOOR.add(key)
        return False
    except Exception as exc:
        log.warning("cn backfill %s %s: %s", symbol, base_interval, exc)
        return True


def _can_fast_path(item, base_interval, base_limit):
    symbol, market = item["symbol"], item["market"]
    if market == "fx" or symbol not in FIXED or base_interval not in (item.get("intervals") or []):
        return False
    last = db.last_ts(symbol, base_interval)
    fresh_for = interval_seconds(base_interval) + _effective_refresh_seconds(item, base_interval)
    if last is None or time.time() > last + fresh_for:
        return False
    key = (symbol, base_interval)
    count_now = db.count_bars(symbol, base_interval)
    if market in {"crypto", "crypto_perp"}:
        if key not in BACKFILL_FLOOR:
            return False
        if base_interval == "1d" and symbol in EARLY_CRYPTO_DAILY and key not in EARLY_SPLICED:
            return False
        return count_now >= min(base_limit, 10000) or key in BACKFILL_FLOOR
    if market == "cn" and base_interval in ("1d", "1w"):
        if key not in BACKFILL_FLOOR:
            first = db.first_ts(symbol, base_interval)
            if first is None or first > CN_FLOOR_CHECK_TS:
                return False
            BACKFILL_FLOOR.add(key)
        return count_now >= min(base_limit, 1000)
    return count_now >= min(base_limit, 1000)


def _load_base_bars(item, base_interval, base_limit):
    symbol, market = item["symbol"], item["market"]
    if _can_fast_path(item, base_interval, base_limit):
        return db.get_bars(symbol, base_interval, base_limit), False

    key = (symbol, base_interval)
    with LOCKS[hash(key) % len(LOCKS)]:
        now = time.monotonic()
        last_run, stale = ATTEMPTS.get(key, (float("-inf"), False))
        wait = _effective_refresh_seconds(item, base_interval)
        if stale and item.get("source") not in QUOTA_REFRESH_SECONDS and market != "fx":
            wait = max(wait, 90)

        if now - last_run >= wait:
            stale = False
            try:
                with PROVIDER_SLOTS:
                    if (market in {"crypto", "crypto_perp"} and crypto_us.enabled()
                            and not crypto_us.supports(item["code"], market)):
                        stale = True
                    else:
                        watermark = db.last_ts(symbol, base_interval)
                        rows = download(item, base_interval, watermark)
                if not stale:
                    if watermark is None and not rows:
                        raise ValueError("no history returned")
                    db.upsert_bars(symbol, base_interval, rows)
            except Exception as exc:
                stale = True
                log.warning("history %s %s: %s", symbol, base_interval, exc)
            ATTEMPTS[key] = (time.monotonic(), stale)

        if market in {"crypto", "crypto_perp"}:
            target = min(base_limit, 10000)
            if (db.count_bars(symbol, base_interval) < target or (base_interval == "1d" and symbol in EARLY_CRYPTO_DAILY)) and key not in BACKFILL_FLOOR:
                bf_stale = _backfill_crypto(item, base_interval, target)
                stale = stale or bf_stale
            if key in BACKFILL_FLOOR and base_interval == "1d" and symbol in EARLY_CRYPTO_DAILY:
                sp_stale = _splice_early_crypto(item, base_interval)
                stale = stale or sp_stale
        elif market == "cn" and base_interval in ("1d", "1w"):
            cn_stale = _backfill_cn_history(item, base_interval)
            stale = stale or cn_stale

        return db.get_bars(symbol, base_interval, base_limit), stale


def load_bars(item, interval, limit):
    if item.get("market") == "formula" or str(item.get("symbol", "")).startswith("FORMULA:"):
        from . import formulas

        return formulas.load_formula_bars(item["symbol"], interval, limit)
    plan = resolve_plan(item, interval)
    base_interval = plan["base"]
    base_limit = (
        min(10000, max(limit, limit * plan["factor"] + plan["factor"] * 2))
        if plan["resample"]
        else limit
    )
    base_bars, stale = _load_base_bars(item, base_interval, base_limit)
    if item["market"] == "fx" and base_interval in FX_INTRADAY_STEPS:
        step_ms = FX_INTRADAY_STEPS[base_interval] * 1000
        base_bars = [bar for bar in base_bars if bar["timestamp"] % step_ms == 0]
    if plan["resample"]:
        resample_mkt = "cn" if item.get("source") == "BaoStock" else item["market"]
        bars = resample_bars(base_bars, plan["count"], plan["unit"], resample_mkt)[-limit:]
    else:
        bars = base_bars[-limit:]
    return bars, stale
