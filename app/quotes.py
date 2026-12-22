"""Small, thread-safe quote cache; A-share quotes never start BaoStock sessions."""
from __future__ import annotations

import datetime as dt
import math
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

import requests

from . import db
from . import crypto_us
from .providers import CN_TZ, SINA_HEADERS, YAHOO_HEADERS, YAHOO_HOSTS, fetch_twelvedata_quote, fetch_sina_global_spot_quotes
from .universe import SPOT, FUTURES, YAHOO_MARKETS, resolve_instrument

_LOCK = threading.Lock()
_CACHE = {}
_BINANCE_CACHE = {}
_POOL = ThreadPoolExecutor(max_workers=6, thread_name_prefix="quotes")
CFFEX_CODES = {"IF0", "IH0", "IC0", "IM0", "T0", "TF0", "TS0", "TL0"}


def number(value):
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def snapshot(symbol, *, price=None, prev=None, high=None, low=None, opening=None,
             updated=None, source=None, stale=False):
    price, prev = number(price), number(prev)
    change = price - prev if price is not None and prev is not None else None
    return {"symbol": symbol, "price": price, "prevClose": prev, "change": change,
            "changePct": change / prev * 100 if change is not None and prev else None,
            "high": number(high), "low": number(low), "open": number(opening),
            "updatedAt": updated, "source": source, "stale": stale}


def stored(item):
    bars = db.get_bars(item["symbol"], "1d", 2)
    last = bars[-1] if bars else {}
    return snapshot(item["symbol"], price=last.get("close"),
                    prev=bars[-2]["close"] if len(bars) > 1 else None,
                    high=last.get("high"), low=last.get("low"), opening=last.get("open"),
                    updated=last.get("timestamp"), source="SQLite", stale=True)


def yahoo(item):
    market, ticker = item["market"], item["code"]
    if market == "fx":
        ticker = ticker.replace("/", "") + "=X"
    elif market in {"twse", "tpex"}:
        ticker += ".TW" if market == "twse" else ".TWO"
    try:
        response = requests.get(YAHOO_HOSTS[0] + "/v8/finance/chart/" + quote(ticker, safe=""),
                                params={"interval": "1d", "range": "5d"},
                                headers=YAHOO_HEADERS, timeout=(3, 6))
        response.raise_for_status()
        result = response.json()["chart"]["result"][0]
        meta = result.get("meta") or {}
        spot = number(meta.get("regularMarketPrice"))
        if market == "fx" and spot is None:
            raise ValueError("empty Forex spot quote")
        indicators = result.get("indicators", {}).get("quote") or [{}]
        values = indicators[0]
        times = result.get("timestamp") or []
        closes = values.get("close") or []
        valid = [i for i in range(min(len(times), len(closes))) if number(closes[i]) is not None]
        if not valid:
            if market != "fx":
                raise ValueError("empty daily quote")
            return snapshot(
                item["symbol"], price=spot, prev=meta.get("chartPreviousClose"),
                updated=int(meta.get("regularMarketTime") or time.time()) * 1000,
                source="Yahoo Finance",
            )
        last = valid[-1]
        def field(name):
            rows = values.get(name) or []
            return rows[last] if last < len(rows) else None
        price = spot
        if price is None:
            price = number(closes[last])
        prev = number(meta.get("previousClose"))
        if prev is None and len(valid) > 1:
            prev = number(closes[valid[-2]])
        if prev is None:
            prev = number(meta.get("chartPreviousClose"))
        updated = meta.get("regularMarketTime") or times[last]
        return snapshot(item["symbol"], price=price, prev=prev, high=field("high"),
                        low=field("low"), opening=field("open"), updated=int(updated) * 1000,
                        source="Yahoo Finance")
    except Exception:
        return twelvedata(item) if market == "fx" else stored(item)


def _sina_fields(tags):
    parsed = {}
    try:
        resp = requests.get(
            "https://hq.sinajs.cn/list=" + ",".join(tags),
            headers=SINA_HEADERS,
            timeout=(3, 6),
        )
        resp.raise_for_status()
        resp.encoding = "gbk"
        for line in resp.text.splitlines():
            m = re.match(r'^var hq_str_([^=]+)="([^"]*)";?', line.strip())
            if m:
                parsed[m.group(1)] = m.group(2).split(",")
    except Exception:
        parsed = {}
    return parsed


def sina_cn_stocks(items):
    tags = {item["code"].replace(".", ""): item for item in items
            if re.fullmatch(r"(?:sh|sz)\.\d{6}", item["code"])}
    parsed = _sina_fields(tags) if tags else {}
    now_ms = int(time.time() * 1000)
    out = {}
    for tag, item in tags.items():
        symbol = item["symbol"]
        fields = parsed.get(tag, [])
        if len(fields) < 6:
            out[symbol] = stored(item)
            continue
        opening, prev, price, high, low = map(number, fields[1:6])
        if prev is not None and prev <= 0:
            prev = None
        if price is None or price <= 0:
            price = prev
        if price is None:
            out[symbol] = stored(item)
            continue
        updated = now_ms
        if len(fields) >= 32:
            try:
                stamp = dt.datetime.fromisoformat(f"{fields[30]}T{fields[31]}").replace(tzinfo=CN_TZ)
                updated = int(stamp.timestamp() * 1000)
            except ValueError:
                pass
        out[symbol] = snapshot(symbol, price=price, prev=prev, high=high, low=low,
                               opening=opening, updated=updated, source="Sina Finance")
    return out


def sina_futures(items):
    if not items:
        return {}
    key_map = {}
    for item in items:
        c = item["code"]
        tag = f"CFF_RE_{c}" if c in CFFEX_CODES else f"nf_{c}"
        key_map[tag] = item

    parsed = _sina_fields(key_map)

    now_ms = int(time.time() * 1000)
    out = {}
    for tag, item in key_map.items():
        f = parsed.get(tag)
        if not f:
            out[item["symbol"]] = stored(item)
            continue
        if tag.startswith("CFF_RE_") and len(f) >= 15:
            price = number(f[3])
            prev = number(f[13]) or number(f[14])
            opening, high, low = f[0], f[1], f[2]
        elif len(f) >= 11:
            price = number(f[8]) or number(f[6]) or number(f[7])
            prev = number(f[10]) or number(f[5])
            opening, high, low = f[2], f[3], f[4]
        else:
            out[item["symbol"]] = stored(item)
            continue
        if price is None or price <= 0:
            out[item["symbol"]] = stored(item)
            continue
        out[item["symbol"]] = snapshot(
            item["symbol"],
            price=price,
            prev=prev,
            high=high,
            low=low,
            opening=opening,
            updated=now_ms,
            source="Sina Futures",
        )
    return out


def binance(items, market):
    now = time.monotonic()
    stamp, rows = _BINANCE_CACHE.get(market, (float("-inf"), None))
    if now - stamp >= 15:
        try:
            url = FUTURES + "/fapi/v1/ticker/24hr" if market == "crypto_perp" else SPOT + "/api/v3/ticker/24hr"
            response = requests.get(url, timeout=(3, 6))
            response.raise_for_status()
            rows = {row["symbol"]: row for row in response.json()}
        except Exception:
            rows = None
        _BINANCE_CACHE[market] = (time.monotonic(), rows)
    out = {}
    for item in items:
        row = (rows or {}).get(item["code"])
        if row is None:
            out[item["symbol"]] = stored(item)
            continue
        price = number(row.get("lastPrice"))
        change = number(row.get("priceChange"))
        # Futures ticker omits prevClosePrice; use its 24h opening reference.
        prev = number(row.get("prevClosePrice"))
        if prev is None:
            prev = price - change if price is not None and change is not None else number(row.get("openPrice"))
        out[item["symbol"]] = snapshot(item["symbol"], price=price, prev=prev,
            high=row.get("highPrice"), low=row.get("lowPrice"), opening=row.get("openPrice"),
            updated=row.get("closeTime"), source="Binance")
        out[item["symbol"]]["change"] = number(row.get("priceChange"))
        out[item["symbol"]]["changePct"] = number(row.get("priceChangePercent"))
    return out


def sina_global_spot(items):
    if not items:
        return {}
    try:
        values = fetch_sina_global_spot_quotes(list(dict.fromkeys(item["code"] for item in items)))
    except Exception:
        values = {}
    return {item["symbol"]: (snapshot(item["symbol"], **values[item["code"]], source="Sina Spot")
                            if item["code"] in values else stored(item)) for item in items}


def twelvedata(item):
    try:
        q = fetch_twelvedata_quote(item["code"])
        price = number(q.get("close")) or number(q.get("price"))
        prev = number(q.get("previous_close"))
        if price is None:
            raise ValueError("empty twelvedata price")
        ts = q.get("timestamp")
        updated = int(ts) * 1000 if ts else int(time.time() * 1000)
        return snapshot(
            item["symbol"],
            price=price,
            prev=prev,
            high=q.get("high"),
            low=q.get("low"),
            opening=q.get("open"),
            updated=updated,
            source="Twelve Data",
        )
    except Exception:
        if item["code"] == "XAU/USD":
            return sina_global_spot([{**item, "code": "XAU"}])[item["symbol"]]
        return stored(item)


def get_quotes(symbols):
    symbols = list(dict.fromkeys(symbols))
    formula_symbols = [s for s in symbols if isinstance(s, str) and s.startswith("FORMULA:")]
    regular = [s for s in symbols if s not in formula_symbols]
    out = _get_regular_quotes(regular) if regular else {}
    if formula_symbols:
        from . import formulas

        for symbol in formula_symbols:
            q = formulas.get_formula_quote(symbol)
            if q is None:
                out[symbol] = snapshot(symbol, source=formulas.SOURCE, stale=True)
            else:
                out[symbol] = snapshot(symbol, price=q["price"], prev=q["prevClose"], high=q["high"],
                                       low=q["low"], opening=q["open"], updated=q["ts"], source=q["source"])
    return out


def _get_regular_quotes(symbols):
    items = [item for s in dict.fromkeys(symbols) if (item := resolve_instrument(s)) is not None]
    with _LOCK:
        now = time.monotonic()
        pending = []
        out = {}
        for item in items:
            market = item["market"]
            source = item.get("source") or ""
            ttl = (
                15 if market in {"crypto", "crypto_perp", "cn_futures"}
                else 20 if market == "cn" or source == "Sina Spot"
                else 45 if market == "fx"
                else 60 if source == "Twelve Data"
                else 300 if source in {"FRED", "EODHD"}
                else 45 if market in YAHOO_MARKETS
                else 120
            )
            stamp, value = _CACHE.get(item["symbol"], (float("-inf"), None))
            if now - stamp < ttl:
                out[item["symbol"]] = dict(value)
            else:
                pending.append(item)
        fresh = {}
        for market in ("crypto", "crypto_perp"):
            batch = [item for item in pending if item["market"] == market]
            if batch:
                source = crypto_us.quotes if crypto_us.enabled() else binance
                fresh.update(source(batch, market))
        cn_batch = [item for item in pending if item["market"] == "cn"]
        if cn_batch:
            fresh.update(sina_cn_stocks(cn_batch))
        cn_fut_batch = [item for item in pending if item["market"] == "cn_futures"]
        if cn_fut_batch:
            fresh.update(sina_futures(cn_fut_batch))
        spot_batch = [item for item in pending if item.get("source") == "Sina Spot"]
        if spot_batch:
            fresh.update(sina_global_spot(spot_batch))
        td_jobs = [
            (item, _POOL.submit(twelvedata, item))
            for item in pending
            if item["market"] != "fx" and item.get("source") == "Twelve Data"
        ]
        yh_jobs = [
            (item, _POOL.submit(yahoo, item))
            for item in pending
            if item["market"] == "fx"
            or (item["market"] in YAHOO_MARKETS and item.get("source") == "Yahoo Finance")
        ]
        for item, job in td_jobs + yh_jobs:
            fresh[item["symbol"]] = job.result()
        for item in pending:
            if item["symbol"] not in fresh:
                fresh[item["symbol"]] = stored(item)
        for symbol, value in fresh.items():
            _CACHE[symbol] = (time.monotonic(), value)
            out[symbol] = dict(value)
        return out
