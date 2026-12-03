"""Focused radar behavior checks; all HTTP and history access is mocked."""
import builtins
import importlib.util
from pathlib import Path
import sqlite3
import sys
import types
import unittest
from contextlib import contextmanager
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "_radar_p1_test"
package = types.ModuleType(PACKAGE)
package.__path__ = [str(ROOT / "app")]
sys.modules[PACKAGE] = package
for name, attributes in {
    "alerts": {"evaluate_dif_cci_latest": lambda bars: None},
    "backtest": {"tunnel_trend": lambda bars: "inside"},
    "history": {"load_bars": lambda *args: ([], False)},
    "intervals": {"resolve_plan": lambda item, interval: {"canonical": interval}},
    "preset_groups": {"get_preset_group": lambda group_id: None},
    "security": {"webhook_error": lambda url: "Network access disabled in tests"},
    "universe": {"resolve_instrument": lambda symbol: None},
}.items():
    module = types.ModuleType(f"{PACKAGE}.{name}")
    module.__dict__.update(attributes)
    sys.modules[module.__name__] = module

# Keep the absolute requests import local to radar's execution globals. Neither
# app nor requests in sys.modules is replaced, so discovery can load other tests.
requests_stub = types.ModuleType(f"{PACKAGE}.requests")
requests_stub.post = Mock(side_effect=AssertionError("HTTP must be mocked"))


def _radar_import(name, globals=None, locals=None, fromlist=(), level=0):
    if name == "requests" and level == 0:
        return requests_stub
    return builtins.__import__(name, globals, locals, fromlist, level)


for name in ("db", "radar"):
    spec = importlib.util.spec_from_file_location(f"{PACKAGE}.{name}", ROOT / "app" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    if name == "radar":
        module.__dict__["__builtins__"] = {**vars(builtins), "__import__": _radar_import}
    sys.modules[spec.name] = module
    setattr(package, name, module)
    spec.loader.exec_module(module)
radar = package.radar


class RadarTests(unittest.TestCase):
    def test_breakout_excludes_signal_bar_and_requires_volume(self):
        bars = [dict(high=10, low=8, close=9, volume=100) for _ in range(20)]
        bars.append(dict(high=12, low=9, close=11, volume=150))
        self.assertEqual(radar._signals(bars, ["breakout20_vol"])[0][0], "breakout20_vol")
        bars[-1]["volume"] = 149
        self.assertEqual(radar._signals(bars, ["breakout20_vol"]), [])

    def test_tunnel_requires_new_crossing(self):
        bars = [{}] * 170
        with patch.object(radar, "tunnel_trend", side_effect=["above", "inside"]):
            self.assertEqual(radar._signals(bars, ["ema_tunnel_break"])[0][0], "ema_tunnel_break")
        with patch.object(radar, "tunnel_trend", return_value="above"):
            self.assertEqual(radar._signals(bars, ["ema_tunnel_break"]), [])

    def test_dif_confirmation_matches_existing_evaluator(self):
        with patch.object(radar, "evaluate_dif_cci_latest", return_value={"longConfirm": True, "bigDIF": -1}):
            self.assertEqual(radar._signals([{}], ["dif_cci_bull"])[0][0], "dif_cci_bull")
        with patch.object(radar, "evaluate_dif_cci_latest", return_value={"shortConfirm": True, "bigDIF": -1}):
            self.assertEqual(radar._signals([{}], ["dif_cci_bear"])[0][0], "dif_cci_bear")

    def test_watchlist_active_fallback_dedup_and_cap(self):
        payload = {"activeListId": "a", "lists": [
            {"id": "a", "sections": [{"items": [{"symbol": "A"}, {"symbol": "A"}]}]},
            {"id": "b", "sections": [{"items": [{"symbol": str(i)} for i in range(50)]}]}]}
        with patch.object(radar.db, "load_watchlists", return_value=payload):
            self.assertEqual(radar._scan_symbols("watchlist"), ["A"])
            payload["activeListId"] = "missing"
            self.assertEqual(len(radar._scan_symbols("watchlist")), 40)

    def test_scan_isolates_pair_failures_and_deduplicates_in_database(self):
        conn = sqlite3.connect(":memory:")
        conn.execute("CREATE TABLE radar_hits (rule_id, symbol, interval, signal_type, hit_ts)")

        @contextmanager
        def connect():
            yield conn

        def save(row):
            conn.execute("INSERT INTO radar_hits VALUES (?,?,?,?,?)", tuple(row[k] for k in
                         ("rule_id", "symbol", "interval", "signal_type", "hit_ts")))
            return 1

        def scan(symbol, interval, conditions, rule):
            if symbol == "B":
                raise ValueError("Bad provider")
            return [dict(rule_id=rule, symbol=symbol, interval=interval,
                         signal_type="breakout20_vol", hit_ts=1000, message="hit", price=10)]

        with patch.object(radar, "_scan_symbols", return_value=["A", "B"]), \
                patch.object(radar, "_scan_pair", side_effect=scan), \
                patch.object(radar.db, "connect", connect), \
                patch.object(radar.db, "add_radar_hit", side_effect=save):
            result = radar.scan_radar()
            self.assertEqual(result["scanned"], 2)
            self.assertEqual(len(result["hits"]), 1)
            self.assertEqual(result["errors"], [{"symbol": "B", "interval": "1d", "error": "ValueError"}])
            self.assertEqual(radar.scan_radar()["hits"], [])
        conn.close()

    def test_notification_formats_and_platform_responses(self):
        for channel, response_data in (("feishu", {"code": 0}), ("dingtalk", {"errcode": 0}),
                                       ("wecom", {"errcode": 0}), ("telegram", {"ok": True}),
                                       ("webhook", {})):
            url = ("https://api.telegram.org/botSECRET/sendMessage?chat_id=123" if channel == "telegram"
                   else "https://example.com/hook")
            response = Mock(status_code=200)
            response.json.return_value = response_data
            with patch.object(radar, "webhook_error", return_value=None), \
                    patch.object(radar.requests, "post", return_value=response) as post:
                self.assertTrue(radar.test_webhook(url, channel)["ok"])
                self.assertEqual(post.call_args.args, (url,))
                self.assertIs(post.call_args.kwargs["allow_redirects"], False)
                payload = post.call_args.kwargs["json"]
                if channel == "telegram":
                    self.assertEqual(payload["parse_mode"], "HTML")
                elif channel == "feishu":
                    self.assertEqual(payload["msg_type"], "text")
                elif channel in ("dingtalk", "wecom"):
                    self.assertEqual(payload["msgtype"], "markdown")

    def test_rejection_redirect_platform_and_network_failure(self):
        with patch.object(radar, "webhook_error", return_value="private address"), \
                patch.object(radar.requests, "post") as post:
            self.assertFalse(radar.test_webhook("http://127.0.0.1")["ok"])
            post.assert_not_called()
        with patch.object(radar, "webhook_error", return_value=None):
            response = Mock(status_code=302)
            with patch.object(radar.requests, "post", return_value=response):
                self.assertFalse(radar.test_webhook("https://example.com")["ok"])
            response.status_code = 200
            response.json.return_value = {"errcode": 42}
            with patch.object(radar.requests, "post", return_value=response):
                self.assertFalse(radar.test_webhook("https://example.com", "wecom")["ok"])
            with patch.object(radar.requests, "post", side_effect=RuntimeError("SECRET")):
                result = radar.test_webhook("https://example.com")
                self.assertFalse(result["ok"])
                self.assertNotIn("SECRET", str(result))

    def test_rule_failure_updates_cadence_and_continues(self):
        rules = [dict(id="a", interval_sec=300), dict(id="b", interval_sec=300)]
        with patch.object(radar.db, "list_radar_rules", return_value=rules), \
                patch.object(radar.db, "update_radar_rule") as update, \
                patch.object(radar, "scan_radar", side_effect=[RuntimeError(), {"hits": []}]) as scan:
            radar._evaluate_once()
            self.assertEqual(update.call_count, 2)
            self.assertEqual(scan.call_count, 2)


if __name__ == "__main__":
    unittest.main()
