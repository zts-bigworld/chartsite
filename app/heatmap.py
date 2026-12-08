"""Sector heatmaps built from complete equity snapshots and preset membership."""
from __future__ import annotations

import math
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

import requests

from . import fundamentals, preset_groups, quotes, screener

UNIVERSES = {"us_spx", "us_ndx100", "us_11_etf", "cn_hs300", "cn_sectors"}
_CACHE = {}
_LOCKS = {key: threading.Lock() for key in UNIVERSES}
_CACHE_TTL = 120


def _number(value):
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def _sector(row):
    raw = row.get("sectorCn") or row.get("sector") or ""
    translated = screener.SECTOR_LABELS.get(raw, raw)
    return translated if any("\u4e00" <= c <= "\u9fff" for c in translated) else "未分类"


def _item(row):
    cap = _number(row.get("marketCap"))
    return dict(symbol=row["symbol"], code=row.get("code") or row["symbol"].split(":")[-1],
                name=row.get("name") or row["symbol"], sector=_sector(row),
                marketCap=cap if cap is not None and cap > 0 else None,
                change=_number(row.get("change")), close=_number(row.get("close")),
                pe=_number(row.get("pe")), roe=_number(row.get("roe")))


def _members(group_id):
    group = preset_groups.get_preset_group(group_id)
    if not group or not group.get("items"):
        raise screener.ScreenerUnavailable("热力图成分数据暂不可用")
    return group["items"]


def _fetch_etf_size(ticker):
    """Read published USD AUM from State Street's fund NAV table."""
    url = f"https://www.ssga.com/mainfund/{ticker}"
    try:
        response = requests.get(url, headers=fundamentals._SA_HEADERS, timeout=(3, 8))
        response.raise_for_status()
        parser = fundamentals._SATableParser()
        parser.feed(response.text)
        for row in parser._rows:
            if len(row) < 2 or "Assets Under Management" not in row[0]:
                continue
            match = re.fullmatch(r"\s*\$?\s*([\d,]+(?:\.\d+)?)\s*([MBT]?)\s*", row[-1])
            if match:
                value = float(match[1].replace(",", "")) * {"": 1, "M": 1e6, "B": 1e9, "T": 1e12}[match[2]]
                if math.isfinite(value) and value > 0:
                    return {"value": value, "source": url}
    except (requests.RequestException, ValueError):
        pass
    return None


def _etfs():
    members = _members("us_sector_etf_11")
    try:
        snapshot = screener._snapshot("us", False)
    except screener.ScreenerUnavailable:
        snapshot = {"items": [], "updatedAt": 0}
    index = {r["symbol"]: r for r in snapshot["items"]}
    batch = quotes.get_quotes([r["symbol"] for r in members])
    result = []
    for member in members:
        row = {**member, **index.get(member["symbol"], {}), "sectorCn": member.get("sectorCn")}
        quote = batch.get(member["symbol"]) or {}
        if _number(quote.get("price")) is not None:
            row["close"] = quote["price"]
        if _number(quote.get("changePct")) is not None:
            row["change"] = quote["changePct"]
        item = _item(row)
        # AUM/total assets may be present in persisted metadata; never invent a size.
        item["sizeMetric"] = "marketCap" if item["marketCap"] is not None else "unavailable"
        if item["marketCap"] is None:
            for field in ("aum", "totalAssets"):
                size = _number(row.get(field))
                if size is not None and size > 0:
                    item["marketCap"], item["sizeMetric"] = size, "aum"
                    break
        item["sizeMissing"] = item["marketCap"] is None
        item["sizeSource"] = ("snapshot" if index.get(member["symbol"], {}).get("marketCap") else "preset") if not item["sizeMissing"] else None
        result.append(item)
    missing = [item for item in result if item["sizeMissing"]]
    if missing:
        with ThreadPoolExecutor(max_workers=4, thread_name_prefix="heatmap-aum") as pool:
            sizes = pool.map(_fetch_etf_size, [item["symbol"].split(":")[-1] for item in missing])
            for item, size in zip(missing, sizes):
                if size is not None:
                    item.update(marketCap=size["value"], sizeMetric="aum", sizeMissing=False,
                                sizeSource=size["source"])
    timestamps = [q.get("updatedAt") or 0 for q in batch.values()]
    return result, max(timestamps + [snapshot.get("updatedAt") or 0])


def _build(universe):
    if universe == "us_11_etf":
        items, updated = _etfs()
    else:
        market = "cn" if universe.startswith("cn_") else "us"
        snapshot = screener._snapshot(market, False)
        rows, updated = snapshot["items"], snapshot["updatedAt"]
        if universe == "cn_sectors":
            groups = {}
            for row in rows:
                groups.setdefault(_sector(row), []).append(row)
            for group in groups.values():
                group.sort(key=lambda r: (_number(r.get("turnover")) or 0,
                                          _number(r.get("marketCap")) or 0), reverse=True)
            # Round-robin retains sector breadth even if more than 20 sectors exist.
            rows = [group[i] for i in range(8) for _, group in sorted(groups.items()) if len(group) > i][:160]
        else:
            group_id = {"us_spx": "us_spx500", "us_ndx100": "us_ndx100", "cn_hs300": "cn_hs300"}[universe]
            members = _members(group_id)
            index = {r["symbol"]: r for r in rows}
            if universe == "us_spx":
                rows = [index[m["symbol"]] for m in members if m["symbol"] in index]
                rows.sort(key=lambda r: _number(r.get("marketCap")) or 0, reverse=True)
                rows = rows[:160]
            else:
                # Missing quotes keep their membership, with explicitly null metrics.
                rows = [{**member, **index.get(member["symbol"], {})} for member in members]
        items = [_item(row) for row in rows]
    sectors = {}
    for item in items:
        sectors.setdefault(item["sector"], []).append(item)
    result = []
    for name, group in sectors.items():
        group.sort(key=lambda r: r["marketCap"] or 0, reverse=True)
        known = [r for r in group if r["marketCap"] is not None]
        changes = [r for r in group if r["change"] is not None]
        weighted = [r for r in changes if r["marketCap"] is not None]
        weight = sum(r["marketCap"] for r in weighted)
        average = (sum(r["change"] * r["marketCap"] for r in weighted) / weight if weight
                   else sum(r["change"] for r in changes) / len(changes) if changes else None)
        result.append(dict(name=name, totalMarketCap=sum(r["marketCap"] for r in known) if known else None,
                           avgChange=average, sizeComplete=len(known) == len(group), items=group))
    result.sort(key=lambda s: s["totalMarketCap"] or 0, reverse=True)
    return dict(universe=universe, updatedAt=updated, sectors=result)


def get_heatmap(universe: str = "us_spx") -> dict:
    if universe not in UNIVERSES:
        raise ValueError("不支持的热力图股票池")
    with _LOCKS[universe]:
        stamp, cached = _CACHE.get(universe, (float("-inf"), None))
        if cached is None or time.monotonic() - stamp >= _CACHE_TTL:
            cached = _build(universe)
            _CACHE[universe] = (time.monotonic(), cached)
        return deepcopy(cached)
