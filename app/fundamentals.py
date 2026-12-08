"""Financial fundamentals: ETF holdings and stock financial profiles."""
from __future__ import annotations

import datetime as dt
import io
import logging
import math
import re
import threading
import time
import xml.etree.ElementTree as ET
import zipfile
from bisect import bisect_right
from collections import OrderedDict
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import datetime, timezone
from html.parser import HTMLParser

import requests

from . import db, history, news, screener, universe
from .preset_groups import _builtin_group, _normalize_items, get_preset_instrument

log = logging.getLogger(__name__)

_TTL = 1800  # 30 minutes
_CACHE: dict[str, dict] = {}
_LOCK = threading.Lock()

# SPDR ETFs that have an SSGA daily holdings XLSX
SPDR_TICKERS = frozenset({
    "XLK", "XLF", "XLV", "XLE", "XLI", "XLY", "XLP", "XLC", "XLU", "XLB", "XLRE",
    "SPY", "DIA", "MDY", "XBI", "XOP", "XRT", "XHB", "XME", "KRE", "KBE",
})
# All tickers treated as ETFs by default
ETF_TICKERS = frozenset({
    "XLK", "XLF", "XLV", "XLE", "XLI", "XLY", "XLP", "XLC", "XLU", "XLB", "XLRE",
    "SPY", "QQQ", "VTI", "VUG", "VTV", "SCHD", "SMH", "IWM", "VOO", "DIA", "MDY",
    "ARKK", "XBI", "XOP", "XRT", "XHB", "XME", "KRE", "KBE", "TLT", "GLD", "SLV",
})
NON_EQUITY_PREFIXES = (
    "FX:", "CMDTY:", "INDEX:", "YIELD:", "MACRO:", "CNFUT:", "BINANCE-PERP:",
)
NON_EQUITY_MARKETS = frozenset({
    "fx", "commodity", "index", "crypto", "crypto_perp",
    "cn_futures", "yield", "macro",
})
EQUITY_MARKETS = frozenset({
    "cn", "us", "hk", "twse", "tpex", "jp", "eu", "asia", "americas",
})

TV_SCANNER_URL = "https://scanner.tradingview.com/symbol"
TV_FIELDS = (
    "name,description,currency,market_cap_basic,"
    "price_earnings_ttm,price_book_fq,return_on_equity,return_on_assets,"
    "gross_margin,operating_margin,net_margin,"
    "dividends_yield_current,debt_to_equity,current_ratio,"
    "total_revenue_yoy_growth_ttm,earnings_per_share_diluted_yoy_growth_ttm,"
    "earnings_release_date,"
    "total_revenue_fq_h,net_income_fq_h,earnings_per_share_diluted_fq_h,"
    "total_revenue_fy_h,net_income_fy_h,fiscal_period_fy_h"
)
_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"
    ),
    "Referer": "https://www.tradingview.com/",
}
_SA_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"
    ),
}
_SKIP_TICKERS = frozenset({"", "-", "CASH_USD", "USD", "CASH", "N/A", "CASH_EQUIV"})


# ---------------------------------------------------------------------------
# Cache helpers
# ---------------------------------------------------------------------------

def _cached_get(symbol: str) -> dict | None:
    """Return unexpired cached profile or None."""
    with _LOCK:
        entry = _CACHE.get(symbol)
    if entry is not None and time.monotonic() < entry["_expiresAt"]:
        return {k: v for k, v in entry.items() if k != "_expiresAt"}
    return None


def _stale_get(symbol: str) -> dict | None:
    """Return stale cached profile (any age) or None."""
    with _LOCK:
        entry = _CACHE.get(symbol)
    if entry is not None:
        return {k: v for k, v in entry.items() if k != "_expiresAt"}
    return None


def _cache_put(symbol: str, result: dict) -> None:
    with _LOCK:
        _CACHE[symbol] = dict(result, _expiresAt=time.monotonic() + _TTL)


# ---------------------------------------------------------------------------
# XLSX helpers
# ---------------------------------------------------------------------------

def _col_index(ref: str) -> int:
    col = "".join(c for c in ref if c.isalpha())
    idx = 0
    for c in col:
        idx = idx * 26 + (ord(c.upper()) - 64)
    return max(0, idx - 1)


def _parse_xlsx_rows(content: bytes) -> list[list[str]]:
    """Parse first worksheet of an XLSX file into a list of string-cell rows."""
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        sst: list[str] = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root.findall(ns + "si"):
                sst.append("".join(t.text or "" for t in si.iter(ns + "t")))
        sheets = sorted(
            n for n in z.namelist()
            if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )
        if not sheets:
            return []
        sh_root = ET.fromstring(z.read(sheets[0]))

    rows: list[list[str]] = []
    for row_el in sh_root.iter(ns + "row"):
        cells: dict[int, str] = {}
        max_i = -1
        for c in row_el.findall(ns + "c"):
            ref = c.attrib.get("r", "")
            ci = _col_index(ref) if ref else max_i + 1
            max_i = max(max_i, ci)
            t = c.attrib.get("t")
            v_el = c.find(ns + "v")
            is_el = c.find(ns + "is")
            if t == "s" and v_el is not None and v_el.text is not None:
                try:
                    val = sst[int(v_el.text)]
                except (IndexError, ValueError):
                    val = ""
            elif t == "inlineStr" and is_el is not None:
                val = "".join(x.text or "" for x in is_el.iter(ns + "t"))
            elif v_el is not None and v_el.text is not None:
                val = v_el.text
            else:
                val = ""
            cells[ci] = val
        if max_i >= 0:
            rows.append([cells.get(i, "") for i in range(max_i + 1)])
    return rows


def _parse_spdr_holdings(content: bytes, ticker: str) -> list[dict]:
    """Parse SPDR SSGA XLSX and return enriched holding dicts."""
    rows = _parse_xlsx_rows(content)
    # Dynamically find header row containing Name, Ticker, Weight
    header_idx = name_col = ticker_col = weight_col = shares_col = -1
    for i, row in enumerate(rows):
        upper = [str(c).strip().upper() for c in row]
        if (any("NAME" in h for h in upper)
                and any("TICKER" in h for h in upper)
                and any("WEIGHT" in h for h in upper)):
            header_idx = i
            name_col = next((j for j, h in enumerate(upper) if "NAME" in h), -1)
            ticker_col = next((j for j, h in enumerate(upper) if "TICKER" in h), -1)
            weight_col = next((j for j, h in enumerate(upper) if "WEIGHT" in h), -1)
            shares_col = next(
                (j for j, h in enumerate(upper) if "SHARES" in h or "QUANTITY" in h), -1
            )
            break
    if header_idx < 0 or ticker_col < 0 or weight_col < 0:
        return []

    max_col = max(c for c in (name_col, ticker_col, weight_col, shares_col) if c >= 0)
    holdings: list[dict] = []
    for row in rows[header_idx + 1:]:
        if len(row) <= max_col:
            continue
        raw_ticker = str(row[ticker_col]).strip().upper()
        name = str(row[name_col]).strip() if name_col >= 0 else raw_ticker
        if raw_ticker in _SKIP_TICKERS or not raw_ticker or not name:
            continue
        local_ticker = raw_ticker.replace(".", "-")
        local_sym = "US:" + local_ticker
        try:
            weight = float(
                str(row[weight_col]).strip().replace(",", "").replace("%", "")
            )
        except (ValueError, TypeError):
            weight = None
        shares = None
        if shares_col >= 0 and shares_col < len(row):
            try:
                shares = float(str(row[shares_col]).strip().replace(",", ""))
            except (ValueError, TypeError):
                pass
        inst = universe.resolve_instrument(local_sym) or get_preset_instrument(local_sym)
        if inst is not None:
            holding = dict(inst)
        else:
            holding = {
                "symbol": local_sym, "code": local_ticker,
                "name": name, "market": "us",
                "source": "Yahoo Finance",
                "intervals": list(universe.YAHOO_INTERVALS),
            }
        holding["weight"] = weight
        holding["shares"] = shares
        holdings.append(holding)
    return holdings


# ---------------------------------------------------------------------------
# StockAnalysis HTML parser (stdlib html.parser)
# ---------------------------------------------------------------------------

class _SATableParser(HTMLParser):
    """Minimal HTML table extractor for StockAnalysis ETF holdings pages."""

    def __init__(self) -> None:
        super().__init__()
        self._rows: list[list[str]] = []
        self._cur_row: list[str] | None = None
        self._cur_buf: list[str] = []
        self._in_cell = False

    def handle_starttag(self, tag: str, attrs: list) -> None:
        if tag == "tr":
            self._cur_row = []
        elif tag in ("td", "th") and self._cur_row is not None:
            self._in_cell = True
            self._cur_buf = []

    def handle_endtag(self, tag: str) -> None:
        if tag == "tr" and self._cur_row is not None:
            self._rows.append(self._cur_row)
            self._cur_row = None
        elif tag in ("td", "th") and self._in_cell:
            if self._cur_row is not None:
                self._cur_row.append("".join(self._cur_buf).strip())
            self._in_cell = False

    def handle_data(self, data: str) -> None:
        if self._in_cell:
            self._cur_buf.append(data)

    def holdings(self) -> list[dict]:
        header_idx = sym_col = weight_col = name_col = -1
        for i, row in enumerate(self._rows[:8]):
            upper = [c.upper().strip() for c in row]
            if any(c in ("SYMBOL", "TICKER") for c in upper):
                header_idx = i
                sym_col = next((j for j, c in enumerate(upper) if c in ("SYMBOL", "TICKER")), -1)
                weight_col = next(
                    (j for j, c in enumerate(upper) if "WEIGHT" in c or c == "%"), -1
                )
                name_col = next(
                    (j for j, c in enumerate(upper)
                     if c in ("NAME", "COMPANY", "COMPANY NAME")), -1
                )
                break
        if header_idx < 0 or sym_col < 0:
            return []
        result: list[dict] = []
        for row in self._rows[header_idx + 1:]:
            if len(row) <= sym_col:
                continue
            raw = row[sym_col].strip().upper().replace(".", "-")
            if not raw or raw in _SKIP_TICKERS:
                continue
            if not re.fullmatch(r"[A-Z][A-Z0-9-]{0,11}", raw):
                continue
            w_str = (row[weight_col].strip().rstrip("%")
                     if weight_col >= 0 and weight_col < len(row) else "")
            try:
                weight: float | None = float(w_str)
                if not math.isfinite(weight):
                    weight = None
            except ValueError:
                weight = None
            name = (row[name_col].strip()
                    if name_col >= 0 and name_col < len(row) else raw)
            local_sym = "US:" + raw
            inst = universe.resolve_instrument(local_sym) or get_preset_instrument(local_sym)
            if inst is not None:
                holding = dict(inst)
            else:
                holding = {
                    "symbol": local_sym, "code": raw,
                    "name": name, "market": "us",
                    "source": "Yahoo Finance",
                    "intervals": list(universe.YAHOO_INTERVALS),
                }
            holding["weight"] = weight
            holding["shares"] = None
            result.append(holding)
        return result


def _fetch_sa_holdings(ticker: str) -> list[dict]:
    """Try StockAnalysis.com HTML holdings page, return holding list or []."""
    url = f"https://stockanalysis.com/etf/{ticker.lower()}/holdings/"
    best = []
    for candidate in (url, url + "?p=annual"):
        try:
            resp = requests.get(candidate, headers=_SA_HEADERS, timeout=(5, 15))
            if resp.status_code != 200:
                continue
            parser = _SATableParser()
            parser.feed(resp.text)
            holdings = parser.holdings()
            if len(holdings) >= 5:
                return holdings
            if len(holdings) > len(best):
                best = holdings
        except requests.RequestException:
            pass
    return best


# ---------------------------------------------------------------------------
# ETF profile
# ---------------------------------------------------------------------------

def _fetch_etf_profile(symbol: str, ticker: str, inst: dict | None) -> dict:
    holdings: list[dict] = []
    source = "unknown"

    # 1. Try SSGA XLSX for SPDR ETFs
    if ticker in SPDR_TICKERS:
        url = (
            "https://www.ssga.com/us/en/intermediary/etfs/library-content/"
            f"products/fund-data/etfs/us/holdings-daily-us-en-{ticker.lower()}.xlsx"
        )
        try:
            resp = requests.get(url, headers=_SA_HEADERS, timeout=(5, 30))
            resp.raise_for_status()
            holdings = _parse_spdr_holdings(resp.content, ticker)
            if holdings:
                source = "SSGA"
        except (requests.RequestException, Exception) as exc:
            log.warning("SSGA XLSX fetch failed for %s: %s", ticker, exc)

    # 2. StockAnalysis HTML fallback
    if not holdings:
        holdings = _fetch_sa_holdings(ticker)
        if holdings:
            source = "StockAnalysis"

    # 3. Final fallback: preset_groups static data
    if not holdings:
        group = _builtin_group(f"sector_{ticker.lower()}") or _builtin_group(f"etf_{ticker.lower()}")
        if group and group.get("items"):
            holdings = _normalize_items(group["items"], skip_unresolved=True)
            for h in holdings:
                h.setdefault("weight", None)
                h.setdefault("shares", None)
            source = "preset_groups"

    return {
        "ok": True, "kind": "etf",
        "symbol": symbol, "ticker": ticker,
        "totalHoldings": len(holdings),
        "source": source,
        "holdings": holdings,
    }


# ---------------------------------------------------------------------------
# Stock financial metrics helpers
# ---------------------------------------------------------------------------

def _fnum(val: object, ndigits: int) -> float | None:
    try:
        f = float(val)  # type: ignore[arg-type]
        return round(f, ndigits) if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def _build_metrics(data: dict) -> dict:
    return {
        "marketCap": _fnum(data.get("market_cap_basic"), 0),
        "pe": _fnum(data.get("price_earnings_ttm"), 1),
        "pb": _fnum(data.get("price_book_fq"), 2),
        "roe": _fnum(data.get("return_on_equity"), 1),
        "roa": _fnum(data.get("return_on_assets"), 1),
        "grossMargin": _fnum(data.get("gross_margin"), 1),
        "operatingMargin": _fnum(data.get("operating_margin"), 1),
        "netMargin": _fnum(data.get("net_margin"), 1),
        "divYield": _fnum(data.get("dividends_yield_current"), 2),
        "debtToEquity": _fnum(data.get("debt_to_equity"), 2),
        "currentRatio": _fnum(data.get("current_ratio"), 2),
        "revGrowth": _fnum(data.get("total_revenue_yoy_growth_ttm"), 1),
        "epsGrowth": _fnum(data.get("earnings_per_share_diluted_yoy_growth_ttm"), 1),
    }


def _quarter_from_release(date_val: object) -> tuple[int, int]:
    """
    Infer the most recently reported fiscal quarter from an earnings_release_date.
    TV may return a Unix timestamp (number) or an ISO-8601 string.
    Fallback: current UTC date.
    """
    dt: datetime | None = None
    if date_val is not None:
        try:
            dt = datetime.fromtimestamp(float(date_val), tz=timezone.utc)  # type: ignore[arg-type]
        except (TypeError, ValueError, OSError):
            pass
        if dt is None:
            try:
                s = str(date_val).replace("Z", "+00:00")
                dt = datetime.fromisoformat(s)
            except ValueError:
                pass
    if dt is None:
        dt = datetime.now(timezone.utc)
    m = dt.month
    y = dt.year
    if 1 <= m <= 3:
        return y - 1, 4
    if 4 <= m <= 6:
        return y, 1
    if 7 <= m <= 9:
        return y, 2
    return y, 3


def _prev_quarter(year: int, q: int) -> tuple[int, int]:
    if q == 1:
        return year - 1, 4
    return year, q - 1


def _qlabel(year: int, q: int) -> str:
    return f"{year % 100:02d}Q{q}"


def _build_quarters(data: dict) -> list[dict]:
    rev_arr = list((data.get("total_revenue_fq_h") or []))[:12]
    ni_arr = list((data.get("net_income_fq_h") or []))[:12]
    eps_arr = list((data.get("earnings_per_share_diluted_fq_h") or []))[:12]
    n = max(len(rev_arr), len(ni_arr), len(eps_arr), 0)
    if n == 0:
        return []
    # TV arrays: index 0 = most recent quarter
    latest_y, latest_q = _quarter_from_release(data.get("earnings_release_date"))
    labels: list[str] = []
    y, q = latest_y, latest_q
    for _ in range(n):
        labels.append(_qlabel(y, q))
        y, q = _prev_quarter(y, q)
    # Build list (index 0 = newest), then reverse to oldest->newest for bar chart
    quarters_newest_first = [
        {
            "label": labels[i],
            "revenue": _fnum(rev_arr[i] if i < len(rev_arr) else None, 0),
            "netIncome": _fnum(ni_arr[i] if i < len(ni_arr) else None, 0),
            "eps": _fnum(eps_arr[i] if i < len(eps_arr) else None, 2),
        }
        for i in range(n)
    ]
    quarters_newest_first.reverse()  # oldest -> newest
    return quarters_newest_first


def _build_annuals(data: dict) -> list[dict]:
    fy_periods = list((data.get("fiscal_period_fy_h") or []))[:5]
    fy_rev = list((data.get("total_revenue_fy_h") or []))[:5]
    fy_ni = list((data.get("net_income_fy_h") or []))[:5]
    n = max(len(fy_periods), len(fy_rev), len(fy_ni), 0)
    if n == 0:
        return []
    annuals_newest_first = [
        {
            "label": str(fy_periods[i]) if i < len(fy_periods) else "",
            "revenue": _fnum(fy_rev[i] if i < len(fy_rev) else None, 0),
            "netIncome": _fnum(fy_ni[i] if i < len(fy_ni) else None, 0),
        }
        for i in range(n)
    ]
    annuals_newest_first.reverse()  # oldest -> newest
    return annuals_newest_first


# ---------------------------------------------------------------------------
# TV scanner fetch
# ---------------------------------------------------------------------------

def _fetch_tv(tv_sym: str) -> dict | None:
    try:
        resp = requests.get(
            TV_SCANNER_URL,
            params={"symbol": tv_sym, "fields": TV_FIELDS},
            headers=_HEADERS,
            timeout=(5, 20),
        )
        if resp.status_code == 404:
            return None
        resp.raise_for_status()
        d = resp.json()
        return d if isinstance(d, dict) else None
    except (requests.RequestException, ValueError):
        return None


def _has_financials(d: dict) -> bool:
    return bool(d.get("market_cap_basic") or d.get("total_revenue_fq_h"))


def _to_tv_candidates(symbol: str, inst: dict | None) -> list[str]:
    """Map local symbol to TV symbol candidates in priority order."""
    # US stocks: check screener cache first, then try all three exchanges
    if symbol.startswith("US:"):
        cached = screener.get_cached_tv_symbol(symbol)
        if cached:
            return [cached]
        code = symbol[3:].replace("-", ".")
        return [f"NASDAQ:{code}", f"NYSE:{code}", f"AMEX:{code}"]
    # CN A-shares
    if symbol.startswith(("sh.", "sz.", "bj.")):
        pfx, _, num = symbol.partition(".")
        exch = {"sh": "SSE", "sz": "SZSE", "bj": "BSE"}[pfx]
        return [f"{exch}:{num}"]
    # HK: strip leading zeros
    if symbol.startswith("HK:"):
        hk = symbol[3:]
        try:
            return [f"HKEX:{int(hk)}"]
        except ValueError:
            return [f"HKEX:{hk}"]
    # Taiwan
    if symbol.startswith("TWSE:"):
        return [f"TWSE:{symbol[5:]}"]
    if symbol.startswith("TPEX:"):
        return [f"TPEX:{symbol[5:]}"]
    # JP: code like 7203.T -> TSE:7203
    if inst:
        code = str(inst.get("code", ""))
        if code.endswith(".T"):
            return [f"TSE:{code[:-2]}"]
        # KR: 005930.KS -> KRX:005930
        if code.endswith((".KS", ".KQ")):
            return [f"KRX:{code.rsplit('.', 1)[0]}"]
        # EU/UK suffixes
        _EU = {".DE": "XETR", ".L": "LSE", ".PA": "EURONEXT",
               ".AS": "EURONEXT", ".MI": "MIL", ".SW": "SIX", ".OL": "OSLOBORS"}
        for suf, exch in _EU.items():
            if code.endswith(suf):
                base = code[: -len(suf)].replace(".", "_")
                return [f"{exch}:{base}"]
    return []


# ---------------------------------------------------------------------------
# Stock profile
# ---------------------------------------------------------------------------

def _infer_market(symbol: str) -> str:
    if symbol.startswith(("sh.", "sz.", "bj.")):
        return "cn"
    if symbol.startswith("US:"):
        return "us"
    if symbol.startswith("HK:"):
        return "hk"
    if symbol.startswith("TWSE:"):
        return "twse"
    if symbol.startswith("TPEX:"):
        return "tpex"
    if symbol.startswith("JP:"):
        return "jp"
    if symbol.startswith("EU:"):
        return "eu"
    if symbol.startswith(("KR:", "KRQ:", "SG:", "AU:", "IN:", "ID:", "MY:", "TH:")):
        return "asia"
    if symbol.startswith(("CA:", "BR:", "MX:")):
        return "americas"
    return ""


def _fetch_stock_profile(symbol: str, inst: dict | None, market: str) -> dict:
    currency_fallback = "CNY" if market == "cn" else "USD"
    tv_candidates = _to_tv_candidates(symbol, inst)
    if not tv_candidates:
        return {
            "ok": True, "kind": "stock", "symbol": symbol,
            "currency": currency_fallback,
            "metrics": None, "quarters": [], "annuals": [],
        }

    data: dict | None = None
    if market == "us":
        # For US: stop at first exchange with real financial data
        for tv_sym in tv_candidates:
            d = _fetch_tv(tv_sym)
            if d is not None and _has_financials(d):
                data = d
                break
        if data is None:
            # Accept any non-None response
            for tv_sym in tv_candidates:
                d = _fetch_tv(tv_sym)
                if d is not None:
                    data = d
                    break
    else:
        for tv_sym in tv_candidates:
            d = _fetch_tv(tv_sym)
            if d is not None:
                data = d
                break

    if not data:
        return {
            "ok": True, "kind": "stock", "symbol": symbol,
            "currency": currency_fallback,
            "metrics": None, "quarters": [], "annuals": [],
        }

    return {
        "ok": True, "kind": "stock", "symbol": symbol,
        "currency": data.get("currency") or currency_fallback,
        "metrics": _build_metrics(data),
        "quarters": _build_quarters(data),
        "annuals": _build_annuals(data),
    }


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------

def _fetch_profile(symbol: str) -> dict:
    """Fetch a fresh profile (no cache interaction)."""
    inst = universe.resolve_instrument(symbol) or get_preset_instrument(symbol)

    # Extract ticker for ETF detection
    ticker = (symbol.split(":", 1)[1] if ":" in symbol else symbol).upper()

    # Determine if ETF
    is_etf = ticker in ETF_TICKERS or (
        inst is not None
        and (
            "ETF" in str(inst.get("name", "")).upper()
            or "SPDR" in str(inst.get("name", "")).upper()
        )
    )
    if is_etf:
        return _fetch_etf_profile(symbol, ticker, inst)

    # Check for non-equity by symbol prefix
    for pfx in NON_EQUITY_PREFIXES:
        if symbol.startswith(pfx):
            return {"ok": True, "kind": "other", "symbol": symbol}

    # Determine market
    market = (inst.get("market") or "") if inst else ""
    if not market:
        market = _infer_market(symbol)

    if market in NON_EQUITY_MARKETS:
        return {"ok": True, "kind": "other", "symbol": symbol}

    # yf market or unknown -> treat as other unless we can map to equity prefix
    if market and market not in EQUITY_MARKETS:
        return {"ok": True, "kind": "other", "symbol": symbol}

    return _fetch_stock_profile(symbol, inst, market)


def get_symbol_profile(symbol: str) -> dict:
    """
    Return financial profile for the given symbol.

    Results are cached for 1800 s. On network error the stale cached value
    is returned if available; otherwise the error propagates.
    """
    fresh = _cached_get(symbol)
    if fresh is not None:
        return fresh

    try:
        result = _fetch_profile(symbol)
        _cache_put(symbol, result)
        return result
    except (requests.RequestException, OSError) as exc:
        log.warning("profile fetch failed for %s: %s", symbol, exc)
        stale = _stale_get(symbol)
        if stale is not None:
            return stale
        raise



_OVERVIEW_LOCK = threading.Lock()
_OVERVIEW_CACHE: OrderedDict[str, tuple[float, dict, Future | None]] = OrderedDict()
_OVERVIEW_NEWS_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="overview-news")
_OVERVIEW_NEWS_SLOTS = threading.BoundedSemaphore(4)
_PERFORMANCE_HORIZONS = (("1W", 7), ("1M", 30), ("3M", 90), ("6M", 180), ("YTD", None), ("1Y", 365))


def _overview_date(bar: dict) -> dt.date | None:
    timestamp = bar.get("timestamp")
    if timestamp is None:
        return None
    try:
        return dt.datetime.fromtimestamp(timestamp / 1000, dt.timezone.utc).date()
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def _overview_range(bars: list[dict], dates: list[dt.date | None]) -> dict | None:
    if not bars:
        return None
    recent = bars[-252:]
    if dates[-1] is not None:
        cutoff = dates[-1] - dt.timedelta(days=365)
        recent = [bar for bar, day in zip(bars, dates) if day is not None and day >= cutoff]
    low = float(min(bar["low"] for bar in recent))
    high = float(max(bar["high"] for bar in recent))
    current = float(bars[-1]["close"])
    position = 100 * (current - low) / (high - low) if high > low else 0.0
    return {"low": low, "high": high, "current": current,
            "positionPct": max(0.0, min(100.0, position))}


def _overview_volume(bars: list[dict]) -> dict | None:
    volumes = [float(bar.get("volume") or 0) for bar in bars[-30:]]
    positive = [volume for volume in volumes if volume > 0]
    if not positive:
        return None
    latest = volumes[-1] or (volumes[-2] if len(volumes) >= 2 else 0)
    if latest <= 0:
        return None
    average = sum(positive) / len(positive)
    return {"latest": latest, "avg30": average, "ratio": latest / average}


def _overview_returns(bars: list[dict], dates: list[dt.date | None]) -> tuple[list[dict], dict]:
    dated = sorted((day, bar["close"]) for day, bar in zip(dates, bars) if day is not None)
    days = [day for day, _ in dated]
    latest = dates[-1] if dates else None
    current_close = bars[-1]["close"] if bars else None
    years = {}
    for day, close in dated:
        years.setdefault(day.year, []).append((day, close))

    performance = []
    for key, lookback in _PERFORMANCE_HORIZONS:
        reference = None
        if latest is not None:
            if lookback is None:
                prior_year = years.get(latest.year - 1)
                reference = prior_year[-1][1] if prior_year else years[latest.year][0][1]
            else:
                index = bisect_right(days, latest - dt.timedelta(days=lookback)) - 1
                if index >= 0:
                    reference = dated[index][1]
        pct = round((current_close / reference - 1) * 100, 2) if reference else None
        performance.append({"key": key, "label": key, "pct": pct})

    current_year = dt.datetime.now(dt.timezone.utc).year
    seasonality = {"years": []}
    for year in sorted(years, reverse=True)[:3]:
        annual = years[year]
        prior_year = years.get(year - 1)
        base = prior_year[-1][1] if prior_year else annual[0][1]
        points = []
        if base:
            count = min(55, len(annual))
            indices = [round(i * (len(annual) - 1) / (count - 1)) for i in range(count)] if count > 1 else [0]
            for index in indices:
                day, close = annual[index]
                points.append({"x": (day.timetuple().tm_yday - 1) / 365.0,
                               "pct": (close / base - 1) * 100, "date": day.isoformat()})
        seasonality["years"].append({"year": year, "isCurrent": year == current_year, "points": points})
    return performance, seasonality


def _ema(values: list[float], period: int) -> list[float]:
    if len(values) < period:
        return []
    result = [sum(values[:period]) / period]
    alpha = 2 / (period + 1)
    for value in values[period:]:
        result.append(result[-1] + alpha * (value - result[-1]))
    return result


def _signal(value: float, reference: float = 0.0) -> int:
    return int(value > reference) - int(value < reference)


def _oscillator_signals(bars: list[dict], closes: list[float]) -> list[int]:
    changes = [current - previous for previous, current in zip(closes, closes[1:])]
    gain = sum(max(change, 0) for change in changes[:14]) / 14
    loss = sum(max(-change, 0) for change in changes[:14]) / 14
    for change in changes[14:]:
        gain = (13 * gain + max(change, 0)) / 14
        loss = (13 * loss + max(-change, 0)) / 14
    rsi = 100 * gain / (gain + loss) if gain + loss else 50
    signals = [int(rsi < 30) - int(rsi > 70), _signal(closes[-1], closes[-11])]

    fast, slow = _ema(closes, 12), _ema(closes, 26)
    macd = [a - b for a, b in zip(fast[-len(slow):], slow)]
    signal = _ema(macd, 9)
    if signal:
        signals.append(_signal(macd[-1], signal[-1]))

    typical = [(bar["high"] + bar["low"] + bar["close"]) / 3 for bar in bars[-20:]]
    mean = sum(typical) / 20
    deviation = sum(abs(value - mean) for value in typical) / 20
    if deviation:
        cci = (typical[-1] - mean) / (0.015 * deviation)
        signals.append(int(cci < -100) - int(cci > 100))

    stochastic = []
    for end in range(len(bars) - 2, len(bars) + 1):
        window = bars[end - 14:end]
        low = min(bar["low"] for bar in window)
        high = max(bar["high"] for bar in window)
        if high > low:
            stochastic.append(100 * (bars[end - 1]["close"] - low) / (high - low))
    if len(stochastic) == 3:
        k = sum(stochastic) / 3
        signals.append(int(k < 20) - int(k > 80))
    return signals


def _signal_counts(signals: list[int]) -> dict:
    return {"buy": signals.count(1), "neutral": signals.count(0), "sell": signals.count(-1)}


def _overview_technicals(bars: list[dict]) -> dict | None:
    if len(bars) < 30:
        return None
    closes = [bar["close"] for bar in bars]
    ma_signals = []
    for period in (10, 20, 30, 50, 100, 200):
        if len(closes) >= period:
            ma_signals.append(_signal(closes[-1], sum(closes[-period:]) / period))
            ma_signals.append(_signal(closes[-1], _ema(closes, period)[-1]))
    oscillators = _oscillator_signals(bars, closes)
    signals = ma_signals + oscillators
    score = sum(signals) / len(signals)
    if score >= 0.5:
        rating = "强烈买入"
    elif score >= 0.1:
        rating = "买入"
    elif score > -0.1:
        rating = "中性"
    elif score > -0.5:
        rating = "卖出"
    else:
        rating = "强烈卖出"
    return {"rating": rating, "score": round(score, 3), **_signal_counts(signals),
            "ma": _signal_counts(ma_signals), "osc": _signal_counts(oscillators)}


def _overview_news(symbol: str) -> list[dict]:
    try:
        items = news.get_news(view="symbol", symbol=symbol, limit=2).get("items", [])
        fields = ("id", "title", "titleEn", "publishedTs", "provider", "sourceKey", "url")
        return [{field: item.get(field) for field in fields} for item in items[:2]]
    except Exception as exc:
        log.debug("overview news %s: %s", symbol, exc)
        return []


def _overview_with_news(result: dict, future: Future | None, timeout: float = 0) -> dict:
    try:
        items = future.result(timeout=timeout) if future is not None else []
    except TimeoutError:
        items = []
    return {**result, "latestNews": items}


def get_symbol_overview(symbol: str) -> dict:
    with _OVERVIEW_LOCK:
        cached = _OVERVIEW_CACHE.get(symbol)
        if cached and time.monotonic() - cached[0] < 120:
            _OVERVIEW_CACHE.move_to_end(symbol)
        else:
            cached = None
    if cached:
        return _overview_with_news(cached[1], cached[2])

    inst = universe.resolve_instrument(symbol) or get_preset_instrument(symbol)
    if inst is None:
        return {"ok": False, "symbol": symbol}

    bars = db.get_bars(symbol, "1d", 1200)
    if len(bars) < 20 or inst.get("market") == "formula":
        try:
            loaded, _ = history.load_bars(inst, "1d", 1200)
            if loaded:
                bars = loaded
        except Exception as exc:
            log.debug("overview bars %s: %s", symbol, exc)

    dates = [_overview_date(bar) for bar in bars]
    performance, seasonality = _overview_returns(bars, dates)
    result = {"ok": True, "symbol": symbol, "range52w": _overview_range(bars, dates),
              "volumeStats": _overview_volume(bars), "performance": performance,
              "seasonality": seasonality, "technicals": _overview_technicals(bars)}

    future = None
    if _OVERVIEW_NEWS_SLOTS.acquire(blocking=False):
        future = _OVERVIEW_NEWS_POOL.submit(_overview_news, symbol)
        future.add_done_callback(lambda _: _OVERVIEW_NEWS_SLOTS.release())
    with _OVERVIEW_LOCK:
        _OVERVIEW_CACHE[symbol] = (time.monotonic(), result, future)
        _OVERVIEW_CACHE.move_to_end(symbol)
        if len(_OVERVIEW_CACHE) > 512:
            _OVERVIEW_CACHE.popitem(last=False)
    return _overview_with_news(result, future, timeout=1.0)
