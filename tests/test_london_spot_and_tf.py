"""London spot and Yahoo timestamps without app startup, secrets, network or disk DBs."""
import datetime as dt
import importlib
import json
from contextlib import contextmanager
from pathlib import Path
import sqlite3
import sys
import types
import unittest
from unittest.mock import Mock, patch
from zoneinfo import ZoneInfo

PACKAGE = "_london_spot_test"
package = types.ModuleType(PACKAGE)
package.__path__ = [str(Path(__file__).resolve().parents[1] / "app")]
sys.modules[PACKAGE] = package
db, providers, universe, history, quotes, formulas = (
    importlib.import_module(f"{PACKAGE}.{name}")
    for name in ("db", "providers", "universe", "history", "quotes", "formulas")
)


def response(text="", data=None):
    return Mock(status_code=200, text=text, content=b"x", json=lambda: data)


class LondonSpotTests(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.addCleanup(self.conn.close)

        @contextmanager
        def connect():
            yield self.conn
            self.conn.commit()

        for target, attr, value in (
            (db, "connect", connect),
            (providers, "_ENV_CACHE", {}),
            (providers, "get_secret", Mock(side_effect=AssertionError("secret access"))),
            (universe, "_read_catalog", lambda stamp: {}),
        ):
            p = patch.object(target, attr, value)
            p.start()
            self.addCleanup(p.stop)
        network = patch.object(providers.requests, "get", side_effect=AssertionError("unmocked network"))
        network.start()
        self.addCleanup(network.stop)
        universe._instruments.cache_clear()
        universe._search_index.cache_clear()
        quotes._CACHE.clear()
        history.ATTEMPTS.clear()
        self.conn.executescript(db.SCHEMA)

    def test_canonical_aliases_search_and_formula_operands(self):
        for metal, code, source in (("XAU", "XAU/USD", "Twelve Data"), ("XAG", "XAG", "Sina Spot")):
            canonical = f"CMDTY:{metal}USD"
            item = universe.resolve_instrument(canonical)
            self.assertEqual((item["code"], item["source"]), (code, source))
            self.assertEqual(universe.resolve_instrument(f"CMDTY:{metal}_SPOT")["symbol"], canonical)
            label = "伦敦金" if metal == "XAU" else "伦敦银"
            self.assertIn(label, item["label"])
            for query in (metal, metal + "USD", label):
                rows = universe.search_instruments(query)["items"]
                self.assertIn(canonical, [row["symbol"] for row in rows])
                self.assertFalse(any(row["symbol"].endswith("_SPOT") for row in rows))
            for operand in (metal + "_SPOT", "LONDON_GOLD" if metal == "XAU" else "LONDON_SILVER"):
                self.assertEqual(formulas._resolve_operand(operand)["symbol"], canonical)
        self.assertFalse(any(row[1] in ("GC=F", "SI=F") for row in universe.GLOBAL_COMMODITIES))

    def test_sina_daily_validation_dedup_and_utc_midnight(self):
        values = [dict(date="2026-12-03", open="10", high="9", low="11", close="12", volume="bad"),
                  dict(date="2026-12-02", open=1, high=2, low=1, close=2),
                  dict(date="bad", open=1, high=2, low=1, close=2),
                  dict(date="2026-12-04", open=1, high="NaN", low=1, close=2)]
        values.append(dict(values[0], close="13"))
        with patch.object(providers.requests, "get", return_value=response("var _x=(" + json.dumps(values) + ");")) as get:
            rows = providers.fetch_sina_global_spot("XAG", "1d")
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[-1], (int(dt.datetime(2026, 12, 3, tzinfo=dt.timezone.utc).timestamp()), 10, 13, 9, 13, 0, 0))
        self.assertIn("GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=XAG", get.call_args.args[0])
        self.assertEqual(get.call_args.kwargs["timeout"], 18)

    def test_sina_intraday_close_to_open_and_retry(self):
        payload = 'var _x=([{"d":"2026-12-03 10:30:00","o":"10","h":"12","l":"9","c":"11","v":"NaN"}]);'
        close = dt.datetime(2026, 12, 3, 10, 30, tzinfo=providers.CN_TZ)
        for interval, minutes in (("15m", 15), ("30m", 30), ("1h", 60), ("60m", 60)):
            with self.subTest(interval=interval), patch.object(providers.requests, "get", side_effect=[RuntimeError("retry"), response(payload)]) as get:
                rows = providers.fetch_sina_global_spot("XAU", interval)
                self.assertEqual(rows[0][0], int(close.timestamp()) - minutes * 60)
                self.assertEqual(rows[0][-2:], (0, 0))
                self.assertEqual(get.call_count, 2)
                self.assertIn(f"GlobalService.getMink?symbol=XAU&type={minutes}", get.call_args.args[0])
                self.assertEqual(get.call_args.kwargs["timeout"], 15)

    def test_sina_quote_fields_and_invalid_price(self):
        payload = ('var hq_str_hf_XAU="4200,0,0,0,4250,4150,10:30:00,4190,4195,0,0,0,2026-12-03";'
                   'var hq_str_hf_XAG="32,0,0,0,33,31,bad,30,31,0,0,0,bad";'
                   'var hq_str_hf_BAD="NaN,0,0,0,33,31,10:30:00,30,31,0,0,0,2026-12-03";')
        with patch.object(providers.requests, "get", return_value=response(payload)) as get, patch.object(providers.time, "time", return_value=123):
            self.assertEqual(providers.fetch_sina_global_spot_quotes([]), {})
            self.assertEqual(get.call_count, 0)
            rows = providers.fetch_sina_global_spot_quotes(["XAU", "XAG", "BAD"])
        self.assertNotIn("BAD", rows)
        self.assertEqual(rows["XAU"]["prev"], 4190)
        self.assertEqual(rows["XAU"]["opening"], 4195)
        self.assertEqual((rows["XAU"]["price"], rows["XAU"]["high"], rows["XAU"]["low"]), (4200, 4250, 4150))
        self.assertEqual(rows["XAU"]["updated"], int(dt.datetime(2026, 12, 3, 10, 30, tzinfo=providers.CN_TZ).timestamp() * 1000))
        self.assertEqual(rows["XAG"]["updated"], 123000)
        self.assertIn("hf_XAU,hf_XAG", get.call_args.args[0])
        self.assertEqual(get.call_args.kwargs, {"headers": providers.SINA_HEADERS, "timeout": (3, 6)})
        with patch.object(providers.requests, "get", return_value=response('var hq_str_hf_XAU="4200";')), patch.object(providers.time, "time", return_value=123):
            self.assertEqual(providers.fetch_sina_global_spot_quotes(["XAU"])["XAU"]["updated"], 123000)

    def test_history_fallback_and_quote_fallback_and_ttl(self):
        gold = universe.resolve_instrument("CMDTY:XAUUSD")
        silver = universe.resolve_instrument("CMDTY:XAGUSD")
        with patch.object(history, "fetch_twelvedata", side_effect=RuntimeError("TD down")), patch.object(history, "fetch_sina_global_spot", return_value=[(1, 2)]) as sina:
            self.assertEqual(history.download(gold, "1d", None), [(1, 2)])
            sina.assert_called_once_with("XAU", "1d")
        with patch.object(quotes, "fetch_twelvedata_quote", side_effect=RuntimeError("TD down")), patch.object(quotes, "fetch_sina_global_spot_quotes", return_value={"XAU": {"price": 4200}, "XAG": {"price": 32}}) as sina:
            self.assertEqual(quotes.twelvedata(gold)["source"], "Sina Spot")
            with patch.object(quotes.time, "monotonic", return_value=10):
                self.assertEqual(quotes.get_quotes([silver["symbol"]])[silver["symbol"]]["price"], 32)
            with patch.object(quotes.time, "monotonic", return_value=29):
                quotes.get_quotes([silver["symbol"]])
            self.assertEqual(sina.call_count, 2)
            with patch.object(quotes.time, "monotonic", return_value=30):
                quotes.get_quotes([silver["symbol"]])
            self.assertEqual(sina.call_count, 3)

    def test_migration_is_scoped_and_idempotent(self):
        for symbol, value in (("CMDTY:XAUUSD", 1), ("CMDTY:XAGUSD", 2), ("CMDTY:XAU_SPOT", 3), ("US:SPY", 4)):
            self.conn.execute("INSERT INTO bars VALUES (?,?,?,?,?,?,?,?,?)", (symbol, "1d", 100, value, value, value, value, 0, 0))
        self.conn.execute("INSERT INTO drawings VALUES (?,?,?,?)", ("CMDTY:XAU_SPOT", "1d", "keep", 1))
        self.conn.execute("INSERT INTO watchlists VALUES (?,?,?)", ("default", '{"keep":true}', 1))
        db.init_db()
        self.assertEqual(self.conn.execute("SELECT symbol,close FROM bars ORDER BY symbol").fetchall(), [("CMDTY:XAUUSD", 3), ("US:SPY", 4)])
        self.assertEqual(self.conn.execute("SELECT payload FROM drawings").fetchone()[0], "keep")
        self.assertEqual(self.conn.execute("SELECT payload FROM watchlists").fetchone()[0], '{"keep":true}')
        self.conn.execute("INSERT INTO bars VALUES (?,?,?,?,?,?,?,?,?)", ("CMDTY:XAGUSD", "1d", 200, 5, 5, 5, 5, 0, 0))
        db.init_db()
        self.assertEqual(self.conn.execute("SELECT close FROM bars WHERE symbol='CMDTY:XAGUSD'").fetchone()[0], 5)


class YahooTailTests(unittest.TestCase):
    def fetch(self, timestamps, interval, tz="America/New_York"):
        data = {"chart": {"result": [{"timestamp": timestamps,
                 "meta": {"regularMarketTime": timestamps[-1], "exchangeTimezoneName": tz},
                 "indicators": {"quote": [{"open": [10, 20], "high": [12, 22], "low": [9, 19], "close": [11, 21]}]}}]}}
        with patch.object(providers.requests, "get", return_value=response(data=data)):
            return providers.fetch_yahoo("TEST", interval)

    def test_daily_new_day_uses_native_local_time(self):
        tz = ZoneInfo("America/New_York")
        native = int(dt.datetime(2026, 12, 2, 9, 30, tzinfo=tz).timestamp())
        live = int(dt.datetime(2026, 12, 3, 14, 7, 13, tzinfo=tz).timestamp())
        rows = self.fetch([native, live], "1d")
        self.assertEqual(rows[-1][0], int(dt.datetime(2026, 12, 3, 9, 30, tzinfo=tz).timestamp()))
        self.assertEqual(len(rows), 2)

    def test_daily_same_day_overwrites_native(self):
        native = int(dt.datetime(2026, 12, 3, 14, 30, tzinfo=dt.timezone.utc).timestamp())
        rows = self.fetch([native, native + 3601], "1d")
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0][0], rows[0][4]), (native, 21))

    def test_intraday_live_tail_stays_skipped(self):
        for interval in ("15m", "30m", "1h"):
            rows = self.fetch([1800000000, 1800000137], interval)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0][0], 1800000000)

    def test_daily_without_native_uses_midnight_and_invalid_zone_falls_back(self):
        stamp = int(dt.datetime(2026, 12, 3, 14, tzinfo=dt.timezone.utc).timestamp())
        self.assertEqual(self.fetch([stamp], "1d", "invalid/timezone")[0][0], stamp - 14 * 3600)


if __name__ == "__main__":
    unittest.main()
