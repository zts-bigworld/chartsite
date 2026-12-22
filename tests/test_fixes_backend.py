import json
from unittest.mock import Mock

import pytest

from app import crypto_us, db, formulas, history, universe


def test_subtraction_resolves_exact_yahoo_tickers(monkeypatch):
    ticker = "ZQZ26.CBT"
    name = "30 Day Federal Funds Dec 2026"
    monkeypatch.setattr(db, "get_custom_symbol", lambda symbol: None)
    monkeypatch.setattr(db, "load_custom_symbols", dict)
    monkeypatch.setattr(universe.zh_names, "enrich_item", lambda item: item)  # Cached translations vary by machine.
    yahoo_rows = [
        {"symbol": "YF:ZQZ27.CBT", "code": "ZQZ27.CBT"},
        {"symbol": f"YF:{ticker}", "code": ticker, "name": name, "label": f"{ticker} {name}"},
    ]
    search = Mock(side_effect=lambda query, count: yahoo_rows if query == ticker else [])
    monkeypatch.setattr(formulas.providers, "search_yahoo_remote", search)

    assert formulas.looks_like_formula(f"100-{ticker}")
    formula = formulas.parse_formula(f"100-{ticker}")
    assert formula["symbol"] == f"FORMULA:100 - YF:{ticker}"
    assert formula["operands"] == [{"symbol": f"YF:{ticker}", "name": name,
                                    "market": "yf", "placeholder": "v0"}]
    assert formulas._resolve_operand(ticker)["label"] == yahoo_rows[1]["label"]
    search.assert_any_call(ticker, count=6)
    assert formulas.looks_like_formula("1-XAU")
    assert formulas.looks_like_formula("US:BRK-B - XAU")
    assert not formulas.looks_like_formula("US:BRK-B")
    assert not formulas.looks_like_formula("100-1")
    assert not formulas.looks_like_formula("100 - 1")
    assert not formulas.looks_like_formula("100--XAU")


@pytest.mark.parametrize("ticker", ["ZQZ26.CBT", "^TNX", "NQ=F"])
def test_formula_prefers_saved_custom_symbol(monkeypatch, ticker):
    symbol = f"YF:{ticker}"
    saved = universe.instrument(symbol, "Saved instrument", "yf", "Yahoo Finance", ["1d"], code=ticker)
    monkeypatch.setattr(db, "get_custom_symbol", {symbol: saved}.get)
    monkeypatch.setattr(db, "load_custom_symbols", lambda: {symbol: saved})
    search = Mock(return_value=[])
    monkeypatch.setattr(formulas.providers, "search_yahoo_remote", search)

    for operand in (ticker, f"NASDAQ:{ticker}", f"yf:{ticker}"):
        assert formulas._resolve_operand(operand) == saved
    search.assert_not_called()


def test_exact_hyphenated_yahoo_ticker_is_not_a_formula(monkeypatch):
    monkeypatch.setattr(db, "get_custom_symbol", lambda symbol: None)
    monkeypatch.setattr(db, "load_custom_symbols", dict)
    monkeypatch.setattr(formulas.providers, "_SEARCH_CACHE", {})
    response = Mock(status_code=200)
    response.json.return_value = {"quotes": [
        {"symbol": "BTC-USD", "quoteType": "CRYPTOCURRENCY", "shortname": "Bitcoin USD"},
        {"symbol": "BCH-USD", "quoteType": "CRYPTOCURRENCY", "shortname": "Bitcoin Cash USD"},
    ]}
    get = Mock(return_value=response)
    monkeypatch.setattr(formulas.providers.requests, "get", get)

    assert not formulas.looks_like_formula("BTC-USD")
    assert [row["symbol"] for row in formulas.providers.search_yahoo_remote("BTC-USD", count=6)] == ["YF:BTC-USD"]
    assert get.call_count == 1


def test_kraken_catalogs_and_pair_lookup(monkeypatch):
    spot = {"result": {
        "XXBTZUSD": {"wsname": "XBT/USD", "altname": "XBTUSD", "status": "online"},
        "XBTUSDT": {"wsname": "BTC/USDT", "status": "online"},
        "XDGUSD": {"wsname": "XDG/USD"},
        "DOGEUSD": {"wsname": "DOGE/USD"},
        "XLMXBT": {"wsname": "XLM/XBT"},
        "ETHUSDT.d": {"wsname": "ETH/USDT"},
        "ETHUSD": {"wsname": "ETH/USD", "status": "cancel_only"},
        "XRPCAD": {"wsname": "XRP/CAD"},
        "NOPAIR": {"altname": "NOPAIR"},
    }}
    futures = {"instruments": [
        {"symbol": "PF_XBTUSD", "tradeable": True}, {"symbol": "PF_BTCUSD"},
        {"symbol": "PF_XDGUSD"}, {"symbol": "PF_ETHUSD", "tradeable": False},
        {"symbol": "PF_SOLUSDT"}, {"symbol": "PI_XBTUSD"},
    ]}
    monkeypatch.setattr(crypto_us, "_PAIR_CACHE", (0.0, {}))
    monkeypatch.setattr(crypto_us, "_PAIR_WS_CACHE", {})
    monkeypatch.setattr(crypto_us, "_FUT_CACHE", (0.0, {}))
    payloads = {crypto_us.SPOT_PAIRS: spot, crypto_us.FUT_INSTRUMENTS: futures}
    get = Mock(side_effect=lambda url, **kwargs: Mock(json=Mock(return_value=payloads[url])))
    monkeypatch.setattr(crypto_us.requests, "get", get)

    spot_items = crypto_us.spot_catalog()
    assert [(item["symbol"], item["name"], item["source"]) for item in spot_items] == [
        ("BTCUSD", "BTC/USD", "Kraken"), ("BTCUSDT", "BTC/USDT", "Kraken"),
        ("DOGEUSD", "DOGE/USD", "Kraken"), ("XLMBTC", "XLM/BTC", "Kraken"),
    ]
    assert crypto_us.spot_pair("BTCUSD") == "XXBTZUSD"
    assert crypto_us.spot_ws_symbol("BTCUSDT") == "BTC/USDT"
    assert crypto_us.spot_ws_symbol("BTCUSD") == "BTC/USD"
    assert crypto_us.spot_ws_symbol("DOGEUSDT") == "DOGE/USD"
    assert crypto_us.spot_ws_symbol("ETHUSDT") is None
    assert crypto_us.supports("XLMBTC")

    perp_items = crypto_us.futures_catalog()
    assert [(item["symbol"], item["code"], item["market"], item["source"]) for item in perp_items] == [
        ("BINANCE-PERP:BTCUSDT", "BTCUSDT", "crypto_perp", "Kraken Futures"),
        ("BINANCE-PERP:DOGEUSDT", "DOGEUSDT", "crypto_perp", "Kraken Futures"),
    ]
    assert crypto_us.futures_symbol("BTCUSDT") == "PF_XBTUSD"
    assert crypto_us.supports("DOGEUSDT", "crypto_perp")
    assert not crypto_us.supports("ETHUSDT", "crypto_perp")
    assert get.call_count == 2


@pytest.mark.parametrize(("fetch", "payload"), [
    (crypto_us.spot_catalog, {"error": ["unavailable"], "result": {"XBTUSD": {"wsname": "XBT/USD"}}}),
    (crypto_us.spot_catalog, {"error": [], "result": {}}),
    (crypto_us.futures_catalog, {"instruments": []}),
])
def test_empty_or_failed_kraken_catalog_raises(monkeypatch, fetch, payload):
    monkeypatch.setattr(crypto_us.requests, "get", Mock(return_value=Mock(json=Mock(return_value=payload))))
    with pytest.raises(RuntimeError):
        fetch()


def test_kraken_refresh_preserves_binance_groups(monkeypatch, tmp_path):
    def spot(symbol, source):
        return universe.instrument(symbol, symbol, "crypto", source, ["1d"])

    def perp(source):
        return universe.instrument("BINANCE-PERP:ADAUSDT", "ADA", "crypto_perp", source, ["1d"], code="ADAUSDT")

    old = {"kraken": [spot("OLDUSD", "Kraken")], "kraken_perp": [perp("old")],
           "binance": [spot("ADAUSDT", "Binance"), spot("SMALLUSDT", "Binance")],
           "binance_perp": [perp("Binance Futures")]}
    catalog = tmp_path / "catalog.json"
    catalog.write_text(json.dumps(old), encoding="utf-8")
    monkeypatch.setattr(universe, "CATALOG", catalog)
    monkeypatch.setenv("CRYPTO_PROVIDER", "kraken")
    for name in vars(universe).copy():
        if name.endswith("_symbols"):
            monkeypatch.setattr(universe, name, lambda **kwargs: [spot("OTHER", "test")])
    binance = Mock(side_effect=AssertionError("Binance must not be refreshed in Kraken mode"))
    monkeypatch.setattr(universe, "binance_symbols", binance)
    monkeypatch.setattr(crypto_us, "spot_catalog", lambda: [spot("ADAUSDT", "Kraken")])
    monkeypatch.setattr(crypto_us, "futures_catalog", lambda: [perp("Kraken Futures")])

    assert universe.refresh_catalog() == 0
    binance.assert_not_called()
    saved = json.loads(catalog.read_text(encoding="utf-8"))
    assert saved["binance"] == old["binance"]
    assert saved["binance_perp"] == old["binance_perp"]
    assert saved["kraken"] == [spot("ADAUSDT", "Kraken")]
    assert saved["kraken_perp"] == [perp("Kraken Futures")]
    items = universe.instruments()
    assert items["ADAUSDT"]["source"] == "Kraken"
    assert items["BINANCE-PERP:ADAUSDT"]["source"] == "Kraken Futures"
    assert items["SMALLUSDT"]["source"] == "Binance"
    assert items["BTCUSDT"]["source"] == "Kraken"


@pytest.mark.parametrize("market", ["crypto", "crypto_perp"])
@pytest.mark.parametrize("limit", [1, 5])
def test_unsupported_kraken_history_uses_stored_bars(monkeypatch, tmp_path, market, limit):
    monkeypatch.setenv("CRYPTO_PROVIDER", "kraken")
    monkeypatch.setattr(db, "DB_PATH", str(tmp_path / "charts.db"))
    db.init_db()
    code = "SMALLUSDT"
    symbol = f"BINANCE-PERP:{code}" if market == "crypto_perp" else code
    item = universe.instrument(symbol, code, market, "Binance", ["1h"], code=code)
    db.upsert_bars(symbol, "1h", [(1_800_000_000, 1.0, 2.0, 1.0, 2.0, 42.0, 0.0)])
    for name in ("ATTEMPTS", "BACKFILL_FLOOR"):
        monkeypatch.setattr(history, name, type(getattr(history, name))())
    supports = Mock(return_value=False)
    monkeypatch.setattr(crypto_us, "supports", supports)
    no_download = Mock(side_effect=AssertionError("unsupported instrument must use stored history"))
    monkeypatch.setattr(crypto_us, "klines", no_download)
    monkeypatch.setattr(history, "fetch_binance", no_download)
    monkeypatch.setattr(history, "binance_perp", no_download)

    rows, stale = history._load_base_bars(item, "1h", limit)
    assert stale is True
    assert rows == db.get_bars(symbol, "1h", limit)
    assert len(rows) == 1
    assert history._load_base_bars(item, "1h", limit) == (rows, True)
    supports.assert_any_call(code, market)
    no_download.assert_not_called()


def test_supported_kraken_backfill_sets_floor(monkeypatch):
    monkeypatch.setenv("CRYPTO_PROVIDER", "kraken")
    monkeypatch.setattr(crypto_us, "supports", Mock(return_value=True))
    monkeypatch.setattr(history, "BACKFILL_FLOOR", set())
    item = {"symbol": "BTCUSDT", "code": "BTCUSDT", "market": "crypto"}
    assert history._backfill_crypto(item, "1h", 1000) is False
    assert history.BACKFILL_FLOOR == {("BTCUSDT", "1h")}
