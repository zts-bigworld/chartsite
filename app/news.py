"""
ChartSite v3 C2 – Aggregated news, economic calendar & earnings.

Sources:
  • TradingView News Mediator (REST, 60 s TTL, stale-on-error)
  • EquationNews  (REST seed + live WebSocket, deque maxlen=250)
  • Jin10 Flash API  (120 s TTL, concurrent, stale-on-error)
  • RSS / open API feeds: Bloomberg, CNBC, BBC, FT, Yahoo Finance,
    MarketWatch, Investing.com  (120 s TTL, concurrent, stale-on-error)
  • Optional self-hosted RSSHub (env CHARTSITE_RSSHUB_BASE)
  • Per-symbol: Eastmoney announcements (A-shares), Yahoo Finance RSS (others)
  • TradingView Economic Calendar  (300 s TTL)
  • TradingView Scanner / Earnings (900 s TTL)

Constraints: no httpx / aiohttp / playwright / feedparser / beautifulsoup4.
Stdlib only (+ requests, websockets).
"""
from __future__ import annotations

import asyncio
import collections
import concurrent.futures
import datetime as dt
import email.utils
import hashlib
import html as _html
import json
import logging
import os
import re
import threading
import time
import xml.etree.ElementTree as ET
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit

import requests

from .universe import resolve_instrument
from .quotes import get_quotes as _raw_get_quotes

log = logging.getLogger("chartsite.news")

# ─────────────────────── external endpoints ───────────────────────────────────
TV_NEWS_URL   = "https://news-mediator.tradingview.com/news-flow/v2/news"
EQN_REST_URL  = "https://api.eqn.news/public/v1/news"
EQN_WS_URL    = "wss://api.eqn.news/public/ws"
TV_CAL_URL    = "https://economic-calendar.tradingview.com/events"
TV_EARN_URL   = "https://scanner.tradingview.com/america/scan"
JIN10_URL     = "https://flash-api.jin10.com/get_flash_list?channel=-8200&vip=1"

TV_HEADERS = {
    "Origin":     "https://www.tradingview.com",
    "Referer":    "https://www.tradingview.com/",
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept":     "application/json, text/plain, */*",
}
EQN_HEADERS   = {"User-Agent": "Mozilla/5.0", "Accept": "application/json"}
JIN10_HEADERS = {
    "x-app-id":   "bVBF4FyRTn5NJF5n",
    "x-version":  "1.0.0",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
}
RSS_HEADERS   = {
    "User-Agent": "Mozilla/5.0 (compatible; ChartSiteBot/1.0)",
    "Accept":     "application/rss+xml, application/xml, text/xml, */*",
}

# (url, source_key, provider, region, max_items[, parser options])
_RSS_FEEDS = [
    ("https://feeds.bloomberg.com/markets/news.rss",          "bloomberg",  "Bloomberg",       "US",     15, {'default_category': 'stock'}),
    ("https://feeds.bloomberg.com/economics/news.rss",        "bloomberg",  "Bloomberg",       "US",     15, {'default_category': 'economy'}),
    ("https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664",
                                                              "cnbc",       "CNBC",            "US",     20),
    ("https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114",
                                                              "cnbc",       "CNBC",            "US",     20),
    ("https://feeds.bbci.co.uk/news/business/rss.xml",        "bbc",        "BBC",             "global", 15),
    ("https://www.ft.com/rss/home",                           "ft",         "Financial Times", "global", 15),
    ("https://www.ft.com/markets?format=rss",                 "ft",         "Financial Times", "global", 15, {'default_category': 'stock'}),
    ("https://feeds.content.dowjones.io/public/rss/mw_topstories",
                                                              "marketwatch","MarketWatch",     "US",     15),
    ("https://feeds.content.dowjones.io/public/rss/mw_realtimeheadlines",
                                                              "marketwatch","MarketWatch",     "US",     15),
    ("https://cn.investing.com/rss/news.rss",                 "investing",  "Investing.com",   "CN",     15),
    ("https://www.investing.com/rss/news.rss",                "investing",  "Investing.com",   "US",     15),
    ("https://news.google.com/rss/search?q=site:reuters.com+(markets+OR+business+OR+economy+OR+stocks+OR+earnings)+when:2d&hl=en-US&gl=US&ceid=US:en",
     "reuters", "Reuters", "global", 20, {'strip_suffix': ' - Reuters'}),
    ("https://feeds.bloomberg.com/technology/news.rss",
     "bloomberg", "Bloomberg", "global", 20, {'default_category': 'stock'}),
    ("https://feeds.content.dowjones.io/public/rss/RSSMarketsMain",
     "wsj", "Wall Street Journal", "US", 20, {'default_category': 'stock'}),
    ("https://feeds.content.dowjones.io/public/rss/WSJcomUSBusiness",
     "wsj", "Wall Street Journal", "US", 20, {'default_category': 'stock'}),
    ("https://feeds.content.dowjones.io/public/rss/socialeconomyfeed",
     "wsj", "Wall Street Journal", "US", 20, {'default_category': 'economy'}),
    ("https://www.ft.com/rss/home/international",
     "ft", "Financial Times", "global", 20),
    ("https://www.ft.com/global-economy?format=rss",
     "ft", "Financial Times", "global", 20, {'default_category': 'economy'}),
    ("https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=15839069",
     "cnbc", "CNBC", "US", 20, {'default_category': 'stock'}),
    ("https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258",
     "cnbc", "CNBC", "US", 20, {'default_category': 'economy'}),
    ("https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=15839135",
     "cnbc", "CNBC", "US", 20, {'default_category': 'earnings'}),
    ("https://news.google.com/rss/search?q=site:finance.yahoo.com+when:2d&hl=en-US&gl=US&ceid=US:en",
     "yahoo", "Yahoo Finance", "US", 20, {'strip_suffix': ' - Yahoo Finance', 'default_category': 'stock'}),
    ("https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en",
     "google_news", "Google News", "global", 20, {'extract_outlet': True}),
    ("https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=zh-CN&gl=CN&ceid=CN:zh-Hans",
     "google_news", "Google News", "CN", 20, {'lang': 'zh', 'extract_outlet': True}),
]

# Yahoo Finance symbol mapping for per-symbol news
_YAHOO_SYM_MAP: dict[str, str] = {
    "CMDTY:XAUUSD": "GC=F",   "CMDTY:USOUSD": "CL=F",   "CMDTY:XAGUSD": "SI=F",
    "CMDTY:XNGUSD": "NG=F",   "CMDTY:XCUUSD": "HG=F",   "CMDTY:WTIUSD": "CL=F",
    "INDEX:SPX":    "^GSPC",  "INDEX:NDX":    "^IXIC",   "INDEX:DJI":    "^DJI",
    "INDEX:RUT":    "^RUT",   "INDEX:VIX":    "^VIX",
    "INDEX:IXIC":   "^IXIC",
    "BTCUSDT":  "BTC-USD",    "ETHUSDT":  "ETH-USD",     "SOLUSDT":  "SOL-USD",
    "BNBUSDT":  "BNB-USD",    "XRPUSDT":  "XRP-USD",     "ADAUSDT":  "ADA-USD",
    "DOGEUSDT": "DOGE-USD",   "MATICUSDT":"MATIC-USD",   "DOTUSDT":  "DOT-USD",
    "LINKUSDT": "LINK-USD",   "AVAXUSDT": "AVAX-USD",    "UNIUSDT":  "UNI-USD",
    "LTCUSDT":  "LTC-USD",    "ATOMUSDT": "ATOM-USD",    "NEARUSDT": "NEAR-USD",
}

# ─────────────────────── coin → local symbol map ──────────────────────────────
_COIN_MAP: dict[str, str] = {
    "BTC": "BTCUSDT",   "ETH": "ETHUSDT",   "SOL": "SOLUSDT",
    "BNB": "BNBUSDT",   "XRP": "XRPUSDT",   "ADA": "ADAUSDT",
    "DOGE": "DOGEUSDT", "MATIC": "MATICUSDT","DOT": "DOTUSDT",
    "LINK": "LINKUSDT", "AVAX": "AVAXUSDT", "UNI": "UNIUSDT",
    "LTC": "LTCUSDT",   "ATOM": "ATOMUSDT", "NEAR": "NEARUSDT",
    "FIL": "FILUSDT",   "APT": "APTUSDT",   "ARB": "ARBUSDT",
    "OP": "OPUSDT",     "INJ": "INJUSDT",   "SUI": "SUIUSDT",
    "TRX": "TRXUSDT",   "TON": "TONUSDT",   "SHIB": "SHIBUSDT",
    "PEPE": "PEPEUSDT", "FTM": "FTMUSDT",   "SAND": "SANDUSDT",
    "MANA": "MANAUSDT", "AAVE": "AAVEUSDT", "CRV": "CRVUSDT",
    "MKR": "MKRUSDT",   "COMP": "COMPUSDT", "SNX": "SNXUSDT",
    "RUNE": "RUNEUSDT", "ALGO": "ALGOUSDT", "VET": "VETUSDT",
    "EOS": "EOSUSDT",   "XLM": "XLMUSDT",   "ETC": "ETCUSDT",
    "GRT": "GRTUSDT",   "SUSHI": "SUSHIUSDT","1INCH": "1INCHUSDT",
    "YFI": "YFIUSDT",   "BAL": "BALUSDT",   "LRC": "LRCUSDT",
    "STORJ": "STORJUSDT","ANKR": "ANKRUSDT","CHZ": "CHZUSDT",
    "ENJ": "ENJUSDT",   "BAT": "BATUSDT",   "ZRX": "ZRXUSDT",
    "THETA": "THETAUSDT","WAVES": "WAVESUSDT",
}

# ─────────────────────── economic calendar translation dict ───────────────────
_ECON_TRANS: dict[str, str] = {
    "Chicago PMI": "芝加哥采购经理人指数",
    "ISM Manufacturing PMI": "ISM制造业PMI",
    "ISM Non-Manufacturing PMI": "ISM非制造业PMI",
    "ISM Services PMI": "ISM服务业PMI",
    "ISM Manufacturing": "ISM制造业",
    "ISM Non-Manufacturing": "ISM非制造业",
    "Core PCE": "核心PCE",
    "PCE Price Index": "PCE物价指数",
    "PCE": "PCE物价指数",
    "Non Farm Payrolls": "非农就业人口",
    "Nonfarm Payrolls": "非农就业人口",
    "Non-Farm Payrolls": "非农就业人口",
    "Initial Jobless Claims": "当周初请失业金人数",
    "Continuing Jobless Claims": "持续申请失业金人数",
    "Jobless Claims": "失业申请人数",
    "CPI": "消费者物价指数(CPI)",
    "Core CPI": "核心消费者物价指数",
    "CPI m/m": "消费者物价指数月率",
    "CPI y/y": "消费者物价指数年率",
    "Core CPI m/m": "核心CPI月率",
    "Core CPI y/y": "核心CPI年率",
    "Inflation Rate": "通货膨胀率",
    "Inflation": "通胀率",
    "GDP": "GDP",
    "GDP q/q": "GDP季率",
    "GDP Growth Rate": "GDP增长率",
    "GDP Growth": "GDP增长",
    "GDP Annualized": "GDP年化",
    "GDP Annualized q/q": "GDP年化季率",
    "Real GDP": "实际GDP",
    "Retail Sales": "零售销售",
    "Retail Sales m/m": "零售销售月率",
    "Core Retail Sales": "核心零售销售",
    "Core Retail Sales m/m": "核心零售销售月率",
    "Interest Rate Decision": "利率决议",
    "Interest Rate": "利率决议",
    "Fed Interest Rate Decision": "美联储利率决议",
    "FOMC Statement": "FOMC声明",
    "FOMC Meeting Minutes": "FOMC会议纪要",
    "Unemployment Rate": "失业率",
    "Trade Balance": "贸易帐",
    "Current Account": "经常账户",
    "Current Account Balance": "经常账户余额",
    "Building Permits": "建筑许可",
    "Building Permits m/m": "建筑许可月率",
    "Housing Starts": "新屋开工",
    "Housing Starts m/m": "新屋开工月率",
    "New Home Sales": "新屋销售",
    "Existing Home Sales": "成屋销售",
    "Pending Home Sales": "待完成房屋销售",
    "Pending Home Sales m/m": "待完成房屋销售月率",
    "Consumer Confidence": "消费者信心指数",
    "Michigan Consumer Sentiment": "密歇根大学消费者信心指数",
    "Consumer Sentiment": "消费者信心",
    "Empire State Manufacturing Index": "纽约联储制造业指数",
    "Philadelphia Fed Manufacturing Index": "费城联储制造业指数",
    "Philly Fed Manufacturing Index": "费城联储制造业指数",
    "Durable Goods Orders": "耐用品订单",
    "Durable Goods Orders m/m": "耐用品订单月率",
    "Core Durable Goods Orders": "核心耐用品订单",
    "Core Durable Goods Orders m/m": "核心耐用品订单月率",
    "Factory Orders": "工厂订单",
    "Factory Orders m/m": "工厂订单月率",
    "Industrial Production": "工业产出",
    "Industrial Production m/m": "工业产出月率",
    "Capacity Utilization": "产能利用率",
    "Capacity Utilization Rate": "产能利用率",
    "Producer Price Index": "生产者物价指数(PPI)",
    "PPI": "生产者物价指数(PPI)",
    "PPI m/m": "PPI月率",
    "PPI y/y": "PPI年率",
    "Core PPI": "核心PPI",
    "Core PPI m/m": "核心PPI月率",
    "Personal Income": "个人收入",
    "Personal Income m/m": "个人收入月率",
    "Personal Spending": "个人支出",
    "Personal Spending m/m": "个人支出月率",
    "ADP Employment Change": "ADP就业变动",
    "ADP Nonfarm Employment Change": "ADP非农就业变动",
    "Average Hourly Earnings": "平均时薪",
    "Average Hourly Earnings m/m": "平均时薪月率",
    "Average Weekly Hours": "平均每周工时",
    "Labor Force Participation Rate": "劳动力参与率",
    "Job Openings": "职位空缺",
    "JOLTS Job Openings": "JOLTS职位空缺",
    "Job Openings (JOLTS)": "职位空缺(JOLTS)",
    "Challenger Job Cuts": "挑战者裁员数",
    "Housing Price Index": "房价指数",
    "NAHB Housing Market Index": "NAHB房市指数",
    "Mortgage Applications": "抵押贷款申请",
    "MBA Mortgage Applications": "MBA抵押贷款申请",
    "MBA 30-Year Mortgage Rate": "MBA 30年抵押贷款利率",
    "Wholesale Inventories": "批发库存",
    "Wholesale Inventories m/m": "批发库存月率",
    "Business Inventories": "商业库存",
    "Business Inventories m/m": "商业库存月率",
    "Import Prices": "进口价格",
    "Import Prices m/m": "进口价格月率",
    "Export Prices": "出口价格",
    "Export Prices m/m": "出口价格月率",
    "Federal Budget Balance": "联邦预算余额",
    "Treasury Budget": "财政部预算",
    "Baker Hughes Oil Rig Count": "贝克休斯石油钻井平台数",
    "Crude Oil Inventories": "原油库存",
    "EIA Crude Oil Inventories": "EIA原油库存",
    "Natural Gas Storage": "天然气库存",
    "EIA Natural Gas Storage": "EIA天然气库存",
    "Manufacturing PMI": "制造业PMI",
    "Services PMI": "服务业PMI",
    "Composite PMI": "综合PMI",
    "Flash Manufacturing PMI": "制造业PMI初值",
    "Flash Services PMI": "服务业PMI初值",
    "Flash Composite PMI": "综合PMI初值",
    "Markit Manufacturing PMI": "Markit制造业PMI",
    "Markit Services PMI": "Markit服务业PMI",
    "Markit Composite PMI": "Markit综合PMI",
    "NBS Manufacturing PMI": "国家统计局制造业PMI",
    "NBS Non-Manufacturing PMI": "国家统计局非制造业PMI",
    "Caixin Manufacturing PMI": "财新制造业PMI",
    "Caixin Services PMI": "财新服务业PMI",
    "Caixin Composite PMI": "财新综合PMI",
    "Fed Chair Powell Speech": "美联储主席鲍威尔讲话",
    "Fed Chair Speech": "美联储主席讲话",
    "Monetary Policy Statement": "货币政策声明",
    "Balance of Trade": "贸易差额",
    "PMI": "PMI",
    "Personal Consumption Expenditures": "个人消费支出",
    "S&P/Case-Shiller Home Price": "S&P凯斯席勒房价指数",
    "Job Quits": "主动离职人数",
    "Unemployment Claims": "失业申请人数",
}

# ─────────────────────── thread-safe caches ───────────────────────────────────
_LOCK       = threading.Lock()
_TV_CACHE:   dict[str, tuple[float, Any]] = {}   # key → (mono_stamp, data)
_CAL_CACHE:  tuple[float, list]            = (0.0, [])
_EARN_CACHE: tuple[float, list]            = (0.0, [])
_Q_CACHE:    dict[str, tuple[float, Any]]  = {}   # symbol → (mono_stamp, quote)

# RSS / Jin10 aggregate cache (120 s TTL, stale-on-error)
_RSS_LOCK        = threading.Lock()
_RSS_CACHE_TS:   float      = 0.0
_RSS_CACHE_DATA: list[dict] = []

# Per-symbol news cache (120 s TTL)
_SYM_NEWS_LOCK   = threading.Lock()
_SYM_NEWS_CACHE: dict[str, tuple[float, list]] = {}

# ─────────────────────── EQN pool + SSE subscribers ──────────────────────────
_EQN_POOL: collections.deque = collections.deque(maxlen=250)
_EQN_LOCK  = threading.Lock()
_SSE_SUBS: set[asyncio.Queue] = set()
_SSE_LOCK  = threading.Lock()
_MAIN_LOOP: asyncio.AbstractEventLoop | None = None


# ═══════════════════════════ helpers ══════════════════════════════════════════

_TRANSLATION_LOCK = threading.Lock()
_TRANSLATION_POOL = concurrent.futures.ThreadPoolExecutor(max_workers=8, thread_name_prefix="translate")
_TRANSLATIONS: collections.OrderedDict[tuple[str, str], tuple[str, str]] = collections.OrderedDict()


def _translation_chunks(text: str):
    # MyMemory also limits the UTF-8 byte length of q.
    while text:
        window = text.encode("utf-8")[:450].decode("utf-8", errors="ignore")
        end = len(window)
        if end < len(text):
            boundaries = list(re.finditer(r"[。！？!?；;]|[.]\s|\s", window))
            if boundaries and boundaries[-1].end() >= end // 2:
                end = boundaries[-1].end()
        chunk = text[:end].strip()
        if chunk:
            yield chunk
        text = text[end:].lstrip()


def _translate_chunk(chunk: str, target: str) -> tuple[str, str]:
    language = "zh-CN" if target == "zh" else "en"
    headers = {"User-Agent": TV_HEADERS["User-Agent"]}
    try:
        response = requests.get(
            "https://clients5.google.com/translate_a/t",
            params={"client": "dict-chrome-ex", "sl": "auto", "tl": language, "q": chunk},
            headers=headers, timeout=(4, 8),
        )
        response.raise_for_status()
        payload = response.json()
        if isinstance(payload, list) and payload:
            first = payload[0]
            translated = first[0] if isinstance(first, list) and first else first
            if isinstance(translated, str) and translated.strip():
                return translated, "google"
    except (requests.RequestException, ValueError):
        pass

    response = requests.get(
        "https://api.mymemory.translated.net/get",
        params={"q": chunk, "langpair": "en|zh-CN" if target == "zh" else "zh-CN|en"},
        headers=headers, timeout=(4, 8),
    )
    response.raise_for_status()
    payload = response.json()
    data = payload.get("responseData") if isinstance(payload, dict) else None
    translated = data.get("translatedText") if isinstance(data, dict) else None
    if not isinstance(translated, str) or not translated.strip() or str(payload.get("responseStatus", 200)) != "200":
        raise ValueError("MyMemory did not return a translation")
    return _html.unescape(translated), "mymemory"


def _translate_text(text: str, target: str) -> tuple[str, str]:
    if not text.strip():
        return text, "none"
    key = (target, text)
    with _TRANSLATION_LOCK:
        cached = _TRANSLATIONS.get(key)
        if cached is not None:
            _TRANSLATIONS.move_to_end(key)
            return cached

    parts = [_translate_chunk(chunk, target) for chunk in _translation_chunks(text.strip())]
    providers = {provider for _, provider in parts}
    translated = (" ".join(part for part, _ in parts),
                  next(iter(providers)) if len(providers) == 1 else "mixed")
    with _TRANSLATION_LOCK:
        _TRANSLATIONS[key] = translated
        _TRANSLATIONS.move_to_end(key)
        if len(_TRANSLATIONS) > 3000:
            _TRANSLATIONS.popitem(last=False)
    return translated


def translate_texts(texts: list[str], target: str = "zh") -> dict:
    if target not in ("zh", "en"):
        raise ValueError("Unsupported translation target")
    translations = []
    providers = set()
    failed = []
    jobs = {text: _TRANSLATION_POOL.submit(_translate_text, text, target)
            for text in dict.fromkeys(texts)}
    for index, text in enumerate(texts):
        try:
            translated, provider = jobs[text].result()
        except (requests.RequestException, ValueError):
            translated, provider = text, "failed"
        translations.append(translated)
        if provider == "failed":
            failed.append(index)
        elif provider != "none":
            providers.add(provider)
    if failed and not providers:
        return {"ok": False, "error": "Translation providers are unavailable"}
    result = {"ok": True, "target": target, "translations": translations,
              "provider": next(iter(providers), "none") if len(providers) < 2 else "mixed"}
    if failed:
        result["failedIndices"] = failed
    return result


def _now_ms() -> int:
    return int(time.time() * 1000)


def _fmt_pct(val: Any) -> str | None:
    try:
        f = float(val)
        return f"{f:+.2f}%"
    except (TypeError, ValueError):
        return None


def _strip_html(text: str) -> str:
    """Remove HTML tags and unescape HTML entities, collapse whitespace."""
    text = re.sub(r'<[^>]+>', ' ', text)
    text = _html.unescape(text)
    text = re.sub(r'\s+', ' ', text)
    return text.strip()


_HIGH_IMPACT = re.compile(
    r"\b(?:fed|fomc|powell|cpi|pce|nonfarm|payrolls|rate cuts?|rate hikes?|"
    r"interest rates?|gdp|tariffs?|earnings|guidance|ecb|boj|pboc)\b"
    r"|美联储|降息|加息|非农|通胀|财报|业绩",
    re.I,
)
_NEWS_CATEGORIES = tuple(
    (category, re.compile(pattern, re.I))
    for category, pattern in (
        ("earnings", r"\b(?:earnings|guidance|eps|quarterly results|profit forecast|beats estimates|misses estimates|revenue forecast)\b|财报|业绩|每股收益|营收|盈利预警|净利润|季报|年报"),
        ("economy", r"\b(?:fed|fomc|powell|cpi|pce|nonfarm|payrolls|inflation|rate cuts?|rate hikes?|interest rates?|gdp|tariffs?|ecb|boj|pboc|central bank|unemployment|recession|federal reserve|monetary policy|quantitative easing|pmi)\b|美联储|央行|降息|加息|非农|通胀|关税|失业率|经济增长|货币政策|利率决议|就业|财政|经济数据|宏观"),
        ("crypto", r"\b(?:crypto(?:currency|currencies)?|bitcoin|btc|ethereum|eth|solana|blockchain|stablecoins?|defi|nft|coinbase|binance)\b|加密货币|比特币|以太坊|区块链|稳定币|数字货币"),
        ("stock", r"\b(?:stocks?|shares?|equities|ipo|nasdaq|s&p 500|buybacks?|dividends?|nyse|equity)\b|股票|股市|美股|港股|股价|上市|回购|分红|A股|大盘|沪指|深成|上证|深证"),
    )
)
_SYMBOL_ALIASES = {
    "US:NVDA": ("NVDA", "Nvidia"),
    "US:AAPL": ("AAPL", "Apple"),
    "US:MSFT": ("MSFT", "Microsoft"),
    "US:TSLA": ("TSLA", "Tesla"),
    "US:AMZN": ("AMZN", "Amazon"),
    "US:META": ("META", "Meta"),
    "US:GOOGL": ("GOOGL", "Alphabet", "Google"),
    "US:AMD": ("AMD",),
    "US:AVGO": ("AVGO", "Broadcom"),
    "BTC": ("BTC", "Bitcoin"),
    "ETH": ("ETH", "Ethereum"),
    "SOL": ("SOL", "Solana"),
    "CMDTY:XAUUSD": ("XAUUSD", "Gold"),
    "CMDTY:USOUSD": ("USOIL", "WTI", "Brent", "Crude Oil"),
    "US:SPY": ("US:SPY", "SPY", "S&P 500"),
    "US:QQQ": ("US:QQQ", "QQQ", "Nasdaq"),
}
_ALIAS_SYMBOLS = {
    alias.lower(): symbol for symbol, aliases in _SYMBOL_ALIASES.items() for alias in aliases
}
_SYMBOL_PATTERN = re.compile(
    r"\$(?P<cashtag>[A-Z][A-Z0-9.-]{0,9})\b"
    r"|\((?P<exchange>NASDAQ|NYSE):\s*(?P<ticker>[A-Z][A-Z0-9.-]{0,9})\s*\)"
    r"|(?<![a-z0-9_])(?P<alias>"
    + "|".join(map(re.escape, _ALIAS_SYMBOLS))
    + r")(?![a-z0-9_])",
    re.I,
)


def _classify_news(title: str, summary: str, default_cat: str) -> str:
    for text in (title, summary):
        for category, pattern in _NEWS_CATEGORIES:
            if pattern.search(text):
                return category
    return default_cat


def _extract_symbols_from_text(title: str, summary: str) -> list[dict]:
    related = {}
    for match in _SYMBOL_PATTERN.finditer(f"{title} {summary}"):
        if match["alias"]:
            symbol = _ALIAS_SYMBOLS[match["alias"].lower()]
        elif match["ticker"]:
            symbol = f"{match['exchange'].upper()}:{match['ticker'].upper()}"
        else:
            ticker = match["cashtag"].upper()
            symbol = _ALIAS_SYMBOLS.get(ticker.lower(), f"US:{ticker}")
        local = _map_symbol_to_local(symbol)
        if not local and match["cashtag"]:
            local = _map_symbol_to_local(ticker)
        if local:
            related.setdefault(local, {
                "code": local.split(":")[-1], "tvSymbol": symbol,
                "localSymbol": local, "changePct": None,
            })
        if len(related) == 3:
            break
    return list(related.values())


def _detect_category_from_text(text: str) -> str:
    return _classify_news(text, "", "all")


def _parse_date_str(s: str) -> int:
    """Parse RFC 2822 or ISO 8601 date string to epoch ms. Returns 0 on failure."""
    if not s:
        return 0
    s = s.strip()
    # RFC 2822 (RSS pubDate)
    try:
        return int(email.utils.parsedate_to_datetime(s).timestamp() * 1000)
    except Exception:
        pass
    # ISO 8601 (Atom, dc:date)
    try:
        return int(dt.datetime.fromisoformat(
            s.replace('Z', '+00:00')
        ).timestamp() * 1000)
    except Exception:
        pass
    return 0


def _el_text(el: ET.Element | None) -> str:
    """Extract and clean text from an XML element (handles CDATA & HTML)."""
    if el is None:
        return ""
    parts: list[str] = []
    if el.text:
        parts.append(el.text)
    for child in el:
        if child.tail:
            parts.append(child.tail)
    return _strip_html("".join(parts))


_SOURCE_PRIORITY = {
    source: rank
    for rank, source in enumerate(reversed((
        "reuters", "bloomberg", "wsj", "ft", "cnbc", "yahoo", "google_news",
        "bbc", "marketwatch", "investing", "jin10", "eqn", "tv",
    )), 1)
}


def _rss_url_key(url: str) -> str:
    try:
        parts = urlsplit(url)
        if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
            return ""
    except ValueError:
        return ""
    host = parts.netloc.lower().removeprefix("www.")
    query = urlencode(sorted(
        (key, value) for key, value in parse_qsl(parts.query)
        if key.lower() in ("id", "articleid", "storyid", "p", "v")
    ))
    return host + parts.path.rstrip("/") + ("?" + query if query else "")


def _dedup_items(items: list[dict]) -> list[dict]:
    items = sorted(
        items,
        key=lambda item: (_SOURCE_PRIORITY.get(item.get("sourceKey"), 0), item["publishedTs"]),
        reverse=True,
    )
    parents = list(range(len(items)))

    def root(index: int) -> int:
        while index != parents[index]:
            parents[index] = parents[parents[index]]
            index = parents[index]
        return index

    titles = [re.findall(r"[^\W_]+", (item.get("title") or "").casefold()) for item in items]
    tokens = [set(title) for title in titles]
    urls = [_rss_url_key(item.get("url") or "") for item in items]
    for index, item in enumerate(items):
        for other in range(index):
            same_url = urls[index] and urls[index] == urls[other]
            recent_match = (
                item["publishedTs"] and items[other]["publishedTs"]
                and abs(item["publishedTs"] - items[other]["publishedTs"]) <= 12 * 3_600_000
                and tokens[index] and tokens[other]
                and (titles[index] == titles[other]
                     or 4 * len(tokens[index] & tokens[other]) >= 3 * len(tokens[index] | tokens[other]))
            )
            same_id = item.get("id") and item["id"] == items[other].get("id")
            if same_id or same_url or recent_match:
                left, right = sorted((root(index), root(other)))
                parents[right] = left

    groups = collections.defaultdict(list)
    for index, item in enumerate(items):
        groups[root(index)].append(item)
    now = _now_ms()
    result = []
    for group in groups.values():
        winner = group[0]
        corroborated = len({item.get("sourceKey") for item in group}) >= 2
        high_impact = (
            0 <= now - winner["publishedTs"] <= 6 * 3_600_000
            and bool(_HIGH_IMPACT.search(winner["title"]))
        )
        related = {}
        for item in group:
            for rel in item.get("relatedSymbols", []):
                related.setdefault(rel.get("localSymbol") or rel.get("tvSymbol") or rel.get("code"), dict(rel))
        result.append({
            **winner, "relatedSymbols": list(related.values()),
            "isHot": corroborated or high_impact or any(item.get("isHot") for item in group),
            "urgency": max(int(corroborated), *(item.get("urgency", 0) or 0 for item in group)),
        })
    return sorted(result, key=lambda item: item["publishedTs"], reverse=True)


def _get_sym_keywords(symbol: str) -> list[str]:
    """Extract search keywords for a symbol: code parts + instrument names."""
    kws: set[str] = set()
    # Full symbol (lower)
    kws.add(symbol.lower())
    # Parts split by : and .
    for part in re.split(r'[:.]', symbol):
        p = part.strip().lower()
        # Skip very short or purely generic prefixes
        if p and len(p) >= 3 and p not in ('all', 'etf', 'idx', 'cmd', 'cmdty', 'index'):
            kws.add(p)
    # Instrument info from universe
    try:
        inst = resolve_instrument(symbol)
        if inst:
            for field in ('name', 'nameEn', 'label', 'description'):
                v = str(inst.get(field) or '').strip()
                if v and len(v) >= 2:
                    kws.add(v.lower())
    except Exception:
        pass
    return [k for k in kws if k]


_SKIP_TEXT_MATCH = frozenset({'us', 'cn', 'sz', 'sh', 'bj', 'hk', 'fx'})


def _sym_fuzzy_match(item: dict, keywords: list[str]) -> bool:
    """Check if a news item is relevant to the given keyword list."""
    # Exact match in relatedSymbols
    for rel in item.get('relatedSymbols') or []:
        ls = str(rel.get('localSymbol') or '').lower()
        code = str(rel.get('code') or '').lower()
        for kw in keywords:
            if kw and (kw == ls or kw == code or kw in ls):
                return True
    # Text search in title + summary (skip 2-char or generic prefixes)
    text = (item.get('title', '') + ' ' + item.get('summary', '')).lower()
    for kw in keywords:
        if kw in _SKIP_TEXT_MATCH:
            continue
        if len(kw) >= 3 and kw in text:
            return True
    return False


def _blend_all(items: list[dict], limit: int = 50) -> list[dict]:
    """Blend items for diversity: hot first, then round-robin by source."""
    hot    = sorted([i for i in items if i.get('isHot')],     key=lambda x: -x['publishedTs'])
    promoted = hot[:min(10, limit // 3)]
    promoted_ids = {item["id"] for item in promoted}
    normal = sorted((item for item in items if item["id"] not in promoted_ids),
                    key=lambda item: -item["publishedTs"])

    # Group normal by sourceKey
    source_buckets: dict[str, list] = {}
    for item in normal:
        sk = item.get('sourceKey', 'tv')
        source_buckets.setdefault(sk, []).append(item)

    result: list[dict] = list(promoted)
    result_ids: set[str] = {i['id'] for i in result}

    source_names = sorted(source_buckets.keys())
    pointers: dict[str, int] = {k: 0 for k in source_names}
    rounds = 0

    while len(result) < limit and rounds < limit * max(len(source_names), 1):
        added = False
        for sk in source_names:
            if len(result) >= limit:
                break
            bucket = source_buckets[sk]
            p = pointers[sk]
            while p < len(bucket):
                itm = bucket[p]
                p += 1
                pointers[sk] = p
                if itm['id'] not in result_ids:
                    result.append(itm)
                    result_ids.add(itm['id'])
                    added = True
                    break
        rounds += 1
        if not added and all(pointers[k] >= len(source_buckets[k]) for k in source_names):
            break

    return result[:limit]


# ═══════════════════════════ symbol mapping helpers ═══════════════════════════

def _map_symbol_to_local(raw: str) -> str | None:
    """Convert a TV/EQN symbol reference to a local universe key."""
    if not raw:
        return None
    raw = raw.strip()
    upper = raw.upper()

    if upper.startswith("BINANCE:"):
        code = raw.split(":", 1)[1]
        item = resolve_instrument(code)
        return item["symbol"] if item else None

    for pfx in ("NASDAQ:", "NYSE:", "AMEX:", "BATS:", "OTC:", "CBOE:"):
        if upper.startswith(pfx):
            ticker = raw.split(":", 1)[1].upper()
            item = resolve_instrument(f"US:{ticker}") or resolve_instrument(ticker)
            return item["symbol"] if item else None

    item = resolve_instrument(raw)
    if item:
        return item["symbol"]

    if upper in _COIN_MAP:
        mapped = _COIN_MAP[upper]
        item = resolve_instrument(mapped)
        return item["symbol"] if item else mapped

    if 2 <= len(raw) <= 8 and raw.isalpha():
        coin_sym = upper + "USDT"
        item = resolve_instrument(coin_sym)
        if item:
            return item["symbol"]

    return None


def _local_to_yahoo(symbol: str) -> str | None:
    """Map a local symbol to a Yahoo Finance ticker string."""
    if symbol in _YAHOO_SYM_MAP:
        return _YAHOO_SYM_MAP[symbol]
    upper = symbol.upper()
    # US stocks: US:NVDA -> NVDA
    if upper.startswith("US:"):
        return symbol[3:]
    # HK stocks: HK:00700 -> 0700.HK (strip leading zeros, min 4 digits)
    if upper.startswith("HK:"):
        code = symbol[3:].lstrip("0") or "0"
        return f"{code}.HK"
    # Crypto USDT pairs
    if upper.endswith("USDT") and len(upper) > 4:
        return f"{upper[:-4]}-USD"
    # Already has recognizable Yahoo format
    if upper.startswith("^") or "=" in upper:
        return symbol
    # Strip any prefix
    if ":" in symbol:
        return symbol.split(":", 1)[1]
    return symbol


# ═══════════════════════════ translation helper ═══════════════════════════════

def _translate_econ(title_en: str) -> str:
    if title_en in _ECON_TRANS:
        return _ECON_TRANS[title_en]
    best_k, best_v = "", ""
    for k, v in _ECON_TRANS.items():
        if title_en.startswith(k) and len(k) > len(best_k):
            best_k, best_v = k, v
    if best_k:
        return best_v + title_en[len(best_k):]
    return title_en


# ═══════════════════════════ quotes (30 s TTL, non-blocking) ══════════════════

def _fill_quotes(items: list[dict]) -> dict[str, Any]:
    syms: list[str] = []
    for it in items:
        for rel in it.get("relatedSymbols") or []:
            s = rel.get("localSymbol")
            if s and s not in syms:
                syms.append(s)
    if not syms:
        return {}
    now = time.monotonic()
    with _LOCK:
        fresh = {s: _Q_CACHE[s][1] for s in syms
                 if s in _Q_CACHE and now - _Q_CACHE[s][0] < 30}
        pending = [s for s in syms if s not in fresh]
    if pending:
        try:
            new_q = _raw_get_quotes(pending)
            with _LOCK:
                for s, v in new_q.items():
                    _Q_CACHE[s] = (time.monotonic(), v)
            fresh.update(new_q)
        except Exception as exc:
            log.debug("quote fill error: %s", exc)
    return fresh


def _attach_quotes(items: list[dict], quotes: dict) -> None:
    for it in items:
        for rel in it.get("relatedSymbols") or []:
            s = rel.get("localSymbol")
            q = quotes.get(s) if s else None
            if q:
                rel["changePct"] = _fmt_pct(q.get("changePct"))


def _hot_tickers(items: list[dict], quotes: dict) -> list[dict]:
    counter: dict[str, int] = {}
    for it in items:
        for rel in it.get("relatedSymbols") or []:
            s = rel.get("localSymbol")
            if s:
                counter[s] = counter.get(s, 0) + 1
    ranked = sorted(
        counter.items(),
        key=lambda kv: (
            -kv[1],
            -abs((quotes.get(kv[0]) or {}).get("changePct") or 0),
        ),
    )[:6]
    out = []
    for sym, _cnt in ranked:
        q = quotes.get(sym) or {}
        pct = q.get("changePct")
        code = sym.split(":")[-1] if ":" in sym else sym
        out.append({"localSymbol": sym, "code": code, "changePct": _fmt_pct(pct)})
    return out


# ═══════════════════════════ normalizers ══════════════════════════════════════

def _detect_tv_category(raw: dict) -> str:
    cats = str(raw.get("category") or raw.get("categories") or "").lower()
    if "earn" in cats or "corp_activity" in cats:
        return "earnings"
    if "econom" in cats or "macro" in cats:
        return "economy"
    if "crypto" in cats or "bitcoin" in cats:
        return "crypto"
    if "stock" in cats or "equity" in cats:
        return "stock"
    return "all"


def _normalize_tv(raw: dict) -> dict | None:
    try:
        ts = raw.get("published") or raw.get("published_at") or 0
        try:
            ts = int(ts)
        except (TypeError, ValueError):
            ts = 0
        if ts < 2_000_000_000:
            ts *= 1000
        title = str(raw.get("title") or "")
        if not title:
            return None
        related: list[dict] = []
        for entry in raw.get("relatedSymbols") or raw.get("related_symbols") or []:
            sym_str = (entry.get("symbol") if isinstance(entry, dict) else str(entry)) or ""
            local = _map_symbol_to_local(sym_str)
            if local:
                related.append({
                    "code": sym_str.split(":")[-1],
                    "tvSymbol": sym_str,
                    "localSymbol": local,
                    "changePct": None,
                })
        return {
            "id":           str(raw.get("id") or abs(hash(title + str(ts)))),
            "sourceType":   "tv",
            "sourceKey":    "tv",
            "provider":     str(raw.get("provider") or raw.get("source") or "TradingView"),
            "region":       "",
            "title":        title,
            "titleEn":      str(raw.get("titleEn") or ""),
            "summary":      str(raw.get("shortDescription") or raw.get("summary") or ""),
            "url":          str(raw.get("storyPath") or raw.get("url") or ""),
            "publishedTs":  ts,
            "urgency":      int(bool(raw.get("urgency"))),
            "isHot":        bool(raw.get("urgency")),
            "category":     _detect_tv_category(raw),
            "channels":     [],
            "relatedSymbols": related,
        }
    except Exception:
        return None


def _normalize_eqn(raw: dict) -> dict | None:
    try:
        ts_raw = str(raw.get("time") or raw.get("timestamp") or "")
        if ts_raw:
            try:
                ts_ms = int(dt.datetime.fromisoformat(
                    ts_raw.replace("Z", "+00:00")
                ).timestamp() * 1000)
            except ValueError:
                ts_ms = _now_ms()
        else:
            ts_ms = _now_ms()
        title_zh = str(raw.get("zh") or raw.get("title") or "")
        title_en = str(raw.get("en") or "")
        if not title_zh and not title_en:
            return None
        channels: list[str] = []
        ch_raw = raw.get("channels")
        if isinstance(ch_raw, list):
            channels = [str(c) for c in ch_raw]
        elif isinstance(ch_raw, str):
            channels = [ch_raw]
        urgency = 1 if ("main" in channels or "tradfi" in channels) else 0
        coins = raw.get("coins") or []
        if isinstance(coins, str):
            coins = [c.strip() for c in coins.split(",") if c.strip()]
        related: list[dict] = []
        for coin in coins:
            coin_str = str(coin)
            local = _map_symbol_to_local(coin_str)
            if local:
                related.append({
                    "code": coin_str.split(":")[-1],
                    "tvSymbol": coin_str,
                    "localSymbol": local,
                    "changePct": None,
                })
        cat = "crypto" if any(c in channels for c in ("binance", "oi", "pricechange")) else "all"
        item_id = raw.get("no") or raw.get("id")
        if item_id is None:
            item_id = abs(hash(title_zh + str(ts_ms)))
        return {
            "id":           str(item_id),
            "sourceType":   "eqn",
            "sourceKey":    "eqn",
            "provider":     str(raw.get("source") or "EQN"),
            "region":       "",
            "title":        title_zh or title_en,
            "titleEn":      title_en,
            "summary":      "",
            "url":          str(raw.get("source_url") or raw.get("url") or ""),
            "publishedTs":  ts_ms,
            "urgency":      urgency,
            "isHot":        urgency > 0,
            "category":     cat,
            "channels":     channels,
            "relatedSymbols": related,
        }
    except Exception:
        return None


# ═══════════════════════════ TV News Mediator ═════════════════════════════════

def _tv_cache_key(view: str, category: str, symbol: str, region: str) -> str:
    return f"{view}|{category}|{symbol}|{region}"


def _fetch_tv_news(
    view: str, category: str, symbol: str, region: str, limit: int
) -> list[dict]:
    key = _tv_cache_key(view, category, symbol, region)
    now = time.monotonic()
    with _LOCK:
        stamp, cached = _TV_CACHE.get(key, (0.0, None))
        if now - stamp < 60 and cached is not None:
            return list(cached)
        stale = cached
    try:
        filters = ["lang:zh-Hans"]
        if category == "stock":
            filters.append("market:stock")
        elif category == "earnings":
            filters.append("corp_activity:earnings")
        elif category == "economy":
            filters.append("market:economy")
        elif category == "crypto":
            filters.append("market:crypto")
        params: dict[str, Any] = {
            "filter": ",".join(filters),
            "limit":  str(min(limit, 50)),
        }
        if symbol:
            params["symbol"] = symbol
        if region and region.lower() not in ("all", "全部", ""):
            params["country"] = region
        resp = requests.get(
            TV_NEWS_URL, params=params, headers=TV_HEADERS, timeout=(5, 12)
        )
        resp.raise_for_status()
        data = resp.json()
        raw_items = (
            data if isinstance(data, list)
            else data.get("items") or data.get("news") or data.get("data") or []
        )
        result = [n for raw in raw_items if (n := _normalize_tv(raw)) is not None]
        result.sort(key=lambda x: x["publishedTs"], reverse=True)
        with _LOCK:
            _TV_CACHE[key] = (time.monotonic(), result)
        return result
    except Exception as exc:
        log.debug("TV news fetch error (%s): %s", key, exc)
        return list(stale) if stale else []


# ═══════════════════════════ EQN REST seed ════════════════════════════════════

def _fetch_eqn_initial() -> None:
    try:
        resp = requests.get(
            EQN_REST_URL,
            params={"limit": "80"},
            headers=EQN_HEADERS,
            timeout=(5, 15),
        )
        resp.raise_for_status()
        data = resp.json()
        raw_list = (
            data if isinstance(data, list)
            else data.get("news") or data.get("data") or data.get("items") or []
        )
        normalized = [n for raw in raw_list if (n := _normalize_eqn(raw)) is not None]
        normalized.sort(key=lambda x: x["publishedTs"])
        with _EQN_LOCK:
            _EQN_POOL.clear()
            for item in normalized:
                _EQN_POOL.appendleft(item)
        log.info("EQN initial pool loaded: %d items", len(normalized))
    except Exception as exc:
        log.warning("EQN initial fetch failed: %s", exc)


# ═══════════════════════════ EQN WebSocket ════════════════════════════════════

def _broadcast_eqn(item: dict) -> None:
    loop = _MAIN_LOOP
    if loop is None or not loop.is_running():
        return
    with _SSE_LOCK:
        dead: set[asyncio.Queue] = set()
        for q in _SSE_SUBS:
            try:
                loop.call_soon_threadsafe(q.put_nowait, item)
            except Exception:
                dead.add(q)
        _SSE_SUBS.difference_update(dead)


async def _eqn_ws_loop() -> None:
    try:
        import websockets  # type: ignore[import]
    except ImportError:
        log.warning("websockets not installed; EQN live feed disabled")
        return
    delay = 1.0
    while True:
        try:
            async with websockets.connect(
                EQN_WS_URL,
                ping_interval=20,
                ping_timeout=10,
                close_timeout=5,
            ) as ws:
                delay = 1.0
                log.info("EQN WebSocket connected")
                async for raw_msg in ws:
                    try:
                        msg = json.loads(raw_msg)
                        item = _normalize_eqn(msg)
                        if item:
                            with _EQN_LOCK:
                                _EQN_POOL.appendleft(item)
                            _broadcast_eqn(item)
                    except Exception as exc:
                        log.debug("EQN WS msg error: %s", exc)
        except Exception as exc:
            log.debug("EQN WS disconnected: %s – retry in %.1fs", exc, delay)
            await asyncio.sleep(delay)
            delay = min(delay * 2, 64.0)


def _start_eqn_ws_thread() -> None:
    def _run() -> None:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        try:
            loop.run_until_complete(_eqn_ws_loop())
        finally:
            loop.close()
    threading.Thread(target=_run, daemon=True, name="eqn-ws").start()


# ═══════════════════════════ Jin10 Flash Feed ═════════════════════════════════

def _fetch_jin10() -> list[dict]:
    """Fetch Jin10 flash news via their open API."""
    try:
        resp = requests.get(JIN10_URL, headers=JIN10_HEADERS, timeout=(5, 10))
        resp.raise_for_status()
        data = resp.json()
        raw_list = data.get("data") or []
        result: list[dict] = []
        for entry in raw_list:
            try:
                d = entry.get("data") or {}
                raw_text = str(d.get("content") or d.get("title") or "")
                if not raw_text:
                    continue
                cleaned = _strip_html(raw_text)[:320]
                if not cleaned:
                    continue
                # Title: leading 【...】 bracket or first sentence up to 90 chars
                m = re.match(r'^(【[^】]{1,80}】)', cleaned)
                if m:
                    title = m.group(1)
                else:
                    idx = cleaned.find('。')
                    title = cleaned[:idx] if 0 < idx < 90 else cleaned[:90]
                # Time
                time_raw = str(entry.get("time") or "")
                try:
                    ts_ms = int(dt.datetime.fromisoformat(
                        time_raw.replace("Z", "+00:00")
                    ).timestamp() * 1000)
                except (ValueError, TypeError):
                    ts_ms = _now_ms()
                entry_id = str(entry.get("id") or abs(hash(cleaned + str(ts_ms))))
                is_hot = int(entry.get("important") or 0) == 1
                cat = _detect_category_from_text(cleaned)
                result.append({
                    "id":           f"jin10_{entry_id}",
                    "sourceType":   "rss",
                    "sourceKey":    "jin10",
                    "provider":     "金十数据",
                    "region":       "CN",
                    "title":        title,
                    "titleEn":      "",
                    "summary":      cleaned,
                    "url":          f"https://www.jin10.com/flash#{entry_id}",
                    "publishedTs":  ts_ms,
                    "urgency":      1 if is_hot else 0,
                    "isHot":        is_hot,
                    "category":     cat,
                    "channels":     [],
                    "relatedSymbols": [],
                })
            except Exception as exc:
                log.debug("jin10 item error: %s", exc)
        return result
    except Exception as exc:
        log.debug("jin10 fetch error: %s", exc)
        return []


# ═══════════════════════════ RSS / Atom feed parser ═══════════════════════════

def _feed_title(title: str, provider: str, options: dict) -> tuple[str, str]:
    suffix = options.get("strip_suffix")
    if suffix:
        title = title.removesuffix(suffix)
    if options.get("extract_outlet"):
        headline, sep, outlet = title.rpartition(" - ")
        if sep and headline.strip() and outlet.strip():
            title, provider = headline, outlet.strip()
    return title.strip()[:200], provider


def _parse_rss_item(
    item_el: ET.Element,
    source_key: str,
    provider: str,
    region: str,
    is_english: bool = True,
    **options,
) -> dict | None:
    """Parse a single RSS 2.0 <item> element into a normalized news item."""
    try:
        NS_DC      = "{http://purl.org/dc/elements/1.1/}"
        NS_CONTENT = "{http://purl.org/rss/1.0/modules/content/}"

        title = _el_text(item_el.find("title"))
        if not title:
            return None
        title, provider = _feed_title(title, provider, options)

        # Link: text content or href attribute
        link = ""
        link_el = item_el.find("link")
        if link_el is not None:
            link = (link_el.text or "").strip() or link_el.get("href", "").strip()
        if not link:
            for child in item_el:
                lname = (child.tag.split("}")[-1] if "}" in child.tag else child.tag).lower()
                if lname == "link":
                    link = child.get("href", "").strip()
                    if link:
                        break

        desc_el = item_el.find("description")
        if desc_el is None:
            desc_el = item_el.find(f"{NS_CONTENT}encoded")
        desc = _el_text(desc_el)[:400] if desc_el is not None else ""

        guid_el = item_el.find("guid")
        guid    = (guid_el.text or "").strip() if guid_el is not None else ""

        date_text = ""
        for dtag in ("pubDate", f"{NS_DC}date"):
            d_el = item_el.find(dtag)
            if d_el is not None and d_el.text:
                date_text = d_el.text.strip()
                break

        ts_ms   = _parse_date_str(date_text) or _now_ms()
        item_id = hashlib.md5((guid or link or title).encode("utf-8")).hexdigest()[:16]
        cat     = _classify_news(title, desc, options.get("default_category", "all"))

        return {
            "id":           f"{source_key}_{item_id}",
            "sourceType":   "rss",
            "sourceKey":    source_key,
            "provider":     provider,
            "region":       region,
            "title":        title,
            "titleEn":      title if is_english else "",
            "summary":      desc,
            "url":          link,
            "publishedTs":  ts_ms,
            "urgency":      0,
            "isHot":        0 <= _now_ms() - ts_ms <= 6 * 3_600_000 and bool(_HIGH_IMPACT.search(title)),
            "category":     cat,
            "channels":     [],
            "relatedSymbols": _extract_symbols_from_text(title, desc),
        }
    except Exception as exc:
        log.debug("RSS item parse error: %s", exc)
        return None


def _parse_atom_entry(
    entry_el: ET.Element,
    ns_prefix: str,
    source_key: str,
    provider: str,
    region: str,
    is_english: bool = True,
    **options,
) -> dict | None:
    """Parse a single Atom <entry> element into a normalized news item."""
    try:
        def _find(tag: str) -> ET.Element | None:
            el = entry_el.find(f"{ns_prefix}{tag}") if ns_prefix else None
            return el if el is not None else entry_el.find(tag)

        title = _el_text(_find("title"))
        if not title:
            return None
        title, provider = _feed_title(title, provider, options)

        # Link: prefer rel=alternate, fall back to first href
        link = ""
        link_els = (
            (entry_el.findall(f"{ns_prefix}link") if ns_prefix else [])
            or entry_el.findall("link")
        )
        for lel in link_els:
            rel  = lel.get("rel", "alternate")
            href = lel.get("href", "").strip()
            if rel in ("alternate", "") and href:
                link = href
                break
        if not link and link_els:
            link = (link_els[0].get("href") or link_els[0].text or "").strip()

        summary_el = _find("summary")
        if summary_el is None:
            summary_el = _find("content")
        summary    = _el_text(summary_el)[:400] if summary_el is not None else ""

        date_el = _find("updated")
        if date_el is None:
            date_el = _find("published")
        ts_ms   = _parse_date_str(date_el.text if date_el is not None else "") or _now_ms()

        id_el   = _find("id")
        guid    = (id_el.text or "").strip() if id_el is not None else ""
        item_id = hashlib.md5((guid or link or title).encode("utf-8")).hexdigest()[:16]
        cat     = _classify_news(title, summary, options.get("default_category", "all"))

        return {
            "id":           f"{source_key}_{item_id}",
            "sourceType":   "rss",
            "sourceKey":    source_key,
            "provider":     provider,
            "region":       region,
            "title":        title,
            "titleEn":      title if is_english else "",
            "summary":      summary,
            "url":          link,
            "publishedTs":  ts_ms,
            "urgency":      0,
            "isHot":        0 <= _now_ms() - ts_ms <= 6 * 3_600_000 and bool(_HIGH_IMPACT.search(title)),
            "category":     cat,
            "channels":     [],
            "relatedSymbols": _extract_symbols_from_text(title, summary),
        }
    except Exception as exc:
        log.debug("Atom entry parse error: %s", exc)
        return None


def _parse_rss_feed(
    url: str,
    source_key: str,
    provider: str,
    region: str,
    max_items: int = 20,
    options: dict | None = None,
) -> list[dict]:
    """Fetch and parse a single RSS 2.0 or Atom feed."""
    try:
        resp = requests.get(url, headers=RSS_HEADERS, timeout=(5, 10))
        resp.raise_for_status()
        content = resp.content
    except Exception as exc:
        log.debug("RSS fetch error (%s): %s", url, exc)
        return []

    try:
        root = ET.fromstring(content)
    except ET.ParseError:
        try:
            text = content.decode("utf-8", errors="replace")
            text = re.sub(r'<\?xml\b[^>]*\?>', '', text, count=1)
            root = ET.fromstring(text.encode("utf-8"))
        except Exception as exc2:
            log.debug("RSS XML parse error (%s): %s", url, exc2)
            return []

    tag_local = (root.tag.split("}")[-1] if "}" in root.tag else root.tag).lower()
    ns_prefix = (root.tag.split("}")[0] + "}") if "}" in root.tag else ""
    options = options or {}
    is_en = options.get("lang") != "zh" and "cn.investing" not in url

    items: list[dict] = []

    if tag_local == "rss":
        channel = root.find("channel")
        if channel is None:
            return []
        for item_el in channel.findall("item")[:max_items]:
            itm = _parse_rss_item(item_el, source_key, provider, region, is_en, **options)
            if itm:
                items.append(itm)

    elif tag_local == "feed":
        entries = (
            root.findall(f"{ns_prefix}entry") if ns_prefix else []
        ) or root.findall("entry")
        for entry_el in entries[:max_items]:
            itm = _parse_atom_entry(entry_el, ns_prefix, source_key, provider, region, is_en, **options)
            if itm:
                items.append(itm)

    elif tag_local == "rdf":
        ns_rss10 = "{http://purl.org/rss/1.0/}"
        for item_el in root.findall(f"{ns_rss10}item")[:max_items]:
            itm = _parse_rss_item(item_el, source_key, provider, region, is_en, **options)
            if itm:
                items.append(itm)

    return items


# ═══════════════════════════ RSS + Jin10 aggregate ════════════════════════════

def _fetch_rss_and_open_feeds() -> list[dict]:
    """Concurrent cached aggregator: Jin10 + all RSS feeds + optional RSSHub.
    120 s TTL, stale-on-error fallback.
    """
    global _RSS_CACHE_TS, _RSS_CACHE_DATA

    now = time.monotonic()
    with _RSS_LOCK:
        if now - _RSS_CACHE_TS < 120.0 and _RSS_CACHE_DATA:
            return list(_RSS_CACHE_DATA)
        stale = list(_RSS_CACHE_DATA)

    try:
        all_items: list[dict] = []

        # Build task list
        rss_tasks = list(_RSS_FEEDS)

        # Optional RSSHub (only when env var is set)
        rsshub_base = os.environ.get("CHARTSITE_RSSHUB_BASE", "").strip().rstrip("/")
        if rsshub_base:
            for path, sk, prov, reg in [
                ("/jin10",             "rsshub", "RSSHub", "CN"),
                ("/bloomberg/markets", "rsshub", "RSSHub", "US"),
                ("/cls/telegraph",     "rsshub", "RSSHub", "CN"),
            ]:
                rss_tasks.append((f"{rsshub_base}{path}", sk, prov, reg, 20))

        workers = min(16, 1 + len(rss_tasks))
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
            future_map: dict[concurrent.futures.Future, str] = {}
            # Jin10
            future_map[ex.submit(_fetch_jin10)] = "jin10"
            # RSS feeds
            for task in rss_tasks:
                future_map[ex.submit(_parse_rss_feed, *task)] = task[0]

            done, _ = concurrent.futures.wait(
                future_map.keys(), timeout=15.0,
                return_when=concurrent.futures.ALL_COMPLETED,
            )
            for f in done:
                try:
                    items = f.result()
                    if items:
                        all_items.extend(items)
                except Exception as exc:
                    log.debug("feed future error: %s", exc)

        # Preserve each source for requests with explicit source filters.
        all_items.sort(key=lambda x: -x["publishedTs"])

        with _RSS_LOCK:
            _RSS_CACHE_TS   = time.monotonic()
            _RSS_CACHE_DATA = all_items

        log.debug("RSS aggregate: %d items from %d feeds", len(all_items), len(rss_tasks) + 1)
        return list(all_items)

    except Exception as exc:
        log.warning("RSS aggregate error: %s", exc)
        return stale if stale else []


# ═══════════════════════════ Per-symbol news ══════════════════════════════════

def _fetch_symbol_news(symbol: str, limit: int = 30) -> list[dict]:
    """Fetch symbol-specific news: Eastmoney for A-shares, Yahoo RSS for others.
    120 s per-symbol TTL cache.
    """
    cache_key = symbol.lower()
    now_mono  = time.monotonic()

    with _SYM_NEWS_LOCK:
        entry = _SYM_NEWS_CACHE.get(cache_key)
        if entry and now_mono - entry[0] < 120.0:
            return list(entry[1])
        stale_sym = entry[1] if entry else []

    result: list[dict] = []
    upper = symbol.upper()

    # A-shares: sh.XXXXXX / sz.XXXXXX / bj.XXXXXX
    is_ashare = any(upper.startswith(pfx) for pfx in ("SH.", "SZ.", "BJ."))
    if is_ashare:
        parts    = symbol.split(".", 1)
        code     = parts[1] if len(parts) > 1 else symbol
        try:
            em_url = (
                "https://np-anotice-stock.eastmoney.com/api/security/ann"
                f"?sr=-1&page_size=20&page_index=1&ann_type=A&stock_list={code}"
            )
            resp = requests.get(
                em_url, headers={"User-Agent": "Mozilla/5.0"}, timeout=(5, 10)
            )
            resp.raise_for_status()
            data     = resp.json()
            ann_list = (data.get("data") or {}).get("list") or []
            for ann in ann_list[:limit]:
                try:
                    title = str(
                        ann.get("NOTICETITLE") or ann.get("title") or ""
                    ).strip()
                    if not title:
                        continue
                    time_raw = str(
                        ann.get("NOTICEDATE") or ann.get("time") or ""
                    )
                    ts_ms = _parse_date_str(time_raw) or _now_ms()
                    art_code = str(
                        ann.get("ARTICLEID") or ann.get("art_code") or ""
                    ).strip()
                    url = (
                        f"https://data.eastmoney.com/notices/detail/{code}/{art_code}.html"
                        if art_code else ""
                    )
                    result.append({
                        "id":           f"em_{code}_{art_code or abs(hash(title))}",
                        "sourceType":   "rss",
                        "sourceKey":    "eastmoney",
                        "provider":     "东方财富公告",
                        "region":       "CN",
                        "title":        title,
                        "titleEn":      "",
                        "summary":      str(ann.get("CONTENT") or "")[:300],
                        "url":          url,
                        "publishedTs":  ts_ms,
                        "urgency":      0,
                        "isHot":        False,
                        "category":     "stock",
                        "channels":     [],
                        "relatedSymbols": [
                            {"code": code, "localSymbol": symbol, "changePct": None}
                        ],
                    })
                except Exception:
                    continue
        except Exception as exc:
            log.debug("eastmoney fetch error (%s): %s", symbol, exc)

    else:
        # US / HK / Index / Commodity / Crypto: Yahoo Finance RSS
        yahoo_sym = _local_to_yahoo(symbol)
        if yahoo_sym:
            try:
                query = urlencode({"q": f'site:finance.yahoo.com "{yahoo_sym}" when:2d',
                                   "hl": "en-US", "gl": "US", "ceid": "US:en"})
                yf_url = f"https://news.google.com/rss/search?{query}"
                feed_items = _parse_rss_feed(
                    yf_url, "yahoo", "Yahoo Finance", "US", limit,
                    {"strip_suffix": " - Yahoo Finance", "default_category": "stock"},
                )
                code = symbol.split(":")[-1] if ":" in symbol else symbol
                for itm in feed_items:
                    itm["relatedSymbols"] = [
                        {"code": code, "localSymbol": symbol, "changePct": None}
                    ]
                result.extend(feed_items)
            except Exception as exc:
                log.debug("yahoo symbol feed error (%s): %s", symbol, exc)

    result = result[:limit]

    if not result and stale_sym:
        return list(stale_sym)

    with _SYM_NEWS_LOCK:
        _SYM_NEWS_CACHE[cache_key] = (time.monotonic(), result)

    return result


# ═══════════════════════════ Economic Calendar ════════════════════════════════

def _fetch_calendar(countries: str = "US,CN,EU,JP,GB") -> list[dict]:
    global _CAL_CACHE
    now_mono = time.monotonic()
    with _LOCK:
        stamp, cached = _CAL_CACHE
        if now_mono - stamp < 300 and cached:
            return list(cached)
        stale = cached
    try:
        now_utc = dt.datetime.now(dt.timezone.utc)
        from_dt = now_utc - dt.timedelta(days=2)
        to_dt   = now_utc + dt.timedelta(days=10)
        params: dict[str, str] = {
            "from":      from_dt.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
            "to":        to_dt.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
            "countries": countries,
        }
        resp = requests.get(
            TV_CAL_URL, params=params, headers=TV_HEADERS, timeout=(5, 15)
        )
        resp.raise_for_status()
        data = resp.json()
        raw_events = (
            data if isinstance(data, list)
            else data.get("result") or data.get("events") or []
        )
        events: list[dict] = []
        for ev in raw_events:
            try:
                title_en = str(ev.get("title") or ev.get("event") or "")
                date_raw = str(
                    ev.get("date") or ev.get("dateUtc") or ev.get("time") or ""
                )
                try:
                    date_ts = int(
                        dt.datetime.fromisoformat(
                            date_raw.replace("Z", "+00:00")
                        ).timestamp() * 1000
                    )
                except ValueError:
                    try:
                        date_ts = int(float(date_raw)) * 1000
                    except (ValueError, TypeError):
                        date_ts = 0
                raw_imp = ev.get("importance") or 0
                try:
                    imp = int(raw_imp)
                except (TypeError, ValueError):
                    imp = 0
                imp = max(-1, min(1, imp))
                events.append({
                    "id":       str(ev.get("id") or abs(hash(title_en + str(date_ts)))),
                    "title":    _translate_econ(title_en),
                    "titleEn":  title_en,
                    "country":  str(ev.get("country") or ""),
                    "importance": imp,
                    "dateTs":   date_ts,
                    "actual":   ev.get("actual"),
                    "forecast": ev.get("forecast") or ev.get("estimate"),
                    "previous": ev.get("previous") or ev.get("prev"),
                    "unit":    str(ev.get("unit") or ev.get("currency") or ""),
                    "comment": str(ev.get("comment") or ""),
                })
            except Exception:
                continue
        events.sort(key=lambda e: e["dateTs"])
        with _LOCK:
            _CAL_CACHE = (time.monotonic(), events)
        return events
    except Exception as exc:
        log.debug("calendar fetch error: %s", exc)
        return list(stale) if stale else []


# ═══════════════════════════ Earnings Calendar ════════════════════════════════

def _fetch_earnings(limit: int = 30) -> list[dict]:
    global _EARN_CACHE
    now_mono = time.monotonic()
    with _LOCK:
        stamp, cached = _EARN_CACHE
        if now_mono - stamp < 900 and cached:
            return list(cached[:limit])
        stale = cached
    try:
        payload: dict[str, Any] = {
            "filter": [
                {"left": "earnings_release_next_date", "operation": "nempty"},
                {"left": "market_cap_basic", "operation": "greater",
                 "right": 5_000_000_000},
            ],
            "options": {"lang": "en"},
            "columns": [
                "name", "description", "earnings_release_next_date",
                "earnings_per_share_forecast_next_quarter",
                "earnings_per_share_basic_ttm",
                "close", "change", "market_cap_basic",
            ],
            "range": [0, 100],
            "sort": {"sortBy": "market_cap_basic", "sortOrder": "desc"},
            "markets": ["america"],
        }
        resp = requests.post(
            TV_EARN_URL,
            json=payload,
            headers={**TV_HEADERS, "Content-Type": "application/json"},
            timeout=(5, 15),
        )
        resp.raise_for_status()
        data     = resp.json()
        raw_rows = data.get("data") or []
        columns  = payload["columns"]
        earnings: list[dict] = []
        for row in raw_rows:
            try:
                vals = row.get("d") or row
                if isinstance(vals, list):
                    obj: dict = dict(zip(columns, vals))
                else:
                    obj = dict(vals)
                sym   = str(row.get("s") or "")
                local = _map_symbol_to_local(sym)
                if local is None:
                    ticker = obj.get("name") or sym.split(":")[-1]
                    local  = _map_symbol_to_local(f"NASDAQ:{ticker}") or sym
                release_raw = str(obj.get("earnings_release_next_date") or "")
                try:
                    release_ts = int(
                        dt.datetime.fromisoformat(
                            release_raw.replace("Z", "+00:00")
                        ).timestamp() * 1000
                    )
                except ValueError:
                    try:
                        release_ts = int(float(release_raw)) * 1000
                    except (ValueError, TypeError):
                        release_ts = 0
                try:
                    chg = float(obj.get("change") or 0)
                except (TypeError, ValueError):
                    chg = None
                earnings.append({
                    "symbol":      sym,
                    "localSymbol": local,
                    "name":        str(obj.get("description") or obj.get("name") or sym),
                    "releaseTs":   release_ts,
                    "epsForecast": obj.get("earnings_per_share_forecast_next_quarter"),
                    "epsActual":   obj.get("earnings_per_share_basic_ttm"),
                    "price":       obj.get("close"),
                    "changePct":   _fmt_pct(chg) if chg is not None else None,
                    "marketCap":   obj.get("market_cap_basic"),
                })
            except Exception:
                continue
        earnings.sort(key=lambda e: e["releaseTs"] or 9_999_999_999_999)
        with _LOCK:
            _EARN_CACHE = (time.monotonic(), earnings)
        return earnings[:limit]
    except Exception as exc:
        log.debug("earnings fetch error: %s", exc)
        return list(stale[:limit]) if stale else []


# ═══════════════════════════ public API ═══════════════════════════════════════

def get_news(
    view: str     = "all",
    category: str = "all",
    symbol: str   = "",
    region: str   = "",
    source: str   = "all",
    limit: int    = 50,
) -> dict:
    limit = max(1, min(limit, 100))

    tv_view = "all" if view in ("symbol", "jin10") else view
    tv_items = [] if view in ("eqn", "jin10") else _fetch_tv_news(tv_view, "all", "", region, 50)
    with _EQN_LOCK:
        eqn_items = list(_EQN_POOL)
    all_items = tv_items + eqn_items + _fetch_rss_and_open_feeds()

    def matches_region(item: dict) -> bool:
        return not region or region.lower() == "all" or not item.get("region") or item["region"] == region

    all_items = [item for item in all_items if matches_region(item)]
    available_source_counts = dict(collections.Counter(
        sk for sk, _ in {(item.get("sourceKey", "tv"), item["id"]) for item in all_items}
    ))

    if view == "symbol" and symbol:
        keywords = _get_sym_keywords(symbol)
        direct = _fetch_symbol_news(symbol, 30)
        all_items = [item for item in direct if matches_region(item)] + [
            item for item in all_items if _sym_fuzzy_match(item, keywords)
        ]
    elif view in ("eqn", "jin10"):
        all_items = [item for item in all_items if item.get("sourceKey") == view]

    source_lo = (source or "all").strip().lower()
    if source_lo in ("", "all"):
        selected_sources = None
    else:
        selected_sources = {key.strip() for key in source_lo.split(",") if key.strip()}
        selected_sources.discard("__none__")

    if selected_sources is not None:
        all_items = [item for item in all_items if item.get("sourceKey") in selected_sources]

    pool = _dedup_items(all_items)
    if view == "hot":
        pool = [item for item in pool if item.get("isHot")]
    counts = dict(collections.Counter(item["category"] for item in pool))
    counts["all"] = len(pool)
    if category and category != "all":
        pool = [item for item in pool if item["category"] == category]

    if view in ("eqn", "jin10", "hot", "latest", "symbol"):
        merged = pool[:limit]
    else:
        merged = _blend_all(pool, limit)

    # ── Quotes enrichment ────────────────────────────────────────────────────
    quotes = _fill_quotes(merged)
    _attach_quotes(merged, quotes)
    hot_tickers = _hot_tickers(merged, quotes)

    source_counts = dict(collections.Counter(item.get("sourceKey", "tv") for item in merged))

    return {
        "items":        merged,
        "hotTickers":   hot_tickers,
        "updatedAt":    _now_ms(),
        "total":        len(merged),
        "counts":       counts,
        "sourceCounts": source_counts,
        "availableSourceCounts": available_source_counts,
        "view":         view,
        "category":     category,
    }


def get_calendar(countries: str = "US,CN,EU,JP,GB", important_only: bool = False) -> dict:
    events = _fetch_calendar(countries)
    if important_only:
        events = [e for e in events if e["importance"] == 1]
    now_ms     = _now_ms()
    future     = [e for e in events if e["dateTs"] > now_ms]
    next_event = future[0] if future else None
    next_high  = next((e for e in future if e["importance"] == 1), None)
    return {
        "events":               events,
        "nextEvent":            next_event,
        "nextHighImpactEvent":  next_high,
        "updatedAt":            now_ms,
    }


def get_earnings(limit: int = 30) -> dict:
    rows = _fetch_earnings(limit)
    return {"earnings": rows, "updatedAt": _now_ms()}


# ═══════════════════════════ SSE generator ════════════════════════════════════

async def sse_generator():
    """Async generator for Server-Sent Events (EQN live feed + 25 s heartbeat)."""
    global _MAIN_LOOP
    loop = asyncio.get_running_loop()
    with _SSE_LOCK:
        _MAIN_LOOP = loop
        q: asyncio.Queue = asyncio.Queue(maxsize=200)
        _SSE_SUBS.add(q)
    try:
        yield b'data: {"type":"connected"}\n\n'
        while True:
            try:
                item = await asyncio.wait_for(q.get(), timeout=25.0)
                payload = json.dumps(item, ensure_ascii=False)
                yield f"data: {payload}\n\n".encode()
            except asyncio.TimeoutError:
                yield b'data: {"type":"heartbeat"}\n\n'
    finally:
        with _SSE_LOCK:
            _SSE_SUBS.discard(q)


# ═══════════════════════════ startup ══════════════════════════════════════════

def start_news_worker() -> None:
    """Start EQN seed-fetch, WebSocket reconnect, and RSS pre-warm threads."""
    threading.Thread(
        target=_fetch_eqn_initial, daemon=True, name="eqn-init"
    ).start()
    _start_eqn_ws_thread()
    # Pre-warm RSS/Jin10 cache so the first user request is instant
    threading.Thread(
        target=_fetch_rss_and_open_feeds, daemon=True, name="rss-prewarm"
    ).start()
    log.info("news worker started")
