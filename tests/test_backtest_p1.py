"""Focused engine checks; isolate imports from the optional web/provider stack."""
import ast
import datetime as dt
import importlib.util
import json
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "_backtest_p1_test"
package = types.ModuleType(PACKAGE)
package.__path__ = [str(ROOT / "app")]
sys.modules[PACKAGE] = package
for name in ("alerts", "config", "history", "intervals", "universe"):
    sys.modules[f"{PACKAGE}.{name}"] = types.ModuleType(f"{PACKAGE}.{name}")
alerts = sys.modules[f"{PACKAGE}.alerts"]
tree = ast.parse((ROOT / "app" / "alerts.py").read_text(encoding="utf-8"))
nodes = [node for node in tree.body if isinstance(node, ast.FunctionDef)
         and node.name in ("_calc_cci_at", "evaluate_dif_cci_latest")]
exec(compile(ast.Module(body=nodes, type_ignores=[]), "alerts_indicators", "exec"), alerts.__dict__)
sys.modules[f"{PACKAGE}.config"].intervals_for = lambda market: ["1d"]
sys.modules[f"{PACKAGE}.history"].load_bars = lambda *args: ([], False)
sys.modules[f"{PACKAGE}.intervals"].resolve_plan = lambda *args: {}
sys.modules[f"{PACKAGE}.universe"].resolve_instrument = lambda symbol: {"symbol": symbol, "market": "crypto", "name": symbol}
spec = importlib.util.spec_from_file_location(f"{PACKAGE}.backtest", ROOT / "app" / "backtest.py")
bt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bt)


def bars(prices):
    return [{"timestamp": 1704067200000 + i * 86400000, "open": p, "close": p,
             "high": p, "low": p} for i, p in enumerate(prices)]


class BacktestP1Tests(unittest.TestCase):
    def run_case(self, data, directions, **options):
        with patch.object(bt, "load_bars", return_value=(data, False)), patch.object(
                bt, "_signals", return_value=([(d, d == -1) for d in directions], 1)):
            return bt.run_backtest("TEST", initial_capital=1000, **options)

    def test_ema_matches_alerts_seed_and_tunnel(self):
        self.assertEqual(bt.ema_series([1, 2, 3, 4], 3), [None, None, 2, 3])
        data = bars(list(range(1, 201)))
        expected = alerts.evaluate_dif_cci_latest(data)["bigDIF"]
        actual = bt.ema_series(list(range(1, 201)), 89)[-1] - bt.ema_series(list(range(1, 201)), 144)[-1]
        self.assertAlmostEqual(expected, actual)
        self.assertEqual(bt.tunnel_trend(data), "above")
        self.assertEqual(bt.tunnel_trend(list(reversed(data))), "below")

    def test_next_open_eod_and_both_fees(self):
        result = self.run_case(bars([99, 100, 110]), [1, 1, 1], fee_bps=100)
        trade = result["trades"][0]
        self.assertEqual(trade["entryTs"], bars([99, 100])[1]["timestamp"])
        self.assertEqual(trade["reason"], "eod")
        self.assertAlmostEqual(result["metrics"]["finalEquity"], 1000 + (1000 / 101) * (10 - 1 - 1.1))
        json.dumps(result, allow_nan=False)

    def test_short_equity_is_not_sale_proceeds(self):
        result = self.run_case(bars([100, 100, 90]), [-1, -1, -1], fee_bps=0)
        self.assertEqual(result["trades"][0]["side"], "short")
        self.assertEqual(result["metrics"]["finalEquity"], 1100)

    def test_stop_wins_simultaneous_targets(self):
        data = bars([100, 100, 100])
        data[1].update(high=120, low=80)
        result = self.run_case(data, [1, None, None], fee_bps=0, stop_loss_pct=5, take_profit_pct=5)
        self.assertEqual(result["trades"][0]["reason"], "stop_loss")
        self.assertEqual(result["trades"][0]["exitPrice"], 95)

    def test_gap_stop_uses_open(self):
        result = self.run_case(bars([100, 100, 80, 80]), [1, None, None, None], fee_bps=0, stop_loss_pct=5)
        self.assertEqual(result["trades"][0]["exitPrice"], 80)

    def test_date_warmup_and_long_only(self):
        data = bars([100] * 25 + [110, 120, 130])
        with patch.object(bt, "load_bars", return_value=(data, False)):
            result = bt.run_backtest("TEST", strategy="donchian_breakout", start_date="2024-01-25", fee_bps=0)
        self.assertEqual(result["metrics"]["barsCount"], 4)
        self.assertEqual(result["trades"][0]["entryPrice"], 120)
        result = self.run_case(bars([100, 100, 90, 90]), [1, -1, -1, -1], fee_bps=0, side_mode="long_only")
        self.assertEqual(len(result["trades"]), 1)
        self.assertEqual(result["trades"][0]["reason"], "signal")

    def test_last_open_order_can_close_at_eod_and_curve_includes_endpoints(self):
        result = self.run_case(bars([100, 100, 110]), [None, 1, None], fee_bps=0)
        self.assertEqual(result["trades"][0]["entryPrice"], 110)
        self.assertEqual(result["trades"][0]["reason"], "eod")
        data = bars([100] * 800)
        result = self.run_case(data, [None] * 800, fee_bps=0)
        self.assertEqual(len(result["equityCurve"]), 360)
        self.assertEqual(result["equityCurve"][0]["ts"], data[0]["timestamp"])
        self.assertEqual(result["equityCurve"][-1]["ts"], data[-1]["timestamp"])

    def test_baostock_index_dates_use_shanghai_open_date(self):
        data = bars([100] * 5)
        for bar in data:
            bar["timestamp"] -= 8 * 3600000  # Provider daily timestamp: Shanghai midnight.
        instrument = {"symbol": "INDEX:CSI300", "market": "index", "source": "BaoStock"}
        with patch.object(bt, "resolve_instrument", return_value=instrument), patch.object(
                bt, "ZoneInfo", return_value=dt.timezone(dt.timedelta(hours=8))) as zone, patch.object(
                bt, "load_bars", return_value=(data, False)), patch.object(
                bt, "_signals", return_value=([None] * 5, 1)):
            result = bt.run_backtest("INDEX:CSI300", start_date="2024-01-02", end_date="2024-01-03")
        zone.assert_called_once_with("Asia/Shanghai")
        self.assertEqual(result["metrics"]["startTs"], data[1]["timestamp"])
        self.assertEqual(result["metrics"]["endTs"], data[2]["timestamp"])
        self.assertEqual(result["metrics"]["barsCount"], 2)

    def test_date_formats_are_strict_calendar_dates(self):
        for field in ("start_date", "end_date"):
            for invalid in ("20240102", "2024-W01-2", "2024W012", "2024-1-2", "2024-02-31"):
                with self.subTest(field=field, value=invalid), self.assertRaisesRegex(ValueError, "YYYY-MM-DD"):
                    bt.run_backtest("TEST", **{field: invalid})

    def test_trade_limit_and_invalid_inputs(self):
        result = self.run_case(bars([100] * 310), [1 if i % 2 else -1 for i in range(310)], fee_bps=0)
        self.assertEqual(len(result["trades"]), 300)
        self.assertEqual(result["metrics"]["tradeCount"], 309)
        for options in ({"initial_capital": float("nan")}, {"side_mode": "unknown"},
                        {"start_date": "2024-02-31"}, {"strategy": "unknown"}):
            with self.assertRaises(ValueError):
                bt.run_backtest("TEST", **options)

    def test_mtf_errors_are_independent_and_cache_returns_copies(self):
        bt._MTF_CACHE.clear()
        data = bars(list(range(1, 201)))
        def load(item, interval, limit):
            if interval == "4h":
                raise RuntimeError("fixture failure")
            return data, False
        with patch.object(bt, "load_bars", side_effect=load) as loader:
            result = bt.compute_mtf_signals("TEST")
            self.assertIn("error", result["items"][1])
            self.assertEqual(result["items"][2]["state"], "bull_full")
            result["items"][2]["state"] = "changed"
            self.assertEqual(bt.compute_mtf_signals("TEST")["items"][2]["state"], "bull_full")
            self.assertEqual(loader.call_count, 4)


if __name__ == "__main__":
    unittest.main()
