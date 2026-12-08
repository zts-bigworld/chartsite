import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi.testclient import TestClient

from app import main, realtime


TIMESTAMP = 1_800_000_000_000


def event(closed=False, **changes):
    return {"stream": "btcusdt@kline_30m", "data": {"s": "BTCUSDT", "k": {
        "t": TIMESTAMP, "i": "30m", "o": "100", "h": "120", "l": "90",
        "c": "110", "v": "50", "x": closed, "q": "5500", **changes,
    }}}


def instrument(symbol):
    if symbol in {"BTCUSDT", "ETHUSDT"}:
        return {"symbol": symbol, "code": symbol, "market": "crypto"}
    return None


@pytest.mark.parametrize("closed", [False, True])
def test_parse_binance_kline_event(closed):
    assert realtime._parse_binance_kline_event(event(closed)) == (
        "BTCUSDT", "30m", {"timestamp": TIMESTAMP, "open": 100.0, "high": 120.0, "low": 90.0,
                          "close": 110.0, "volume": 50.0, "closed": closed}, 5500.0,
    )


@pytest.mark.parametrize("payload", [{}, None, event(i="8h"), event(x="false"), event(o="NaN"), event(t="123")])
def test_invalid_binance_event_is_ignored(payload):
    assert realtime._parse_binance_kline_event(payload) is None


def test_hub_matches_both_symbol_and_interval(monkeypatch):
    monkeypatch.setattr(realtime.universe, "resolve_instrument", instrument)

    async def exercise():
        hub = realtime.QuoteHub()
        match, other_interval, other_symbol = (AsyncMock() for _ in range(3))
        for ws in (match, other_interval, other_symbol):
            await hub.register(ws)
        await hub.set_symbols(match, ["ETHUSDT"])
        await hub.set_kline(match, "BTCUSDT", "30m")
        await hub.set_kline(other_interval, "BTCUSDT", "1h")
        await hub.set_kline(other_symbol, "ETHUSDT", "30m")
        bar = realtime._parse_binance_kline_event(event())[2]
        await hub.broadcast_kline("BTCUSDT", "30m", bar)
        match.send_json.assert_awaited_once_with({
            "type": "kline", "symbol": "BTCUSDT", "interval": "30m", "bar": bar,
        })
        other_interval.send_json.assert_not_awaited()
        other_symbol.send_json.assert_not_awaited()
        assert hub.subscribed_symbols() == {"ETHUSDT"}

        await hub.set_kline(match, None)
        await hub.unregister(other_interval)
        assert hub.kline_streams() == {("ETHUSDT", "30m")}
        await hub.broadcast_kline("BTCUSDT", "30m", bar)
        assert match.send_json.await_count == 1
        await hub.unregister(other_symbol)
        await hub.unregister(match)
        assert not hub.kline_streams()
        assert not hub.subscribed_symbols()

    asyncio.run(exercise())


def test_quote_websocket_kline_actions_and_legacy_messages(monkeypatch):
    hub = realtime.QuoteHub()
    monkeypatch.setattr(realtime, "hub", hub)
    monkeypatch.setattr(realtime.universe, "resolve_instrument", instrument)
    client = TestClient(main.app, client=("127.0.0.1", 50000))
    with client.websocket_connect("/api/ws/quotes") as ws:
        ws.send_json({"action": "subscribe", "symbols": ["ETHUSDT"]})
        ws.send_json({"action": "subscribe_kline", "symbol": "BTCUSDT", "interval": "30m"})
        ws.send_text("ping")
        assert ws.receive_text() == "pong"
        assert hub.subscribed_symbols() == {"ETHUSDT"}
        assert hub.kline_streams() == {("BTCUSDT", "30m")}
        ws.send_json({"action": "subscribe_kline", "symbol": "BTCUSDT", "interval": "8h"})
        assert ws.receive_json()["type"] == "error"
        assert hub.kline_streams() == {("BTCUSDT", "30m")}
        ws.send_json({"action": "unsubscribe_kline"})
        ws.send_json("ping")
        assert ws.receive_text() == "pong"
        assert not hub.kline_streams()
        assert hub.subscribed_symbols() == {"ETHUSDT"}
    assert not hub.subscribed_symbols()


def test_binance_loop_idles_reconnects_and_writes_closed_bars(monkeypatch, tmp_path):
    monkeypatch.setattr(realtime.universe, "resolve_instrument", instrument)
    monkeypatch.setattr(realtime, "_status", dict(realtime.get_realtime_status()))
    monkeypatch.setattr(realtime.db, "DB_PATH", str(tmp_path / "charts.db"))
    realtime.db.init_db()
    upsert = Mock(wraps=realtime.db.upsert_bars)
    monkeypatch.setattr(realtime.db, "upsert_bars", upsert)

    async def exercise():
        hub = realtime.QuoteHub()
        ws = AsyncMock()
        await hub.register(ws)
        first_socket, second_socket = AsyncMock(), AsyncMock()
        connect = Mock(side_effect=[first_socket, second_socket])
        monkeypatch.setattr(realtime, "websockets", SimpleNamespace(connect=connect))
        monkeypatch.setattr(realtime, "hub", hub)

        async def idle(seconds):
            assert seconds == 1
            connect.assert_not_called()
            await hub.set_kline(ws, "BTCUSDT", "30m")

        async def change_subscription():
            assert realtime.get_realtime_status()["binanceKlineConnected"]
            assert ws.send_json.await_count == 2
            assert not ws.send_json.await_args_list[0].args[0]["bar"]["closed"]
            assert ws.send_json.await_args.args[0]["bar"]["closed"]
            assert realtime.db.last_ts("BTCUSDT", "30m") == TIMESTAMP // 1000
            assert realtime.db.get_bars("BTCUSDT", "30m", 1)[0]["turnover"] == 5500
            await hub.set_kline(ws, "ETHUSDT", "1h")
            return "{}"

        async def recv_first():
            if receiver:
                return json.dumps(receiver.pop(0))
            return await change_subscription()

        receiver = [event(), event(closed=True)]
        first_socket.__aenter__.return_value.recv.side_effect = recv_first
        second_socket.__aenter__.return_value.recv.side_effect = asyncio.CancelledError
        monkeypatch.setattr(realtime, "asyncio", SimpleNamespace(
            sleep=idle, wait_for=asyncio.wait_for, to_thread=asyncio.to_thread, gather=asyncio.gather,
            TimeoutError=asyncio.TimeoutError,
        ))
        with pytest.raises(asyncio.CancelledError):
            await realtime.binance_kline_ws_loop(hub)
        assert [call.args[0] for call in connect.call_args_list] == [
            realtime.BINANCE_KLINE_URL + "btcusdt@kline_30m",
            realtime.BINANCE_KLINE_URL + "ethusdt@kline_1h",
        ]
        upsert.assert_called_once_with("BTCUSDT", "30m", [
            (TIMESTAMP // 1000, 100.0, 120.0, 90.0, 110.0, 50.0, 5500.0),
        ])
        status = realtime.get_realtime_status()
        assert status["klineSubscriptions"] == 1
        assert status["lastKlineMessageAt"] is not None
        assert not status["binanceKlineConnected"]

    asyncio.run(exercise())
