import datetime as dt
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock

import pytest
import requests
from fastapi.testclient import TestClient

from app import db, history, main, providers
from app.universe import FIXED


NOW = 1_800_000_000
BTC = FIXED["BTCUSDT"]


def row(ts, price=100):
    return (ts, price, price + 1, price - 1, price, 10, 1000)


@pytest.fixture
def bar_db(monkeypatch, tmp_path):
    monkeypatch.setattr(db, "DB_PATH", str(tmp_path / "charts.db"))
    db.init_db()
    monkeypatch.setattr(history, "BACKFILL_FLOOR", {("BTCUSDT", "30m")})
    monkeypatch.setattr(history, "ATTEMPTS", {})
    return db


@pytest.mark.parametrize(("age", "fast"), [(None, False), (23 * 3600, False), (1846, False), (1845, True)])
def test_watchlist_fast_path_requires_fresh_bars(bar_db, monkeypatch, age, fast):
    monkeypatch.setattr(history, "time", SimpleNamespace(time=lambda: NOW))
    if age is not None:
        bar_db.upsert_bars("BTCUSDT", "30m", [row(NOW - age)])
    assert history._can_fast_path(BTC, "30m", 1) is fast


def test_watchlist_refresh_and_throttle(bar_db, monkeypatch):
    last = NOW - 23 * 3600
    bar_db.upsert_bars("BTCUSDT", "30m", [row(last)])
    clock = SimpleNamespace(time=lambda: NOW, monotonic=Mock(return_value=100))
    monkeypatch.setattr(history, "time", clock)
    download = Mock(return_value=[row(last + 1800)])
    monkeypatch.setattr(history, "download", download)

    bars, stale = history._load_base_bars(BTC, "30m", 1)
    download.assert_called_once_with(BTC, "30m", last)
    assert bars[-1]["timestamp"] == (last + 1800) * 1000
    assert stale is False
    clock.monotonic.return_value = 144.99
    history._load_base_bars(BTC, "30m", 1)
    assert download.call_count == 1
    clock.monotonic.return_value = 145
    history._load_base_bars(BTC, "30m", 1)
    assert download.call_count == 2


def test_empty_watchlist_cache_respects_retry_throttle(bar_db, monkeypatch):
    clock = SimpleNamespace(time=lambda: NOW, monotonic=lambda: 100)
    monkeypatch.setattr(history, "time", clock)
    download = Mock(side_effect=RuntimeError("offline"))
    monkeypatch.setattr(history, "download", download)
    for _ in range(2):
        assert history._load_base_bars(BTC, "30m", 1) == ([], True)
    download.assert_called_once_with(BTC, "30m", None)


@pytest.mark.parametrize(("market", "source", "wait"), [
    ("crypto", "Binance", 45), ("crypto_perp", "Binance", 45),
    ("commodity", "Twelve Data", 300), ("fx", "EODHD", 14400), ("macro", "FRED", 3600),
])
def test_provider_refresh_intervals(market, source, wait):
    assert history._effective_refresh_seconds({"market": market, "source": source}, "1d") == wait


@pytest.mark.parametrize(("source", "wait"), list(history.QUOTA_REFRESH_SECONDS.items()))
def test_quota_throttle_survives_download_failure(bar_db, monkeypatch, source, wait):
    item = {"symbol": "QUOTA", "market": "macro", "source": source}
    clock = SimpleNamespace(monotonic=Mock(return_value=100))
    monkeypatch.setattr(history, "time", clock)
    download = Mock(side_effect=RuntimeError("offline"))
    monkeypatch.setattr(history, "download", download)
    assert history._load_base_bars(item, "1d", 1) == ([], True)
    clock.monotonic.return_value = 100 + wait - 1
    assert history._load_base_bars(item, "1d", 1) == ([], True)
    assert download.call_count == 1
    clock.monotonic.return_value = 100 + wait
    assert history._load_base_bars(item, "1d", 1) == ([], True)
    assert download.call_count == 2


@pytest.mark.parametrize(("market", "source", "stamp", "wait"), [
    ("cn", None, "2026-12-07T01:14:59", 1800),
    ("cn", None, "2026-12-07T01:15:00", 60),
    ("cn", None, "2026-12-07T03:35:59", 60),
    ("cn", None, "2026-12-07T03:36:00", 1800),
    ("cn", None, "2026-12-07T04:54:59", 1800),
    ("cn", None, "2026-12-07T04:55:00", 60),
    ("hk", "BaoStock", "2026-12-07T07:10:59", 60),
    ("cn", "BaoStock", "2026-12-07T07:11:00", 1800),
    ("cn", None, "2026-12-06T01:15:00", 1800),
    ("twse", None, "2026-12-07T00:54:59", 1800),
    ("twse", None, "2026-12-07T00:55:00", 120),
    ("tpex", None, "2026-12-07T05:35:59", 120),
    ("tpex", None, "2026-12-07T05:36:00", 1800),
    ("tpex", None, "2026-12-06T01:15:00", 1800),
])
def test_exchange_refresh_intervals(monkeypatch, market, source, stamp, wait):
    frozen = dt.datetime.fromisoformat(stamp).replace(tzinfo=dt.timezone.utc)
    monkeypatch.setattr(history, "dt", SimpleNamespace(
        datetime=SimpleNamespace(now=lambda tz: frozen.astimezone(tz)), time=dt.time,
    ))
    assert history._effective_refresh_seconds({"market": market, "source": source}, "30m") == wait


@pytest.mark.parametrize(("since", "count"), [(None, 2), (NOW, 1), (NOW * 1000, 1), (NOW * 1000 + 1, 0)])
def test_klines_incremental_metadata(bar_db, monkeypatch, since, count):
    bar_db.upsert_bars("BTCUSDT", "30m", [row(NOW - 1800), row(NOW)])
    monkeypatch.setattr(main, "resolve_instrument", lambda symbol: BTC)
    monkeypatch.setattr(main, "load_bars", lambda *_: (bar_db.get_bars("BTCUSDT", "30m", 50), False))
    monkeypatch.setattr(main, "time", SimpleNamespace(time=lambda: NOW + 0.125))
    client = TestClient(main.app, client=("127.0.0.1", 50000))
    params = {"symbol": "BTCUSDT", "interval": "30m"}
    if since is not None:
        params["since"] = since
    response = client.get("/api/klines", params=params)
    assert response.status_code == 200
    assert response.json() == {
        "symbol": "BTCUSDT", "interval": "30m", "count": count,
        "bars": bar_db.get_bars("BTCUSDT", "30m", 50)[2 - count:], "stale": False,
        "lastBarTs": NOW * 1000, "serverTime": NOW * 1000 + 125,
    }


def test_klines_empty_and_invalid_since(monkeypatch):
    monkeypatch.setattr(main, "resolve_instrument", lambda symbol: BTC)
    monkeypatch.setattr(main, "load_bars", lambda *_: ([], False))
    client = TestClient(main.app, client=("127.0.0.1", 50000))
    assert client.get("/api/klines?symbol=BTCUSDT&since=0").json()["lastBarTs"] is None
    assert client.get("/api/klines?symbol=BTCUSDT&since=-1").status_code == 422


@pytest.mark.parametrize(("interval", "scale"), [("5m", 5), ("15m", 15), ("30m", 30), ("60m", 60)])
def test_sina_intraday_jsonp_uses_baostock_timestamp(monkeypatch, interval, scale):
    response = Mock(text='var _=([{"day":"2026-12-07 10:30:00","open":"10","high":"12",'
                         '"low":"9","close":"11","volume":"500"}]);')
    get = Mock(return_value=response)
    monkeypatch.setattr(providers.requests, "get", get)
    ts = providers._cn_ts("2026-12-07", "20261207103000000", intraday=True)
    assert providers.fetch_cn_intraday("sh.600519", interval) == [(ts, 10, 12, 9, 11, 500, 0)]
    assert get.call_args.args[0].startswith("https://quotes.sina.cn/")
    assert get.call_args.kwargs["params"] == {"symbol": "sh600519", "scale": scale, "ma": "no", "datalen": 240}


@pytest.mark.parametrize("failure", [requests.ConnectionError("offline"), Mock(text="var _=([]);"), Mock(text="bad")])
def test_eastmoney_fallback_orders_bars_and_converts_lots(monkeypatch, failure):
    response = Mock()
    response.json.return_value = {"data": {"klines": [
        "2026-12-07 11:30,11,12,13,10,7,8000",
        "2026-12-07 10:30,10,11,12,9,5,6000",
    ]}}
    get = Mock(side_effect=[failure, response])
    monkeypatch.setattr(providers.requests, "get", get)
    ts = providers._cn_ts("2026-12-07", "20261207103000000", intraday=True)
    assert providers.fetch_cn_intraday("sz.000858", "60m") == [
        (ts, 10, 12, 9, 11, 500, 6000), (ts + 3600, 11, 13, 10, 12, 700, 8000),
    ]
    assert get.call_args.args[0] == "https://push2his.eastmoney.com/api/qt/stock/kline/get"
    assert get.call_args.kwargs["params"]["secid"] == "0.000858"


@pytest.mark.parametrize(("baseline", "live", "expected"), [
    ([row(1), row(2)], [row(2, 120), row(3)], [row(1), row(2, 120), row(3)]),
    ([row(1)], RuntimeError("live outage"), [row(1)]),
    (RuntimeError("BaoStock outage"), [row(3)], [row(3)]),
    ([], [row(3)], [row(3)]),
    (RuntimeError("BaoStock outage"), [], None),
    (RuntimeError("BaoStock outage"), RuntimeError("live outage"), None),
])
def test_baostock_intraday_merge_and_fallback(monkeypatch, baseline, live, expected):
    def fetch(result):
        return Mock(side_effect=[result])

    session = MagicMock()
    session.__enter__.return_value.fetch = fetch(baseline)
    monkeypatch.setattr(history, "BaostockSession", lambda: session)
    live_fetch = fetch(live)
    monkeypatch.setattr(history, "fetch_cn_intraday", live_fetch)
    if expected is None:
        with pytest.raises(RuntimeError, match="outage"):
            history._download_baostock("sh.600519", "30m", None)
    else:
        assert history._download_baostock("sh.600519", "30m", None) == expected
    live_fetch.assert_called_once_with("sh.600519", "30m")
