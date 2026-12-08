"""Weekly relative rotation, normalized around 100 (not the proprietary JdK model)."""
from __future__ import annotations

import math
import datetime as dt
import statistics
import threading
import time
from copy import deepcopy
from zoneinfo import ZoneInfo

from .history import load_bars
from .preset_groups import US_SECTOR_ETFS
from .universe import resolve_instrument

_COLORS = ("#3b82f6", "#f59e0b", "#10b981", "#ef4444", "#8b5cf6", "#ec4899",
           "#06b6d4", "#f97316", "#84cc16", "#6366f1", "#14b8a6")
GROUPS = {
    "us_sectors": ("美股行业", "US:SPY", [("US:" + ticker, name) for ticker, _, name in US_SECTOR_ETFS]),
    "global_indices": ("全球指数", "INDEX:SPX", list(zip(
        ["INDEX:" + v for v in ("NDX", "DJI", "RUT", "DAX", "FTSE", "N225", "HSI", "CSI300", "KOSPI")],
        ["纳斯达克100", "道琼斯", "罗素2000", "德国DAX", "英国富时100", "日经225", "恒生指数", "沪深300", "韩国综合"]))),
    "crypto_majors": ("主流加密资产", "BTCUSDT", [(s + "USDT", s) for s in
        ("ETH", "SOL", "BNB", "XRP", "ADA", "DOGE", "AVAX", "LINK")]),
    "cn_indices": ("中国指数", "INDEX:CSI300", [("sh.000001", "上证指数"), ("INDEX:CHINEXT", "创业板指"),
        ("INDEX:HSI", "恒生指数"), ("INDEX:HSTECH", "恒生科技")]),
}
_CACHE: dict[tuple[str, int], tuple[float, dict]] = {}
_LOCK = threading.Lock()


def _weekly_closes(symbol: str) -> dict[int, float]:
    item = resolve_instrument(symbol)
    if not item:
        raise ValueError(f"无法识别品种: {symbol}")
    bars, _ = load_bars(item, "1w", 120)
    # Weekly bars open on different dates across exchanges (BaoStock native
    # weekly bars are dated Friday). Align the exchange's trading week.
    tz_name = "Asia/Shanghai" if item.get("source") == "BaoStock" else {
        "cn": "Asia/Shanghai", "hk": "Asia/Hong_Kong", "twse": "Asia/Taipei",
        "tpex": "Asia/Taipei", "jp": "Asia/Tokyo", "us": "America/New_York",
    }.get(item.get("market"), "UTC")
    tz = dt.timezone.utc if tz_name == "UTC" else ZoneInfo(tz_name)
    out = {}
    for bar in sorted(bars, key=lambda b: b["timestamp"]):
        value = float(bar["close"])
        if math.isfinite(value) and value > 0:
            day = dt.datetime.fromtimestamp(bar["timestamp"] / 1000, tz).date()
            monday = day - dt.timedelta(days=day.weekday())
            bucket = int(dt.datetime.combine(monday, dt.time(), dt.timezone.utc).timestamp() * 1000)
            out[bucket] = value
    return out


def _zscore(values: list[float], window: int = 26) -> list[float | None]:
    out = []
    for i, value in enumerate(values):
        if i + 1 < window:
            out.append(None)
            continue
        sample = values[i + 1 - window:i + 1]
        std = statistics.pstdev(sample)
        out.append(100.0 + 10.0 * (value - statistics.fmean(sample)) / std if std > 1e-12 else 100.0)
    return out


def _rotation(asset: dict[int, float], bench: dict[int, float], weeks: int) -> list[dict]:
    stamps = sorted(asset.keys() & bench.keys())
    rs = [100.0 * asset[ts] / bench[ts] for ts in stamps]
    # Three-week SMA followed by a 26-week rolling population Z-score.
    smooth = [statistics.fmean(rs[i - 2:i + 1]) for i in range(2, len(rs))]
    stamps = stamps[2:]
    ratios = _zscore(smooth)
    valid = [(ts, ratio) for ts, ratio in zip(stamps, ratios) if ratio is not None]
    # Ratio differences remain well-defined even if normalized ratio crosses 0.
    changes = [valid[i][1] - valid[i - 1][1] for i in range(1, len(valid))]
    momenta = _zscore(changes)
    return [{"ts": ts, "rsRatio": ratio, "rsMomentum": momentum}
            for (ts, ratio), momentum in zip(valid[1:], momenta) if momentum is not None][-weeks:]


def compute_rrg(group: str = "us_sectors", weeks: int = 8) -> dict:
    if group not in GROUPS:
        raise ValueError(f"未知 RRG 分组: {group}")
    if isinstance(weeks, bool) or not isinstance(weeks, int):
        raise ValueError("weeks 必须是整数")
    weeks = max(4, min(16, weeks))
    key = (group, weeks)
    with _LOCK:
        cached = _CACHE.get(key)
        if cached and time.monotonic() - cached[0] < 300:
            return deepcopy(cached[1])
    name, benchmark, members = GROUPS[group]
    bench = _weekly_closes(benchmark)
    if not bench:
        raise ValueError(f"基准 {benchmark} 缺少周线数据")
    items, errors = [], []
    for i, (symbol, label) in enumerate(members):
        try:
            trail = _rotation(_weekly_closes(symbol), bench, weeks)
            if len(trail) < weeks:
                raise ValueError(f"周线重叠数据不足：需要至少 {53 + weeks} 周")
            current = trail[-1]
            above, rising = current["rsRatio"] >= 100, current["rsMomentum"] >= 100
            quadrant = ("leading" if rising else "weakening") if above else ("improving" if rising else "lagging")
            items.append({"symbol": symbol, "name": label, "color": _COLORS[i % len(_COLORS)],
                          "rsRatio": current["rsRatio"], "rsMomentum": current["rsMomentum"],
                          "quadrant": quadrant, "trail": trail})
        except Exception as exc:
            errors.append({"symbol": symbol, "error": str(exc)})
    result = {"group": group, "name": name, "benchmark": benchmark, "weeks": weeks,
              "items": items, "errors": errors, "updatedAt": int(time.time() * 1000)}
    with _LOCK:
        _CACHE[key] = (time.monotonic(), deepcopy(result))
    return result
