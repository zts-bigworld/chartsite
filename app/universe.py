"""Persistent instrument catalog, global exchange fetchers, and fast search."""
from __future__ import annotations

import csv
import io
import json
import logging
import os
import re
import xml.etree.ElementTree as ET
import zipfile
from functools import lru_cache
from pathlib import Path
from tempfile import NamedTemporaryFile

import requests

from . import db, zh_names
from .config import WATCHLIST, display_name, intervals_for
from .providers import YAHOO_HEADERS, get_secret, search_yahoo_remote, twelvedata_get

log = logging.getLogger(__name__)
_DEFAULT_CATALOG = Path("/opt/chartsite/data/catalog.json")
_LOCAL_CATALOG = Path(__file__).resolve().parent.parent / "data" / "catalog.json"
CATALOG = Path(os.environ.get("CHARTSITE_CATALOG") or (_DEFAULT_CATALOG if _DEFAULT_CATALOG.parent.exists() else _LOCAL_CATALOG))
SPOT = "https://api.binance.com"
FUTURES = "https://fapi.binance.com"
TWSE = "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL"
TPEX = "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes"

US_NASDAQ_URL = "https://www.nasdaqtrader.com/dynamic/symdir/nasdaqlisted.txt"
US_OTHER_URL = "https://www.nasdaqtrader.com/dynamic/symdir/otherlisted.txt"
HKEX_URL = "https://www.hkex.com.hk/eng/services/trading/securities/securitieslists/ListOfSecurities.xlsx"
JPX_URL = "https://www.jpx.co.jp/english/markets/statistics-equities/misc/tvdivq0000001vg2-att/data_e.xlsx"
XETRA_URL = "https://www.cashmarket.deutsche-boerse.com/resource/blob/1528/a07c645a98b6c3082026525884e6f8c0/data/t7-xetr-allTradableInstruments.csv"
EURONEXT_URL = "https://live.euronext.com/pd_es/data/stocks/download?mics=XPAR,XAMS,XBRU,XMIL,XOSL,XLIS&initialLetter=&fe_type=csv&fe_decimal_separator=.&fe_date_format=d/m/Y"
SIX_URL = "https://www.six-group.com/sheldon/equity_issuers/v1/equity_issuers.csv"
ASX_URL = "https://www.asx.com.au/asx/research/ASXListedCompanies.csv"
NSE_URL = "https://archives.nseindia.com/content/equities/EQUITY_L.csv"

FX_CURRENCIES = "AUD BRL CAD CHF CNY CZK DKK GBP HKD HUF IDR ILS INR ISK JPY KRW MXN MYR NOK NZD PHP PLN RON SEK SGD THB TRY USD ZAR".split()
YIELDS = {
    "US3M": ("^IRX", "3个月"),
    "US5Y": ("^FVX", "5年"),
    "US10Y": ("^TNX", "10年"),
    "US30Y": ("^TYX", "30年"),
}


def instrument(symbol, name, market, source, intervals, *, code=None, line=False, unit=None):
    return dict(
        symbol=symbol,
        name=name,
        label=name,
        market=market,
        source=source,
        intervals=intervals,
        code=code or symbol,
        chart="line" if line else "candles",
        unit=unit,
    )


FIXED = {
    w["symbol"]: instrument(
        w["symbol"],
        display_name(w),
        w["market"],
        "Binance" if w["market"] == "crypto" else "BaoStock",
        intervals_for(w["market"]),
    )
    for w in WATCHLIST
}

YAHOO_MARKETS = {"fx", "yield", "twse", "tpex", "commodity", "index", "us", "eu", "hk", "jp", "asia", "americas", "yf"}
YAHOO_INTERVALS = ["15m", "30m", "1h", "1d"]
INTERVALS = ["1m", "5m", "15m", "30m", "60m", "1h", "4h", "1d", "1w", "1M"]
CN_FUTURES_INTERVALS = ["15m", "30m", "1h", "1d"]

GLOBAL_COMMODITIES = [
    ("CMDTY:HG", "HG=F", "HG 伦铜/美精铜期货 Copper"),
    ("CMDTY:PL", "PL=F", "PL 铂金期货 Platinum"),
    ("CMDTY:PA", "PA=F", "PA 钯金期货 Palladium"),
    ("CMDTY:USOUSD", "CL=F", "USOUSD WTI原油期货 Crude Oil"),
    ("CMDTY:BRENT", "BZ=F", "BZ 布伦特原油期货 Brent Oil"),
    ("CMDTY:NG", "NG=F", "NG 美国天然气期货 Natural Gas"),
    ("CMDTY:RBOB", "RB=F", "RB RBOB汽油期货 Gasoline"),
    ("CMDTY:HO", "HO=F", "HO 取暖油期货 Heating Oil"),
    ("CMDTY:CORN", "ZC=F", "ZC 芝加哥玉米期货 Corn"),
    ("CMDTY:WHEAT", "ZW=F", "ZW 芝加哥小麦期货 Wheat"),
    ("CMDTY:SOYBEAN", "ZS=F", "ZS 芝加哥大豆期货 Soybean"),
    ("CMDTY:SOYMEAL", "ZM=F", "ZM 芝加哥豆粕期货 Soybean Meal"),
    ("CMDTY:SOYOIL", "ZL=F", "ZL 芝加哥豆油期货 Soybean Oil"),
    ("CMDTY:COFFEE", "KC=F", "KC 阿拉比卡咖啡期货 Coffee"),
    ("CMDTY:SUGAR", "SB=F", "SB 原糖期货 Sugar #11"),
    ("CMDTY:COCOA", "CC=F", "CC 可可期货 Cocoa"),
    ("CMDTY:COTTON", "CT=F", "CT 美棉期货 Cotton"),
    ("CMDTY:OJ", "OJ=F", "OJ 浓缩橙汁期货 Orange Juice"),
    ("CMDTY:CATTLE", "LE=F", "LE 活牛期货 Live Cattle"),
    ("CMDTY:HOGS", "HE=F", "HE 瘦肉猪期货 Lean Hogs"),
    ("CMDTY:FEEDER", "GF=F", "GF 育肥牛期货 Feeder Cattle"),
    ("CMDTY:ES", "ES=F", "ES 标普500 E-Mini期货"),
    ("CMDTY:NQ", "NQ=F", "NQ 纳斯达克100 E-Mini期货"),
    ("CMDTY:YM", "YM=F", "YM 道指 Mini期货"),
    ("CMDTY:RTY", "RTY=F", "RTY 罗素2000期货"),
    ("CMDTY:ZN", "ZN=F", "ZN 美国10年期国债期货"),
    ("CMDTY:ZB", "ZB=F", "ZB 美国30年期国债期货"),
]

GLOBAL_INDICES = [
    ("INDEX:DXY", "DX-Y.NYB", "DXY 美元指数 US Dollar Index"),
    ("INDEX:SPX", "^GSPC", "SPX 标普500指数 S&P 500"),
    ("INDEX:DJI", "^DJI", "DJI 道琼斯工业指数 Dow Jones"),
    ("INDEX:NDX", "^NDX", "NDX 纳斯达克100 Nasdaq 100"),
    ("INDEX:RUT", "^RUT", "RUT 罗素2000 Russell 2000"),
    ("INDEX:IXIC", "^IXIC", "IXIC 纳斯达克综合指数 Nasdaq Composite"),
    ("INDEX:VIX", "^VIX", "VIX 恐慌指数 CBOE Volatility"),
    ("INDEX:SOX", "^SOX", "SOX 费城半导体指数 PHLX Semiconductor"),
    ("INDEX:DJT", "^DJT", "DJT 道琼斯运输指数 Dow Jones Transportation"),
    ("INDEX:XAU_IDX", "^XAU", "XAU 费城金银矿业指数 PHLX Gold/Silver"),
    ("INDEX:DAX", "^GDAXI", "DAX 德国DAX40指数"),
    ("INDEX:FTSE", "^FTSE", "FTSE 英国富时100指数"),
    ("INDEX:CAC40", "^FCHI", "CAC40 法国CAC40指数"),
    ("INDEX:STOXX50E", "^STOXX50E", "SX5E 欧洲斯托克50指数"),
    ("INDEX:SMI", "^SSMI", "SMI 瑞士SMI指数"),
    ("INDEX:AEX", "^AEX", "AEX 荷兰AEX指数"),
    ("INDEX:IBEX35", "^IBEX", "IBEX 西班牙IBEX35指数"),
    ("INDEX:FTSEMIB", "FTSEMIB.MI", "FTSEMIB 意大利富时MIB指数"),
    ("INDEX:OMX30", "^OMX", "OMXS30 瑞典斯德哥尔摩OMX30指数"),
    ("INDEX:OMXC25", "^OMXC25", "OMXC25 丹麦哥本哈根25指数"),
    ("INDEX:N225", "^N225", "N225 日经225指数 Nikkei 225"),
    ("INDEX:HSI", "^HSI", "HSI 香港恒生指数 Hang Seng"),
    ("INDEX:TWII", "^TWII", "TWII 台湾加权指数 TAIEX"),
    ("INDEX:KOSPI", "^KS11", "KOSPI 韩国综合指数"),
    ("INDEX:STI", "^STI", "STI 新加坡海峡时报指数"),
    ("INDEX:ASX200", "^AXJO", "AXJO 澳洲ASX200指数"),
    ("INDEX:NIFTY50", "^NSEI", "NIFTY50 印度Nifty50指数"),
    ("INDEX:SENSEX", "^BSESN", "SENSEX 印度孟买Sensex指数"),
    ("INDEX:KLCI", "^KLSE", "KLCI 马来西亚富时隆综指"),
    ("INDEX:JKSE", "^JKSE", "JKSE 印尼雅加达综合指数"),
    ("INDEX:NZ50", "^NZ50", "NZ50 新西兰NZX50指数"),
    ("INDEX:TSX", "^GSPTSE", "TSX 加拿大S&P/TSX综合指数"),
    ("INDEX:BVSP", "^BVSP", "IBOV 巴西Bovespa指数"),
    ("INDEX:IPC", "^MXX", "IPC 墨西哥IPC指数"),
]

FRED_YIELDS = [
    ("YIELD:US1M", "DGS1MO", "美国国债 1个月收益率 US1M (FRED)"),
    ("YIELD:US3M", "DGS3MO", "美国国债 3个月收益率 US3M (FRED)"),
    ("YIELD:US6M", "DGS6MO", "美国国债 6个月收益率 US6M (FRED)"),
    ("YIELD:US1Y", "DGS1", "美国国债 1年期收益率 US1Y (FRED)"),
    ("YIELD:US2Y", "DGS2", "美国国债 2年期收益率 US2Y (FRED)"),
    ("YIELD:US20Y", "DGS20", "美国国债 20年期收益率 US20Y (FRED)"),
    ("YIELD:US10Y2Y", "T10Y2Y", "美债 10Y-2Y 期限利差 10Y2Y Spread"),
    ("YIELD:US10Y3M", "T10Y3M", "美债 10Y-3M 期限利差 10Y3M Spread"),
    ("YIELD:US10Y_TIPS", "DFII10", "美国 10年期实际利率 10Y TIPS Real Yield"),
    ("YIELD:US10Y_BEI", "T10YIE", "美国 10年期盈亏平衡通胀 10Y Breakeven"),
    ("YIELD:SOFR", "SOFR", "SOFR 有担保隔夜融资利率"),
    ("YIELD:EFFR", "DFF", "EFFR 美国有效联邦基金利率"),
    ("YIELD:US_HY_OAS", "BAMLH0A0HYM2", "美国高收益债信用利差 HY OAS"),
    ("YIELD:DE10Y", "IRLTLT01DEM156N", "德国 10年期国债收益率 DE10Y (月度)"),
    ("YIELD:JP10Y", "IRLTLT01JPM156N", "日本 10年期国债收益率 JP10Y (月度)"),
    ("YIELD:UK10Y", "IRLTLT01GBM156N", "英国 10年期国债收益率 UK10Y (月度)"),
]

FRED_MACRO = [
    ("MACRO:WALCL", "WALCL", "WALCL 美联储总资产负债表 Fed Balance Sheet"),
    ("MACRO:RRP", "RRPONTSYD", "RRP 美联储隔夜逆回购规模 ON RRP"),
    ("MACRO:TGA", "WTREGEN", "TGA 美国财政部一般账户余额"),
    ("MACRO:DXY_BROAD", "DTWEXBGS", "DTWEXBGS 美联储广义贸易加权美元指数"),
    ("MACRO:US_CPI", "CPIAUCSL", "CPIAUCSL 美国城市CPI通胀指数 (月度)"),
    ("MACRO:US_UNRATE", "UNRATE", "UNRATE 美国失业率 (月度)"),
    ("MACRO:US_M2", "M2SL", "M2SL 美国广义货币M2供应量 (月度)"),
    ("MACRO:WTI_SPOT", "DCOILWTICO", "WTI_SPOT WTI原油现货价 (FRED)"),
    ("MACRO:BRENT_SPOT", "DCOILBRENTEU", "BRENT_SPOT 布伦特原油现货价 (FRED)"),
    ("MACRO:HH_NG_SPOT", "DHHNGSP", "HH_NG_SPOT 亨利港天然气现货价 (FRED)"),
]

CN_FUTURES_LIST = [
    ("AU0", "AU0 沪金主力 上期所黄金连续"),
    ("AG0", "AG0 沪银主力 上期所白银连续"),
    ("CU0", "CU0 沪铜主力 上期所铜连续"),
    ("AL0", "AL0 沪铝主力 上期所铝连续"),
    ("ZN0", "ZN0 沪锌主力 上期所锌连续"),
    ("NI0", "NI0 沪镍主力 上期所镍连续"),
    ("SN0", "SN0 沪锡主力 上期所锡连续"),
    ("PB0", "PB0 沪铅主力 上期所铅连续"),
    ("RB0", "RB0 螺纹钢主力 上期所螺纹钢"),
    ("HC0", "HC0 热轧卷板主力 上期所热卷"),
    ("SS0", "SS0 不锈钢主力 上期所不锈钢"),
    ("SC0", "SC0 上海原油主力 INE原油"),
    ("FU0", "FU0 燃油主力 上期所燃料油"),
    ("BU0", "BU0 沥青主力 上期所石油沥青"),
    ("RU0", "RU0 天然橡胶主力 上期所橡胶"),
    ("SP0", "SP0 纸浆主力 上期所纸浆"),
    ("AO0", "AO0 氧化铝主力 上期所氧化铝"),
    ("EC0", "EC0 集运欧线主力 INE欧线"),
    ("I0", "I0 铁矿石主力 大商所铁矿石"),
    ("J0", "J0 焦炭主力 大商所焦炭"),
    ("JM0", "JM0 焦煤主力 大商所焦煤"),
    ("M0", "M0 豆粕主力 大商所豆粕"),
    ("Y0", "Y0 豆油主力 大商所豆油"),
    ("P0", "P0 棕榈油主力 大商所棕榈油"),
    ("C0", "C0 玉米主力 大商所玉米"),
    ("A0", "A0 豆一主力 大商所黄大豆1号"),
    ("LH0", "LH0 生猪主力 大商所生猪"),
    ("JD0", "JD0 鸡蛋主力 大商所鸡蛋"),
    ("L0", "L0 塑料主力 大商所聚乙烯"),
    ("PP0", "PP0 聚丙烯主力 大商所PP"),
    ("V0", "V0 PVC主力 大商所聚氯乙烯"),
    ("EG0", "EG0 乙二醇主力 大商所乙二醇"),
    ("EB0", "EB0 苯乙烯主力 大商所苯乙烯"),
    ("PG0", "PG0 液化气主力 大商所LPG"),
    ("SR0", "SR0 白糖主力 郑商所白糖"),
    ("CF0", "CF0 棉花主力 郑商所一号棉"),
    ("TA0", "TA0 PTA主力 郑商所精对苯二甲酸"),
    ("MA0", "MA0 甲醇主力 郑商所甲醇"),
    ("FG0", "FG0 玻璃主力 郑商所玻璃"),
    ("SA0", "SA0 纯碱主力 郑商所纯碱"),
    ("OI0", "OI0 菜油主力 郑商所菜籽油"),
    ("RM0", "RM0 菜粕主力 郑商所菜籽粕"),
    ("AP0", "AP0 苹果主力 郑商所苹果"),
    ("UR0", "UR0 尿素主力 郑商所尿素"),
    ("SH0", "SH0 烧碱主力 郑商所烧碱"),
    ("PX0", "PX0 对二甲苯主力 郑商所PX"),
    ("SF0", "SF0 硅铁主力 郑商所硅铁"),
    ("SM0", "SM0 锰硅主力 郑商所锰硅"),
    ("SI0", "SI0 工业硅主力 广期所工业硅"),
    ("LC0", "LC0 碳酸锂主力 广期所碳酸锂"),
    ("IF0", "IF0 沪深300股指主力 中金所IF"),
    ("IH0", "IH0 上证50股指主力 中金所IH"),
    ("IC0", "IC0 中证500股指主力 中金所IC"),
    ("IM0", "IM0 中证1000股指主力 中金所IM"),
    ("T0", "T0 10年期国债主力 中金所T"),
    ("TF0", "TF0 5年期国债主力 中金所TF"),
    ("TL0", "TL0 30年期国债主力 中金所TL"),
]

# Bilingual Chinese+English flagship equities (also fills missing exchange blue chips cleanly)
CURATED_EQUITIES = [
    # US Mega-caps & ETFs
    ("US:AAPL", "AAPL", "us", "AAPL 苹果 Apple Inc."),
    ("US:NVDA", "NVDA", "us", "NVDA 英伟达 NVIDIA Corp."),
    ("US:MSFT", "MSFT", "us", "MSFT 微软 Microsoft Corp."),
    ("US:AMZN", "AMZN", "us", "AMZN 亚马逊 Amazon.com"),
    ("US:GOOGL", "GOOGL", "us", "GOOGL 谷歌 Alphabet A"),
    ("US:META", "META", "us", "META 脸书 Meta Platforms"),
    ("US:TSLA", "TSLA", "us", "TSLA 特斯拉 Tesla Inc."),
    ("US:AVGO", "AVGO", "us", "AVGO 博通 Broadcom"),
    ("US:TSM", "TSM", "us", "TSM 台积电 ADR Taiwan Semiconductor"),
    ("US:BRK-B", "BRK-B", "us", "BRK.B 伯克希尔 Berkshire Hathaway"),
    ("US:LLY", "LLY", "us", "LLY 礼来 Eli Lilly"),
    ("US:JPM", "JPM", "us", "JPM 摩根大通 JPMorgan Chase"),
    ("US:WMT", "WMT", "us", "WMT 沃尔玛 Walmart"),
    ("US:AMD", "AMD", "us", "AMD 超威半导体 AMD"),
    ("US:NFLX", "NFLX", "us", "NFLX 奈飞 Netflix"),
    ("US:SPY", "SPY", "us", "SPY 标普500 ETF SPDR"),
    ("US:QQQ", "QQQ", "us", "QQQ 纳指100 ETF Invesco"),
    ("US:TLT", "TLT", "us", "TLT 20年期美债 ETF iShares"),
    ("US:GLD", "GLD", "us", "GLD 黄金ETF SPDR Gold"),
    # Europe (DE / NL / FR / CH / UK / DK / ES / IT / SE)
    ("EU:SAP.DE", "SAP.DE", "eu", "SAP 思爱普 SAP SE (德国)"),
    ("EU:SIE.DE", "SIE.DE", "eu", "SIE 西门子 Siemens (德国)"),
    ("EU:ALV.DE", "ALV.DE", "eu", "ALV 安联保险 Allianz (德国)"),
    ("EU:DTE.DE", "DTE.DE", "eu", "DTE 德国电信 Deutsche Telekom"),
    ("EU:ASML.AS", "ASML.AS", "eu", "ASML 阿斯麦 ASML Holding (荷兰)"),
    ("EU:MC.PA", "MC.PA", "eu", "MC 路威酩轩 LVMH (法国)"),
    ("EU:OR.PA", "OR.PA", "eu", "OR 欧莱雅 L'Oreal (法国)"),
    ("EU:RMS.PA", "RMS.PA", "eu", "RMS 爱马仕 Hermes (法国)"),
    ("EU:TTE.PA", "TTE.PA", "eu", "TTE 道达尔 TotalEnergies (法国)"),
    ("EU:AIR.PA", "AIR.PA", "eu", "AIR 空客 Airbus (法国)"),
    ("EU:SU.PA", "SU.PA", "eu", "SU 施耐德电气 Schneider Electric (法国)"),
    ("EU:NESN.SW", "NESN.SW", "eu", "NESN 雀巢 Nestle (瑞士)"),
    ("EU:NOVN.SW", "NOVN.SW", "eu", "NOVN 诺华制药 Novartis (瑞士)"),
    ("EU:RO.SW", "RO.SW", "eu", "RO 罗氏 Roche (瑞士)"),
    ("EU:UBSG.SW", "UBSG.SW", "eu", "UBSG 瑞银集团 UBS (瑞士)"),
    ("EU:AZN.L", "AZN.L", "eu", "AZN 阿斯利康 AstraZeneca (伦敦)"),
    ("EU:SHEL.L", "SHEL.L", "eu", "SHEL 壳牌 Shell (伦敦)"),
    ("EU:HSBA.L", "HSBA.L", "eu", "HSBA 汇丰控股 HSBC (伦敦)"),
    ("EU:BP.L", "BP.L", "eu", "BP 英国石油 BP plc (伦敦)"),
    ("EU:RIO.L", "RIO.L", "eu", "RIO 力拓 Rio Tinto (伦敦)"),
    ("EU:ULVR.L", "ULVR.L", "eu", "ULVR 联合利华 Unilever (伦敦)"),
    ("EU:GSK.L", "GSK.L", "eu", "GSK 葛兰素史克 GSK (伦敦)"),
    ("EU:BARC.L", "BARC.L", "eu", "BARC 巴克莱银行 Barclays (伦敦)"),
    ("EU:VOD.L", "VOD.L", "eu", "VOD.L 沃达丰 Vodafone (伦敦)"),
    ("EU:NOVO-B.CO", "NOVO-B.CO", "eu", "NOVO-B 诺和诺德 Novo Nordisk (丹麦)"),
    ("EU:VOLV-B.ST", "VOLV-B.ST", "eu", "VOLV-B 沃尔沃 AB Volvo (瑞典)"),
    ("EU:ITX.MC", "ITX.MC", "eu", "ITX 印地纺 Inditex/Zara (西班牙)"),
    ("EU:ENEL.MI", "ENEL.MI", "eu", "ENEL.MI 意大利国家电力 Enel (意大利)"),
    ("EU:UCG.MI", "UCG.MI", "eu", "UCG.MI 裕信银行 UniCredit (意大利)"),
    ("EU:ISP.MI", "ISP.MI", "eu", "ISP.MI 联合圣保罗银行 Intesa Sanpaolo (意大利)"),
    ("EU:RACE.MI", "RACE.MI", "eu", "RACE.MI 法拉利 Ferrari (意大利)"),
    ("EU:STLAM.MI", "STLAM.MI", "eu", "STLAM.MI 斯特兰蒂斯 Stellantis (意大利)"),
    ("EU:ENI.MI", "ENI.MI", "eu", "ENI.MI 埃尼石油 Eni (意大利)"),
    # Hong Kong, Japan, Korea, Singapore, Australia, India, SE Asia
    ("HK:0700", "0700.HK", "hk", "0700.HK 腾讯控股 Tencent"),
    ("HK:9988", "9988.HK", "hk", "9988.HK 阿里巴巴 Alibaba"),
    ("HK:3690", "3690.HK", "hk", "3690.HK 美团-W Meituan"),
    ("HK:1810", "1810.HK", "hk", "1810.HK 小米集团 Xiaomi"),
    ("HK:9618", "9618.HK", "hk", "9618.HK 京东集团 JD.com"),
    ("HK:9999", "9999.HK", "hk", "9999.HK 网易-S NetEase"),
    ("HK:1211", "1211.HK", "hk", "1211.HK 比亚迪股份 BYD"),
    ("HK:0941", "0941.HK", "hk", "0941.HK 中国移动 China Mobile"),
    ("HK:0005", "0005.HK", "hk", "0005.HK 汇丰控股 HSBC HK"),
    ("HK:1299", "1299.HK", "hk", "1299.HK 友邦保险 AIA"),
    ("HK:0388", "0388.HK", "hk", "0388.HK 香港交易所 HKEX"),
    ("HK:2318", "2318.HK", "hk", "2318.HK 中国平安 Ping An"),
    ("HK:3033", "3033.HK", "hk", "3033.HK 南方恒生科技 ETF CSOP Hang Seng TECH"),
    ("JP:7203", "7203.T", "jp", "7203.T 丰田汽车 Toyota Motor"),
    ("JP:6758", "6758.T", "jp", "6758.T 索尼集团 Sony Group"),
    ("JP:9984", "9984.T", "jp", "9984.T 软银集团 SoftBank"),
    ("JP:9983", "9983.T", "jp", "9983.T 迅销/优衣库 Fast Retailing"),
    ("JP:6861", "6861.T", "jp", "6861.T 基恩士 Keyence"),
    ("JP:8035", "8035.T", "jp", "8035.T 东京电子 Tokyo Electron"),
    ("JP:8306", "8306.T", "jp", "8306.T 三菱日联金融 MUFG"),
    ("JP:7974", "7974.T", "jp", "7974.T 任天堂 Nintendo"),
    ("KR:005930", "005930.KS", "asia", "005930.KS 三星电子 Samsung Electronics (韩国)"),
    ("KR:000660", "000660.KS", "asia", "000660.KS SK海力士 SK Hynix (韩国)"),
    ("KR:005380", "005380.KS", "asia", "005380.KS 现代汽车 Hyundai Motor (韩国)"),
    ("KR:035420", "035420.KS", "asia", "035420.KS NAVER (韩国)"),
    ("KRQ:247540", "247540.KQ", "asia", "247540.KQ 艾科思BM EcoPro BM (韩国KOSDAQ)"),
    ("SG:D05", "D05.SI", "asia", "D05.SI 星展集团 DBS Group (新加坡)"),
    ("SG:O39", "O39.SI", "asia", "O39.SI 华侨银行 OCBC Bank (新加坡)"),
    ("SG:U11", "U11.SI", "asia", "U11.SI 大华银行 UOB (新加坡)"),
    ("SG:Z74", "Z74.SI", "asia", "Z74.SI 新加坡电信 Singtel (新加坡)"),
    ("AU:BHP", "BHP.AX", "asia", "BHP.AX 必和必拓 BHP Group (澳洲)"),
    ("AU:CBA", "CBA.AX", "asia", "CBA.AX 澳洲联邦银行 CBA (澳洲)"),
    ("IN:RELIANCE", "RELIANCE.NS", "asia", "RELIANCE.NS 信实工业 Reliance (印度)"),
    ("IN:TCS", "TCS.NS", "asia", "TCS.NS 塔塔咨询 TCS (印度)"),
    ("ID:BBCA", "BBCA.JK", "asia", "BBCA.JK 中亚银行 Bank Central Asia (印尼)"),
    ("MY:1155", "1155.KL", "asia", "1155.KL 马来亚银行 Maybank (马来西亚)"),
    ("TH:PTT", "PTT.BK", "asia", "PTT.BK 泰国国家石油 PTT PCL (泰国)"),
    # Americas (Canada / Brazil / Mexico)
    ("CA:RY", "RY.TO", "americas", "RY.TO 加拿大皇家银行 Royal Bank of Canada (多伦多)"),
    ("CA:SHOP", "SHOP.TO", "americas", "SHOP.TO Shopify Inc. (多伦多)"),
    ("CA:TD", "TD.TO", "americas", "TD.TO 道明银行 Toronto-Dominion Bank (多伦多)"),
    ("CA:CNQ", "CNQ.TO", "americas", "CNQ.TO 加拿大自然资源 Canadian Natural (多伦多)"),
    ("CA:ENB", "ENB.TO", "americas", "ENB.TO 安桥公司 Enbridge (多伦多)"),
    ("BR:VALE3", "VALE3.SA", "americas", "VALE3.SA 淡水河谷 Vale S.A. (巴西)"),
    ("BR:PETR4", "PETR4.SA", "americas", "PETR4.SA 巴西石油 Petrobras (巴西)"),
    ("BR:ITUB4", "ITUB4.SA", "americas", "ITUB4.SA 伊塔乌联合银行 Itau Unibanco (巴西)"),
    ("MX:WALMEX", "WALMEX.MX", "americas", "WALMEX.MX 沃尔玛墨西哥 Walmart de Mexico (墨西哥)"),
    ("MX:AMXB", "AMXB.MX", "americas", "AMXB.MX 美洲移动 America Movil (墨西哥)"),
]

MACRO = [
    instrument("CMDTY:XAUUSD", "XAUUSD 伦敦金/现货黄金 Spot Gold", "commodity", "Twelve Data", list(YAHOO_INTERVALS), code="XAU/USD"),
    instrument("CMDTY:XAGUSD", "XAGUSD 伦敦银/现货白银 Spot Silver", "commodity", "Sina Spot", list(YAHOO_INTERVALS), code="XAG"),
    instrument("FX:USD/CNH", "USD/CNH 美元/离岸人民币 Offshore RMB", "fx", "Twelve Data", list(YAHOO_INTERVALS), code="USD/CNH"),
    instrument("INDEX:HSTECH", "HSTECH 恒生科技指数 Hang Seng TECH", "index", "EODHD", ["1d"], code="HSTECH.INDX"),
    instrument("INDEX:CSI300", "CSI300 沪深300指数 (BaoStock)", "index", "BaoStock", ["1d", "1w"], code="sh.000300"),
    instrument("INDEX:CHINEXT", "CHINEXT 创业板指 ChiNext (BaoStock)", "index", "BaoStock", ["1d", "1w"], code="sz.399006"),
] + [
    instrument(symbol, name, "commodity", "Yahoo Finance", list(YAHOO_INTERVALS), code=ticker)
    for symbol, ticker, name in GLOBAL_COMMODITIES
] + [
    instrument(symbol, name, "index", "Yahoo Finance", list(YAHOO_INTERVALS), code=ticker)
    for symbol, ticker, name in GLOBAL_INDICES
] + [
    instrument(f"CNFUT:{code}", name, "cn_futures", "Sina Futures", list(CN_FUTURES_INTERVALS), code=code)
    for code, name in CN_FUTURES_LIST
] + [
    instrument(symbol, name, "yield", "FRED", ["1d"], code=sid, unit="%")
    for symbol, sid, name in FRED_YIELDS
] + [
    instrument(symbol, name, "macro", "FRED", ["1d"], code=sid)
    for symbol, sid, name in FRED_MACRO
]

CURATED = MACRO + [
    instrument(symbol, name, market, "Yahoo Finance", list(YAHOO_INTERVALS), code=ticker)
    for symbol, ticker, market, name in CURATED_EQUITIES
]

SEEDS = [
    instrument("TWSE:2330", "2330 台積電", "twse", "Yahoo Finance", list(YAHOO_INTERVALS), code="2330"),
    instrument("TPEX:6488", "6488 環球晶", "tpex", "Yahoo Finance", list(YAHOO_INTERVALS), code="6488"),
    instrument("XRPUSDT", "XRP/USDT", "crypto", "Binance", intervals_for("crypto")),
    instrument("DOGEUSDT", "DOGE/USDT", "crypto", "Binance", intervals_for("crypto")),
]
FX_PAIRS = sorted(
    {f"EUR/{currency}" for currency in FX_CURRENCIES}
    | {f"USD/{currency}" for currency in FX_CURRENCIES if currency != "USD"}
    | {"AUD/JPY", "AUD/NZD", "CAD/JPY", "EUR/USD", "GBP/JPY", "GBP/USD", "NZD/JPY"}
)
STATIC = CURATED + SEEDS + [
    instrument(f"FX:{pair}", pair, "fx", "Twelve Data", list(YAHOO_INTERVALS), code=pair)
    for pair in FX_PAIRS
] + [
    instrument(f"YIELD:{key}", f"美国国债 {tenor}收益率", "yield", "Yahoo Finance", list(YAHOO_INTERVALS),
               code=ticker, unit="%")
    for key, (ticker, tenor) in YIELDS.items()
]


def get_json(url, **params):
    response = requests.get(url, params=params, timeout=(5, 15))
    response.raise_for_status()
    return response.json()


def get_text(url, *, headers=None, encoding=None, timeout=25) -> str:
    response = requests.get(url, headers=headers or YAHOO_HEADERS, timeout=timeout)
    response.raise_for_status()
    if encoding:
        response.encoding = encoding
    return response.text


def get_bytes(url, *, headers=None, timeout=30) -> bytes:
    response = requests.get(url, headers=headers or YAHOO_HEADERS, timeout=timeout)
    response.raise_for_status()
    return response.content


def _xlsx_col_index(cell_ref: str) -> int:
    col = "".join(ch for ch in cell_ref if ch.isalpha())
    idx = 0
    for ch in col:
        idx = idx * 26 + (ord(ch.upper()) - 64)
    return max(0, idx - 1)


def _iter_xlsx_rows(content: bytes):
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        sst: list[str] = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root.findall(ns + "si"):
                sst.append("".join(t.text or "" for t in si.iter(ns + "t")))
        sheet_names = sorted(n for n in z.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml"))
        if not sheet_names:
            return
        sh_root = ET.fromstring(z.read(sheet_names[0]))
        for row_el in sh_root.iter(ns + "row"):
            cells: dict[int, str] = {}
            max_i = -1
            for c in row_el.findall(ns + "c"):
                ref = c.attrib.get("r", "")
                col_i = _xlsx_col_index(ref) if ref else (max_i + 1)
                max_i = max(max_i, col_i)
                t = c.attrib.get("t")
                v = c.find(ns + "v")
                is_el = c.find(ns + "is")
                if t == "s" and v is not None and v.text is not None:
                    val = sst[int(v.text)]
                elif t == "inlineStr" and is_el is not None:
                    val = "".join(x.text or "" for x in is_el.iter(ns + "t"))
                elif v is not None and v.text is not None:
                    val = v.text
                else:
                    val = ""
                cells[col_i] = val
            if max_i >= 0:
                yield [cells.get(i, "") for i in range(max_i + 1)]


def binance_symbols(futures=False):
    if futures:
        rows = get_json(FUTURES + "/fapi/v1/exchangeInfo")["symbols"]
    else:
        rows = get_json(SPOT + "/api/v3/exchangeInfo", symbolStatus="TRADING",
                        showPermissionSets="false")["symbols"]
    result = []
    for row in rows:
        if row["status"] != "TRADING":
            continue
        if futures and row["contractType"] != "PERPETUAL":
            continue
        if not futures and not row.get("isSpotTradingAllowed"):
            continue
        code = row["symbol"]
        pair = row["baseAsset"] + "/" + row["quoteAsset"]
        if futures:
            result.append(instrument("BINANCE-PERP:" + code, pair + " 永续", "crypto_perp",
                                     "Binance USDⓈ-M", intervals_for("crypto"), code=code))
        else:
            result.append(instrument(code, pair, "crypto", "Binance", intervals_for("crypto")))
    return result


def taiwan_symbols(tpex=False):
    rows = get_json(TPEX if tpex else TWSE)
    result = []
    for row in rows:
        code = row["SecuritiesCompanyCode" if tpex else "Code"]
        if not re.fullmatch(r"(?:[1-9]\d{3}|00\d{2,4}[A-Z]?)", code):
            continue
        market = "tpex" if tpex else "twse"
        name = row["CompanyName" if tpex else "Name"]
        result.append(instrument(f"{market.upper()}:{code}", f"{code} {name}", market,
                                 "Yahoo Finance", list(YAHOO_INTERVALS), code=code))
    return result


def china_symbols():
    """The BaoStock client uses a process-global connection; run from the CLI only."""
    import baostock as bs

    login = bs.login()
    if login.error_code != "0":
        raise RuntimeError(login.error_msg)
    try:
        rows = bs.query_stock_basic()
        result = []
        while rows.error_code == "0" and rows.next():
            code, name, _, _, kind, status = rows.get_row_data()
            if status == "1" and kind in {"1", "2", "5"} and code.split(".")[0] in {"sh", "sz"}:
                result.append(instrument(code, f"{code} {name}", "cn", "BaoStock",
                                         intervals_for("cn") if kind == "1" else ["1d", "1w"]))
        if rows.error_code != "0":
            raise RuntimeError(rows.error_msg)
        return result
    finally:
        bs.logout()


def us_symbols():
    """US stocks and ETFs from Nasdaq Trader official symbol directories."""
    seen: dict[str, dict] = {}
    for url, is_nasdaq in ((US_NASDAQ_URL, True), (US_OTHER_URL, False)):
        text = get_text(url)
        lines = text.splitlines()
        for line in lines[1:]:
            if not line or line.startswith("File Creation"):
                continue
            parts = line.split("|")
            if is_nasdaq:
                if len(parts) < 7 or parts[3] == "Y":
                    continue
                raw_sym, raw_name = parts[0].strip(), parts[1].strip()
            else:
                if len(parts) < 8 or parts[6] == "Y":
                    continue
                raw_sym, raw_name = parts[0].strip(), parts[1].strip()
            if not raw_sym or any(ch in raw_sym for ch in ("$", " ", "/", "+")):
                continue
            if re.search(r"[.-](?:U|W|WS|R|RT)$", raw_sym):
                continue
            yf_code = raw_sym.replace(".", "-")
            if not re.fullmatch(r"[A-Z0-9-]{1,12}", yf_code):
                continue
            sym_id = f"US:{yf_code}"
            short_name = raw_name.split(" - ")[0][:60].strip()
            seen[sym_id] = instrument(sym_id, f"{yf_code} {short_name}", "us",
                                      "Yahoo Finance", list(YAHOO_INTERVALS), code=yf_code)
    return list(seen.values())


def hk_symbols():
    """HKEX Equities, ETPs & REITs from official HKEX ListOfSecurities.xlsx."""
    raw = get_bytes(HKEX_URL)
    rows = _iter_xlsx_rows(raw)
    result = []
    header_seen = False
    for row in rows:
        if len(row) < 3:
            continue
        code_raw = (row[0] or "").strip()
        name = (row[1] or "").strip()
        cat = (row[2] or "").strip()
        if code_raw == "Stock Code":
            header_seen = True
            continue
        if not header_seen or not code_raw.isdigit():
            continue
        if cat not in {"Equity", "Exchange Traded Products", "Real Estate Investment Trusts"}:
            continue
        num = int(code_raw)
        if num <= 0:
            continue
        pad4 = f"{num:04d}" if num < 10000 else str(num)
        yf_code = f"{pad4}.HK"
        result.append(instrument(f"HK:{pad4}", f"{yf_code} {name[:60]}", "hk",
                                 "Yahoo Finance", list(YAHOO_INTERVALS), code=yf_code))
    return result


def jp_symbols():
    """Tokyo Stock Exchange Equities & ETPs from official JPX data_e.xlsx."""
    raw = get_bytes(JPX_URL)
    rows = _iter_xlsx_rows(raw)
    result = []
    for row in rows:
        if len(row) < 4:
            continue
        code = (row[1] or "").strip().upper()
        name = (row[2] or "").strip()
        section = (row[3] or "").strip()
        if code in {"LOCAL CODE", ""} or not re.fullmatch(r"[0-9A-Z]{4}", code):
            continue
        if "PRO Market" in section:
            continue
        yf_code = f"{code}.T"
        result.append(instrument(f"JP:{code}", f"{yf_code} {name[:60]}", "jp",
                                 "Yahoo Finance", list(YAHOO_INTERVALS), code=yf_code))
    return result


def eu_xetra_symbols():
    """Frankfurt / XETRA Common Stocks from Deutsche Boerse tradable CSV."""
    text = get_text(XETRA_URL, encoding="utf-8")
    lines = text.splitlines()
    hdr_idx = next((i for i, l in enumerate(lines[:10]) if "Mnemonic" in l and "Instrument Type" in l), None)
    if hdr_idx is None:
        raise RuntimeError("XETRA CSV header not found")
    rdr = csv.DictReader(lines[hdr_idx:], delimiter=";")
    seen: dict[str, dict] = {}
    for row in rdr:
        if row.get("Product Status") != "Active" or row.get("Instrument Status") != "Active":
            continue
        if row.get("Instrument Type") != "CS":
            continue
        mnem = (row.get("Mnemonic") or "").strip()
        name = (row.get("Instrument") or "").strip()
        if not mnem or not re.fullmatch(r"[A-Z0-9-]{1,10}", mnem):
            continue
        yf_code = f"{mnem}.DE"
        sym_id = f"EU:{yf_code}"
        seen[sym_id] = instrument(sym_id, f"{yf_code} {name[:55]} (法兰克福)", "eu",
                                  "Yahoo Finance", list(YAHOO_INTERVALS), code=yf_code)
    return list(seen.values())


def eu_euronext_symbols():
    """Paris, Amsterdam, Brussels, Milan, Oslo & Lisbon equities from Euronext."""
    text = get_text(EURONEXT_URL, encoding="utf-8")
    lines = text.lstrip("\ufeff").splitlines()
    if len(lines) < 5:
        raise RuntimeError("Euronext CSV empty")
    suffix_map = [
        ("Paris", ".PA", "巴黎"),
        ("Amsterdam", ".AS", "阿姆斯特丹"),
        ("Brussels", ".BR", "布鲁塞尔"),
        ("Milan", ".MI", "米兰"),
        ("Oslo", ".OL", "奥斯陆"),
        ("Lisbon", ".LS", "里斯本"),
    ]
    rdr = csv.reader(lines[1:], delimiter=";")
    seen: dict[str, dict] = {}
    for parts in rdr:
        if len(parts) < 4:
            continue
        name, isin, sym, market_name = parts[0].strip(), parts[1].strip(), parts[2].strip(), parts[3].strip()
        if len(isin) != 12 or not sym or not re.fullmatch(r"[A-Z0-9.-]{1,14}", sym):
            continue
        chosen = next((s for key, s, _ in suffix_map if key in market_name), None)
        if not chosen:
            continue
        city = next(cn for _, s, cn in suffix_map if s == chosen)
        yf_code = f"{sym}{chosen}"
        sym_id = f"EU:{yf_code}"
        seen[sym_id] = instrument(sym_id, f"{yf_code} {name[:50]} ({city})", "eu",
                                  "Yahoo Finance", list(YAHOO_INTERVALS), code=yf_code)
    return list(seen.values())


def eu_six_symbols():
    """Swiss equities from SIX Exchange."""
    text = get_text(SIX_URL, encoding="utf-8")
    lines = text.lstrip("\ufeff").splitlines()
    rdr = csv.DictReader(lines, delimiter=";")
    seen: dict[str, dict] = {}
    for row in rdr:
        sym = (row.get("Symbol") or "").strip()
        name = (row.get("Company") or "").strip()
        primary = (row.get("Primary listing") or "").strip().upper()
        if primary == "FALSE":
            continue
        if not sym or not re.fullmatch(r"[A-Z0-9.-]{1,12}", sym):
            continue
        yf_code = f"{sym}.SW"
        sym_id = f"EU:{yf_code}"
        seen[sym_id] = instrument(sym_id, f"{yf_code} {name[:50]} (瑞士)", "eu",
                                  "Yahoo Finance", list(YAHOO_INTERVALS), code=yf_code)
    return list(seen.values())


def asia_asx_symbols():
    """Australian equities from ASX Listed Companies CSV."""
    text = get_text(ASX_URL, encoding="utf-8")
    lines = text.splitlines()
    hdr_idx = next((i for i, l in enumerate(lines[:6]) if "ASX code" in l), None)
    if hdr_idx is None:
        raise RuntimeError("ASX header not found")
    rdr = csv.DictReader(lines[hdr_idx:])
    result = []
    for row in rdr:
        code = (row.get("ASX code") or "").strip().upper()
        name = (row.get("Company name") or "").strip()
        if not code or not re.fullmatch(r"[A-Z0-9]{2,6}", code):
            continue
        yf_code = f"{code}.AX"
        result.append(instrument(f"AU:{code}", f"{yf_code} {name[:55]} (澳交所)", "asia",
                                 "Yahoo Finance", list(YAHOO_INTERVALS), code=yf_code))
    return result


def asia_nse_symbols():
    """Indian mainboard EQ stocks from NSE India."""
    text = get_text(NSE_URL, encoding="utf-8")
    lines = text.splitlines()
    rdr = csv.DictReader(lines)
    result = []
    for row in rdr:
        sym = (row.get("SYMBOL") or "").strip().upper()
        series = (row.get(" SERIES") or row.get("SERIES") or "").strip().upper()
        name = (row.get("NAME OF COMPANY") or "").strip()
        if series != "EQ" or not sym or not re.fullmatch(r"[A-Z0-9&-]{1,20}", sym):
            continue
        yf_code = f"{sym}.NS"
        result.append(instrument(f"IN:{sym}", f"{yf_code} {name[:55]} (印度NSE)", "asia",
                                 "Yahoo Finance", list(YAHOO_INTERVALS), code=yf_code))
    return result


def _eodhd_exchange_symbols(
    exch: str,
    prefix: str,
    suffix: str,
    label_cn: str,
    market: str,
    *,
    types: set[str],
    exclude_re: str | None = None,
    code_re: str | None = None,
    normalize_dot: bool = False,
    symbol_includes_suffix: bool = False,
):
    token = get_secret("EODHD_API_KEY")
    if not token:
        raise RuntimeError("EODHD_API_KEY not configured")
    resp = requests.get(
        f"https://eodhd.com/api/exchange-symbol-list/{exch}",
        params={"api_token": token, "fmt": "json"},
        timeout=35,
    )
    resp.raise_for_status()
    rows = resp.json()
    if not isinstance(rows, list) or not rows:
        raise RuntimeError(f"EODHD {exch} symbol list empty")
    excl = re.compile(exclude_re) if exclude_re else None
    code_pat = re.compile(code_re) if code_re else None
    seen: dict[str, dict] = {}
    for row in rows:
        if (row.get("Type") or "") not in types:
            continue
        raw_code = (row.get("Code") or "").strip().upper()
        if not raw_code or (excl and excl.match(raw_code)):
            continue
        if code_pat and not code_pat.match(raw_code):
            continue
        clean = raw_code.strip(".")
        if normalize_dot:
            clean = clean.replace(".", "-")
        if not clean or not re.fullmatch(r"[A-Z0-9-]{1,14}", clean):
            continue
        name = (row.get("Name") or clean).strip()
        yf_code = f"{clean}{suffix}"
        sym_id = f"{prefix}:{yf_code}" if symbol_includes_suffix else f"{prefix}:{clean}"
        seen[sym_id] = instrument(
            sym_id,
            f"{yf_code} {name[:52]} ({label_cn})",
            market,
            "Yahoo Finance",
            list(YAHOO_INTERVALS),
            code=yf_code,
        )
    return list(seen.values())


_TD_NOISE_WORDS = ("BULL ", "BEAR ", "WARRANT", "TURBO", "CERTIFICAT", "MINI ", " ETN")
_TD_ALLOWED_TYPES = {"Common Stock", "REIT", "Depositary Receipt"}


def _td_exchange_symbols(
    mic: str,
    prefix: str,
    suffix: str,
    label_cn: str,
    market: str,
    *,
    normalize_dot: bool = False,
    b3_filter: bool = False,
    set_filter: bool = False,
    symbol_includes_suffix: bool = False,
):
    data = twelvedata_get("/stocks", {"mic_code": mic}, timeout=35)
    rows = data.get("data") or []
    if not rows:
        raise RuntimeError(f"Twelve Data stocks empty for {mic}")
    seen: dict[str, dict] = {}
    for row in rows:
        if (row.get("type") or "") not in _TD_ALLOWED_TYPES:
            continue
        raw_sym = (row.get("symbol") or "").strip().upper()
        name = (row.get("name") or "").strip()
        if not raw_sym or any(w in name.upper() for w in _TD_NOISE_WORDS):
            continue
        if set_filter and raw_sym.endswith(".R"):
            continue
        if b3_filter and not re.fullmatch(r"[A-Z]{4}(3|4|11)", raw_sym):
            continue
        clean = raw_sym.strip(".")
        if normalize_dot:
            clean = clean.replace(".", "-")
        if not clean or not re.fullmatch(r"[A-Z0-9-]{1,12}", clean):
            continue
        yf_code = f"{clean}{suffix}"
        sym_id = f"{prefix}:{yf_code}" if symbol_includes_suffix else f"{prefix}:{clean}"
        seen[sym_id] = instrument(
            sym_id,
            f"{yf_code} {name[:52]} ({label_cn})",
            market,
            "Yahoo Finance",
            list(YAHOO_INTERVALS),
            code=yf_code,
        )
    return list(seen.values())


def eu_lse_symbols():
    return _eodhd_exchange_symbols(
        "LSE", "EU", ".L", "伦敦LSE", "eu",
        types={"Common Stock", "ETF"}, exclude_re=r"^0[A-Z0-9]{3}$",
        normalize_dot=True, symbol_includes_suffix=True,
    )


def asia_kr_kospi_symbols():
    return _eodhd_exchange_symbols(
        "KO", "KR", ".KS", "韩国KOSPI", "asia",
        types={"Common Stock", "ETF", "Preferred Stock"}, code_re=r"^[0-9A-Z]{6}$",
    )


def asia_kr_kosdaq_symbols():
    return _eodhd_exchange_symbols(
        "KQ", "KRQ", ".KQ", "韩国KOSDAQ", "asia",
        types={"Common Stock", "ETF", "Preferred Stock"}, code_re=r"^[0-9A-Z]{6}$",
    )


def americas_mx_symbols():
    return _eodhd_exchange_symbols(
        "MX", "MX", ".MX", "墨西哥BMV", "americas",
        types={"Common Stock", "ETF"}, code_re=r"^[A-Z0-9.-]{1,12}$", normalize_dot=True,
    )


def eu_bme_symbols():
    return _td_exchange_symbols("XMAD", "EU", ".MC", "西班牙BME", "eu", normalize_dot=True, symbol_includes_suffix=True)


def eu_sto_symbols():
    return _td_exchange_symbols("XSTO", "EU", ".ST", "瑞典斯德哥尔摩", "eu", normalize_dot=True, symbol_includes_suffix=True)


def eu_cph_symbols():
    return _td_exchange_symbols("XCSE", "EU", ".CO", "丹麦哥本哈根", "eu", normalize_dot=True, symbol_includes_suffix=True)


def eu_hel_symbols():
    return _td_exchange_symbols("XHEL", "EU", ".HE", "芬兰赫尔辛基", "eu", normalize_dot=True, symbol_includes_suffix=True)


def eu_osl_symbols():
    return _td_exchange_symbols("XOSL", "EU", ".OL", "挪威奥斯陆", "eu", normalize_dot=True, symbol_includes_suffix=True)


def asia_sgx_symbols():
    return _td_exchange_symbols("XSES", "SG", ".SI", "新加坡SGX", "asia", normalize_dot=True)


def asia_idx_symbols():
    return _td_exchange_symbols("XIDX", "ID", ".JK", "印尼IDX", "asia", normalize_dot=True)


def asia_myx_symbols():
    return _td_exchange_symbols("XKLS", "MY", ".KL", "马来西亚Bursa", "asia", normalize_dot=True)


def asia_set_symbols():
    return _td_exchange_symbols("XBKK", "TH", ".BK", "泰国SET", "asia", normalize_dot=True, set_filter=True)


def americas_tsx_symbols():
    return _td_exchange_symbols("XTSE", "CA", ".TO", "加拿大多伦多TSX", "americas", normalize_dot=True)


def americas_b3_symbols():
    return _td_exchange_symbols("BVMF", "BR", ".SA", "巴西B3", "americas", b3_filter=True)


@lru_cache(maxsize=1)
def _read_catalog(mtime):
    if mtime is None:
        return {}
    with CATALOG.open(encoding="utf-8") as src:
        return json.load(src)


def _groups():
    try:
        stamp = CATALOG.stat().st_mtime_ns
    except FileNotFoundError:
        stamp = None
    return _read_catalog(stamp)


def _catalog_stamp():
    try:
        return CATALOG.stat().st_mtime_ns
    except FileNotFoundError:
        return None


@lru_cache(maxsize=1)
def _instruments(stamp):
    out = {item["symbol"]: item for item in STATIC}
    for group in _read_catalog(stamp).values():
        for raw_item in group:
            if raw_item.get("chart") == "line":
                continue
            item = dict(raw_item)
            if item.get("market") in YAHOO_MARKETS and item.get("source") in (None, "", "Yahoo Finance"):
                item["source"] = "Yahoo Finance"
                item["intervals"] = list(YAHOO_INTERVALS)
                item["chart"] = "candles"
            out[item["symbol"]] = item
    # Keep bilingual curated names & watchlist overrides authoritative
    out.update({item["symbol"]: item for item in CURATED})
    out.update(FIXED)
    return out


def instruments():
    return _instruments(_catalog_stamp())


def resolve_instrument(symbol: str) -> dict | None:
    if not symbol:
        return None
    if symbol.startswith("FORMULA:"):
        from . import formulas

        return formulas.resolve_formula_instrument(symbol)
    item = _resolve_base(symbol)
    if item is not None and item.get("market") in zh_names.FOREIGN_MARKETS:
        return zh_names.enrich_item(dict(item))
    return item


SYMBOL_ALIASES = {"CMDTY:XAU_SPOT": "CMDTY:XAUUSD", "CMDTY:XAG_SPOT": "CMDTY:XAGUSD"}


def _resolve_base(symbol: str) -> dict | None:
    symbol = SYMBOL_ALIASES.get(symbol, symbol)
    item = instruments().get(symbol)
    if item is not None:
        return item
    custom = db.get_custom_symbol(symbol)
    if custom is not None:
        return custom
    if symbol.startswith("YF:"):
        ticker = symbol[3:].strip()
        if re.fullmatch(r"[A-Za-z0-9._^=-]{1,20}", ticker):
            return instrument(symbol, ticker, "yf", "Yahoo Finance", list(YAHOO_INTERVALS), code=ticker)
    from .preset_groups import get_preset_instrument

    return get_preset_instrument(symbol)


def _norm_text(text: str) -> str:
    return re.sub(r"[\s/.:_=-]+", "", str(text or "").lower())


def _short_code(item: dict) -> str:
    sym = item.get("symbol") or ""
    if sym.startswith(("US:", "YF:", "HK:", "JP:", "EU:", "AU:", "IN:", "ASIA:", "KR:", "KRQ:", "SG:", "ID:", "MY:", "TH:", "CA:", "BR:", "MX:")):
        return item.get("code") or sym.split(":", 1)[-1]
    if ":" in sym:
        return sym.split(":", 1)[-1].replace("/", "")
    return re.sub(r"^(sh|sz)\.", "", sym)


@lru_cache(maxsize=1)
def _search_index(stamp):
    all_inst = _instruments(stamp)
    rows = []
    for sym, item in all_inst.items():
        if item.get("chart") == "line":
            continue
        sc = _norm_text(_short_code(item))
        nc = _norm_text(item.get("code") or "")
        blob = _norm_text(f"{sym} {item.get('code', '')} {item.get('name', '')} {item.get('label', '')}")
        rows.append((sym, item, sc, nc, blob))
    return rows


def search_instruments(
    q: str = "",
    market: str = "",
    watchlist_symbols: set[str] | None = None,
    limit: int = 80,
    include_remote: bool = False,
) -> dict:
    watched = watchlist_symbols or set()
    mkt = (market or "").strip()
    if mkt == "all":
        mkt = ""
    tokens = [_norm_text(t) for t in (q or "").strip().split() if _norm_text(t)]
    full_q = "".join(tokens)
    zh_keys = zh_names.lookup_by_zh(q or "") if zh_names.has_cjk(q) else set()

    index_rows = list(_search_index(_catalog_stamp()))
    # Include persisted dynamic custom symbols (usually a tiny set)
    custom_map = db.load_custom_symbols()
    if custom_map:
        known = {r[0] for r in index_rows}
        for sym, item in custom_map.items():
            if sym not in known:
                sc = _norm_text(_short_code(item))
                nc = _norm_text(item.get("code") or "")
                blob = _norm_text(f"{sym} {item.get('code', '')} {item.get('name', '')}")
                index_rows.append((sym, item, sc, nc, blob))

    matched = []
    for sym, item, sc, nc, blob in index_rows:
        if mkt:
            if mkt == "watchlist":
                if sym not in watched:
                    continue
            elif item.get("market") != mkt:
                continue
        if tokens and not all(tok in blob for tok in tokens):
            if not (zh_keys and zh_names.key_for(item) in zh_keys):
                continue
        if full_q:
            if sc == full_q or nc == full_q:
                tier = 0
            elif sc.startswith(full_q) or nc.startswith(full_q):
                tier = 1
            else:
                tier = 2
        else:
            tier = 2
        matched.append((tier, 0 if sym in watched else 1, len(sc), sym, item))

    matched.sort(key=lambda x: (x[0], x[1], x[2], x[3]))
    total_local = len(matched)
    top_items = [row[4] for row in matched[:limit]]

    if include_remote and len((q or "").strip()) >= 2 and ((not mkt and total_local < 25) or (mkt in YAHOO_MARKETS and total_local < 5)):
        existing_codes = {(it.get("code") or "").upper() for it in top_items}
        for r_item in search_yahoo_remote(q, count=12):
            if (r_item.get("code") or "").upper() in existing_codes:
                continue
            top_items.append(r_item)
            existing_codes.add((r_item.get("code") or "").upper())
            if len(top_items) >= limit + 10:
                break

    top_items = zh_names.enrich_items(top_items, allow_remote=include_remote)
    return {"total": total_local, "items": top_items}


def refresh_catalog(global_only: bool = False):
    from concurrent.futures import ThreadPoolExecutor

    global_sources = {
        "us": us_symbols,
        "hk": hk_symbols,
        "jp": jp_symbols,
        "eu_xetra": eu_xetra_symbols,
        "eu_euronext": eu_euronext_symbols,
        "eu_six": eu_six_symbols,
        "eu_lse": eu_lse_symbols,
        "eu_bme": eu_bme_symbols,
        "eu_sto": eu_sto_symbols,
        "eu_cph": eu_cph_symbols,
        "eu_hel": eu_hel_symbols,
        "eu_osl": eu_osl_symbols,
        "asia_asx": asia_asx_symbols,
        "asia_nse": asia_nse_symbols,
        "asia_kr_kospi": asia_kr_kospi_symbols,
        "asia_kr_kosdaq": asia_kr_kosdaq_symbols,
        "asia_sgx": asia_sgx_symbols,
        "asia_idx": asia_idx_symbols,
        "asia_myx": asia_myx_symbols,
        "asia_set": asia_set_symbols,
        "americas_tsx": americas_tsx_symbols,
        "americas_b3": americas_b3_symbols,
        "americas_mx": americas_mx_symbols,
    }
    base_sources = {
        "binance": binance_symbols,
        "binance_perp": lambda: binance_symbols(futures=True),
        "twse": taiwan_symbols,
        "tpex": lambda: taiwan_symbols(tpex=True),
        "baostock": china_symbols,
    }
    sources = global_sources if global_only else {**base_sources, **global_sources}
    groups = dict(_groups())
    errors = False
    with ThreadPoolExecutor(max_workers=min(8, len(sources))) as pool:
        jobs = {pool.submit(fetch): name for name, fetch in sources.items()}
        for job, name in jobs.items():
            try:
                rows = job.result()
                if not rows:
                    raise RuntimeError("empty instrument list")
                groups[name] = rows
                print(f"{name}: {len(rows)} instruments", flush=True)
            except Exception as exc:
                errors = True
                log.warning("%s catalog refresh failed: %s", name, exc)
                print(f"{name}: FAILED ({exc})", flush=True)
    CATALOG.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=CATALOG.parent, delete=False) as tmp:
        json.dump(groups, tmp, ensure_ascii=False, separators=(",", ":"))
    os.chmod(tmp.name, 0o644)
    os.replace(tmp.name, CATALOG)
    return int(errors)


if __name__ == "__main__":
    import sys

    raise SystemExit(refresh_catalog(global_only="--global-only" in sys.argv))
