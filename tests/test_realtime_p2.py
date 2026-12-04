"""Realtime behavior without upstream services, DB files or background daemons."""
import asyncio
import datetime as dt
import importlib.util
from pathlib import Path
import sys
import threading
import types
import unittest
from unittest.mock import AsyncMock, Mock, patch

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "_realtime_p2_test"
package = types.ModuleType(PACKAGE)
package.__path__ = [str(ROOT / "app")]
sys.modules[PACKAGE] = package
for name, attributes in {
    "db": {"load_watchlists": lambda: {}, "get_bars": lambda *args: []},
    "history": {"load_bars": lambda *args: ([], False)},
    "universe": {"MACRO": [], "SPOT": "", "FUTURES": "", "YAHOO_MARKETS": set(),
                 "instruments": lambda: {}, "resolve_instrument": lambda symbol: None},
    "providers": {"CN_TZ": dt.timezone.utc, "SINA_HEADERS": {}, "YAHOO_HEADERS": {},
                  "YAHOO_HOSTS": [""], "fetch_twelvedata_quote": lambda *args: {},
                  "fetch_sina_global_spot_quotes": lambda *args: {}},
}.items():
    module = types.ModuleType(f"{PACKAGE}.{name}")
    module.__dict__.update(attributes)
    sys.modules[module.__name__] = module
    setattr(package, name, module)
for name in ("quotes", "realtime"):
    spec = importlib.util.spec_from_file_location(f"{PACKAGE}.{name}", ROOT / "app" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    setattr(package, name, module)
    spec.loader.exec_module(module)
rt = package.realtime


class Socket:
    def __init__(self, block=False, fail=False):
        self.messages = []
        self.accepted = False
        self.closed = asyncio.Event()
        self.received = asyncio.Event()
        self.block = block
        self.fail = fail
        self.in_send = False

    async def accept(self):
        self.accepted = True

    async def send_json(self, payload):
        if self.in_send:
            raise AssertionError("concurrent socket sends")
        self.in_send = True
        try:
            if self.fail:
                raise RuntimeError("disconnected")
            if self.block:
                await asyncio.Event().wait()
            await asyncio.sleep(0)
            self.messages.append(payload)
            self.received.set()
        finally:
            self.in_send = False

    async def send_text(self, payload):
        await self.send_json(payload)

    async def close(self, code):
        self.closed.set()


class HubTests(unittest.IsolatedAsyncioTestCase):
    async def test_filter_validation_and_slow_client_isolation(self):
        hub = rt.QuoteHub()
        fast, slow, broken = Socket(), Socket(block=True), Socket(fail=True)
        for socket in (fast, slow, broken):
            await hub.register(socket)
        resolve = lambda s: {"symbol": s.upper()}
        with patch.object(rt.universe, "resolve_instrument", side_effect=resolve):
            await hub.set_symbols(fast, ["btc"])
            await hub.set_symbols(slow, ["BTC"])
            await hub.set_symbols(broken, ["BTC"])
            with self.assertRaises(ValueError):
                await hub.set_symbols(fast, ["a"] * 61)
        self.assertTrue(fast.accepted)
        with patch.object(rt, "SEND_TIMEOUT", 0.05):
            await hub.broadcast_quotes([{"symbol": "BTC", "price": 1}, {"symbol": "ETH", "price": 2}])
            await asyncio.wait_for(fast.received.wait(), 0.5)
            self.assertEqual(fast.messages, [{"type": "quotes", "items": [{"symbol": "BTC", "price": 1}]}])
            await asyncio.wait_for(slow.closed.wait(), 0.5)
            await asyncio.wait_for(broken.closed.wait(), 0.5)
        self.assertEqual(hub.subscribed_symbols(), {"BTC"})
        self.assertEqual(list(hub.clients), [fast])
        await hub.unregister(fast)

    async def test_pong_serializes_with_quotes(self):
        hub, socket = rt.QuoteHub(), Socket()
        await hub.register(socket)
        await asyncio.gather(hub.send_json(socket, {"type": "quotes", "items": []}),
                             hub.send_text(socket, "pong"))
        self.assertEqual(len(socket.messages), 2)
        await hub.unregister(socket)

    async def test_reconnect_backoff_and_cancel(self):
        failing = types.SimpleNamespace(connect=Mock(side_effect=OSError("offline")))
        waits = []
        async def sleep(delay):
            waits.append(delay)
            if len(waits) == 6:
                raise asyncio.CancelledError
        with patch.object(rt, "websockets", failing), patch.object(rt.asyncio, "sleep", side_effect=sleep):
            with self.assertRaises(asyncio.CancelledError):
                await rt.binance_ws_loop()
        self.assertEqual(waits, [5, 10, 20, 40, 60, 60])
        self.assertFalse(rt.get_realtime_status()["binanceConnected"])

    async def test_poller_offloads_quote_work_and_survives_failure(self):
        hub = rt.QuoteHub()
        socket = Socket()
        await hub.register(socket)
        hub.clients[socket] = {"BTC", "PERP", "US:A"}
        markets = {"BTC": "crypto", "PERP": "crypto_perp", "US:A": "us"}
        seen = []
        event_thread = threading.get_ident()
        def get_quotes(symbols):
            seen.append((set(symbols), threading.get_ident()))
            raise RuntimeError("offline")
        with patch.object(rt, "hub", hub), patch.object(rt.universe, "resolve_instrument",
                side_effect=lambda s: {"symbol": s, "market": markets[s]}), patch.object(
                rt.quotes, "get_quotes", side_effect=get_quotes), patch.object(
                rt.asyncio, "sleep", AsyncMock(side_effect=asyncio.CancelledError)):
            with self.assertRaises(asyncio.CancelledError):
                await rt.non_crypto_poll_loop()
        self.assertEqual(seen[0][0], {"PERP", "US:A"})
        self.assertNotEqual(seen[0][1], event_thread)
        await hub.unregister(socket)

    async def test_start_is_idempotent_and_shutdown_cancels_children(self):
        started = [asyncio.Event(), asyncio.Event()]
        stopped = []
        async def child(index):
            started[index].set()
            try:
                await asyncio.Event().wait()
            finally:
                stopped.append(index)
        with patch.object(rt, "start_prewarm_worker"), patch.object(
                rt, "binance_ws_loop", new=lambda: child(0)), patch.object(
                rt, "non_crypto_poll_loop", new=lambda: child(1)):
            task = asyncio.create_task(rt.start_realtime_loops())
            await asyncio.gather(*(event.wait() for event in started))
            await rt.start_realtime_loops()
            self.assertFalse(task.done())
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
        self.assertEqual(sorted(stopped), [0, 1])
        self.assertFalse(rt.get_realtime_status()["running"])


class CacheAndPrewarmTests(unittest.TestCase):
    def test_binance_spot_cache_is_rest_compatible_and_excludes_perp(self):
        catalog = {"BTC": {"symbol": "BTC", "code": "BTCUSDT", "market": "crypto"},
                   "PERP": {"symbol": "PERP", "code": "BTCUSDT", "market": "crypto_perp"},
                   "ETH": {"symbol": "ETH", "code": "ETHUSDT", "market": "crypto"}}
        hub = rt.QuoteHub()
        hub.clients[object()] = {"BTC", "PERP"}
        tick = {"s": "BTCUSDT", "c": "110", "o": "100", "h": "120", "l": "90", "E": 1234}
        with patch.object(rt.universe, "instruments", side_effect=AssertionError("no catalog scans")), patch.object(
                rt.universe, "resolve_instrument", side_effect=catalog.get), patch.dict(
                rt.quotes._BINANCE_CACHE, {"crypto": (0, {"OLD": {"lastPrice": 1}})}, clear=True), patch.dict(
                rt.quotes._CACHE, {}, clear=True):
            fresh = rt._apply_binance_ticks({"BTCUSDT": tick, "ETHUSDT": {**tick, "s": "ETHUSDT"}}, hub)
            self.assertEqual(set(fresh), {"BTC"})
            self.assertEqual(fresh["BTC"]["changePct"], 10)
            rest = rt.quotes.binance([catalog["BTC"]], "crypto")["BTC"]
            self.assertEqual(rest, fresh["BTC"])
            self.assertEqual(set(rt.quotes._CACHE), {"BTC"})
            self.assertEqual(set(rt.quotes._BINANCE_CACHE["crypto"][1]), {"BTCUSDT"})
            self.assertNotIn("crypto_perp", rt.quotes._BINANCE_CACHE)

    def test_all_watchlists_and_core_skip_paid_sources_and_formulas(self):
        symbols = ["A", "B", "PAID", "TD", "FORMULA:A/B", "CUSTOMFORMULA"]
        catalog = {s: {"symbol": s, "market": "us", "source": "Yahoo Finance"} for s in symbols}
        catalog["PAID"]["source"] = "EODHD"
        catalog["TD"]["source"] = "Twelve Data"
        catalog["CUSTOMFORMULA"]["market"] = "formula"
        macro = {"symbol": "MACRO:X", "market": "macro", "source": "FRED"}
        catalog[macro["symbol"]] = macro
        watchlists = {"activeListId": "one", "lists": [
            {"id": "one", "sections": [{"items": [{"symbol": "A"}]}]},
            {"id": "two", "sections": [{"items": [{"symbol": s} for s in symbols[1:]]}]}]}
        def resolve(s):
            self.assertFalse(s.startswith("FORMULA:"))
            return catalog.get(s)
        with patch.object(rt.db, "load_watchlists", return_value=watchlists), patch.object(
                rt.universe, "MACRO", [macro]), patch.object(rt.universe, "resolve_instrument", side_effect=resolve):
            self.assertEqual({i["symbol"] for i in rt._prewarm_items()}, {"A", "B", "MACRO:X"})

    def test_trigger_returns_running_status_and_rejects_overlap(self):
        original = rt.get_prewarm_status()
        try:
            rt._prewarm_status["running"] = False
            with patch.object(rt.threading, "Thread") as thread:
                first = rt.trigger_prewarm()
                second = rt.trigger_prewarm()
                self.assertTrue(first["running"])
                self.assertEqual(first, second)
                self.assertEqual(thread.call_count, 1)
                self.assertTrue(thread.call_args.kwargs["daemon"])
            with patch.object(rt, "_prewarm_items", return_value=[{"symbol": "A"}, {"symbol": "B"}]), patch.object(
                    rt.history, "load_bars", side_effect=[([], False), ([], True)]) as load, patch.object(rt.time, "sleep"):
                rt._run_prewarm()
            status = rt.get_prewarm_status()
            self.assertEqual((status["total"], status["done"], status["errors"]), (2, 2, 1))
            self.assertFalse(status["running"])
            self.assertIsNotNone(status["lastFinishedAt"])
            self.assertEqual(load.call_args_list[0].args, ({"symbol": "A"}, "1d", 800))
        finally:
            rt._prewarm_status.update(original)

    def test_thread_start_failure_releases_prewarm_guard(self):
        original = rt.get_prewarm_status()
        try:
            rt._prewarm_status["running"] = False
            with patch.object(rt.threading, "Thread") as thread:
                thread.return_value.start.side_effect = RuntimeError("thread unavailable")
                with self.assertRaises(RuntimeError):
                    rt.trigger_prewarm()
            self.assertFalse(rt.get_prewarm_status()["running"])
        finally:
            rt._prewarm_status.update(original)


if __name__ == "__main__":
    unittest.main()
