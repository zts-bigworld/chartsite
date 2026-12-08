"""Incremental downloader.

Usage:
    python -m app.fetch                # update every symbol on the watchlist
    python -m app.fetch BTCUSDT        # update one symbol (all its intervals)
    python -m app.fetch --full         # deep backfill (ignores the watermark)

Designed to be run from cron once a day: the A-share feed settles around 17:30
CST, crypto can be updated at any time.
"""
from __future__ import annotations

import datetime as dt
import sys
import time
from zoneinfo import ZoneInfo

from . import db
from .config import WATCHLIST, intervals_for
from .providers import BaostockSession, ProviderError, fetch_binance

CN_TZ = ZoneInfo("Asia/Shanghai")

# how many bars to pull on a cold start
DEPTH = {"30m": 1000, "60m": 1000, "4h": 1000, "1d": 1200, "1w": 800}


def update_symbol(item: dict, full: bool = False) -> tuple[int, list[str]]:
    symbol, market = item["symbol"], item["market"]
    total, errors = 0, []

    if market == "crypto":
        for interval in intervals_for(market):
            try:
                watermark = None if full else db.last_ts(symbol, interval)
                if watermark:
                    rows = fetch_binance(symbol, interval, limit=1000, start_ms=watermark * 1000)
                else:
                    rows = fetch_binance(symbol, interval, limit=min(1000, DEPTH.get(interval, 1000)))
                total += db.upsert_bars(symbol, interval, rows)
                print(f"  {symbol:10s} {interval:4s} +{len(rows):5d}")
            except Exception as exc:  # noqa: BLE001 - report and continue
                errors.append(f"{symbol} {interval}: {exc}")
        return total, errors

    today = dt.datetime.now(CN_TZ).date()
    with BaostockSession() as session:
        for interval in intervals_for(market):
            try:
                watermark = None if full else db.last_ts(symbol, interval)
                if watermark:
                    start = dt.datetime.fromtimestamp(watermark, CN_TZ).date() - dt.timedelta(days=3)
                else:
                    start = today - dt.timedelta(days=365 * 5) if interval.endswith("m") else dt.date(2000, 1, 1)
                rows = session.fetch(symbol, interval, start, today)
                total += db.upsert_bars(symbol, interval, rows)
                print(f"  {symbol:10s} {interval:4s} +{len(rows):5d}")
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{symbol} {interval}: {exc}")
    return total, errors


def main(argv: list[str]) -> int:
    full = "--full" in argv
    targets = [a for a in argv if not a.startswith("--")]
    items = [w for w in WATCHLIST if not targets or w["symbol"] in targets]
    if not items:
        print(f"no match for {targets}")
        return 1

    db.init_db()
    started = time.time()
    grand_total, all_errors = 0, []
    for item in items:
        print(f"[{item['symbol']}] {item['name']}")
        n, errs = update_symbol(item, full=full)
        grand_total += n
        all_errors.extend(errs)

    print(f"\n写入 {grand_total} 行，用时 {time.time() - started:.1f}s")
    if all_errors:
        print("失败项：")
        for e in all_errors:
            print("  -", e)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
