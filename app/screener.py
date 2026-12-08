"""Live TradingView equity snapshots and local indicator screening."""
from __future__ import annotations

import logging
import math
import threading
import time
from copy import deepcopy

import requests

from . import universe, zh_names

log = logging.getLogger(__name__)
ENDPOINTS = {
    "cn": "https://scanner.tradingview.com/china/scan",
    "us": "https://scanner.tradingview.com/america/scan",
}
COLUMNS = [
    "name", "description", "close", "change", "Perf.W", "Perf.1M", "volume",
    "Value.Traded", "market_cap_basic", "relative_volume_10d_calc", "RSI",
    "MACD.macd", "MACD.signal", "EMA20", "EMA50", "EMA200", "High.1M",
    "Low.1M", "sector", "exchange",
    "price_earnings_ttm", "price_book_fq", "return_on_equity",
    "total_revenue_yoy_growth_ttm", "earnings_per_share_diluted_yoy_growth_ttm",
    "net_margin", "gross_margin", "dividends_yield_current", "debt_to_equity",
]
SECTOR_LABELS = {
    "Electronic Technology": "科技电子",
    "Technology Services": "软件服务",
    "Finance": "金融",
    "Health Technology": "医疗科技",
    "Health Services": "医疗服务",
    "Producer Manufacturing": "工业制造",
    "Industrial Services": "工业服务",
    "Energy Minerals": "能源矿产",
    "Non-Energy Minerals": "有色材料",
    "Process Industries": "基础材料",
    "Retail Trade": "消费零售",
    "Consumer Non-Durables": "必需消费",
    "Consumer Durables": "可选消费",
    "Consumer Services": "消费服务",
    "Utilities": "公用事业",
    "Communications": "通信服务",
    "Transportation": "交通运输",
    "Distribution Services": "流通服务",
    "Commercial Services": "商业服务",
    "Miscellaneous": "综合",
}
NUMERIC_COLUMNS = {
    "close": "close", "change": "change", "perfW": "Perf.W", "perf1M": "Perf.1M",
    "volume": "volume", "turnover": "Value.Traded", "marketCap": "market_cap_basic",
    "rvol": "relative_volume_10d_calc", "rsi": "RSI", "macd": "MACD.macd",
    "macdSignal": "MACD.signal", "ema20": "EMA20", "ema50": "EMA50",
    "ema200": "EMA200", "high1m": "High.1M", "low1m": "Low.1M",
    "pe": "price_earnings_ttm", "pb": "price_book_fq", "roe": "return_on_equity",
    "revGrowth": "total_revenue_yoy_growth_ttm",
    "epsGrowth": "earnings_per_share_diluted_yoy_growth_ttm",
    "netMargin": "net_margin", "grossMargin": "gross_margin",
    "divYield": "dividends_yield_current", "debtToEquity": "debt_to_equity",
}
_FIN_ROUNDS: dict[str, int] = {
    "pe": 1, "pb": 2, "roe": 1, "revGrowth": 1, "epsGrowth": 1,
    "netMargin": 1, "grossMargin": 1, "divYield": 2, "debtToEquity": 2,
}
PRESETS = {
    "turnover": ("turnover", "desc"),
    "gainers": ("change", "desc"),
    "losers": ("change", "asc"),
    "vol_surge": ("rvol", "desc"),
    "breakout20": ("change", "desc"),
    "rsi_oversold": ("rsi", "asc"),
    "rsi_overbought": ("rsi", "desc"),
    "bull_trend": ("change", "desc"),
    "macd_bull": ("change", "desc"),
    "all": ("turnover", "desc"),
    "low_pe": ("pe", "asc"),
    "high_roe": ("roe", "desc"),
    "high_growth": ("epsGrowth", "desc"),
    "high_div": ("divYield", "desc"),
    "quality_value": ("roe", "desc"),
}
_CACHE_TTL = 90
_CACHE: dict[str, dict] = {}
_LOCKS = {market: threading.Lock() for market in ENDPOINTS}


class ScreenerUnavailable(RuntimeError):
    """The upstream snapshot failed and no cached snapshot exists."""


def _number(value) -> float | None:
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def _normalize(raw: dict, market: str) -> dict | None:
    exchange, sep, tv_code = (raw.get("s") or "").partition(":")
    if not sep or not tv_code:
        return None
    if market == "cn":
        prefix = {"SSE": "sh", "SZSE": "sz", "BSE": "bj"}.get(exchange)
        if prefix is None:
            return None
        symbol = f"{prefix}.{tv_code}"
        code = symbol
    else:
        if exchange not in {"NASDAQ", "NYSE", "AMEX"}:
            return None
        code = tv_code.replace(".", "-")
        symbol = "US:" + code
    data = dict(zip(COLUMNS, raw.get("d") or []))
    values = {key: _number(data.get(column)) for key, column in NUMERIC_COLUMNS.items()}
    # Round financial metrics sensibly
    for fin_key, ndigits in _FIN_ROUNDS.items():
        v = values.get(fin_key)
        values[fin_key] = round(v, ndigits) if v is not None else None
    close = values["close"]
    if close is None or close <= 0:
        return None
    sector = data.get("sector") or ""
    name = data.get("description") or data.get("name") or tv_code
    item: dict = {
        "symbol": symbol, "code": code, "name": name, "label": f"{tv_code} \u00b7 {name}",
        "market": market, "exchange": exchange,
        "tvSymbol": exchange + ":" + tv_code,
        "source": "Sina Finance" if market == "cn" else "Yahoo Finance",
        "intervals": list(universe.intervals_for(market) if market == "cn"
                          else universe.YAHOO_INTERVALS),
        "sector": sector, "sectorCn": SECTOR_LABELS.get(sector, sector),
        **values,
    }
    high1m = item["high1m"]
    rvol = item["rvol"]
    rsi = item["rsi"]
    ema20, ema50, ema200 = item["ema20"], item["ema50"], item["ema200"]
    macd, macd_signal = item["macd"], item["macdSignal"]
    pe = item["pe"]
    roe = item["roe"]
    rev_growth = item["revGrowth"]
    eps_growth = item["epsGrowth"]
    div_yield = item["divYield"]
    item["isBreakout20"] = (high1m is not None and high1m > 0
                            and close >= high1m * 0.995 and (item["change"] or 0) > 0)
    item["isVolSurge"] = rvol is not None and rvol >= 2.0
    item["maTrend"] = ""
    if all(v is not None for v in (ema20, ema50, ema200)):
        if close > ema20 > ema50 > ema200:
            item["maTrend"] = "bull"
        elif close < ema20 < ema50 < ema200:
            item["maTrend"] = "bear"
    item["macdBull"] = (macd is not None and macd_signal is not None
                        and macd > macd_signal and macd > 0)
    # Signals: non-duplicate technical & financial badges only.
    # maTrend and macdBull have dedicated table columns and are excluded here.
    signals: list[str] = []
    if item["isBreakout20"]:
        signals.append("20\u65e5\u7a81\u7834")
    if item["isVolSurge"]:
        signals.append(f"\u653e\u91cf {rvol:.1f}x")
    if rsi is not None and rsi < 30:
        signals.append("\u8d85\u5356")
    if rsi is not None and rsi > 70:
        signals.append("\u8d85\u4e70")
    if pe is not None and 0 < pe <= 20:
        signals.append("\u4f4e\u4f30\u503c")
    if roe is not None and roe >= 15:
        signals.append("\u9ad8ROE")
    if (rev_growth is not None and rev_growth >= 20
            and eps_growth is not None and eps_growth >= 20):
        signals.append("\u9ad8\u6210\u957f")
    if div_yield is not None and div_yield >= 3.0:
        signals.append("\u9ad8\u80a1\u606f")
    item["signals"] = signals
    if market == "us":
        item = zh_names.enrich_item(item)
    return item


def _summarize(items: list[dict]) -> tuple[dict, list[dict]]:
    summary: dict = {
        "totalCount": len(items),
        "upCount": 0, "downCount": 0, "flatCount": 0,
        "totalTurnover": 0,
        "breakoutCount": 0, "volSurgeCount": 0,
        "oversoldCount": 0, "overboughtCount": 0,
        "bullTrendCount": 0, "macdBullCount": 0,
        "lowPeCount": 0, "highRoeCount": 0, "highGrowthCount": 0, "highDivCount": 0,
    }
    groups: dict[str, dict] = {}
    for item in items:
        change = item["change"] or 0
        rsi = item["rsi"]
        pe = item["pe"]
        roe = item["roe"]
        rev_growth = item["revGrowth"]
        eps_growth = item["epsGrowth"]
        div_yield = item["divYield"]
        if change > 0:
            summary["upCount"] += 1
        elif change < 0:
            summary["downCount"] += 1
        else:
            summary["flatCount"] += 1
        summary["totalTurnover"] += item["turnover"] or 0
        summary["breakoutCount"] += item["isBreakout20"]
        summary["volSurgeCount"] += item["isVolSurge"]
        summary["oversoldCount"] += rsi is not None and rsi < 30
        summary["overboughtCount"] += rsi is not None and rsi > 70
        summary["bullTrendCount"] += item["maTrend"] == "bull"
        summary["macdBullCount"] += item["macdBull"]
        summary["lowPeCount"] += pe is not None and 0 < pe <= 20
        summary["highRoeCount"] += roe is not None and roe >= 15
        summary["highGrowthCount"] += (
            rev_growth is not None and rev_growth >= 20
            and eps_growth is not None and eps_growth >= 20
        )
        summary["highDivCount"] += div_yield is not None and div_yield >= 3.0
        group = groups.setdefault(item["sector"], {
            "id": item["sector"], "label": item["sectorCn"], "count": 0, "changeSum": 0.0,
        })
        group["count"] += 1
        group["changeSum"] += change
    sectors = [
        {
            "id": g["id"], "label": g["label"], "count": g["count"],
            "avgChange": round(g["changeSum"] / g["count"], 2),
        }
        for g in groups.values()
    ]
    sectors.sort(key=lambda g: g["avgChange"], reverse=True)
    return summary, sectors


def _build_filter(market: str) -> list[dict]:
    base = [
        {"left": "type", "operation": "equal", "right": "stock"},
        {"left": "close", "operation": "greater", "right": 0},
    ]
    if market == "us":
        return [
            {"left": "type", "operation": "equal", "right": "stock"},
            {"left": "exchange", "operation": "in_range", "right": ["NASDAQ", "NYSE", "AMEX"]},
            {"left": "close", "operation": "greater", "right": 0},
        ]
    return base


def _snapshot(market: str, force_refresh: bool) -> dict:
    with _LOCKS[market]:
        cached = _CACHE.get(market)
        if cached is not None and not force_refresh and time.monotonic() < cached["expiresAt"]:
            return cached
        try:
            response = requests.post(
                ENDPOINTS[market],
                json={
                    "filter": _build_filter(market),
                    "options": {"lang": "zh"},
                    "symbols": {"query": {"types": []}, "tickers": []},
                    "columns": COLUMNS,
                    "sort": {"sortBy": "Value.Traded", "sortOrder": "desc"},
                    "range": [0, 6000],
                },
                headers={"User-Agent": "Mozilla/5.0", "Referer": "https://www.tradingview.com/"},
                timeout=(5, 30),
            )
            response.raise_for_status()
            payload = response.json()
            if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
                raise ValueError("Invalid TradingView scanner response")
            items: list[dict] = []
            for raw in payload["data"]:
                item = _normalize(raw, market)
                if item is not None:
                    items.append(item)
            summary, sectors = _summarize(items)
        except (requests.RequestException, ValueError) as exc:
            log.warning("%s screener snapshot failed: %s", market, exc)
            if cached is not None:
                return cached
            raise ScreenerUnavailable("\u9009\u80a1\u884c\u60c5\u6e90\u6682\u4e0d\u53ef\u7528\uff0c\u7a0d\u540e\u91cd\u8bd5") from exc
        tv_index = {item["symbol"]: item["tvSymbol"] for item in items}
        snapshot = {
            "items": items,
            "summary": summary,
            "sectors": sectors,
            "tvSymbolIndex": tv_index,
            "updatedAt": int(time.time() * 1000),
            "expiresAt": time.monotonic() + _CACHE_TTL,
        }
        _CACHE[market] = snapshot
        return snapshot


def start_screener_worker() -> None:
    """Pre-warm and periodically refresh screener caches in background daemon threads."""
    def _refresh_loop(market: str) -> None:
        while True:
            try:
                _snapshot(market, force_refresh=False)
            except ScreenerUnavailable as exc:
                log.warning("Screener cache refresh failed for %s: %s", market, exc)
            time.sleep(80)

    for market in ENDPOINTS:
        t = threading.Thread(
            target=_refresh_loop, args=(market,),
            daemon=True, name=f"screener-{market}",
        )
        t.start()


def get_cached_tv_symbol(local_symbol: str) -> str | None:
    """Map a local symbol (e.g. US:NVDA or sh.600519) to its TV EXCH:TICKER string."""
    for market in list(ENDPOINTS):
        cached = _CACHE.get(market)
        if cached is None:
            continue
        tv = cached.get("tvSymbolIndex", {}).get(local_symbol)
        if tv is not None:
            return tv
    return None


def _matches_preset(item: dict, preset: str) -> bool:
    if preset == "gainers":
        return (item["change"] or 0) > 0
    if preset == "losers":
        return (item["change"] or 0) < 0
    if preset == "vol_surge":
        return item["isVolSurge"]
    if preset == "breakout20":
        return item["isBreakout20"]
    if preset == "rsi_oversold":
        return item["rsi"] is not None and item["rsi"] < 30
    if preset == "rsi_overbought":
        return item["rsi"] is not None and item["rsi"] > 70
    if preset == "bull_trend":
        return item["maTrend"] == "bull"
    if preset == "macd_bull":
        return item["macdBull"]
    if preset == "low_pe":
        return item["pe"] is not None and 0 < item["pe"] <= 20
    if preset == "high_roe":
        return item["roe"] is not None and item["roe"] >= 15
    if preset == "high_growth":
        return (item["revGrowth"] is not None and item["revGrowth"] >= 20
                and item["epsGrowth"] is not None and item["epsGrowth"] >= 20)
    if preset == "high_div":
        return item["divYield"] is not None and item["divYield"] >= 3.0
    if preset == "quality_value":
        return (item["pe"] is not None and 0 < item["pe"] <= 25
                and item["roe"] is not None and item["roe"] >= 15)
    return True  # "turnover", "all"


def query_screener(
    market: str = "cn",
    preset: str = "turnover",
    sector: str = "",
    q: str = "",
    rsi_min: float | None = None,
    rsi_max: float | None = None,
    rvol_min: float | None = None,
    chg_min: float | None = None,
    chg_max: float | None = None,
    min_mcap: float | None = None,
    min_turnover: float | None = None,
    ma_trend: str = "",
    macd_filter: str = "",
    breakout20: bool = False,
    sort_by: str = "",
    sort_dir: str = "desc",
    limit: int = 150,
    force_refresh: bool = False,
    pe_min: float | None = None,
    pe_max: float | None = None,
    pb_max: float | None = None,
    roe_min: float | None = None,
    rev_growth_min: float | None = None,
    eps_growth_min: float | None = None,
    net_margin_min: float | None = None,
    div_yield_min: float | None = None,
) -> dict:
    if market not in ENDPOINTS:
        raise ValueError("market must be cn or us")
    if preset not in PRESETS:
        preset = "turnover"
    limit = max(1, min(300, limit))
    snapshot = _snapshot(market, force_refresh)
    query = q.strip().casefold()
    lower_bounds = {
        "rsi": rsi_min, "rvol": rvol_min, "change": chg_min,
        "marketCap": min_mcap, "turnover": min_turnover,
    }
    upper_bounds = {"rsi": rsi_max, "change": chg_max}
    pe_filter_active = pe_min is not None or pe_max is not None
    matched: list[dict] = []
    for item in snapshot["items"]:
        if not _matches_preset(item, preset):
            continue
        if sector and sector not in (item["sector"], item["sectorCn"]):
            continue
        if query and not any(query in str(item[k]).casefold()
                             for k in ("symbol", "code", "name", "sectorCn")):
            continue
        if any(bound is not None and (item[k] is None or item[k] < bound)
               for k, bound in lower_bounds.items()):
            continue
        if any(bound is not None and (item[k] is None or item[k] > bound)
               for k, bound in upper_bounds.items()):
            continue
        if ma_trend in {"bull", "bear"} and item["maTrend"] != ma_trend:
            continue
        ma_field = {"above_ema20": "ema20", "above_ema50": "ema50", "above_ema200": "ema200"}.get(ma_trend)
        if ma_field and (item[ma_field] is None or item["close"] <= item[ma_field]):
            continue
        if macd_filter == "bull" and not item["macdBull"]:
            continue
        if macd_filter == "bear" and not (
            item["macd"] is not None and item["macdSignal"] is not None
            and item["macd"] < item["macdSignal"] and item["macd"] < 0
        ):
            continue
        if breakout20 and not item["isBreakout20"]:
            continue
        # Financial filters
        if pe_filter_active:
            pe = item["pe"]
            if pe is None:
                continue
            if pe < 0 and (pe_min is None or pe_min >= 0):
                continue
            if pe_min is not None and pe < pe_min:
                continue
            if pe_max is not None and pe > pe_max:
                continue
        if pb_max is not None and (item["pb"] is None or item["pb"] > pb_max):
            continue
        if roe_min is not None and (item["roe"] is None or item["roe"] < roe_min):
            continue
        if rev_growth_min is not None and (item["revGrowth"] is None or item["revGrowth"] < rev_growth_min):
            continue
        if eps_growth_min is not None and (item["epsGrowth"] is None or item["epsGrowth"] < eps_growth_min):
            continue
        if net_margin_min is not None and (item["netMargin"] is None or item["netMargin"] < net_margin_min):
            continue
        if div_yield_min is not None and (item["divYield"] is None or item["divYield"] < div_yield_min):
            continue
        matched.append(item)
    key, direction = PRESETS[preset]
    sortable_keys = (set(NUMERIC_COLUMNS)
                     | {"symbol", "code", "name", "sector", "sectorCn", "exchange"})
    if sort_by in sortable_keys:
        key, direction = sort_by, sort_dir
    present = [item for item in matched if item.get(key) is not None]
    missing = [item for item in matched if item.get(key) is None]
    present.sort(key=lambda item: item[key], reverse=direction != "asc")
    return deepcopy({
        "ok": True,
        "market": market,
        "preset": preset,
        "totalMarketCount": snapshot["summary"]["totalCount"],
        "totalMatched": len(matched),
        "updatedAt": snapshot["updatedAt"],
        "summary": snapshot["summary"],
        "sectors": snapshot["sectors"],
        "items": (present + missing)[:limit],
    })
