"""Watchlist and per-market interval configuration.

Edit WATCHLIST to change what gets downloaded. Crypto symbols use Binance
conventions (BTCUSDT). A-share symbols use baostock conventions (sh.600519).
"""
from __future__ import annotations

# interval -> market defaults
CRYPTO_INTERVALS = ["30m", "4h", "1d"]
CN_INTERVALS = ["30m", "60m", "1d", "1w"]

WATCHLIST = [
    # --- crypto: public Binance REST, no credentials needed ---
    {"symbol": "BTCUSDT", "market": "crypto", "name": "BTC/USDT"},
    {"symbol": "ETHUSDT", "market": "crypto", "name": "ETH/USDT"},
    {"symbol": "SOLUSDT", "market": "crypto", "name": "SOL/USDT"},
    {"symbol": "BNBUSDT", "market": "crypto", "name": "BNB/USDT"},
    # --- A-share: baostock, no registration needed ---
    {"symbol": "sh.600519", "market": "cn", "name": "贵州茅台"},
    {"symbol": "sz.000858", "market": "cn", "name": "五粮液"},
    {"symbol": "sh.601318", "market": "cn", "name": "中国平安"},
    {"symbol": "sz.300750", "market": "cn", "name": "宁德时代"},
    {"symbol": "sh.600036", "market": "cn", "name": "招商银行"},
]


def intervals_for(market: str) -> list[str]:
    return CRYPTO_INTERVALS if market == "crypto" else CN_INTERVALS


def find_symbol(symbol: str) -> dict | None:
    for item in WATCHLIST:
        if item["symbol"] == symbol:
            return item
    return None


def display_name(item: dict) -> str:
    sym = item["symbol"]
    if item["market"] == "cn" and "." in sym:
        code, exch = sym.split(".", 1)
        return f"{code}.{exch.upper()} {item['name']}"
    base = sym[:-4] + "/" + sym[-4:] if sym.endswith("USDT") else sym
    return base if item["name"] == base else f"{base} · {item['name']}"
