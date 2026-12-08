"""Refresh the preset index and ETF holdings dataset, and manage customized views."""
from __future__ import annotations

import argparse
import csv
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
from uuid import uuid4

import requests

from . import db, universe
from .config import intervals_for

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
    ("us_dji", "us_index", "道琼斯30 (DJI)", "DJI", "INDEX:DJI", 28, 32),
    ("us_rut2000", "us_index", "罗素2000 (RUT2000)", "罗素2000", "INDEX:RUT", 1500, 2200),
    ("us_ixic", "us_index", "纳斯达克综合 (IXIC)", "纳指综合", "INDEX:IXIC", 2000, 4500),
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
ETF_CN_LABELS: dict[str, str] = {
    **ETFS,
    "MAGS": "美股七巨头",
    "QUAL": "美国质量因子",
    "MTUM": "美国动量因子",
    "DBC": "大宗商品指数",
    "USMV": "美国低波动因子",
    "MOAT": "晨星宽护城河",
    "RSP": "标普500等权重",
    "VOO": "标普500",
    "IVV": "标普500",
    "DIA": "道琼斯30",
    "SOXX": "费城半导体",
    "ARKK": "方舟创新",
    "TLT": "20年期美债",
    "GLD": "黄金",
    "SLV": "白银",
    "USO": "原油",
    "HYG": "高收益公司债",
    "LQD": "投资级公司债",
    "KWEB": "中概互联",
    "FXI": "中国大盘股",
    "EEM": "新兴市场",
    "EFA": "发达市场",
    "VNQ": "美国房地产",
    "XBI": "生物科技",
    **{k: f"{zh}板块" for k, (zh, _) in US_SECTORS.items()},
}
US_INDEX_GROUPS = {benchmark: group_id for group_id, category, _, _, benchmark, _, _ in GROUPS
                   if category == "us_index"}
NEW_US_INDEX_GROUPS = {"us_dji", "us_rut2000", "us_ixic"}
DJI_FALLBACK = (
    "AAPL", "AMGN", "AMZN", "AXP", "BA", "CAT", "CRM", "CSCO", "CVX", "DIS",
    "GS", "HD", "HON", "IBM", "JNJ", "JPM", "KO", "MCD", "MMM", "MRK",
    "MSFT", "NKE", "NVDA", "PG", "SHW", "TRV", "UNH", "V", "VZ", "WMT",
)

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


def _builtin_groups() -> dict[str, dict]:
    groups = {group["id"]: group for group in _data()["groups"]}
    groups["us_sector_etf_11"] = _us_sector_etf_group()
    groups.update((f"sector_{ticker.lower()}", _sector_constituent_group(ticker))
                  for ticker in US_SECTORS)
    return groups


def _builtin_group(group_id: str) -> dict | None:
    if group_id == "us_sector_etf_11":
        return _us_sector_etf_group()
    if group_id.startswith("sector_") and group_id[7:].upper() in US_SECTORS:
        return _sector_constituent_group(group_id[7:].upper(), detail=True)
    return next((group for group in _data()["groups"] if group["id"] == group_id), None)


def _categories(state: dict, groups=()) -> list[dict]:
    categories = {category["id"]: dict(category) for category in _data()["categories"]}
    if "us_sector_etf" not in categories:
        before = list(categories)
        position = before.index("us_etf") + 1 if "us_etf" in categories else len(before)
        before.insert(position, "us_sector_etf")
        categories["us_sector_etf"] = {"id": "us_sector_etf", "label": CATEGORIES["us_sector_etf"]}
        categories = {key: categories[key] for key in before}
    for category in state["customCategories"]:
        categories.setdefault(category["id"], {**category, "isCustom": True})

    visible = {}
    referenced = {group["categoryId"] for group in groups}
    for key, category in categories.items():
        override = state["categoryOverrides"].get(key, {})
        if not override.get("deleted") or key in referenced:
            visible[key] = dict(category, label=override.get("label", category["label"]),
                                isModified=bool(override.get("label")))
    for group in groups:
        key = group["categoryId"]
        visible.setdefault(key, {"id": key, "label": CATEGORIES.get(key, key)})
    return list(visible.values())


def _merge_group(group_id: str, builtin: dict | None, state: dict) -> dict | None:
    override = state["groupOverrides"].get(group_id, {})
    custom = state["customGroups"].get(group_id)
    if override.get("deleted") or (custom is None and builtin is None):
        return None
    group = dict(custom if custom is not None else builtin)
    if custom is None:
        group.update({key: override[key] for key in
                      ("name", "shortName", "categoryId", "benchmarkSymbol", "updatedAt", "items")
                      if key in override})
    if "items" in group:
        group["count"] = len(group["items"])
    return dict(group, id=group_id, isCustom=custom is not None,
                isModified=custom is None and bool(override), canEdit=True, canDelete=True)


def list_preset_group_summaries() -> dict:
    state = db.load_preset_groups_state()
    builtins = _builtin_groups()
    groups = []
    for group_id in dict.fromkeys([*builtins, *state["customGroups"]]):
        group = _merge_group(group_id, builtins.get(group_id), state)
        if group is not None:
            groups.append(_summary(group))
    return {"categories": _categories(state, groups), "groups": groups,
            "updatedAt": _data()["updatedAt"],
            "hasCustomChanges": any(state[key] for key in db.DEFAULT_PRESET_GROUPS_STATE)}


def _sector_instrument(symbol: str) -> dict:
    code = symbol.split(":", 1)[1]
    return universe.instrument(symbol, code, "us", "Yahoo Finance",
                               list(universe.YAHOO_INTERVALS), code=code)


def _infer_fallback_instrument(symbol: str) -> dict | None:
    if re.fullmatch(r"US:[A-Z][A-Z0-9-]{0,19}", symbol):
        return _sector_instrument(symbol)
    if re.fullmatch(r"HK:[0-9]{1,5}", symbol):
        code = f"{int(symbol[3:]):04d}.HK"
        return universe.instrument(symbol, code, "hk", "Yahoo Finance",
                                   list(universe.YAHOO_INTERVALS), code=code)
    if re.fullmatch(r"(sh|sz|bj)\.[0-9]{6}", symbol):
        return universe.instrument(symbol, symbol, "cn", "BaoStock", intervals_for("cn"))
    if re.fullmatch(r"FX:[A-Z]{3}/[A-Z]{3}", symbol):
        pair = symbol[3:]
        return universe.instrument(symbol, pair, "fx", "Twelve Data",
                                   list(universe.YAHOO_INTERVALS), code=pair)
    return None


def get_preset_instrument(symbol: str) -> dict | None:
    item = _data()["extra_instruments"].get(symbol)
    if item is not None:
        return deepcopy(item)
    if symbol in _SECTOR_SYMBOLS:
        return _sector_instrument(symbol)
    # universe.resolve_instrument calls this function for catalog misses.
    state = db.load_preset_groups_state()
    for groups in (state["customGroups"], state["groupOverrides"]):
        for group_id, group in groups.items():
            if state["groupOverrides"].get(group_id, {}).get("deleted"):
                continue
            for item in group.get("items", []):
                if item["symbol"] == symbol:
                    fallback = _infer_fallback_instrument(symbol)
                    if fallback or all(key in item for key in ("code", "name", "market", "source", "intervals")):
                        fields = ("symbol", "code", "name", "label", "market", "source", "intervals", "chart", "unit")
                        return {**(fallback or {}), **{key: item[key] for key in fields if key in item}}
    return None


def _normalize_symbol_input(raw: str) -> str:
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("symbol is required")
    raw = raw.strip()
    instrument = universe.resolve_instrument(raw)
    if instrument is not None:
        return instrument["symbol"]
    if re.fullmatch(r"(sh|sz|bj)\.[0-9]{6}", raw, re.IGNORECASE):
        symbol = raw.lower()
    elif ":" in raw:
        symbol = raw if raw.startswith("FORMULA:") else raw.upper()
        if symbol.startswith("US:"):
            symbol = symbol.replace(".", "-")
        if re.fullmatch(r"HK:[0-9]{1,5}", symbol):
            symbol = f"HK:{int(symbol[3:]):04d}"
    elif re.fullmatch(r"[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z])?", raw):
        symbol = "US:" + raw.upper().replace(".", "-")
    else:
        symbol = raw.upper()
    instrument = universe.resolve_instrument(symbol) if symbol != raw else None
    return instrument["symbol"] if instrument is not None else symbol


def _normalize_items(items, *, previous=(), limit=None, skip_unresolved=False) -> list[dict]:
    prior = {item["symbol"]: item for item in previous}
    normalized = {}
    extras = _data()["extra_instruments"]
    for raw in items:
        entry = raw if isinstance(raw, dict) else {"symbol": raw}
        symbol = _normalize_symbol_input(entry.get("symbol", ""))
        if symbol in normalized:
            continue
        instrument = universe.resolve_instrument(symbol) or extras.get(symbol) or _infer_fallback_instrument(symbol)
        if instrument is None:
            instrument = prior.get(symbol)
            if instrument is None and all(key in entry for key in ("code", "name", "market", "source", "intervals")):
                instrument = entry
        if instrument is None:
            if skip_unresolved:
                continue
            raise ValueError(f"无法识别证券 {symbol}")
        normalized[symbol] = {**instrument, **prior.get(symbol, {}), **entry, "symbol": symbol}
        if limit is not None and len(normalized) >= limit:
            break
    return list(normalized.values())


def _group_detail(group_id: str, state: dict) -> dict | None:
    group = _merge_group(group_id, _builtin_group(group_id), state)
    if group is not None:
        group["items"] = _normalize_items(group.get("items", []), skip_unresolved=True)
        group["count"] = len(group["items"])
    return group


def get_preset_group(group_id: str) -> dict | None:
    return _group_detail(group_id, db.load_preset_groups_state())


def etf_group_display_name(ticker: str) -> tuple[str, str]:
    ticker = ticker.upper()
    cn_label = ETF_CN_LABELS.get(ticker)
    return (cn_label, f"{ticker} · {cn_label} ETF 主要持仓") if cn_label else ("", "")


def resolve_etf_constituents(symbol_or_ticker: str, limit: int = 25) -> dict:
    index_symbol = symbol_or_ticker.strip().upper() if isinstance(symbol_or_ticker, str) else ""
    if ":" not in index_symbol:
        index_symbol = f"INDEX:{index_symbol}"
    index_group = US_INDEX_GROUPS.get(index_symbol)
    symbol = index_symbol if index_group else _normalize_symbol_input(symbol_or_ticker)
    ticker = symbol.split(":", 1)[-1]
    limit = max(1, min(100, limit))
    instrument = universe.resolve_instrument(symbol)
    name = instrument["name"] if instrument else ticker
    source, items = "none", []
    ids = {f"etf_{ticker.lower()}", f"sector_{ticker.lower()}"}
    if index_group:
        ids = {index_group}
    data_groups = [
        group for group in _data()["groups"]
        if group["id"] != "us_sector_etf_11" and
        (group.get("benchmarkSymbol") == symbol or group["id"] in ids)
    ]
    data_groups.sort(key=lambda group: group["id"] not in ids)
    if symbol == f"US:{ticker}" and ticker in US_SECTORS:
        data_groups.append(_sector_constituent_group(ticker, detail=True))
    for group in data_groups:
        items = _normalize_items(group.get("items", []), limit=limit, skip_unresolved=True)
        if items:
            source, name = group.get("source") or "preset_groups", group["name"]
            break
    if not items and symbol == f"US:{ticker}":
        if ticker in ETF_FALLBACK:
            items = _normalize_items(ETF_FALLBACK[ticker].split(), limit=limit)
            source = "preset_groups"
        elif re.fullmatch(r"[A-Z][A-Z0-9-]{0,19}", ticker):
            from . import fundamentals

            profile = fundamentals._fetch_etf_profile(symbol, ticker, instrument)
            items = _normalize_items(profile["holdings"], limit=limit, skip_unresolved=True)
            source = profile["source"]
            if not items:
                members, source = _etf_members(ticker, set(universe.instruments()))
                items = _normalize_items(members, limit=limit, skip_unresolved=True)
    for item in items:
        item.setdefault("weight", None)
    cn_label, suggested_name = etf_group_display_name(ticker)
    return {"ok": bool(items), "symbol": symbol, "ticker": ticker, "etfName": name,
            "source": source if items else "none", "count": len(items), "items": items,
            "cnLabel": cn_label, "suggestedGroupName": suggested_name}


def _select_category(state: dict, category_id: str, label: str) -> str:
    categories = _categories(state)
    label = label.strip()
    category_id = category_id.strip()
    if label:
        existing = next((cat["id"] for cat in categories if cat["label"] == label), None)
        if existing:
            return existing
        category_id = f"custom_cat_{uuid4().hex[:8]}"
    elif category_id and not any(cat["id"] == category_id for cat in categories):
        raise ValueError("分类不存在")
    elif category_id:
        return category_id
    else:
        category_id, label = "custom", "自定义分组"
        if any(cat["id"] == category_id for cat in categories):
            return category_id
        state["categoryOverrides"].pop(category_id, None)
        if any(cat["id"] == category_id for cat in state["customCategories"]):
            return category_id
    state["customCategories"].append({"id": category_id, "label": label, "isCustom": True})
    return category_id


def rename_preset_category(category_id: str, label: str) -> dict:
    label = label.strip()
    if not label:
        raise ValueError("分类名称不能为空")
    with db.edit_preset_groups_state() as state:
        category = next((cat for cat in state["customCategories"] if cat["id"] == category_id), None)
        now = int(time.time() * 1000)
        if category is not None:
            category.update(label=label, updatedAt=now)
        elif any(cat["id"] == category_id for cat in _categories(state)):
            state["categoryOverrides"].setdefault(category_id, {}).update(label=label, updatedAt=now)
        else:
            raise KeyError(category_id)
    return {"ok": True, "id": category_id, "label": label, **list_preset_group_summaries()}


def _require_group(group_id: str, state: dict) -> dict:
    group = _group_detail(group_id, state)
    if group is None:
        raise KeyError(group_id)
    return group


def create_preset_group(
    name: str, short_name: str = "", category_id: str = "", new_category_label: str = "",
    benchmark_symbol: str = "", items: list[dict | str] | None = None,
    auto_fill_constituents: bool = True, limit: int = 25,
) -> dict:
    name = name.strip()
    if not name:
        raise ValueError("分组名称不能为空")
    benchmark = _normalize_symbol_input(benchmark_symbol) if benchmark_symbol.strip() else ""
    items = _normalize_items(items or [])
    filled = []
    source = "none"
    if not items and benchmark and auto_fill_constituents:
        result = resolve_etf_constituents(benchmark, limit)
        filled, source = result["items"], result["source"]
    with db.edit_preset_groups_state() as state:
        category = _select_category(state, category_id, new_category_label)
        group_id = f"custom_{uuid4().hex[:8]}"
        while group_id in state["customGroups"] or _builtin_group(group_id) is not None:
            group_id = f"custom_{uuid4().hex[:8]}"
        state["customGroups"][group_id] = dict(
            id=group_id, name=name, shortName=short_name.strip(), categoryId=category,
            benchmarkSymbol=benchmark, items=items or filled, count=len(items or filled),
            source=source if filled else "custom", updatedAt=int(time.time() * 1000),
        )
        group = _require_group(group_id, state)
    return dict(group, autoFilledCount=len(filled), autoFillSource=source)


def _save_group_changes(group: dict, state: dict, changes: dict) -> dict:
    if changes:
        target = state["customGroups"] if group["isCustom"] else state["groupOverrides"]
        record = target.setdefault(group["id"], {})
        record.update(changes, updatedAt=int(time.time() * 1000))
        if group["isCustom"] and "items" in changes:
            record["count"] = len(changes["items"])
    return _require_group(group["id"], state)


def update_preset_group(
    group_id: str, name: str | None = None, short_name: str | None = None,
    category_id: str | None = None, new_category_label: str | None = None,
    benchmark_symbol: str | None = None, items: list[dict | str] | None = None,
) -> dict:
    with db.edit_preset_groups_state() as state:
        group = _require_group(group_id, state)
        changes = {}
        if name is not None:
            if not name.strip():
                raise ValueError("分组名称不能为空")
            changes["name"] = name.strip()
        if short_name is not None:
            changes["shortName"] = short_name.strip()
        if category_id is not None or (new_category_label or "").strip():
            changes["categoryId"] = _select_category(state, category_id or "", new_category_label or "")
        if benchmark_symbol is not None:
            changes["benchmarkSymbol"] = (
                _normalize_symbol_input(benchmark_symbol) if benchmark_symbol.strip() else ""
            )
        if items is not None:
            changes["items"] = _normalize_items(items, previous=group["items"])
        return _save_group_changes(group, state, changes)


def add_items_to_preset_group(
    group_id: str, symbols: list[dict | str], auto_fill_etf: bool = False,
    mode: str = "add_both", limit: int = 25,
) -> dict:
    if mode not in {"add_symbol", "append_constituents", "add_both"}:
        raise ValueError("invalid ETF add mode")
    _require_group(group_id, db.load_preset_groups_state())
    candidates = []
    for item in _normalize_items(symbols):
        result = resolve_etf_constituents(item["symbol"], limit) if auto_fill_etf and mode != "add_symbol" else None
        if not result or not result["ok"] or mode == "add_both":
            candidates.append((item, None))
        if result and result["ok"]:
            candidates.extend((member, result["source"]) for member in result["items"])
    with db.edit_preset_groups_state() as state:
        group = _require_group(group_id, state)
        seen = {item["symbol"] for item in group["items"]}
        added, sources = [], []
        for item, source in candidates:
            if item["symbol"] not in seen:
                seen.add(item["symbol"])
                added.append(item)
                if source:
                    sources.append(source)
        if added:
            group = _save_group_changes(group, state, {"items": group["items"] + added})
    return {"group": group, "addedCount": len(added), "autoFilledCount": len(sources),
            "autoFillSource": ", ".join(dict.fromkeys(sources)) or "none"}


def remove_item_from_preset_group(group_id: str, symbol: str) -> dict:
    symbol = _normalize_symbol_input(symbol)
    with db.edit_preset_groups_state() as state:
        group = _require_group(group_id, state)
        items = [item for item in group["items"] if item["symbol"] != symbol]
        changes = {"items": items} if len(items) != len(group["items"]) else {}
        return _save_group_changes(group, state, changes)


def delete_preset_group(group_id: str) -> dict:
    with db.edit_preset_groups_state() as state:
        if group_id in state["customGroups"]:
            del state["customGroups"][group_id]
            state["groupOverrides"].pop(group_id, None)
        elif _builtin_group(group_id) is not None:
            state["groupOverrides"][group_id] = {"deleted": True, "updatedAt": int(time.time() * 1000)}
        else:
            raise KeyError(group_id)
    return {"ok": True, "deletedId": group_id}


def reset_preset_groups(group_id: str | None = None, keep_custom: bool = True) -> dict:
    with db.edit_preset_groups_state() as state:
        if group_id is not None:
            state["groupOverrides"].pop(group_id, None)
        else:
            state["groupOverrides"].clear()
            state["categoryOverrides"].clear()
            if not keep_custom:
                state["customGroups"].clear()
                state["customCategories"].clear()
    return {"ok": True, **list_preset_group_summaries()}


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


def _tv_index_members(symbolset: str, limit: int = 4500) -> list[tuple[str, str, list[str]]]:
    response = requests.post(
        "https://scanner.tradingview.com/america/scan",
        headers=HEADERS,
        json={
            "symbols": {"symbolset": [symbolset]},
            "columns": ["name", "description", "market_cap_basic"],
            "sort": {"sortBy": "market_cap_basic", "sortOrder": "desc"},
            "range": [0, limit],
        },
        timeout=(5, 25),
    )
    response.raise_for_status()
    members = []
    for row in response.json().get("data") or []:
        values = row.get("d") or []
        ticker = str(values[0] or "").strip() if values else ""
        if ticker:
            company = str(values[1]).strip() if len(values) > 1 and values[1] else ""
            members.append((ticker, company or ticker, []))
    return members


def _nasdaq_listed_members() -> list[tuple[str, str, list[str]]]:
    rows = csv.DictReader(_download(universe.US_NASDAQ_URL).splitlines(), delimiter="|")
    members = []
    for row in rows:
        if row["Test Issue"] != "N" or row["ETF"] != "N":
            continue
        symbol = row["Symbol"]
        if not re.fullmatch(r"[A-Z]{1,5}", symbol):
            continue
        name = row["Security Name"].strip()
        if len(symbol) == 5 and symbol[-1] in "WRU" and re.search(r"\b(?:warrants?|rights?|units?)\b", name, re.I):
            continue
        members.append((symbol, name, []))
    return members


def _index_members(group_id: str) -> tuple[list[tuple[str, str, list[str]]], str]:
    ticker = ("ticker", "symbol")
    company = ("company", "company name", "name", "security")
    if group_id == "us_dji":
        try:
            rows = _wiki_members("Dow_Jones_Industrial_Average", ticker, company, table_id=None)
        except requests.RequestException:
            rows = []
        wiki = [(code, name, links) for (code, links), (name, _) in rows]
        if len({candidate[0] for code, _, links in wiki if (candidate := _yahoo_symbol(group_id, code, links))}) >= 28:
            return wiki, "Wikipedia"
        try:
            scanner = _tv_index_members("SYML:DJ;DJI", 50)
        except requests.RequestException:
            scanner = []
        if len({candidate[0] for code, _, links in scanner if (candidate := _yahoo_symbol(group_id, code, links))}) >= 28:
            return scanner, "TradingView"
        return [(code, code, []) for code in DJI_FALLBACK], "DJI fallback"
    if group_id == "us_rut2000":
        return _tv_index_members("SYML:TVC;RUT", 2500), "TradingView"
    if group_id == "us_ixic":
        try:
            scanner = _tv_index_members("SYML:NASDAQ;IXIC", 4500)
        except requests.RequestException:
            scanner = []
        if len(scanner) >= 2000:
            return scanner, "TradingView"
        return _nasdaq_listed_members(), "Nasdaq Trader"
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
            return [(code, name, []) for code, name in page.jp], "Wikipedia"
        rows = _table_rows(page, (ticker + ("code",), company), "constituents")
    elif group_id == "us_ndx100":
        rows = _wiki_members("Nasdaq-100", ticker, company)
        if not rows:
            # Wikipedia moved the table from the index article to this linked page.
            rows = _wiki_members("List_of_NASDAQ-100_companies", ticker, company, table_id=None)
    else:
        rows = _wiki_members(pages[group_id], ticker, company)
    return [(code, name, links) for (code, links), (name, _) in rows], "Wikipedia"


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
        if group_id in NEW_US_INDEX_GROUPS and re.search(r"[./-][WRU]$", code):
            return None
        code = code.replace(".", "-").replace("/", "-")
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
    for code in ETF_FALLBACK.get(ticker, "").split():
        symbol = f"US:{code}"
        if symbol in catalog and symbol not in known:
            best.append({"symbol": symbol})
            known.add(symbol)
        if len(best) >= 25:
            break
    return best, "StockAnalysis (fallback)"


def _build_data(only: set[str] | None = None) -> dict:
    catalog = {item["symbol"] for rows in universe._groups().values() for item in rows}
    if not catalog:
        raise RuntimeError(f"Catalog is missing or empty: {universe.CATALOG}")
    resolved = universe.instruments()
    existing_data = _data()
    existing_groups = {g["id"]: deepcopy(g) for g in existing_data.get("groups", [])}
    extra = deepcopy(existing_data.get("extra_instruments", {})) if only else {}
    groups = []
    need_cn = any(gid.startswith("cn_") and (not only or gid in only) for gid, *_ in GROUPS)
    with ThreadPoolExecutor(max_workers=6) as pool:
        jobs = {
            group_id: (
                pool.submit(_etf_members, short, catalog) if category == "us_etf"
                else pool.submit(_index_members, group_id)
            )
            for group_id, category, _, short, _, _, _ in GROUPS
            if not group_id.startswith("cn_") and (not only or group_id in only)
        }
        cn = _cn_members(catalog) if need_cn else {}
        for group_id, category, name, short, benchmark, minimum, maximum in GROUPS:
            if only and group_id not in only:
                cached = existing_groups.get(group_id)
                if cached is not None:
                    groups.append(cached)
                    continue
            if group_id in cn:
                items = [{"symbol": symbol} for symbol in cn[group_id]]
                source = "BaoStock"
            elif category == "us_etf":
                items, source = jobs[group_id].result()
            else:
                members = {}
                try:
                    rows, source = jobs[group_id].result()
                except requests.RequestException:
                    cached = existing_groups.get(group_id)
                    if cached is not None and not only:
                        groups.append(cached)
                        for it in cached.get("items", []):
                            sym = it["symbol"]
                            if sym in existing_data.get("extra_instruments", {}):
                                extra.setdefault(sym, deepcopy(existing_data["extra_instruments"][sym]))
                        continue
                    raise
                for raw, company, links in rows:
                    candidate = _yahoo_symbol(group_id, raw, links)
                    if candidate is None:
                        if group_id not in NEW_US_INDEX_GROUPS and raw and company:
                            raise RuntimeError(f"{group_id}: invalid constituent code {raw!r}")
                        continue
                    symbol, code, market = candidate
                    if symbol not in catalog:
                        label = f"{code} {company}" if company and company != code else code
                        extra.setdefault(symbol, universe.instrument(
                            symbol, label, market, "Yahoo Finance", list(universe.YAHOO_INTERVALS), code=code))
                    members[symbol] = {"symbol": symbol}
                items = list(members.values())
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
    parser.add_argument("--only", nargs="+", default=None, help="Refresh only specific group IDs and preserve others")
    args = parser.parse_args()
    data = _build_data(set(args.only) if args.only else None)
    _write_data(data)
    for group in data["groups"]:
        examples = ", ".join(item["symbol"] for item in group["items"][:3])
        print(f"{group['id']}\t{group['name']}\t{group['count']}\t{examples}\t{group['source']}")


if __name__ == "__main__":
    main()

