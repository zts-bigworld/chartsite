"""Chinese display names for foreign equities / ETFs.

Static map + SQLite cache + optional bounded remote lookup (Eastmoney, MyMemory).
Lookups through ``enrich_item`` never block on the network.
"""
from __future__ import annotations

import logging
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, wait

import requests

from . import db

log = logging.getLogger("chartsite.zh_names")

FOREIGN_MARKETS = {"us", "eu", "jp", "asia", "americas", "yf"}

# US tickers use the bare ticker as key; other markets use the full ChartSite symbol.
STATIC_ZH_NAMES: dict[str, str] = {
    # --- US mega caps & large caps ---
    "AAPL": "苹果", "MSFT": "微软", "NVDA": "英伟达", "AMZN": "亚马逊", "GOOGL": "谷歌A",
    "GOOG": "谷歌C", "META": "脸书/Meta", "TSLA": "特斯拉", "AVGO": "博通", "BRK-B": "伯克希尔B",
    "BRK-A": "伯克希尔A", "JPM": "摩根大通", "V": "维萨", "MA": "万事达", "LLY": "礼来",
    "UNH": "联合健康", "JNJ": "强生", "XOM": "埃克森美孚", "CVX": "雪佛龙", "WMT": "沃尔玛",
    "COST": "好市多", "PG": "宝洁", "KO": "可口可乐", "PEP": "百事", "HD": "家得宝",
    "MCD": "麦当劳", "DIS": "迪士尼", "NFLX": "奈飞", "AMD": "超威半导体", "INTC": "英特尔",
    "MU": "美光科技", "QCOM": "高通", "TXN": "德州仪器", "AMAT": "应用材料", "LRCX": "泛林集团",
    "KLAC": "科磊", "ASML": "阿斯麦", "TSM": "台积电", "ARM": "ARM控股", "PLTR": "Palantir",
    "ORCL": "甲骨文", "CRM": "赛富时", "ADBE": "奥多比", "NOW": "服务现在", "PANW": "派拓网络",
    "CRWD": "众击", "CSCO": "思科", "IBM": "IBM公司", "ACN": "埃森哲", "UBER": "优步",
    "ABNB": "爱彼迎", "COIN": "基地", "MSTR": "微策略", "BA": "波音", "CAT": "卡特彼勒",
    "GE": "通用电气", "LMT": "洛克希德马丁", "RTX": "雷神", "GS": "高盛", "MS": "摩根士丹利",
    "BAC": "美国银行", "C": "花旗", "WFC": "富国银行", "BLK": "贝莱德", "PYPL": "贝宝",
    "SBUX": "星巴克", "NKE": "耐克", "PFE": "辉瑞", "MRK": "默沙东", "ABBV": "艾伯维",
    "TMO": "赛默飞", "ISRG": "直觉外科", "NVO": "诺和诺德", "SHOP": "Shopify", "SNOW": "Snowflake",
    "SPOT": "Spotify", "RBLX": "罗布乐思", "APP": "AppLovin", "RDDT": "Reddit", "SMCI": "超微电脑",
    "DELL": "戴尔", "HPQ": "惠普",
    # --- US more large caps ---
    "ADI": "亚德诺", "AEP": "美国电力", "AIG": "美国国际集团", "AMGN": "安进", "AMT": "美国电塔",
    "ANET": "阿里斯塔网络", "APD": "空气化工", "AXP": "美国运通", "BKNG": "booking控股",
    "BMY": "百时美施贵宝", "BK": "纽约梅隆银行", "BX": "黑石集团", "CB": "安达保险",
    "CCL": "嘉年华邮轮", "CL": "高露洁", "CMCSA": "康卡斯特", "CME": "芝商所", "COP": "康菲石油",
    "CVS": "CVS健康", "D": "道明尼能源", "DE": "迪尔", "DHR": "丹纳赫", "DUK": "杜克能源",
    "EA": "艺电", "EBAY": "易贝", "ECL": "艺康", "EL": "雅诗兰黛", "EMR": "艾默生",
    "ETN": "伊顿", "F": "福特汽车", "FDX": "联邦快递", "GILD": "吉利德科学", "GM": "通用汽车",
    "HON": "霍尼韦尔", "HUM": "哈门那", "ICE": "洲际交易所", "INTU": "财捷", "ITW": "伊利诺伊工具",
    "KHC": "卡夫亨氏", "LOW": "劳氏", "LULU": "露露乐檬", "MAR": "万豪国际", "MCO": "穆迪",
    "MDLZ": "亿滋国际", "MDT": "美敦力", "MMM": "3M公司", "MO": "奥驰亚", "MPC": "马拉松石油",
    "MRNA": "莫德纳", "NEE": "新纪元能源", "NEM": "纽蒙特", "NOC": "诺斯罗普格鲁曼",
    "NSC": "诺福克南方", "OXY": "西方石油", "PM": "菲利普莫里斯", "PNC": "PNC金融",
    "PSX": "菲利普斯66", "REGN": "再生元", "ROST": "罗斯百货", "SCHW": "嘉信理财",
    "SLB": "斯伦贝谢", "SO": "南方电力", "SPGI": "标普全球", "SYK": "史赛克", "T": "美国电话电报",
    "TGT": "塔吉特", "TJX": "TJX公司", "TMUS": "T-Mobile美国", "TRV": "旅行者集团",
    "UNP": "联合太平洋", "UPS": "联合包裹", "USB": "美国合众银行", "VLO": "瓦莱罗能源",
    "VRTX": "福泰制药", "VZ": "威瑞森", "WBA": "沃尔格林", "WDAY": "Workday", "ZTS": "硕腾",
    "ADSK": "欧特克", "ABT": "雅培", "ADP": "自动数据处理", "MRVL": "迈威尔科技",
    "ON": "安森美", "NXPI": "恩智浦", "MCHP": "微芯科技", "SNPS": "新思科技", "CDNS": "楷登电子",
    "FTNT": "飞塔", "DDOG": "Datadog", "NET": "Cloudflare", "ZS": "Zscaler", "TEAM": "阿特拉斯",
    "OKTA": "Okta", "TWLO": "Twilio", "MDB": "MongoDB", "HOOD": "罗宾汉", "XYZ": "Block",
    "SQ": "Block", "SOFI": "SoFi", "AFRM": "Affirm", "DKNG": "DraftKings", "LCID": "Lucid",
    "RIVN": "瑞维安", "ENPH": "恩菲斯能源", "FSLR": "第一太阳能", "WBD": "华纳兄弟探索",
    "CHTR": "特许通讯", "LVS": "拉斯维加斯金沙", "MGM": "美高梅", "WYNN": "永利度假",
    "MELI": "美客多", "SE": "冬海集团", "GRAB": "Grab", "CPNG": "酷澎", "KMB": "金佰利",
    "GIS": "通用磨坊", "HSY": "好时", "MNST": "怪物饮料", "KDP": "Keurig Dr Pepper",
    "STZ": "星座品牌", "CMG": "墨式烧烤", "YUM": "百胜餐饮", "DPZ": "达美乐", "DG": "达乐",
    "DLTR": "美元树", "BBY": "百思买", "ORLY": "奥莱利汽车", "AZO": "汽车地带",
    "ULTA": "乌尔塔美容", "LEN": "莱纳", "DHI": "霍顿", "AAL": "美国航空", "DAL": "达美航空",
    "UAL": "联合航空", "LUV": "西南航空", "GD": "通用动力", "LHX": "L3哈里斯",
    "TDG": "特朗斯多姆", "IONQ": "IonQ", "RGTI": "里盖蒂计算", "SOUN": "SoundHound",
    "AI": "C3.ai", "U": "Unity", "ROKU": "Roku", "PINS": "缤趣", "SNAP": "Snap",
    "TTD": "Trade Desk", "DOCU": "DocuSign", "ZM": "Zoom", "SNDK": "闪迪", "WDC": "西部数据",
    "STX": "希捷科技", "TER": "泰瑞达", "KKR": "KKR集团", "APO": "阿波罗全球",
    "CI": "信诺", "ELV": "埃万斯健康", "BSX": "波士顿科学", "SHW": "宣伟", "PGR": "前进保险",
    "MET": "大都会人寿", "PRU": "保德信金融", "FIS": "富达国民信息", "FI": "Fiserv",
    "LIN": "林德",
    # --- US-listed China ADRs ---
    "BABA": "阿里巴巴", "BIDU": "百度", "JD": "京东", "PDD": "拼多多", "NIO": "蔚来",
    "XPEV": "小鹏汽车", "LI": "理想汽车", "NTES": "网易", "BILI": "哔哩哔哩", "TME": "腾讯音乐",
    "FUTU": "富途控股", "YUMC": "百胜中国", "ZTO": "中通快递", "BEKE": "贝壳", "TCOM": "携程",
    "LYFT": "来福车", "VIPS": "唯品会", "TAL": "好未来", "EDU": "新东方", "MNSO": "名创优品",
    # --- ETFs ---
    "SPY": "标普500ETF", "QQQ": "纳指100ETF", "VTI": "全美股市ETF", "IWM": "罗素2000ETF",
    "DIA": "道指ETF", "VOO": "标普500VOO", "SMH": "半导体ETF", "SOXX": "费城半导体ETF",
    "XLK": "科技ETF", "XLF": "金融ETF", "XLV": "医疗ETF", "XLE": "能源ETF", "XLI": "工业ETF",
    "XLY": "可选消费ETF", "XLP": "必需消费ETF", "XLC": "通信ETF", "XLU": "公用事业ETF",
    "XLB": "原材料ETF", "XLRE": "房地产ETF", "GLD": "黄金ETF", "SLV": "白银ETF",
    "TLT": "20年美债ETF", "ARKK": "木头姐创新ETF", "IVV": "标普500IVV", "VEA": "发达市场ETF",
    "VWO": "新兴市场ETF", "EEM": "新兴市场EEM", "EFA": "海外发达市场ETF", "FXI": "中国大型股ETF",
    "KWEB": "中概互联网ETF", "MCHI": "MSCI中国ETF", "ASHR": "沪深300ETF", "TQQQ": "纳指三倍做多ETF",
    "SQQQ": "纳指三倍做空ETF", "SOXL": "半导体三倍做多ETF", "SOXS": "半导体三倍做空ETF",
    "UVXY": "VIX短期期货做多ETF", "VXX": "VIX短期期货ETN", "IBIT": "贝莱德比特币ETF",
    "FBTC": "富达比特币ETF", "ETHA": "贝莱德以太坊ETF", "BITO": "比特币策略ETF",
    "USO": "原油ETF", "UNG": "天然气ETF", "GDX": "金矿ETF", "GDXJ": "小型金矿ETF",
    "SCHD": "高股息ETF", "JEPI": "摩根大通收益ETF", "VUG": "成长股ETF", "VTV": "价值股ETF",
    "VNQ": "房地产VNQ", "XBI": "生物科技XBI", "IBB": "生物科技IBB", "XOP": "油气开采ETF",
    "KRE": "区域银行ETF", "ITA": "航空国防ETF", "JETS": "航空ETF", "HYG": "高收益债ETF",
    "LQD": "投资级公司债ETF", "IEF": "7-10年美债ETF", "SHY": "1-3年美债ETF", "AGG": "美国综合债ETF",
    "BND": "全债市ETF", "DBC": "大宗商品ETF", "URA": "铀矿ETF", "LIT": "锂电池ETF",
    "TAN": "太阳能ETF", "ICLN": "清洁能源ETF", "ARKG": "木头姐基因ETF", "ARKW": "木头姐互联网ETF",
    "ARKF": "木头姐金融科技ETF", "CIBR": "网络安全ETF", "TBT": "20年美债做空ETF",
    "SPXL": "标普三倍做多ETF", "SPXS": "标普三倍做空ETF",
    # --- UK / LSE ---
    "EU:AO.L": "AO世界", "EU:AT.L": "阿什泰德科技", "EU:AV.L": "英杰华保险",
    "EU:BA.L": "英国宇航系统", "EU:BP.L": "英国石油", "EU:JD.L": "JD运动时尚",
    "EU:SHEL.L": "壳牌", "EU:AZN.L": "阿斯利康", "EU:HSBA.L": "汇丰控股",
    "EU:ULVR.L": "联合利华", "EU:RIO.L": "力拓", "EU:GSK.L": "葛兰素史克",
    "EU:BARC.L": "巴克莱银行", "EU:LLOY.L": "劳埃德银行", "EU:RR.L": "罗尔斯罗伊斯",
    "EU:LSEG.L": "伦交所", "EU:VOD.L": "沃达丰", "EU:TSCO.L": "乐购", "EU:DGE.L": "帝亚吉欧",
    "EU:GLEN.L": "嘉能可", "EU:BATS.L": "英美烟草", "EU:STAN.L": "渣打集团", "EU:PRU.L": "保诚",
    "EU:AAL.L": "英美资源", "EU:NG.L": "国家电网", "EU:EXPN.L": "益博睿", "EU:REL.L": "励讯集团",
    "EU:NWG.L": "国民西敏寺银行", "EU:RKT.L": "利洁时", "EU:IHG.L": "洲际酒店",
    "EU:EZJ.L": "易捷航空", "EU:IAG.L": "国际航空",
    # --- Continental Europe ---
    "EU:SAP.DE": "思爱普", "EU:SIE.DE": "西门子", "EU:ALV.DE": "安联", "EU:AIR.PA": "空客",
    "EU:MC.PA": "路威酩轩", "EU:OR.PA": "欧莱雅", "EU:RMS.PA": "爱马仕", "EU:TTE.PA": "道达尔能源",
    "EU:SAN.PA": "赛诺菲", "EU:ASML.AS": "阿斯麦", "EU:NOVO-B.CO": "诺和诺德",
    "EU:NESN.SW": "雀巢", "EU:NOVN.SW": "诺华", "EU:ROG.SW": "罗氏", "EU:UBSG.SW": "瑞银",
    "EU:BMW.DE": "宝马", "EU:MBG.DE": "梅赛德斯奔驰", "EU:VOW3.DE": "大众汽车",
    "EU:BAS.DE": "巴斯夫", "EU:ADS.DE": "阿迪达斯", "EU:IFX.DE": "英飞凌", "EU:RHM.DE": "莱茵金属",
    # --- Japan ---
    "JP:7203": "丰田汽车", "JP:6758": "索尼集团", "JP:9984": "软银集团", "JP:8035": "东京电子",
    "JP:6861": "基恩士", "JP:9983": "迅销/优衣库", "JP:7974": "任天堂", "JP:8306": "三菱日联",
    "JP:6501": "日立", "JP:7267": "本田", "JP:4063": "信越化学", "JP:6857": "爱德万测试",
    "JP:7011": "三菱重工",
    # --- Korea ---
    "ASIA:005930.KS": "三星电子", "ASIA:000660.KS": "SK海力士", "ASIA:005380.KS": "现代汽车",
    "ASIA:373220.KS": "LG新能源",
}

_CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")
_PAREN_TAIL_RE = re.compile(r"\s*[(（]([^()（）]*)[)）]\s*$")
_EXCHANGE_HINT_RE = re.compile(
    "伦敦|法兰克福|德国|法国|巴黎|荷兰|阿姆斯特丹|比利时|布鲁塞尔|意大利|米兰|挪威|奥斯陆|葡萄牙|里斯本|"
    "西班牙|瑞典|斯德哥尔摩|丹麦|哥本哈根|芬兰|赫尔辛基|瑞士|日本|东京|韩国|澳洲|澳大利亚|印度|新加坡|"
    "印尼|印度尼西亚|马来西亚|泰国|加拿大|多伦多|巴西|墨西哥|台湾|香港|美国|纽约|纳斯达克|"
    r"KOSPI|KOSDAQ|LSE|ASX|NSE|SGX|TSX|B3|BMV|XETRA|SIX"
)
_ERROR_PHRASES = (
    "MYMEMORY", "WARNING", "QUERY LENGTH", "INVALID", "PLEASE SELECT", "NO QUERY",
    "NOT FOUND", "LIMIT", "ERROR", "QUOTA",
)
_LEGAL_SUFFIX_RE = re.compile(
    r"[\s,]+(plc|corp\.?|corporation|inc\.?|ltd\.?|limited|co\.?|company|ag|se|nv|n\.v\.|sa|s\.a\.|ab|asa|oyj|spa|s\.p\.a\.)\s*$",
    re.IGNORECASE,
)

_LOCK = threading.RLock()
_CACHE: dict[str, str] = {}
_LOADED = False
_MISS: dict[str, float] = {}
_MISS_TTL = 600.0
_REMOTE_BUDGET = 2.2
_REMOTE_MAX_ITEMS = 12
_HEADERS = {"User-Agent": "Mozilla/5.0"}


def has_cjk(text: str | None) -> bool:
    return bool(text) and bool(_CJK_RE.search(text))


def _ensure_loaded() -> dict[str, str]:
    global _LOADED
    if _LOADED:
        return _CACHE
    with _LOCK:
        if _LOADED:
            return _CACHE
        merged = dict(STATIC_ZH_NAMES)
        try:
            for sym, zh in db.load_zh_names().items():
                if has_cjk(zh) and sym not in STATIC_ZH_NAMES:
                    merged[sym] = zh
        except Exception as exc:  # DB missing/locked: static names still work
            log.warning("zh_name_cache load failed: %s", exc)
        _CACHE.update(merged)
        _LOADED = True
    return _CACHE


def key_for(item: dict) -> str:
    """Cache key: bare upper-case ticker for US items, full symbol otherwise."""
    symbol = str(item.get("symbol") or "")
    if item.get("market") == "us":
        code = str(item.get("code") or "").strip()
        if not code and ":" in symbol:
            code = symbol.split(":", 1)[1]
        return (code or symbol).upper()
    return symbol


def _split_tail(text: str) -> tuple[str, str]:
    """Return (text without trailing parenthesised group, group content)."""
    m = _PAREN_TAIL_RE.search(text)
    if not m:
        return text.strip(), ""
    return text[:m.start()].strip(), m.group(1).strip()


def _rewrite(text: str, zh: str) -> str:
    base, tail = _split_tail(text)
    exchange = ""
    if tail:
        parts = [p.strip() for p in re.split(r"[·・]", tail) if p.strip()]
        hints = [p for p in parts if p != zh and _EXCHANGE_HINT_RE.search(p)]
        if hints:
            exchange = " · ".join(hints)
        elif tail and not has_cjk(tail):
            base = f"{base} ({tail})".strip()
    tokens = base.split()
    # Drop the legacy inline Chinese run, e.g. "BP 英国石油 BP plc" -> "BP BP plc".
    start = 0 if (tokens and has_cjk(tokens[0])) else 1
    end = start
    while end < len(tokens) and has_cjk(tokens[end]):
        end += 1
    tokens = tokens[:start] + tokens[end:]
    cleaned = " ".join(tokens).strip()
    inner = f"{zh} · {exchange}" if exchange else zh
    return f"{cleaned} ({inner})" if cleaned else f"({inner})"


def apply_zh_name(item: dict, zh: str | None) -> dict:
    if not isinstance(item, dict) or item.get("market") not in FOREIGN_MARKETS:
        return item
    zh = (zh or "").strip()
    if not zh or not has_cjk(zh):
        return item
    name = str(item.get("name") or item.get("code") or item.get("symbol") or "")
    label = item.get("label")
    fallback = str(item.get("code") or item.get("symbol") or "")
    new_name = _rewrite(name, zh)
    if new_name.startswith("("):
        new_name = f"{fallback} {new_name}".strip()
    new_label = new_name
    if isinstance(label, str) and label.strip() and label != name:
        new_label = _rewrite(label, zh)
        if new_label.startswith("("):
            new_label = f"{fallback} {new_label}".strip()
    item["name"] = new_name
    item["label"] = new_label
    item["zhName"] = zh
    return item


def enrich_item(item: dict) -> dict:
    """Cache-only lookup. Returns a modified shallow copy, or ``item`` untouched."""
    if not isinstance(item, dict) or item.get("market") not in FOREIGN_MARKETS:
        return item
    zh = _ensure_loaded().get(key_for(item))
    if not zh:
        return item
    return apply_zh_name(dict(item), zh)


def _paren_has_cjk(item: dict) -> bool:
    _, tail = _split_tail(str(item.get("name") or ""))
    return has_cjk(tail)


def _eastmoney_us(code: str) -> str | None:
    resp = requests.get(
        "https://searchapi.eastmoney.com/api/suggest/get",
        params={"input": code, "type": 14, "token": "D43BF722C8E33BDC906FB84D85E326E8", "count": 5},
        headers=_HEADERS, timeout=2,
    )
    resp.raise_for_status()
    rows = ((resp.json() or {}).get("QuotationCodeTable") or {}).get("Data") or []
    wanted = {code.upper(), code.upper().replace("-", "_"), code.upper().replace("-", ".")}
    for row in rows:
        if row.get("Classify") == "UsStock" and str(row.get("Code") or "").upper() in wanted:
            name = str(row.get("Name") or "").strip()
            if has_cjk(name):
                return name
    return None


def _company_query(item: dict) -> str:
    name = str(item.get("name") or "")
    base, _ = _split_tail(name)
    tokens = [t for t in base.split() if not has_cjk(t)]
    code = str(item.get("code") or "").split(".")[0].upper()
    if tokens and (tokens[0].upper() in {code, code.replace("-", ".")} or re.fullmatch(r"[A-Z0-9.\-]{1,8}", tokens[0])) and len(tokens) > 1:
        tokens = tokens[1:]
    text = " ".join(tokens).strip()
    for _ in range(2):
        text = _LEGAL_SUFFIX_RE.sub("", text).strip()
    return text


def _mymemory(query: str) -> str | None:
    if len(query) < 2:
        return None
    resp = requests.get(
        "https://api.mymemory.translated.net/get",
        params={"q": query, "langpair": "en|zh-CN"},
        headers=_HEADERS, timeout=2,
    )
    resp.raise_for_status()
    data = resp.json() or {}
    if int(data.get("responseStatus") or 0) != 200:
        return None
    text = str((data.get("responseData") or {}).get("translatedText") or "").strip()
    upper = text.upper()
    if not text or not has_cjk(text) or len(text) > 30 or any(p in upper for p in _ERROR_PHRASES):
        return None
    return text


def _remote_lookup(item: dict) -> str | None:
    if item.get("market") == "us":
        code = str(item.get("code") or key_for(item))
        try:
            zh = _eastmoney_us(code)
            if zh:
                return zh
        except Exception as exc:
            log.debug("eastmoney lookup %s failed: %s", code, exc)
    query = _company_query(item)
    if not query:
        return None
    try:
        return _mymemory(query)
    except Exception as exc:
        log.debug("mymemory lookup %s failed: %s", query, exc)
        return None


def enrich_items(items: list[dict], allow_remote: bool = False) -> list[dict]:
    cache = _ensure_loaded()
    out = [enrich_item(it) for it in items]
    if not allow_remote:
        return out
    now = time.monotonic()
    pending: list[tuple[int, str]] = []
    seen_keys: set[str] = set()
    for idx, it in enumerate(out):
        if len(pending) >= _REMOTE_MAX_ITEMS:
            break
        if not isinstance(it, dict) or it.get("market") not in FOREIGN_MARKETS:
            continue
        if it.get("chart") == "line" or it.get("zhName") or _paren_has_cjk(it):
            continue
        key = key_for(it)
        if not key or key in cache or key in seen_keys or now - _MISS.get(key, -_MISS_TTL) < _MISS_TTL:
            continue
        seen_keys.add(key)
        pending.append((idx, key))
    if not pending:
        return out

    pool = ThreadPoolExecutor(max_workers=6, thread_name_prefix="zhname")
    futures = {pool.submit(_remote_lookup, out[idx]): (idx, key) for idx, key in pending}
    try:
        done, _ = wait(list(futures), timeout=_REMOTE_BUDGET)
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    found: dict[str, str] = {}
    for fut in done:
        idx, key = futures[fut]
        try:
            zh = fut.result()
        except Exception:
            zh = None
        if zh and has_cjk(zh):
            found[key] = zh
    stamp = time.monotonic()
    for _, key in pending:
        if key not in found:
            _MISS[key] = stamp
    if found:
        with _LOCK:
            cache.update(found)
        try:
            db.upsert_zh_names(found)
        except Exception as exc:
            log.warning("zh_name_cache save failed: %s", exc)
        for idx, key in pending:
            if key in found:
                out[idx] = apply_zh_name(dict(out[idx]), found[key])
    return out


def lookup_by_zh(query: str) -> set[str]:
    """Cache keys (see ``key_for``) whose Chinese name contains ``query``."""
    q = re.sub(r"\s+", "", str(query or "")).casefold()
    if not q or not has_cjk(q):
        return set()
    return {key for key, zh in list(_ensure_loaded().items()) if q in zh.casefold()}
