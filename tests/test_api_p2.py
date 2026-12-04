"""v9 HTTP, WebSocket and startup integration using isolated storage and providers."""
import asyncio
from contextlib import ExitStack
import importlib
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
with patch.dict(os.environ, {"CHARTSITE_STATIC": str(ROOT / "static"),
                             "CF_ACCESS_AUD": "", "CF_ACCESS_TEAM_DOMAIN": ""}):
    main = importlib.import_module("app.main")


def instrument(symbol):
    if symbol == "bad":
        return None
    return {"symbol": symbol, "name": "测试", "market": "us", "intervals": ["1d"],
            "source": "Yahoo Finance", "code": symbol.removeprefix("US:")}


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        temp = self.stack.enter_context(tempfile.TemporaryDirectory(dir=ROOT, prefix=".p2-db-"))
        self.stack.enter_context(patch.object(main.db, "DB_PATH", str(Path(temp) / "charts.db")))
        self.stack.enter_context(patch.object(main, "resolve_instrument", side_effect=instrument))
        self.stack.enter_context(patch.object(main.portfolio, "resolve_instrument", side_effect=instrument))
        self.stack.enter_context(patch.object(main.realtime.universe, "resolve_instrument", side_effect=instrument))
        main.db.init_db()
        # Do not enter the lifespan here: each background worker is tested separately.
        self.client = TestClient(main.app)
        main.COUNTERS = None if hasattr(main, "COUNTERS") else None

    def test_drawing_prefs_api_defaults_save_and_validation(self):
        response = self.client.get("/api/drawing-prefs")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(response.json(), main.db.DEFAULT_DRAWING_PREFS)
        prefs = {"toolDefaults": {"segment": {"color": "red"}}, "templates": {"my": {"width": 2}},
                 "mtfSync": False, "updatedAt": 123}
        saved = self.client.put("/api/drawing-prefs", json=prefs)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json(), prefs)
        self.assertEqual(self.client.get("/api/drawing-prefs").json(), prefs)
        self.assertEqual(self.client.get("/api/workspace/export").json()["drawingPrefs"], prefs)
        self.assertEqual(self.client.put("/api/drawing-prefs", json={"updatedAt": -1}).status_code, 400)
        self.assertEqual(self.client.put("/api/drawing-prefs", json={"templates": {"bad": []}}).status_code, 422)
        self.assertEqual(main.db.load_drawing_prefs(), prefs)

    def test_journal_crud_filters_and_missing_records(self):
        row = self.client.post("/api/journal", json={"symbol": "US:A", "interval": "1d",
                                                    "title": "突破", "tags": ["复盘"]})
        self.assertEqual(row.status_code, 200, row.text)
        entry = row.json()
        response = self.client.get("/api/journal", params={"q": "突破", "outcome": "open"})
        self.assertEqual([r["id"] for r in response.json()], [entry["id"]])
        self.assertEqual(self.client.put(f"/api/journal/{entry['id']}", json={"outcome": "win"}).json()["outcome"], "win")
        self.assertEqual(self.client.post("/api/journal", json={"symbol": "US:A", "tags": [1]}).status_code, 400)
        self.assertEqual(self.client.delete(f"/api/journal/{entry['id']}").status_code, 200)
        self.assertEqual(self.client.put(f"/api/journal/{entry['id']}", json={"title": "x"}).status_code, 404)

    def test_trade_crud_summary_and_symbol_markers(self):
        trade = {"id": "buy", "symbol": "US:A", "side": "buy", "qty": 2, "price": 10,
                 "fee": 1, "trade_ts": 1}
        response = self.client.post("/api/portfolio/trades", json=trade)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(self.client.get("/api/portfolio/trades", params={"symbol": "US:A"}).json()), 1)
        with patch.object(main.portfolio.quotes, "get_quotes", return_value={"US:A": {"price": 12}}):
            summary = self.client.get("/api/portfolio/summary").json()
            self.assertEqual(summary["totals"]["unrealizedPnl"], 3)
            position = self.client.get("/api/portfolio/symbol", params={"symbol": "US:A"}).json()
            self.assertEqual((position["qty"], position["avgCost"]), (2, 10.5))
            self.assertEqual(position["trades"][0]["id"], "buy")
        self.assertEqual(self.client.get("/api/portfolio/summary", params={"base_currency": "EUR"}).status_code, 400)
        self.assertEqual(self.client.post("/api/portfolio/trades", json={**trade, "id": "sell", "side": "sell", "qty": 3}).status_code, 400)
        self.assertEqual(self.client.delete("/api/portfolio/trades/buy").status_code, 200)
        self.assertEqual(self.client.delete("/api/portfolio/trades/buy").status_code, 404)

    def test_radar_webhook_validation_happens_before_write_and_dispatch(self):
        rule = {"name": "测试", "universe": "watchlist", "intervals": ["1d"],
                "conditions": ["dif_cci_bull"], "webhook_url": "http://127.0.0.1/a"}
        with patch.object(main, "webhook_error", return_value="受限地址") as validate, \
                patch.object(main.radar, "test_webhook") as dispatch:
            self.assertEqual(self.client.post("/api/radar/rules", json=rule).status_code, 400)
            self.assertEqual(self.client.post("/api/radar/test-webhook", json={"webhook_url": rule["webhook_url"]}).status_code, 400)
            self.assertEqual(validate.call_count, 2)
            dispatch.assert_not_called()
        self.assertEqual(main.db.list_radar_rules(), [])
        rule["webhook_url"] = ""
        created = self.client.post("/api/radar/rules", json=rule)
        self.assertEqual(created.status_code, 200, created.text)
        self.assertEqual(len(self.client.get("/api/radar/rules").json()), 1)
        self.assertEqual(self.client.delete("/api/radar/rules/" + created.json()["id"]).status_code, 200)
        self.assertEqual(self.client.get("/api/radar/hits?limit=301").status_code, 422)

    def test_quant_routes_pass_parameters_and_report_validation(self):
        with patch.object(main.backtest, "run_backtest", return_value={"ok": True}) as run:
            response = self.client.post("/api/backtest", json={"symbol": "US:A", "params": {"length": 3}})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(run.call_args.kwargs["initial_capital"], 100000)
            self.assertEqual(run.call_args.kwargs["params"], {"length": 3})
        with patch.object(main.backtest, "compute_mtf_signals", return_value={"items": []}):
            self.assertEqual(self.client.get("/api/mtf-signal?symbol=US:A").status_code, 200)
        self.assertEqual(self.client.get("/api/mtf-signal?symbol=bad").status_code, 404)
        with patch.object(main.rrg, "compute_rrg", return_value={"items": []}) as run:
            self.assertEqual(self.client.get("/api/rrg?group=cn&weeks=12").status_code, 200)
            run.assert_called_once_with(group="cn", weeks=12)
        self.assertEqual(self.client.get("/api/rrg?weeks=3").status_code, 422)
        with patch.object(main.radar, "scan_radar", return_value={"hits": []}) as run:
            self.assertEqual(self.client.post("/api/radar/scan", json={"universe": "watchlist", "intervals": ["1d"], "conditions": ["dif_cci_bull"]}).status_code, 200)
            run.assert_called_once_with("watchlist", ["1d"], ["dif_cci_bull"])
        with patch.object(main.macro, "get_macro_dashboard", return_value={"ok": True}):
            self.assertEqual(self.client.get("/api/macro/dashboard").json(), {"ok": True})
        with patch.object(main.heatmap, "get_heatmap", side_effect=main.screener.ScreenerUnavailable("offline")):
            self.assertEqual(self.client.get("/api/heatmap").status_code, 503)

    def test_workspace_roundtrip_and_prewarm_status(self):
        self.client.post("/api/journal", json={"symbol": "US:A"})
        exported = self.client.get("/api/workspace/export").json()
        self.assertEqual(len(exported["journal"]), 1)
        imported = self.client.post("/api/workspace/import", json=exported)
        self.assertEqual(imported.status_code, 200, imported.text)
        self.assertEqual(self.client.post("/api/workspace/import", json={"version": 99}).status_code, 400)
        status = self.client.get("/api/system/prewarm").json()
        self.assertIn("running", status["prewarm"])
        self.assertIn("binanceConnected", status["realtime"])
        with patch.object(main.realtime, "trigger_prewarm", return_value={"running": True}):
            self.assertTrue(self.client.post("/api/system/prewarm").json()["running"])

    def test_websocket_heartbeat_subscription_and_disconnect_through_middleware(self):
        with self.client.websocket_connect("/api/ws/quotes") as socket:
            socket.send_text("ping")
            self.assertEqual(socket.receive_text(), "pong")
            socket.send_json({"action": "subscribe", "symbols": ["US:A"]})
            socket.send_text("ping")
            self.assertEqual(socket.receive_text(), "pong")
            self.assertEqual(main.realtime.hub.subscribed_symbols(), {"US:A"})
            # Use the TestClient event loop to execute the actual broadcast path.
            socket.portal.call(main.realtime.hub.broadcast_quotes, [{"symbol": "US:A", "price": 12},
                                                                          {"symbol": "US:B", "price": 20}])
            self.assertEqual(socket.receive_json(), {"type": "quotes", "items": [{"symbol": "US:A", "price": 12}]})
            socket.send_json({"action": "subscribe", "symbols": "wrong"})
            self.assertEqual(socket.receive_json()["type"], "error")
        self.assertEqual(main.realtime.hub.clients, {})


class LifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def test_startup_retains_workers_and_shutdown_cancels_realtime(self):
        started = asyncio.Event()
        stopped = asyncio.Event()

        async def realtime_loop():
            started.set()
            try:
                await asyncio.Event().wait()
            finally:
                stopped.set()

        with ExitStack() as stack:
            calls = [stack.enter_context(patch.object(module, name)) for module, name in (
                (main.db, "init_db"), (main.alerts, "start_alert_worker"), (main.news, "start_news_worker"),
                (main.screener, "start_screener_worker"), (main.radar, "start_radar_worker"),
                (main.realtime, "start_prewarm_worker"))]
            stack.enter_context(patch.object(main.realtime, "start_realtime_loops", new=realtime_loop))
            await main._startup()
            await asyncio.wait_for(started.wait(), 1)
            for call in calls:
                call.assert_called_once()
            await main._shutdown()
            self.assertTrue(stopped.is_set())
            self.assertIsNone(main.app.state.realtime_task)


if __name__ == "__main__":
    unittest.main()
