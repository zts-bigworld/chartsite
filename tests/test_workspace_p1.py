"""SQLite and quantitative module checks using the normal application imports."""
import datetime as dt
import json
import math
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from app import backtest, db, history, macro, radar, rrg


ROOT = Path(__file__).resolve().parents[1]
DAY = 86400000


class WorkspaceStorageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=ROOT, prefix=".p1-db-")
        self.path_patch = patch.object(db, "DB_PATH", str(Path(self.temp.name) / "workspace.db"))
        self.path_patch.start()
        db.init_db()

    def tearDown(self):
        self.path_patch.stop()
        assert Path(self.temp.name).resolve().is_relative_to(ROOT)
        self.temp.cleanup()

    def test_journal_crud_filters_and_json(self):
        row = db.create_journal_entry({"id": "j", "symbol": "US:SPY", "interval": "1d",
                                       "tags": ["复盘"], "content": "突破"})
        self.assertEqual(row["tags"], ["复盘"])
        self.assertEqual(len(db.list_journal_entries(symbol="US:SPY", outcome="open", q="突破")), 1)
        self.assertEqual(db.list_journal_entries(q="%' OR 1=1"), [])
        self.assertEqual(db.update_journal_entry("j", {"outcome": "win", "id": "bad"})["id"], "j")
        self.assertEqual(db.list_journal_entries(outcome="open"), [])
        self.assertTrue(db.delete_journal_entry("j"))
        self.assertIsNone(db.get_journal_entry("j"))
        self.assertIsNone(db.update_journal_entry("missing", {"title": "x"}))

    def test_trade_and_radar_crud_and_rule_delete(self):
        db.create_portfolio_trade({"id": "t", "symbol": "BTCUSDT", "side": "buy", "qty": 2,
                                   "price": 100, "trade_ts": 123})
        self.assertEqual(db.list_portfolio_trades(symbol="BTCUSDT")[0]["qty"], 2)
        self.assertTrue(db.delete_portfolio_trade("t"))
        rule = db.create_radar_rule({"id": "r", "name": "测试", "universe": "watchlist",
                                    "intervals": '["1d"]', "conditions": ["dif_cci_bull"]})
        self.assertEqual(rule["intervals"], ["1d"])
        self.assertEqual(rule["interval_sec"], 300)
        self.assertEqual(len(db.list_radar_rules(enabled_only=True)), 1)
        db.update_radar_rule("r", {"enabled": False, "last_run_at": 1000})
        self.assertEqual(db.list_radar_rules(enabled_only=True), [])
        hit_id = db.add_radar_hit({"rule_id": "r", "symbol": "BTCUSDT", "name": "BTC", "interval": "1d",
                                  "signal_type": "dif_cci_bull", "message": "共振", "hit_ts": 123})
        self.assertEqual(db.list_radar_hits()[0]["id"], hit_id)
        self.assertTrue(db.delete_radar_rule("r"))
        self.assertEqual(db.list_radar_hits(), [])

    def test_export_import_roundtrip_preserves_existing_features(self):
        db.upsert_bars("US:SPY", "1d", [(123, 1, 2, 1, 2, 3, 4)])
        db.save_drawings("US:SPY", "1d", '[{"id":"drawing"}]')
        db.create_alert({"id": "a", "symbol": "US:SPY", "interval": "1d", "condition_type": "price_above"})
        db.upsert_custom_symbol({"symbol": "YF:TEST", "name": "Test", "market": "yf", "source": "Yahoo Finance",
                                 "intervals": ["1d"], "code": "TEST"})
        db.create_journal_entry({"id": "j", "symbol": "US:SPY", "interval": "1d"})
        db.create_radar_rule({"id": "r", "name": "x", "universe": "watchlist", "intervals": ["1d"], "conditions": []})
        db.create_portfolio_trade({"id": "t", "symbol": "US:SPY", "side": "buy", "qty": 1, "price": 2, "trade_ts": 123})
        exported = db.export_workspace_db()
        self.assertEqual(set(exported), {"version", "exportedAt", "watchlists", "drawings", "alerts", "customSymbols",
                                          "journal", "portfolioTrades", "radarRules", "presetGroupsState", "drawingPrefs"})
        self.assertEqual(exported["presetGroupsState"], db.DEFAULT_PRESET_GROUPS_STATE)
        self.assertEqual(exported["drawingPrefs"], db.DEFAULT_DRAWING_PREFS)
        json.dumps(exported, ensure_ascii=False, allow_nan=False)
        for _ in range(2):
            result = db.import_workspace_db(exported)
            self.assertTrue(result["ok"])
            self.assertEqual(result["counts"]["journal"], 1)
        self.assertEqual(db.count_bars("US:SPY", "1d"), 1)
        self.assertEqual(json.loads(db.load_drawings("US:SPY", "1d")), [{"id": "drawing"}])
        self.assertEqual(len(db.list_alerts()), 1)
        self.assertEqual(len(db.load_custom_symbols()), 1)
        self.assertEqual(len(db.list_journal_entries()), 1)
        self.assertEqual(len(db.list_portfolio_trades()), 1)

    def test_drawing_prefs_persistence_validation_and_workspace_restore(self):
        defaults = db.load_drawing_prefs()
        self.assertEqual(defaults, db.DEFAULT_DRAWING_PREFS)
        defaults["toolDefaults"]["segment"] = {"color": "red"}
        self.assertEqual(db.load_drawing_prefs(), db.DEFAULT_DRAWING_PREFS)
        prefs = {"toolDefaults": {"segment": {"color": "red"}},
                 "templates": {"研究": {"width": 2}}, "mtfSync": False, "updatedAt": 123}
        saved = db.save_drawing_prefs(prefs)
        self.assertEqual(saved, prefs)
        self.assertIsNot(saved["toolDefaults"], prefs["toolDefaults"])
        self.assertEqual(db._validate_drawing_prefs({}), db.DEFAULT_DRAWING_PREFS)
        self.assertEqual(db.load_drawing_prefs(), prefs)
        self.assertEqual(db.load_drawing_prefs("other"), db.DEFAULT_DRAWING_PREFS)
        exported = db.export_workspace_db()
        self.assertEqual(exported["drawingPrefs"], prefs)
        db.save_drawing_prefs({})
        db.import_workspace_db(exported)
        self.assertEqual(db.load_drawing_prefs(), prefs)
        db.import_workspace_db({"version": 1})
        self.assertEqual(db.load_drawing_prefs(), prefs)
        for bad in ([], {"toolDefaults": []}, {"toolDefaults": {1: {}}},
                    {"templates": {"bad": []}}, {"mtfSync": 1}, {"updatedAt": True},
                    {"updatedAt": -1}, {"updatedAt": 1.5}):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    db.save_drawing_prefs(bad)
                with self.assertRaises(ValueError):
                    db.import_workspace_db({"drawingPrefs": bad, "journal": [
                        {"id": "invalid-prefs", "symbol": "TEST", "interval": "1d"}]})
                self.assertEqual(db.load_drawing_prefs(), prefs)
                self.assertEqual(db.list_journal_entries(), [])

    def test_export_not_truncated_by_crud_default_limit(self):
        with db.connect() as conn:
            conn.executemany("INSERT INTO portfolio_trades (id,symbol,side,qty,price,trade_ts,created_at) "
                             "VALUES (?, 'TEST', 'buy', 1, 1, 1, 1)", [(str(i),) for i in range(505)])
        self.assertEqual(len(db.list_portfolio_trades()), 500)
        self.assertEqual(len(db.export_workspace_db()["portfolioTrades"]), 505)

    def test_import_rejects_types_before_any_mutation(self):
        good = {"id": "j", "symbol": "TEST", "interval": "1d"}
        cases = [{"journal": [good], "portfolioTrades": "bad"}, {"journal": [good, {**good, "id": "j2", "tags": {}}]},
                 {"journal": [{**good, "price": math.nan}]}, {"journal": [{**good, "created_at": "1"}]},
                 {"watchlists": []}, {"version": True}, {"alerts": [{"id": "a", "symbol": "TEST", "interval": "1d",
                      "condition_type": "price_above", "enabled": "false"}]}]
        for payload in cases:
            with self.subTest(payload=payload), self.assertRaises((ValueError, TypeError)):
                db.import_workspace_db(payload)
        self.assertEqual(db.list_journal_entries(), [])

    def test_import_strips_unsafe_webhook_and_merges_lists(self):
        result = db.import_workspace_db({"watchlists": {"activeListId": "new", "lists": [
            {"id": "new", "name": "Imported", "sections": []}]}, "radarRules": [
            {"id": "r", "name": "x", "universe": "watchlist", "intervals": ["1d"], "conditions": [],
             "webhook_url": "http://127.0.0.1/secret"}]})
        self.assertTrue(result["ok"])
        self.assertEqual(db.get_radar_rule("r")["webhook_url"], "")
        self.assertEqual(db.load_watchlists()["activeListId"], "new")
        self.assertIn("wl_default", {r["id"] for r in db.load_watchlists()["lists"]})

    def test_import_custom_symbol_consumer_field_types(self):
        good = {"symbol": "CUSTOM:TEST", "name": "Test", "market": "us", "source": "Yahoo Finance",
                "code": "AAPL", "intervals": ["1d"]}
        for field, value in (("source", ["Yahoo Finance"]), ("code", {}), ("source", None), ("code", ""),
                             ("label", 123), ("chart", []), ("unit", [])):
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                db.import_workspace_db({"customSymbols": [{**good, field: value}]})
        with self.assertRaises(ValueError):
            db.import_workspace_db({"customSymbols": [{k: v for k, v in good.items() if k != "code"}]})
        self.assertEqual(db.load_custom_symbols(), {})

    def test_import_database_error_rolls_back_all_tables(self):
        prefs = {"mtfSync": False, "updatedAt": 10}
        db.save_drawing_prefs(prefs)
        original_prefs = db.load_drawing_prefs()
        insert = db._insert_record
        def fail_second(conn, table, row, **kwargs):
            if table == "portfolio_trades":
                raise sqlite3.IntegrityError("simulated write failure")
            return insert(conn, table, row, **kwargs)
        payload = {"drawingPrefs": {"mtfSync": True, "updatedAt": 20},
                   "journal": [{"id": "j", "symbol": "TEST", "interval": "1d"}], "portfolioTrades": [
            {"id": "t", "symbol": "TEST", "side": "buy", "qty": 1, "price": 1, "trade_ts": 123}]}
        with patch.object(db, "_insert_record", side_effect=fail_second), self.assertRaises(sqlite3.IntegrityError):
            db.import_workspace_db(payload)
        self.assertEqual(db.list_journal_entries(), [])
        self.assertEqual(db.load_drawing_prefs(), original_prefs)


class RotationTests(unittest.TestCase):
    def test_rotation_constant_and_trail_bounds(self):
        bench = {1704067200000 + i * 7 * DAY: 100 + i for i in range(120)}
        asset = {ts: value * 2 for ts, value in bench.items()}
        trail = rrg._rotation(asset, bench, 16)
        self.assertEqual(len(trail), 16)
        self.assertEqual(trail[-1]["rsRatio"], 100)
        self.assertEqual(trail[-1]["rsMomentum"], 100)
        self.assertEqual(trail[-1]["ts"], max(bench))

    def test_rotation_ignores_nonoverlapping_timestamps(self):
        bench = {i: 100 for i in range(120)}
        asset = {i: 100 + i for i in range(120)}
        before = rrg._rotation(asset, bench, 8)
        asset[1000] = 1e9
        self.assertEqual(before, rrg._rotation(asset, bench, 8))

    def test_exchange_week_and_bad_prices(self):
        stamp = int(dt.datetime(2024, 1, 7, 16, tzinfo=dt.timezone.utc).timestamp() * 1000)
        with patch.object(rrg, "resolve_instrument", return_value={"symbol": "TEST", "source": "BaoStock", "market": "index"}), patch.object(
                rrg, "load_bars", return_value=([{"timestamp": stamp, "close": 100}, {"timestamp": stamp + DAY, "close": math.nan}], False)):
            data = rrg._weekly_closes("TEST")
        self.assertEqual(list(data), [stamp + 8 * 3600000])

    def test_groups_cache_copy_and_member_failure(self):
        prices = {1704067200000 + i * 7 * DAY: 100 + i for i in range(120)}
        def series(symbol):
            if symbol == "US:XLF":
                raise ValueError("provider failed")
            return prices
        with patch.dict(rrg._CACHE, {}, clear=True), patch.object(rrg, "_weekly_closes", side_effect=series) as loader:
            result = rrg.compute_rrg(weeks=20)
            self.assertEqual(result["weeks"], 16)
            self.assertEqual(len(result["items"]), 10)
            self.assertEqual(len(result["errors"]), 1)
            result["items"].clear()
            self.assertEqual(len(rrg.compute_rrg(weeks=20)["items"]), 10)
            self.assertEqual(loader.call_count, 12)


class MacroTests(unittest.TestCase):
    def test_fred_unit_normalization_and_asof_without_future_values(self):
        end = 1704067200000 + 155 * 7 * DAY
        data = {"MACRO:WALCL": [(1704067200000, 8000000), (end, 7000000)],
                "MACRO:TGA": [(1704067200000, 500000), (end - DAY, 600000)],
                "MACRO:RRP": [(1704067200000, 1000), (end, 100)]}
        result = macro._liquidity(data)
        self.assertEqual(len(result["series"]), 156)
        self.assertEqual(result["series"][-2]["netLiquidity"], 6500)
        self.assertEqual(result["latest"]["netLiquidity"], 6300)
        self.assertEqual(result["latest"]["change"], -200)
        converted = {s: macro._billions(v, s) for s, v in data.items()}
        self.assertEqual(macro._liquidity(converted)["series"], result["series"])

    def test_liquidity_does_not_backfill_before_first_observation(self):
        result = macro._liquidity({"MACRO:WALCL": [(0, 8000000)], "MACRO:TGA": [(DAY, 500000)],
                                   "MACRO:RRP": [(2 * DAY, 100)]})
        self.assertEqual(len(result["series"]), 1)
        self.assertEqual(result["series"][0]["netLiquidity"], 7400)

    def test_ratio_uses_common_dates_and_guards_zero_denominator(self):
        numerator = [(DAY, 10), (2 * DAY, 20), (3 * DAY, 30)]
        denominator = [(DAY, 2), (3 * DAY, 0)]
        self.assertEqual(macro._ratio(numerator, denominator, 100), [(DAY, 500)])
        self.assertEqual(macro._latest("TEST", "test", [])['value'], None)

    def test_dashboard_offsets_partial_failure_and_cache(self):
        def series(symbol, limit):
            if symbol == "INDEX:VIX":
                raise ValueError("unavailable")
            return [(1704067200000 + i * DAY, 100 + i) for i in range(280)]
        with patch.object(macro, "_CACHE", None), patch.object(macro, "_series", side_effect=series) as loader:
            result = macro.get_macro_dashboard()
            self.assertEqual(len(result["yieldCurve"]), 9)
            self.assertEqual(result["yieldCurve"][0]["monthAgo"], 358)
            self.assertEqual(result["yieldCurve"][0]["yearAgo"], 127)
            self.assertEqual(len(result["riskIndicators"]), 8)
            self.assertIsNone(next(r for r in result["riskIndicators"] if r["symbol"] == "INDEX:VIX")["value"])
            calls = loader.call_count
            result["yieldCurve"].clear()
            self.assertEqual(len(macro.get_macro_dashboard()["yieldCurve"]), 9)
            self.assertEqual(loader.call_count, calls)
            json.dumps(macro.get_macro_dashboard(), allow_nan=False)


class HistoryIntegrationTests(unittest.TestCase):
    """Use real history resampling/indicators; replace only the provider boundary."""
    def provider_bars(self, item, interval, limit):
        step = {"1d": DAY, "1w": 7 * DAY, "1h": 3600000, "4h": 4 * 3600000}[interval]
        bars = []
        for i in range(2000):
            close = 100 + i / 10 + 12 * math.sin(i / 8)
            bars.append({"timestamp": 1578268800000 + i * step, "open": close - 0.2,
                         "high": close + 1, "low": close - 1, "close": close, "volume": 100 + i})
        return bars[-limit:], False

    def instrument(self, symbol):
        return {"symbol": symbol, "name": symbol, "market": "crypto", "source": "Binance",
                "intervals": ["30m", "4h", "1d"]} if symbol != "BAD" else None

    def test_all_strategies_and_mtf_with_real_history_contract(self):
        with patch.object(history, "_load_base_bars", side_effect=self.provider_bars), patch.object(
                backtest, "resolve_instrument", side_effect=self.instrument), patch.dict(backtest._MTF_CACHE, {}, clear=True):
            for strategy in ("dif_cci_resonance", "ema_tunnel_breakout", "rsi_mean_reversion", "donchian_breakout"):
                result = backtest.run_backtest("BTCUSDT", strategy=strategy)
                self.assertGreater(result["metrics"]["tradeCount"], 0)
                self.assertEqual(result["metrics"]["barsCount"], 2000)
                json.dumps(result, allow_nan=False)
            mtf = backtest.compute_mtf_signals("BTCUSDT")
            self.assertEqual(len(mtf["items"]), 4)
            self.assertTrue(all(row["supported"] and row["close"] is not None for row in mtf["items"]))
            self.assertFalse(any("error" in row for row in mtf["items"]))

    def test_scanner_real_indicators_and_storage_are_repeatable(self):
        temp = tempfile.TemporaryDirectory(dir=ROOT, prefix=".p1-radar-")
        def trending_bars(item, interval, limit):
            bars, stale = self.provider_bars(item, interval, limit)
            for i, bar in enumerate(bars):
                close = 100 + i
                bar.update(open=close, high=close + 1, low=close - 1, close=close)
            return bars, stale
        try:
            with patch.object(db, "DB_PATH", str(Path(temp.name) / "workspace.db")), patch.object(
                    history, "_load_base_bars", side_effect=trending_bars), patch.object(
                    radar, "resolve_instrument", side_effect=self.instrument), patch.object(
                    radar, "_scan_symbols", return_value=["BTCUSDT", "BAD"]):
                db.init_db()
                first = radar.scan_radar(conditions=["dif_cci_bull", "dif_cci_bear"])
                self.assertEqual(first["scanned"], 2)
                self.assertEqual(len(first["errors"]), 1)
                self.assertTrue(first["hits"])
                self.assertEqual(radar.scan_radar(conditions=["dif_cci_bull", "dif_cci_bear"])["hits"], [])
                self.assertEqual(len(db.list_radar_hits()), len(first["hits"]))
        finally:
            assert Path(temp.name).resolve().is_relative_to(ROOT)
            temp.cleanup()


if __name__ == "__main__":
    unittest.main()
