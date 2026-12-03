"""Refresh the preset index and ETF holdings dataset, and serve read-only views."""
from __future__ import annotations

import argparse
import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from functools import lru_cache
from html.parser import HTMLParser
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import parse_qs, urlsplit

import requests

from . import universe

_DEFAULT_PRESET = Path("/opt/chartsite/data/preset_groups.json")
_LOCAL_PRESET = Path(__file__).resolve().parent.parent / "data" / "preset_groups.json"
DATA_PATH = Path(os.environ.get("CHARTSITE_PRESET_GROUPS") or (_DEFAULT_PRESET if _DEFAULT_PRESET.parent.exists() else _LOCAL_PRESET))
WIKI = "https://en.wikipedia.org/wiki/"
HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"}

CATEGORIES = {
    "cn_hk": "中国 / 港股",
    "apac": "亚太指数",
    "europe": "欧洲指数",
    "us_index": "美股核心指数",
    "us_etf": "美股10大ETF持仓",
    "us_sector_etf": "美股11大行业ETF",
}
US_SECTORS = {
    "XLK": ("科技", "Technology"),
    "XLF": ("金融", "Financials"),
    "XLV": ("医疗健康", "Health Care"),
    "XLE": ("能源", "Energy"),
    "XLI": ("工业", "Industrials"),
    "XLY": ("可选消费", "Consumer Discretionary"),
    "XLP": ("必需消费", "Consumer Staples"),
    "XLC": ("通信服务", "Communication Services"),
    "XLU": ("公用事业", "Utilities"),
    "XLB": ("原材料", "Materials"),
    "XLRE": ("房地产", "Real Estate"),
}
US_SECTOR_ETFS = [(code, en, zh) for code, (zh, en) in US_SECTORS.items()]

# ID, category, display name, short name, benchmark, minimum, maximum.
GROUPS = (
    ("cn_hs300", "cn_hk", "沪深300 (HS300)", "沪深300", "INDEX:CSI300", 300, 300),
    ("cn_zz500", "cn_hk", "中证500 (CSI500)", "中证500", "INDEX:CSI300", 500, 500),
    ("cn_sse", "cn_hk", "上证主要股票", "上证", "sh.000001", 120, None),
    ("cn_szse", "cn_hk", "深证主要股票", "深证", "sz.399001", 90, None),
    ("cn_chinext", "cn_hk", "创业板主要股票", "创业板", "INDEX:CHINEXT", 80, None),
    ("cn_star", "cn_hk", "科创板主要股票", "科创板", "sh.000001", 60, None),
    ("hk_hsi", "cn_hk", "恒生指数 (HSI)", "恒生HSI", "INDEX:HSI", 75, None),
    ("jp_n225", "apac", "日经225 (JP225)", "日经225", "INDEX:N225", 220, 225),
    ("kr_kospi", "apac", "韩国 KOSPI", "KOSPI", "INDEX:KOSPI", 100, 200),
    ("in_nifty50", "apac", "印度 Nifty 50", "印度Nifty50", "INDEX:NIFTY50", 48, 50),
    ("eu_dax", "europe", "德国 DAX 40", "德指DAX", "INDEX:DAX", 38, 40),
    ("eu_ftse100", "europe", "英国 FTSE 100", "英国FTSE100", "INDEX:FTSE", 95, None),
    ("eu_stoxx50", "europe", "欧洲斯托克50 (STOXX50)", "欧洲50", "INDEX:STOXX50E", 48, 50),
    ("us_spx500", "us_index", "标普500 (SPX500)", "SPX500", "INDEX:SPX", 500, None),
    ("us_ndx100", "us_index", "纳斯达克100 (NDX100)", "NDX100", "INDEX:NDX", 100, None),
)
ETFS = {
    "SPY": "标普500",
    "QQQ": "纳指100",
    "VTI": "全美股市",
    "VUG": "美股大盘成长",
    "VTV": "美股大盘价值",
    "SCHD": "美股红利股息",
    "XLK": "科技板块",
    "XLF": "金融板块",
    "SMH": "半导体",
    "IWM": "罗素2000",
}
GROUPS += tuple(
    (f"etf_{ticker.lower()}", "us_etf", f"{ticker} · {name} ETF 主要持仓",
     ticker, f"US:{ticker}", 15, 30)
    for ticker, name in ETFS.items()
)

# StockAnalysis holdings snapshot. Each entry stores ticker and published weight.
_SECTOR_HOLDINGS = {
    "XLK": (
        "AAPL:17.83% MSFT:12.47% NVDA:12.41% AVGO:5.06% AMD:4.28% MU:3.30% "
        "PLTR:2.73% CSCO:2.64% PANW:2.06% INTC:1.97% TXN:1.78% AMAT:1.76% "
        "LRCX:1.66% IBM:1.61% CRWD:1.53% ORCL:1.45% QCOM:1.32% APH:1.28% "
        "KLAC:1.27% ANET:1.26% ADI:1.16% CRM:1.12% ACN:1.02% MRVL:0.85% "
        "STX:0.80%"
    ),
    "XLF": (
        "BRK-B:13.36% JPM:10.70% V:9.13% MA:6.71% BAC:3.95% WFC:3.08% "
        "GS:3.02% MS:2.57% C:2.45% BLK:2.09% AXP:2.08% SCHW:1.91% "
        "SPGI:1.74% PGR:1.68% CB:1.65% CME:1.42% COF:1.41% MRSH:1.28% "
        "BNY:1.26% ICE:1.25% USB:1.14% BX:1.14% PNC:1.10% TRV:1.05% "
        "AJG:0.93%"
    ),
    "XLV": (
        "LLY:16.78% JNJ:9.82% ABBV:7.74% MRK:5.28% UNH:4.80% TMO:3.83% "
        "AMGN:3.79% GILD:3.27% ABT:2.77% PFE:2.45% ISRG:2.28% DHR:2.16% "
        "VRTX:1.97% BMY:1.91% MCK:1.89% MDT:1.74% SYK:1.72% CVS:1.59% "
        "REGN:1.43% MRNA:1.36% ELV:1.27% HCA:1.09% CI:1.08% COR:1.00% "
        "CAH:0.98%"
    ),
    "XLE": (
        "XOM:23.63% CVX:18.76% COP:7.34% PSX:4.40% MPC:4.27% WMB:4.23% "
        "EOG:4.15% VLO:4.01% SLB:3.92% KMI:3.35% TRGP:3.20% OKE:2.95% "
        "DVN:2.51% BKR:2.51% OXY:2.11% FANG:1.98% EQT:1.73% HAL:1.44% "
        "EXE:1.08% APA:0.86% TPL:0.82%"
    ),
    "XLI": (
        "GE:6.39% RTX:5.09% CAT:4.91% GEV:3.72% UNP:3.37% DE:3.12% "
        "UBER:2.59% BA:2.51% ADP:2.41% ETN:2.41% LMT:2.34% PH:2.19% "
        "MMM:1.88% CSX:1.81% GD:1.76% WM:1.74% EMR:1.72% TT:1.70% "
        "PWR:1.66% HWM:1.65% UPS:1.61% JCI:1.58% CTAS:1.50% NOC:1.43% "
        "ITW:1.40%"
    ),
    "XLY": (
        "AMZN:22.01% TSLA:18.66% HD:5.67% MCD:4.58% TJX:3.87% LOW:3.35% "
        "SBUX:3.14% BKNG:2.84% MAR:2.27% HLT:2.09% RCL:2.01% ORLY:1.93% "
        "ABNB:1.89% GM:1.87% ROST:1.75% DASH:1.60% AZO:1.35% CVNA:1.29% "
        "F:1.22% GRMN:1.20% CMG:1.19% YUM:1.13% EBAY:1.11% NKE:1.09% "
        "DHI:0.97%"
    ),
    "XLP": (
        "WMT:11.56% COST:9.55% PG:8.02% KO:7.37% PM:5.69% MO:4.53% "
        "CL:4.51% TGT:4.37% MDLZ:4.32% PEP:4.19% KMB:3.79% MNST:3.48% "
        "KDP:2.78% SYY:2.23% KR:2.19% ADM:1.85% DG:1.75% EL:1.63% "
        "DLTR:1.62% CHD:1.52% HSY:1.49% CASY:1.46% VYLR:1.38% KHC:1.26% "
        "STZ:1.20%"
    ),
    "XLC": (
        "META:20.53% GOOGL:10.58% GOOG:8.48% APP:6.33% DIS:5.83% TTWO:5.32% "
        "CMCSA:4.92% TMUS:4.50% VZ:4.49% T:4.34% LYV:3.87% NFLX:3.83% "
        "OMC:3.30% FOXA:2.92% CHTR:2.23% RDDT:1.86% ECHO:1.69% TKO:1.58% "
        "NWSA:1.24% FOX:1.06% SKYD:0.47% NWS:0.45%"
    ),
    "XLU": (
        "NEE:12.96% SO:7.94% DUK:7.46% CEG:5.77% AEP:5.06% D:4.38% "
        "SRE:3.77% XEL:3.69% ETR:3.68% EXC:3.47% ED:3.22% VST:2.93% "
        "WEC:2.81% PEG:2.72% AEE:2.31% PCG:2.31% AWK:2.22% ATO:2.12% "
        "DTE:2.09% ES:1.99% CNP:1.94% PPL:1.93% FE:1.79% EIX:1.77% "
        "CMS:1.62%"
    ),
    "XLB": (
        "LIN:13.49% NEM:6.19% VMC:5.46% ECL:5.30% SHW:5.24% CRH:5.08% "
        "APD:5.00% MLM:4.95% NUE:4.61% STLD:4.27% PPG:4.22% FCX:4.01% "
        "SW:3.47% PKG:3.38% IFF:3.30% DOW:3.27% AMCR:3.20% IP:2.76% "
        "CF:2.75% BALL:2.69% LYB:2.24% AVY:2.21% ALB:1.49% MOS:1.02%"
    ),
    "XLRE": (
        "WELL:11.80% PLD:7.91% EQIX:6.37% AMT:5.65% SPG:5.08% PSA:5.07% "
        "VMRK:4.46% O:4.44% VTR:4.38% CBRE:4.37% CCI:3.93% DLR:3.90% "
        "EXR:3.75% IRM:3.41% VICI:3.03% SBAC:2.07% ESS:1.98% KIM:1.92% "
        "HST:1.88% WY:1.65% INVH:1.64% DOC:1.59% CSGP:1.55% MAA:1.50% "
        "REG:1.39%"
    ),
}

_SECTOR_SYMBOLS = {
    f"US:{entry.split(':', 1)[0]}"
    for snapshot in _SECTOR_HOLDINGS.values()
    for entry in snapshot.split()
}

# An unweighted fallback for holdings fetches.
ETF_FALLBACK = {
    "SPY": "AAPL MSFT NVDA AMZN GOOGL AVGO META GOOG TSLA LLY BRK-B JPM V MU AMD JNJ XOM WMT MA ABBV COST CVX PG PLTR CSCO",
    "QQQ": "AAPL MSFT NVDA AMZN TSLA MU AMD META WMT GOOGL SPCX GOOG AVGO COST PLTR CSCO INTC PANW TXN AMGN AMAT NFLX LIN LRCX CRWD",
    "VTI": "AAPL NVDA MSFT AMZN GOOGL AVGO META GOOG LLY TSLA MU BRK-B JPM AMD XOM V JNJ WMT ABBV MA COST CVX PLTR PG CSCO",
    "VUG": "AAPL NVDA MSFT GOOGL AMZN AVGO META GOOG LLY TSLA AMD V MA COST PLTR AMAT PANW LRCX INTC NFLX CRWD GEV ORCL KLAC APH",
    "VTV": "MU JPM BRK-B XOM JNJ WMT ABBV CVX PG CSCO MRK UNH KO BAC HD PM CAT RTX TMO WFC AMGN GS IBM LIN MS",
    "SCHD": "PG HD KO TXN AMGN PEP CVX QCOM COP ABT VZ MRK ACN UNH MO ADP BMY LMT CMCSA BX UPS TGT EOG SLB FAST",
    "XLK": "AAPL MSFT NVDA AVGO AMD MU PLTR CSCO PANW INTC TXN AMAT LRCX IBM CRWD ORCL QCOM APH KLAC ANET ADI CRM ACN MRVL STX",
    "XLF": "BRK-B JPM V MA BAC WFC GS MS C BLK AXP SCHW SPGI PGR CB COF CME MRSH BNY ICE USB BX PNC TRV AJG",
    "SMH": "NVDA TSM AVGO TXN AMD QCOM ADI ASML KLAC AMAT MU SKHY LRCX MRVL INTC CDNS SNPS MPWR NXPI STM TER ARM ALAB MCHP ON",
    "IWM": "GKOS FROG HZN KYMR BTSG TGTX MOG-A UMBF RHP CTRE EAT KRYS PRAX JXN PCVX ONB ALKS VSAT PTGX ANF CYTK HQY COMP SYRE LTH",
    "XLV": "LLY JNJ ABBV MRK UNH TMO AMGN GILD ABT PFE ISRG DHR VRTX BMY MCK MDT SYK CVS REGN MRNA ELV HCA CI COR CAH",
    "XLE": "XOM CVX COP PSX MPC WMB EOG VLO SLB KMI TRGP OKE DVN BKR OXY FANG EQT HAL EXE APA TPL",
    "XLI": "GE RTX CAT GEV UNP DE UBER BA ADP ETN LMT PH MMM CSX GD WM EMR TT PWR HWM UPS JCI CTAS NOC ITW",
    "XLY": "AMZN TSLA HD MCD TJX LOW SBUX BKNG MAR HLT RCL ORLY ABNB GM ROST DASH AZO CVNA F GRMN CMG YUM EBAY NKE DHI",
    "XLP": "WMT COST PG KO PM MO CL TGT MDLZ PEP KMB MNST KDP SYY KR ADM DG EL DLTR CHD HSY CASY VYLR KHC STZ",
    "XLC": "META GOOGL GOOG APP DIS TTWO CMCSA TMUS VZ T LYV NFLX OMC FOXA CHTR RDDT ECHO TKO NWSA FOX SKYD NWS",
    "XLU": "NEE SO DUK CEG AEP D SRE XEL ETR EXC ED VST WEC PEG AEE PCG AWK ATO DTE ES CNP PPL FE EIX CMS",
    "XLB": "LIN NEM VMC ECL SHW CRH APD MLM NUE STLD PPG FCX SW PKG IFF DOW AMCR IP CF BALL LYB AVY ALB MOS",
    "XLRE": "WELL PLD EQIX AMT SPG PSA VMRK O VTR CBRE CCI DLR EXR IRM VICI SBAC ESS KIM HST WY INVH DOC CSGP MAA REG",
}

SZSE_LEADERS = "000858 000333 002594 000001 002415 002475 000651 002352"
CHINEXT_LEADERS = "300750 300059 300760 300274 300124 300308 300014"
STAR_LEADERS = (
    "688981 688041 688256 688111 688012 688271 688008 688036 688169 688009 "
    "688396 688126 688223 688599 688187 688303 688082 688521 688072 688019"
)


@lru_cache(maxsize=1)
def _read_data(mtime: int) -> dict:
    with DATA_PATH.open(encoding="utf-8") as src:
        return json.load(src)


def _data() -> dict:
    try:
        return _read_data(DATA_PATH.stat().st_mtime_ns)
    except FileNotFoundError:
        return {"categories": [], "groups": [], "extra_instruments": {}, "updatedAt": 0}


def load_preset_groups() -> dict:
    return deepcopy(_data())


def _summary(group: dict) -> dict:
    return {key: value for key, value in group.items() if key != "items"}


def _us_sector_etf_group() -> dict:
    items = []
    for ticker, (sector_cn, english_name) in US_SECTORS.items():
        symbol = "US:" + ticker
        item = universe.resolve_instrument(symbol) or universe.instrument(
            symbol, f"{ticker} {sector_cn} ETF", "us", "Yahoo Finance",
            list(universe.YAHOO_INTERVALS), code=ticker)
        items.append({**deepcopy(item), "sectorCn": sector_cn, "englishName": english_name})
    return dict(id="us_sector_etf_11", categoryId="us_sector_etf", name="美股11大行业 ETF",
                shortName="11大行业ETF", benchmarkSymbol="INDEX:SPX", count=len(items),
                source="SPDR Select Sector", updatedAt=_data()["updatedAt"], items=items)


def _sector_constituent_group(ticker: str, *, detail: bool = False) -> dict:
    zh, en = US_SECTORS[ticker]
    snapshot = _SECTOR_HOLDINGS.get(ticker)
    members = (dict(entry.split(":", 1) for entry in snapshot.split()) if snapshot
               else dict.fromkeys(ETF_FALLBACK[ticker].split()))
    group = dict(id=f"sector_{ticker.lower()}", categoryId="us_sector_etf",
                 name=f"{ticker} · {zh} ({en})", shortName=f"{ticker} {zh}",
                 benchmarkSymbol=f"US:{ticker}", count=len(members),
                 source="StockAnalysis", updatedAt=_data()["updatedAt"])
    if detail:
        items = []
        for code, weight in members.items():
            symbol = f"US:{code}"
            item = universe.resolve_instrument(symbol) or _sector_instrument(symbol)
            items.append({**item, "weight": weight})
        group["items"] = items
    return group


def list_preset_group_summaries() -> dict:
    data = _data()
    categories = deepcopy(data["categories"])
    if not any(category["id"] == "us_sector_etf" for category in categories):
        position = next((i + 1 for i, category in enumerate(categories)
                         if category["id"] == "us_etf"), len(categories))
        categories.insert(position, {"id": "us_sector_etf", "label": CATEGORIES["us_sector_etf"]})
    groups = [_summary(group) for group in data["groups"] if group["id"] != "us_sector_etf_11"
              and not (group["id"].startswith("sector_") and group["id"][7:].upper() in US_SECTORS)]
    groups.append(_summary(_us_sector_etf_group()))
    groups.extend(_sector_constituent_group(ticker) for ticker in US_SECTORS)
    return {"categories": categories,
            "groups": groups,
            "updatedAt": data["updatedAt"]}


def _sector_instrument(symbol: str) -> dict:
    code = symbol.split(":", 1)[1]
    return universe.instrument(symbol, code, "us", "Yahoo Finance",
                               list(universe.YAHOO_INTERVALS), code=code)


def get_preset_instrument(symbol: str) -> dict | None:
    item = _data()["extra_instruments"].get(symbol)
    if item is not None:
        return deepcopy(item)
    return _sector_instrument(symbol) if symbol in _SECTOR_SYMBOLS else None


def get_preset_group(group_id: str) -> dict | None:
    if group_id == "us_sector_etf_11":
        return _us_sector_etf_group()
    if group_id.startswith("sector_"):
        ticker = group_id[7:].upper()
        if ticker in US_SECTORS:
            return _sector_constituent_group(ticker, detail=True)
    data = _data()
    for group in data["groups"]:
        if group["id"] != group_id:
            continue
        items = []
        extras = data["extra_instruments"]
        for member in group["items"]:
            symbol = member["symbol"]
            item = universe.resolve_instrument(symbol) or extras.get(symbol)
            if item is not None:
                items.append({**deepcopy(item), **member})
        return {**_summary(group), "updatedAt": data["updatedAt"], "items": items}
    return None


def _clean(parts) -> str:
    return " ".join("".join(parts).split())


class _Page(HTMLParser):
    """Read table cells and the Nikkei list's exchange links."""
    def __init__(self):
        super().__init__()
        self.tables = []
        self.table_stack = []
        self.lists = []
        self.jp = []
        self.sup = 0

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "sup":
            self.sup += 1
        if tag == "li":
            self.lists.append(([], []))
        if tag == "table":
            rows = []
            self.tables.append((attrs.get("id"), rows))
            self.table_stack.append([rows, None, None])
        if tag == "a" and self.lists and "href" in attrs:
            href = urlsplit(attrs["href"])
            if href.hostname == "www2.jpx.co.jp":
                codes = parse_qs(href.query).get("topSearchStr", [])
                self.lists[-1][1].extend(codes)
        if not self.table_stack:
            return
        table = self.table_stack[-1]
        if tag == "tr":
            table[1] = []
            table[0].append(table[1])
        elif tag in {"th", "td"} and table[1] is not None:
            cell = ([], [])
            table[1].append(cell)
            table[2] = cell
        elif tag == "a" and table[2] is not None and "href" in attrs:
            table[2][1].append(attrs["href"])

    def handle_endtag(self, tag):
        if tag == "sup" and self.sup:
            self.sup -= 1
        if tag == "li" and self.lists:
            parts, codes = self.lists.pop()
            name = re.split(r"\(\s*TYO\s*:", _clean(parts), maxsplit=1)[0].strip()
            self.jp.extend((code, name) for code in codes)
        if not self.table_stack:
            return
        if tag == "table":
            self.table_stack.pop()
        elif tag in {"th", "td", "tr"}:
            self.table_stack[-1][2] = None

    def handle_data(self, value):
        if self.sup:
            return
        if self.lists:
            self.lists[-1][0].append(value)
        if self.table_stack and self.table_stack[-1][2] is not None:
            self.table_stack[-1][2][0].append(value)


def _page(html: str) -> _Page:
    parser = _Page()
    parser.feed(html)
    parser.close()
    return parser


def _table_rows(page, columns, table_id=None):
    """Yield cells for the first table with the requested headings."""
    for found_id, rows in page.tables:
        if table_id is not None and found_id != table_id:
            continue
        for index, row in enumerate(rows[:3]):
            heads = [_clean(text).casefold() for text, _ in row]
            indexes = [next((i for i, head in enumerate(heads) if head in choices), -1)
                       for choices in columns]
            if -1 not in indexes:
                return [tuple((_clean(body[i][0]), body[i][1]) for i in indexes)
                        for body in rows[index + 1:] if len(body) > max(indexes)]
    return []


def _download(url: str) -> str:
    response = requests.get(url, headers=HEADERS, timeout=(5, 15))
    response.raise_for_status()
    response.encoding = "utf-8"
    return response.text


def _wiki_members(path, ticker_headers, name_headers, *, table_id="constituents"):
    page = _page(_download(WIKI + path))
    return _table_rows(page, (ticker_headers, name_headers), table_id)


def _cn_members(catalog: set[str]) -> dict:
    import baostock as bs

    def members(query, count):
        result = query()
        symbols = []
        while result.error_code == "0" and result.next():
            symbols.append(result.get_row_data()[result.fields.index("code")])
        if result.error_code != "0":
            raise RuntimeError(f"{query.__name__}: {result.error_msg}")
        invalid = {s for s in symbols if s not in catalog or not re.fullmatch(r"(?:sh|sz)\.\d{6}", s)}
        if len(set(symbols)) != count or len(symbols) != count or invalid:
            raise RuntimeError(f"{query.__name__}: expected {count} distinct catalog stocks; "
                               f"got {len(set(symbols))}, invalid: {sorted(invalid)}")
        return symbols

    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(f"BaoStock login: {login.error_msg}")
    try:
        hs300 = members(bs.query_hs300_stocks, 300)
        zz500 = members(bs.query_zz500_stocks, 500)
        sse50 = members(bs.query_sz50_stocks, 50)
    finally:
        bs.logout()

    def lead(codes, prefix):
        symbols = [f"{prefix}.{code}" for code in codes.split()]
        missing = set(symbols) - catalog
        if missing:
            raise RuntimeError(f"Missing A-share leaders in catalog: {sorted(missing)}")
        return symbols

    def with_prefix(symbols, prefix):
        return [symbol for symbol in symbols if symbol.startswith(prefix)]

    sse = list(dict.fromkeys(sse50 + with_prefix(hs300, "sh.60")))
    supplemental = (s for s in with_prefix(zz500, "sh.60") if s not in sse)
    sse += list(supplemental)[:max(0, 120 - len(sse))]
    szse = list(dict.fromkeys(lead(SZSE_LEADERS, "sz") + with_prefix(hs300 + zz500, "sz.00")))[:120]
    chinext = list(dict.fromkeys(lead(CHINEXT_LEADERS, "sz") + with_prefix(hs300 + zz500, "sz.30")))
    star = list(dict.fromkeys(lead(STAR_LEADERS, "sh") + with_prefix(hs300 + zz500, "sh.688")))
    return dict(cn_hs300=hs300, cn_zz500=zz500, cn_sse=sse,
                cn_szse=szse, cn_chinext=chinext, cn_star=star)


def _index_members(group_id: str):
    ticker = ("ticker", "symbol")
    company = ("company", "company name", "name", "security")
    pages = {
        "hk_hsi": "Hang_Seng_Index",
        "kr_kospi": "KOSPI_200",
        "in_nifty50": "NIFTY_50",
        "eu_dax": "DAX",
        "eu_ftse100": "FTSE_100_Index",
        "eu_stoxx50": "EURO_STOXX_50",
        "us_spx500": "List_of_S%26P_500_companies",
    }
    if group_id == "jp_n225":
        page = _page(_download(WIKI + "Nikkei_225"))
        if page.jp:
            return [(code, name, []) for code, name in page.jp]
        rows = _table_rows(page, (ticker + ("code",), company), "constituents")
    elif group_id == "us_ndx100":
        rows = _wiki_members("Nasdaq-100", ticker, company)
        if not rows:
            # Wikipedia moved the table from the index article to this linked page.
            rows = _wiki_members("List_of_NASDAQ-100_companies", ticker, company, table_id=None)
    else:
        rows = _wiki_members(pages[group_id], ticker, company)
    return [(code, name, links) for (code, links), (name, _) in rows]


def _yahoo_symbol(group_id: str, raw: str, links: list[str]):
    code = raw.upper().strip()
    if group_id == "hk_hsi":
        match = re.fullmatch(r"(?:(?:SEHK|HKEX)\s*:\s*)?(\d{1,5})", code)
        if match and int(match[1]) > 0:
            local = f"{int(match[1]):04d}"
            return f"HK:{local}", f"{local}.HK", "hk"
    elif group_id == "jp_n225":
        if re.fullmatch(r"[0-9][0-9A-Z]{3}", code):
            return f"JP:{code}", f"{code}.T", "jp"
    elif group_id == "kr_kospi":
        # KRX also issues six-character codes with letters for newer listings.
        match = re.fullmatch(r"(?:KRX\s*:\s*)?(\d{1,6}|[0-9][0-9A-Z]{5})", code)
        if match:
            local = match[1].zfill(6)
        else:
            link = re.search(r"(?:KRX[:/]|[?&](?:code|sym)=)([0-9A-Z]{6})(?![0-9A-Z])",
                             " ".join(links), re.IGNORECASE)
            local = link[1].upper() if link else None
        if local:
            return f"KR:{local}", f"{local}.KS", "asia"
    elif group_id == "in_nifty50":
        if re.fullmatch(r"[A-Z0-9][A-Z0-9&-]{0,19}", code):
            return f"IN:{code}", f"{code}.NS", "asia"
    elif group_id.startswith("eu_"):
        if group_id == "eu_dax":
            code = re.sub(r"\.[A-Z]{2}$", "", code)
            code = code.replace(".", "-") + ".DE"
        elif group_id == "eu_ftse100":
            code = code.removesuffix(".L").strip(".").replace(".", "-") + ".L"
        if re.fullmatch(r"[A-Z0-9][A-Z0-9-]{0,13}\.(?:L|DE|PA|AS|MC|MI|HE|BR)", code):
            return f"EU:{code}", code, "eu"
    else:
        code = code.replace(".", "-")
        if re.fullmatch(r"[A-Z][A-Z0-9-]{0,11}", code):
            return f"US:{code}", code, "us"
    return None


_WEIGHT = re.compile(r"\d+(?:\.\d+)?%")
_NON_STOCK = {"CASH", "USD", "US DOLLAR", "OTHER", "N/A", "NONE", "-", "—"}


def _live_etf_members(html: str, catalog: set[str]) -> list[dict]:
    rows = _table_rows(_page(html), (("symbol", "ticker"), ("company name", "company", "name"),
                                     ("weight", "% weight", "weight% weight", "weightportfolio weight")))
    items = {}
    for (raw, links), _, (weight, _) in rows:
        ticker = raw.upper().replace(".", "-")
        symbol = "US:" + ticker
        if (ticker not in _NON_STOCK and re.fullmatch(r"[A-Z][A-Z0-9-]{0,11}", ticker)
                and symbol in catalog and _WEIGHT.fullmatch(weight)
                and any(urlsplit(href).path.startswith("/stocks/") for href in links)):
            items.setdefault(symbol, {"symbol": symbol, "weight": weight})
    return list(items.values())[:30]


def _etf_members(ticker: str, catalog: set[str]):
    path = f"/etf/{ticker.lower()}/holdings/"
    url = "https://stockanalysis.com" + path
    best = []
    for candidate in (url, url + "?p=1", "https://www.stockanalysis.com" + path):
        try:
            live = _live_etf_members(_download(candidate), catalog)
        except requests.RequestException:
            continue
        if len(live) >= 20:
            return live, "StockAnalysis"
        if len(live) > len(best):
            best = live
    known = {item["symbol"] for item in best}
    for code in ETF_FALLBACK[ticker].split():
        symbol = f"US:{code}"
        if symbol in catalog and symbol not in known:
            best.append({"symbol": symbol})
            known.add(symbol)
        if len(best) >= 25:
            break
    return best, "StockAnalysis (fallback)"


def _build_data() -> dict:
    catalog = {item["symbol"] for rows in universe._groups().values() for item in rows}
    if not catalog:
        raise RuntimeError(f"Catalog is missing or empty: {universe.CATALOG}")
    resolved = universe.instruments()
    extra = {}
    groups = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        jobs = {
            group_id: (
                pool.submit(_etf_members, short, catalog) if category == "us_etf"
                else pool.submit(_index_members, group_id)
            )
            for group_id, category, _, short, _, _, _ in GROUPS
            if not group_id.startswith("cn_")
        }
        cn = _cn_members(catalog)
        for group_id, category, name, short, benchmark, minimum, maximum in GROUPS:
            if group_id in cn:
                items = [{"symbol": symbol} for symbol in cn[group_id]]
                source = "BaoStock"
            elif category == "us_etf":
                items, source = jobs[group_id].result()
            else:
                members = {}
                for raw, company, links in jobs[group_id].result():
                    candidate = _yahoo_symbol(group_id, raw, links)
                    if candidate is None:
                        if raw and company:
                            raise RuntimeError(f"{group_id}: invalid constituent code {raw!r}")
                        continue
                    symbol, code, market = candidate
                    if symbol not in catalog:
                        label = f"{code} {company}" if company and company != code else code
                        extra.setdefault(symbol, universe.instrument(
                            symbol, label, market, "Yahoo Finance", list(universe.YAHOO_INTERVALS), code=code))
                    members[symbol] = {"symbol": symbol}
                items = list(members.values())
                source = "Wikipedia"
            if len(items) < minimum or (maximum is not None and len(items) > maximum):
                raise RuntimeError(f"{group_id}: got {len(items)}, expected {minimum}–{maximum or '∞'}")
            if benchmark not in resolved:
                raise RuntimeError(f"{group_id}: unknown benchmark {benchmark}")
            groups.append(dict(id=group_id, categoryId=category, name=name, shortName=short,
                               benchmarkSymbol=benchmark, count=len(items), source=source, items=items))
    updated_at = int(time.time() * 1000)
    groups.append({**_us_sector_etf_group(), "updatedAt": updated_at})
    return {"categories": [{"id": key, "label": label} for key, label in CATEGORIES.items()],
            "groups": groups, "extra_instruments": extra, "updatedAt": updated_at}


def _write_data(data: dict) -> None:
    temp = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=DATA_PATH.parent,
                                prefix=f".{DATA_PATH.name}.", delete=False) as dst:
            temp = Path(dst.name)
            json.dump(data, dst, ensure_ascii=False, separators=(",", ":"))
            dst.write("\n")
            os.fchmod(dst.fileno(), 0o644)
        temp.replace(DATA_PATH)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh", action="store_true", required=True)
    parser.parse_args()
    data = _build_data()
    _write_data(data)
    for group in data["groups"]:
        examples = ", ".join(item["symbol"] for item in group["items"][:3])
        print(f"{group['id']}\t{group['name']}\t{group['count']}\t{examples}\t{group['source']}")


if __name__ == "__main__":
    main()

