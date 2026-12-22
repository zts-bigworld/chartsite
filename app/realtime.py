"""Shared quote subscriptions and paced, quota-safe history cache warming."""
from __future__ import annotations

import asyncio
import json
import logging
import threading
import time
from datetime import datetime

from starlette.websockets import WebSocket

from . import crypto_us, db, history, quotes, universe
from .intervals import parse_interval

try:
    import websockets
except ImportError:  # REST quotes remain usable on minimal installations.
    websockets = None

log = logging.getLogger(__name__)
BINANCE_URL = "wss://stream.binance.com:9443/ws/!miniTicker@arr"
BINANCE_KLINE_URL = "wss://stream.binance.com:9443/stream?streams="
BINANCE_KLINE_INTERVALS = {"1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "1w"}
KRAKEN_WS_URL = "wss://ws.kraken.com/v2"
KRAKEN_WS_KLINE_INTERVALS = {"1m": 1, "5m": 5, "15m": 15, "30m": 30, "1h": 60,
                             "4h": 240, "1d": 1440, "1w": 10080}
_KRAKEN_MINUTES_TO_INTERVAL = {minutes: interval for interval, minutes in KRAKEN_WS_KLINE_INTERVALS.items()}
PUSH_INTERVAL = 0.8
SEND_TIMEOUT = 2.0
PREWARM_PAUSE = 1.0


def _resolve_symbols(symbols):
    if (not isinstance(symbols, (list, set, tuple)) or len(symbols) > 60
            or any(not isinstance(s, str) or not s or len(s) > 100 for s in symbols)):
        raise ValueError("symbols must contain at most 60 symbol strings (1–100 characters)")
    resolved = set()
    for symbol in symbols:
        item = universe.resolve_instrument(symbol)
        if item is not None:
            resolved.add(item["symbol"])
    return resolved


class QuoteHub:
    def __init__(self):
        self.clients: dict[WebSocket, set[str]] = {}
        self._klines: dict[WebSocket, tuple[str, str, str, str]] = {}
        self._lock = threading.Lock()
        self._send_locks = {}
        self._pending = {}
        self._senders = {}

    async def register(self, websocket: WebSocket):
        await websocket.accept()
        with self._lock:
            self.clients[websocket] = set()
            self._send_locks[websocket] = asyncio.Lock()

    async def unregister(self, websocket: WebSocket):
        with self._lock:
            self.clients.pop(websocket, None)
            self._klines.pop(websocket, None)
            self._pending.pop(websocket, None)
            self._send_locks.pop(websocket, None)
            sender = self._senders.pop(websocket, None)
        if sender is not None and sender is not asyncio.current_task():
            sender.cancel()
            await asyncio.gather(sender, return_exceptions=True)

    async def set_symbols(self, websocket: WebSocket, symbols):
        resolved = await asyncio.to_thread(_resolve_symbols, symbols)
        with self._lock:
            if websocket in self.clients:
                self.clients[websocket] = resolved
                pending = self._pending.get(websocket, {})
                self._pending[websocket] = {s: q for s, q in pending.items() if s in resolved}
        return resolved

    def subscribed_symbols(self):
        with self._lock:
            return set().union(*self.clients.values()) if self.clients else set()

    async def set_kline(self, websocket: WebSocket, symbol: str | None, interval: str | None = None):
        if symbol is None:
            with self._lock:
                self._klines.pop(websocket, None)
            return
        if not isinstance(symbol, str) or not 0 < len(symbol) <= 100 or not isinstance(interval, str):
            raise ValueError("subscribe_kline requires a symbol and interval")
        _, _, interval = parse_interval(interval)
        item = await asyncio.to_thread(universe.resolve_instrument, symbol)
        if item is None or item["market"] not in {"crypto", "crypto_perp"} or interval not in BINANCE_KLINE_INTERVALS:
            raise ValueError("unsupported realtime kline symbol or interval")
        with self._lock:
            if websocket in self.clients:
                self._klines[websocket] = (item["symbol"], interval, item["code"].upper(), item["market"])

    def kline_streams(self, market=None):
        with self._lock:
            return {(code, interval) for _, interval, code, kind in self._klines.values()
                    if market is None or kind == market}

    def kline_subscriptions(self):
        with self._lock:
            return set(self._klines.values())

    def kline_symbols(self, code, interval, market=None):
        with self._lock:
            return {symbol for symbol, period, upstream, kind in self._klines.values()
                    if (upstream, period) == (code, interval) and (market is None or kind == market)}

    async def broadcast_kline(self, symbol, interval, bar):
        with self._lock:
            clients = [ws for ws, sub in self._klines.items() if sub[:2] == (symbol, interval)]
        payload = {"type": "kline", "symbol": symbol, "interval": interval, "bar": bar}
        await asyncio.gather(*(self._send_kline(ws, payload) for ws in clients))

    async def _send_kline(self, websocket, payload):
        try:
            await self.send_json(websocket, payload)
        except Exception:
            await self._drop_client(websocket)

    async def _drop_client(self, websocket):
        await self.unregister(websocket)
        try:
            await asyncio.wait_for(websocket.close(code=1011), timeout=SEND_TIMEOUT)
        except Exception:
            pass

    async def _send(self, websocket, method, payload):
        with self._lock:
            lock = self._send_locks.get(websocket)
        if lock is None:
            return
        # Covers both lock wait and actual network send, including pong messages.
        async def send():
            async with lock:
                await getattr(websocket, method)(payload)
        await asyncio.wait_for(send(), timeout=SEND_TIMEOUT)

    async def send_text(self, websocket, text):
        await self._send(websocket, "send_text", text)

    async def send_json(self, websocket, payload):
        await self._send(websocket, "send_json", payload)

    async def broadcast_quotes(self, items):
        rows = list(items.values()) if isinstance(items, dict) else list(items)
        with self._lock:
            for websocket, symbols in self.clients.items():
                matching = {q["symbol"]: q for q in rows if q.get("symbol") in symbols}
                if not matching:
                    continue
                self._pending.setdefault(websocket, {}).update(matching)
                if websocket not in self._senders:
                    self._senders[websocket] = asyncio.create_task(self._drain(websocket))

    async def _drain(self, websocket):
        try:
            while True:
                with self._lock:
                    symbols = self.clients.get(websocket, set())
                    pending = self._pending.pop(websocket, {})
                    items = [q for s, q in pending.items() if s in symbols]
                    if not items:
                        self._senders.pop(websocket, None)
                        return
                await self.send_json(websocket, {"type": "quotes", "items": items})
        except asyncio.CancelledError:
            raise
        except Exception:
            await self._drop_client(websocket)


hub = QuoteHub()
_status_lock = threading.Lock()
_status = {"binanceConnected": False, "lastMessageAt": None, "lastError": None,
           "binanceKlineConnected": False, "lastKlineMessageAt": None, "lastKlineError": None,
           "running": False}
_loop_task = None


def _update_status(**values):
    with _status_lock:
        _status.update(values)


def get_realtime_status():
    with _status_lock:
        result = dict(_status)
    with hub._lock:
        result.update(clients=len(hub.clients),
                      subscriptions=sum(len(s) for s in hub.clients.values()),
                      klineSubscriptions=len(hub._klines))
    result["websocketsAvailable"] = websockets is not None
    return result


def _apply_binance_ticks(ticks, quote_hub=None):
    """Run in a worker: catalog/SQLite lookup and quote lock can both block."""
    quote_hub = quote_hub if quote_hub is not None else hub
    items = {}
    for symbol in quote_hub.subscribed_symbols():
        item = universe.resolve_instrument(symbol)
        if item is not None:
            items[item["symbol"]] = item
    by_code = {}
    for item in items.values():
        if item.get("market") == "crypto":
            by_code.setdefault(item["code"], []).append(item)
    fresh, rest_rows = {}, {}
    for code, tick in ticks.items():
        if code not in by_code:
            continue
        price, opening = quotes.number(tick.get("c")), quotes.number(tick.get("o"))
        if price is None or opening is None:
            continue
        change = price - opening
        rest_rows[code] = {
            "symbol": code, "lastPrice": price, "prevClosePrice": opening,
            "openPrice": opening, "highPrice": tick.get("h"), "lowPrice": tick.get("l"),
            "priceChange": change, "priceChangePercent": change / opening * 100 if opening else None,
            "closeTime": tick.get("E"), "volume": tick.get("v"), "quoteVolume": tick.get("q"),
        }
        for item in by_code[code]:
            symbol = item["symbol"]
            fresh[symbol] = quotes.snapshot(
                symbol, price=price, prev=opening, high=tick.get("h"), low=tick.get("l"),
                opening=opening, updated=tick.get("E"), source="Binance")
    if rest_rows:
        with quotes._LOCK:
            now = time.monotonic()
            # Each market cache has only one timestamp. Retaining older REST
            # rows here would incorrectly renew their TTL on every stream tick.
            quotes._BINANCE_CACHE["crypto"] = (now, rest_rows)
            for symbol, quote in fresh.items():
                quotes._CACHE[symbol] = (now, quote)
    return fresh


async def binance_ws_loop(quote_hub=None):
    quote_hub = quote_hub if quote_hub is not None else hub
    delay = 5
    while True:
        try:
            if websockets is None:
                raise RuntimeError("websockets dependency is unavailable")
            async with websockets.connect(BINANCE_URL, open_timeout=15, ping_interval=20,
                                          ping_timeout=20, close_timeout=5) as socket:
                _update_status(binanceConnected=True, lastError=None)
                pending = {}
                last_push = time.monotonic()
                while True:
                    wait = max(0.001, PUSH_INTERVAL - (time.monotonic() - last_push))
                    try:
                        raw = await asyncio.wait_for(socket.recv(), timeout=wait)
                        data = json.loads(raw)
                        if isinstance(data, list):
                            for row in data:
                                if isinstance(row, dict) and isinstance(row.get("s"), str):
                                    pending[row["s"]] = row
                            _update_status(lastMessageAt=int(time.time() * 1000))
                            delay = 5
                    except (ValueError, TypeError):
                        continue
                    except asyncio.TimeoutError:
                        pass
                    if time.monotonic() - last_push >= PUSH_INTERVAL:
                        if pending:
                            batch, pending = pending, {}
                            fresh = await asyncio.to_thread(_apply_binance_ticks, batch, quote_hub)
                            await quote_hub.broadcast_quotes(fresh)
                        last_push = time.monotonic()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            _update_status(lastError=str(exc))
            log.warning("Binance realtime disconnected: %s; retry in %ss", exc, delay)
        finally:
            _update_status(binanceConnected=False)
        await asyncio.sleep(delay)
        delay = min(delay * 2, 60)


async def kraken_poll_loop(quote_hub=None):
    """Kraken 无原生推流时，用 5 秒轮询驱动同一条广播通道。"""
    quote_hub = quote_hub if quote_hub is not None else hub
    while True:
        try:
            items = []
            for symbol in quote_hub.subscribed_symbols():
                item = universe.resolve_instrument(symbol)
                if item is not None and item.get("market") in {"crypto", "crypto_perp"}:
                    items.append(item)
            fresh = {}
            for market in ("crypto", "crypto_perp"):
                batch = [item for item in items if item["market"] == market]
                if batch:
                    fresh.update(await asyncio.to_thread(crypto_us.quotes, batch, market))
            if fresh:
                await quote_hub.broadcast_quotes(fresh)
                _update_status(lastMessageAt=int(time.time() * 1000))
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            _update_status(lastError=str(exc))
            log.warning("Kraken quote polling failed: %s", exc)
        await asyncio.sleep(5)


def _parse_binance_kline_event(payload):
    """Return (code, interval, wire bar, quote volume) for a valid combined event."""
    try:
        event = payload["data"]
        kline = event["k"]
        code, interval = event["s"], kline["i"]
        timestamp, closed = kline["t"], kline["x"]
        values = [quotes.number(kline[key]) for key in ("o", "h", "l", "c", "v")]
        if (not isinstance(code, str) or not code or interval not in BINANCE_KLINE_INTERVALS
                or type(timestamp) is not int or timestamp <= 0 or type(closed) is not bool
                or None in values):
            return None
    except (KeyError, TypeError, OverflowError):
        return None
    opening, high, low, close, volume = values
    bar = {"timestamp": timestamp, "open": opening, "high": high, "low": low,
           "close": close, "volume": volume, "closed": closed}
    return code.upper(), interval, bar, quotes.number(kline.get("q")) or 0.0


async def binance_kline_ws_loop(quote_hub=None):
    quote_hub = quote_hub if quote_hub is not None else hub
    delay = 5
    while True:
        streams = quote_hub.kline_streams("crypto")
        if not streams:
            _update_status(lastKlineError=None)
            delay = 5
            await asyncio.sleep(1)
            continue
        url = BINANCE_KLINE_URL + "/".join(
            f"{code.lower()}@kline_{interval}" for code, interval in sorted(streams))
        try:
            if websockets is None:
                raise RuntimeError("websockets dependency is unavailable")
            async with websockets.connect(url, open_timeout=15, ping_interval=20,
                                          ping_timeout=20, close_timeout=5) as socket:
                _update_status(binanceKlineConnected=True, lastKlineError=None)
                while streams == quote_hub.kline_streams("crypto"):
                    try:
                        raw = await asyncio.wait_for(socket.recv(), timeout=1)
                        parsed = _parse_binance_kline_event(json.loads(raw))
                    except (asyncio.TimeoutError, ValueError, TypeError):
                        continue
                    if parsed is None:
                        continue
                    code, interval, bar, amount = parsed
                    _update_status(lastKlineMessageAt=int(time.time() * 1000))
                    delay = 5
                    for symbol in quote_hub.kline_symbols(code, interval, "crypto"):
                        if bar["closed"]:
                            row = (bar["timestamp"] // 1000, bar["open"], bar["high"], bar["low"],
                                   bar["close"], bar["volume"], amount)
                            try:
                                await asyncio.to_thread(db.upsert_bars, symbol, interval, [row])
                            except Exception:
                                log.exception("Persisting Binance kline %s %s", symbol, interval)
                        await quote_hub.broadcast_kline(symbol, interval, bar)
        except Exception as exc:
            _update_status(lastKlineError=str(exc))
            log.warning("Binance kline stream disconnected: %s; retry in %ss", exc, delay)
        else:
            continue
        finally:
            _update_status(binanceKlineConnected=False)
        await asyncio.sleep(delay)
        delay = min(delay * 2, 60)


def _parse_kraken_ohlc_event(payload):
    if (not isinstance(payload, dict) or payload.get("channel") != "ohlc"
            or payload.get("type") not in ("snapshot", "update")):
        return
    data = payload.get("data")
    if not isinstance(data, list):
        return
    for row in data:
        try:
            ws_symbol, minutes = row["symbol"], row["interval"]
            if not isinstance(ws_symbol, str) or not ws_symbol or type(minutes) is not int:
                continue
            interval = _KRAKEN_MINUTES_TO_INTERVAL[minutes]
            start = datetime.fromisoformat(row["interval_begin"].replace("Z", "+00:00"))
            if start.tzinfo is None:
                continue
            timestamp = int(start.timestamp() * 1000)
            values = [quotes.number(row[key]) for key in ("open", "high", "low", "close", "volume")]
            if None in values:
                continue
        except (AttributeError, KeyError, OSError, OverflowError, TypeError, ValueError):
            continue
        opening, high, low, close, volume = values
        yield ws_symbol, interval, {"timestamp": timestamp, "open": opening, "high": high, "low": low,
                                    "close": close, "volume": volume, "closed": False}


async def _publish_kraken_bar(quote_hub, last_bars, symbol, interval, bar) -> bool:
    key = (symbol, interval)
    prev = last_bars.get(key)
    if prev is not None:
        if bar == prev or bar["timestamp"] < prev["timestamp"]:
            return False
        if bar["timestamp"] > prev["timestamp"]:
            row = (prev["timestamp"] // 1000, prev["open"], prev["high"], prev["low"],
                   prev["close"], prev["volume"], 0.0)
            try:
                await asyncio.to_thread(db.upsert_bars, symbol, interval, [row])
            except Exception:
                log.exception("Persisting Kraken kline %s %s", symbol, interval)
            await quote_hub.broadcast_kline(symbol, interval, {**prev, "closed": True})
    last_bars[key] = bar
    await quote_hub.broadcast_kline(symbol, interval, bar)
    return True


def _kraken_ws_subscriptions(quote_hub):
    return {(symbol, interval, code) for symbol, interval, code, market in quote_hub.kline_subscriptions()
            if market == "crypto" and interval in KRAKEN_WS_KLINE_INTERVALS}


async def kraken_kline_ws_loop(quote_hub=None):
    quote_hub = quote_hub if quote_hub is not None else hub
    last_bars = {}
    delay = 5
    while True:
        subscriptions = _kraken_ws_subscriptions(quote_hub)
        active = {(symbol, interval) for symbol, interval, _ in subscriptions}
        last_bars = {key: bar for key, bar in last_bars.items() if key in active}
        if not subscriptions:
            _update_status(lastKlineError=None)
            delay = 5
            await asyncio.sleep(1)
            continue
        try:
            if websockets is None:
                raise RuntimeError("websockets dependency is unavailable")
            streams = {}
            for symbol, interval, code in sorted(subscriptions):
                ws_symbol = await asyncio.to_thread(crypto_us.spot_ws_symbol, code)
                if ws_symbol is not None:
                    streams.setdefault(interval, {}).setdefault(ws_symbol, set()).add(symbol)
            if subscriptions != _kraken_ws_subscriptions(quote_hub):
                continue
            if not streams:
                await asyncio.sleep(1)
                continue
            async with websockets.connect(KRAKEN_WS_URL, open_timeout=15, ping_interval=20,
                                          ping_timeout=20, close_timeout=5) as socket:
                for interval, ws_symbols in streams.items():
                    await socket.send(json.dumps({"method": "subscribe", "params": {
                        "channel": "ohlc", "symbol": sorted(ws_symbols),
                        "interval": KRAKEN_WS_KLINE_INTERVALS[interval], "snapshot": True,
                    }}))
                _update_status(binanceKlineConnected=True, lastKlineError=None)
                while subscriptions == _kraken_ws_subscriptions(quote_hub):
                    try:
                        raw = await asyncio.wait_for(socket.recv(), timeout=1)
                        payload = json.loads(raw)
                    except (asyncio.TimeoutError, ValueError, TypeError):
                        continue
                    for ws_symbol, interval, bar in _parse_kraken_ohlc_event(payload):
                        _update_status(binanceKlineConnected=True, lastKlineMessageAt=int(time.time() * 1000),
                                       lastKlineError=None)
                        delay = 5
                        for symbol in streams.get(interval, {}).get(ws_symbol, ()):
                            await _publish_kraken_bar(quote_hub, last_bars, symbol, interval, bar)
        except Exception as exc:
            _update_status(lastKlineError=str(exc))
            log.warning("Kraken kline stream disconnected: %s; retry in %ss", exc, delay)
        else:
            continue
        finally:
            _update_status(binanceKlineConnected=False)
        await asyncio.sleep(delay)
        delay = min(delay * 2, 60)


async def kraken_kline_poll_loop(quote_hub=None):
    quote_hub = quote_hub if quote_hub is not None else hub
    last_bars = {}
    while True:
        streams = {}
        active = set()
        for symbol, interval, code, market in quote_hub.kline_subscriptions():
            if market == "crypto_perp" or interval not in KRAKEN_WS_KLINE_INTERVALS:
                streams.setdefault((code, interval, market), set()).add(symbol)
                active.add((symbol, interval))
        last_bars = {key: bar for key, bar in last_bars.items() if key in active}
        for (code, interval, market), symbols in sorted(streams.items()):
            try:
                rows = await asyncio.to_thread(crypto_us.klines, code, interval, None, 3, market)
                if not rows:
                    continue
                bars = {ts * 1000: {"timestamp": ts * 1000, "open": opening, "high": high, "low": low,
                                    "close": close, "volume": volume, "closed": False}
                        for ts, opening, high, low, close, volume, _ in rows}
                bar = bars[rows[-1][0] * 1000]
                for symbol in symbols:
                    key = (symbol, interval)
                    prev = last_bars.get(key)
                    if prev is not None and prev["timestamp"] < bar["timestamp"]:
                        last_bars[key] = bars.get(prev["timestamp"], prev)
                    if await _publish_kraken_bar(quote_hub, last_bars, symbol, interval, bar):
                        _update_status(lastKlineMessageAt=int(time.time() * 1000))
            except Exception as exc:
                log.warning("Kraken kline polling failed for %s %s %s: %s", market, code, interval, exc)
        await asyncio.sleep(4)


def _non_crypto_symbols(symbols):
    return [s for s in symbols if (item := universe.resolve_instrument(s)) is not None
            and item.get("market") != "crypto"]


async def non_crypto_poll_loop(quote_hub=None):
    quote_hub = quote_hub if quote_hub is not None else hub
    while True:
        try:
            symbols = await asyncio.to_thread(_non_crypto_symbols, quote_hub.subscribed_symbols())
            if symbols:
                fresh = await asyncio.to_thread(quotes.get_quotes, symbols)
                await quote_hub.broadcast_quotes(fresh)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.warning("Realtime quote polling failed: %s", exc)
        await asyncio.sleep(15)


async def start_realtime_loops():
    """Long-lived startup task; cancel and await it at application shutdown."""
    global _loop_task
    if _loop_task is not None and not _loop_task.done():
        return
    _loop_task = asyncio.current_task()
    start_prewarm_worker()
    # Binance 的推流在美国 IP 会被 451 拒绝；Kraken 现货用推流，其他 K 线用轮询。
    if crypto_us.enabled():
        loops = [kraken_poll_loop, kraken_kline_ws_loop, kraken_kline_poll_loop, non_crypto_poll_loop]
    else:
        loops = [binance_ws_loop, binance_kline_ws_loop, non_crypto_poll_loop]
    tasks = [asyncio.create_task(loop()) for loop in loops]
    _update_status(running=True)
    try:
        await asyncio.gather(*tasks)
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        for websocket in list(hub.clients):
            await hub.unregister(websocket)
        _update_status(running=False, binanceConnected=False)
        _loop_task = None


_prewarm_lock = threading.Lock()
_prewarm_status = {"running": False, "lastStartedAt": None, "lastFinishedAt": None,
                   "total": 0, "done": 0, "errors": 0}
_prewarm_scheduler = None


def get_prewarm_status():
    with _prewarm_lock:
        return dict(_prewarm_status)


def _prewarm_items():
    watchlists = db.load_watchlists() or {}
    symbols = dict.fromkeys(
        entry["symbol"] for watchlist in watchlists.get("lists", [])
        for section in watchlist.get("sections", []) for entry in section.get("items", [])
        if isinstance(entry.get("symbol"), str))
    for item in universe.MACRO:
        if item.get("market") in {"macro", "index", "yield", "fx", "commodity"}:
            symbols[item["symbol"]] = None
    result = {}
    for symbol in symbols:
        # Do not resolve formulas or execute their indirect provider dependencies.
        if symbol.startswith("FORMULA:"):
            continue
        item = universe.resolve_instrument(symbol)
        if (item is None or item.get("market") == "formula"
                or str(item.get("source", "")).strip().casefold() in {"eodhd", "twelve data"}):
            continue
        result[item["symbol"]] = item
    return list(result.values())


def _run_prewarm():
    try:
        items = _prewarm_items()
        with _prewarm_lock:
            _prewarm_status["total"] = len(items)
        for index, item in enumerate(items):
            try:
                # Keep history's refresh timers, stale retry policy and backfill rules intact.
                _, stale = history.load_bars(item, "1d", 800)
                if stale:
                    with _prewarm_lock:
                        _prewarm_status["errors"] += 1
            except Exception as exc:
                log.warning("Prewarm %s: %s", item["symbol"], exc)
                with _prewarm_lock:
                    _prewarm_status["errors"] += 1
            finally:
                with _prewarm_lock:
                    _prewarm_status["done"] += 1
            if index + 1 < len(items):
                time.sleep(PREWARM_PAUSE)
    except Exception as exc:
        log.warning("Prewarm failed: %s", exc)
        with _prewarm_lock:
            _prewarm_status["errors"] += 1
    finally:
        with _prewarm_lock:
            _prewarm_status.update(running=False, lastFinishedAt=int(time.time() * 1000))


def trigger_prewarm():
    with _prewarm_lock:
        if _prewarm_status["running"]:
            return dict(_prewarm_status)
        _prewarm_status.update(running=True, lastStartedAt=int(time.time() * 1000),
                               lastFinishedAt=None, total=0, done=0, errors=0)
        worker = threading.Thread(target=_run_prewarm, daemon=True, name="history-prewarm")
        try:
            worker.start()
        except Exception:
            _prewarm_status["running"] = False
            raise
        return dict(_prewarm_status)


def start_prewarm_worker():
    global _prewarm_scheduler
    with _prewarm_lock:
        if _prewarm_scheduler is not None and _prewarm_scheduler.is_alive():
            return
        def schedule():
            time.sleep(12)
            while True:
                trigger_prewarm()
                time.sleep(4 * 60 * 60)
        _prewarm_scheduler = threading.Thread(target=schedule, daemon=True, name="prewarm-scheduler")
        _prewarm_scheduler.start()
