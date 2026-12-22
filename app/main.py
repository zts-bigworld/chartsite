"""FastAPI app: read-only chart API + static single page.

Binds to loopback only; access is expected through the existing SSH tunnel
(local 8080 -> VPS 127.0.0.1:8080).
"""
from __future__ import annotations

import asyncio
from contextlib import suppress
import json
import logging
import os
import time
import uuid
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Body, WebSocket, WebSocketDisconnect
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import alerts, db, news, preset_groups
from . import formulas, fundamentals, screener
from . import backtest, heatmap, macro, portfolio, radar, realtime, rrg
from . import research_proxy
from .config import WATCHLIST, display_name, intervals_for
from .history import load_bars
from .intervals import parse_interval, resolve_plan
from .universe import CURATED, FIXED, SEEDS, instruments, resolve_instrument, search_instruments
from .quotes import get_quotes
from .security import (
    RateLimitMiddleware,
    access_gate_from_env,
    describe_security,
    webhook_error,
)

_DEFAULT_STATIC = Path("/opt/chartsite/static")
_LOCAL_STATIC = Path(__file__).resolve().parent.parent / "static"
STATIC_DIR = os.environ.get("CHARTSITE_STATIC") or (str(_DEFAULT_STATIC) if _DEFAULT_STATIC.is_dir() else str(_LOCAL_STATIC))
log = logging.getLogger("chartsite")

app = FastAPI(title="chartsite", docs_url=None, redoc_url=None, openapi_url=None)
# The tunnel is ~0.1 MB/s; gzip cuts the 200KB chart bundle to ~50KB.
app.add_middleware(GZipMiddleware, minimum_size=1024)
# AccessGate is added first so the rate limiter wraps it (cheapest rejection
# still costs one counter tick, which keeps token spraying out of the JWKS path).
_gate = access_gate_from_env()
if _gate is not None:
    app.add_middleware(_gate)
app.add_middleware(RateLimitMiddleware)


@app.on_event("startup")
async def _startup() -> None:
    db.init_db()
    alerts.start_alert_worker()
    news.start_news_worker()
    screener.start_screener_worker()
    radar.start_radar_worker()
    realtime.start_prewarm_worker()
    task = getattr(app.state, "realtime_task", None)
    if task is None or task.done():
        app.state.realtime_task = asyncio.create_task(realtime.start_realtime_loops())
    research_proxy.init_research_proxy()
    log.info("chartsite security: %s", describe_security())


@app.on_event("shutdown")
async def _shutdown() -> None:
    try:
        task = getattr(app.state, "realtime_task", None)
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
            app.state.realtime_task = None
    finally:
        await research_proxy.close_research_proxy()


@app.get("/healthz")
def healthz() -> dict:
    return {"ok": True}


@app.get("/api/symbols")
def symbols() -> list[dict]:
    out = []
    for item in WATCHLIST:
        out.append(
            {
                "symbol": item["symbol"],
                "name": item["name"],
                "market": item["market"],
                "label": display_name(item),
                "intervals": intervals_for(item["market"]),
            }
        )
    return out


def _watchlist_symbol_set() -> set[str]:
    wl = db.load_watchlists() or {}
    out: set[str] = set()
    for lst in wl.get("lists") or []:
        for sec in lst.get("sections") or []:
            for entry in sec.get("items") or []:
                sym = entry.get("symbol")
                if isinstance(sym, str) and sym:
                    out.add(sym)
    return out


@app.get("/api/catalog")
def catalog() -> JSONResponse:
    return JSONResponse(
        {"watchlist": list(FIXED), "items": list(instruments().values())},
        headers={"Cache-Control": "public, max-age=300"},
    )


@app.get("/api/preset-groups")
def preset_group_summaries() -> JSONResponse:
    return JSONResponse(
        preset_groups.list_preset_group_summaries(),
        headers={"Cache-Control": "no-store"},
    )


class PresetCategoryRenameIn(BaseModel):
    label: str


class PresetGroupUpdateIn(BaseModel):
    name: str | None = None
    short_name: str | None = Field(None, alias="shortName")
    category_id: str | None = Field(None, alias="categoryId")
    new_category_label: str | None = Field(None, alias="newCategoryLabel")
    benchmark_symbol: str | None = Field(None, alias="benchmarkSymbol")
    items: list[dict | str] | None = None


class PresetGroupCreateIn(PresetGroupUpdateIn):
    name: str
    short_name: str = Field("", alias="shortName")
    category_id: str = Field("", alias="categoryId")
    new_category_label: str = Field("", alias="newCategoryLabel")
    benchmark_symbol: str = Field("", alias="benchmarkSymbol")
    auto_fill_constituents: bool = Field(True, alias="autoFillConstituents")
    limit: int = Field(25, ge=1, le=100)


class PresetGroupResetIn(BaseModel):
    group_id: str | None = Field(None, alias="groupId")
    keep_custom: bool = Field(True, alias="keepCustom")


class PresetGroupAddItemsIn(BaseModel):
    symbols: list[dict | str]
    auto_fill_etf: bool = Field(False, alias="autoFillEtf")
    mode: str = "add_both"
    limit: int = Field(25, ge=1, le=100)


class PresetGroupRemoveItemIn(BaseModel):
    symbol: str


def _preset_group_action(action, *args, **kwargs) -> dict:
    try:
        return action(*args, **kwargs)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="分组不存在") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/preset-groups/resolve-constituents")
def preset_group_resolve(symbol: str = Query(...), limit: int = Query(25, ge=1, le=100)) -> dict:
    return _preset_group_action(preset_groups.resolve_etf_constituents, symbol, limit)


@app.post("/api/preset-groups/reset")
def preset_group_reset(payload: PresetGroupResetIn | None = None) -> dict:
    return preset_groups.reset_preset_groups(**(payload or PresetGroupResetIn()).model_dump())


@app.post("/api/preset-groups")
def preset_group_create(payload: PresetGroupCreateIn) -> dict:
    return _preset_group_action(preset_groups.create_preset_group, **payload.model_dump())


@app.put("/api/preset-groups/categories/{category_id}")
def preset_category_rename(category_id: str, payload: PresetCategoryRenameIn) -> dict:
    return _preset_group_action(preset_groups.rename_preset_category, category_id, payload.label)


@app.get("/api/preset-groups/{group_id}")
def preset_group_detail(group_id: str) -> JSONResponse:
    group = preset_groups.get_preset_group(group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="分组不存在")
    return JSONResponse(group, headers={"Cache-Control": "no-store"})


@app.put("/api/preset-groups/{group_id}")
def preset_group_update(group_id: str, payload: PresetGroupUpdateIn) -> dict:
    return _preset_group_action(preset_groups.update_preset_group, group_id, **payload.model_dump())


@app.post("/api/preset-groups/{group_id}/items")
def preset_group_add_items(group_id: str, payload: PresetGroupAddItemsIn) -> dict:
    return _preset_group_action(preset_groups.add_items_to_preset_group, group_id, **payload.model_dump())


@app.post("/api/preset-groups/{group_id}/items/remove")
def preset_group_remove_item(group_id: str, payload: PresetGroupRemoveItemIn) -> dict:
    return _preset_group_action(preset_groups.remove_item_from_preset_group, group_id, payload.symbol)


@app.delete("/api/preset-groups/{group_id}")
def preset_group_delete(group_id: str) -> dict:
    return _preset_group_action(preset_groups.delete_preset_group, group_id)


@app.get("/api/screener")
def screener_api(
    market: str = Query("cn"),
    preset: str = Query("turnover"),
    sector: str = Query(""),
    q: str = Query(""),
    rsi_min: float | None = Query(None),
    rsi_max: float | None = Query(None),
    rvol_min: float | None = Query(None),
    chg_min: float | None = Query(None),
    chg_max: float | None = Query(None),
    min_mcap: float | None = Query(None),
    min_turnover: float | None = Query(None),
    ma_trend: str = Query(""),
    macd_filter: str = Query(""),
    breakout20: bool = Query(False),
    sort_by: str = Query(""),
    sort_dir: str = Query("desc"),
    limit: int = Query(150),
    force_refresh: bool = Query(False),
    pe_min: float | None = Query(None),
    pe_max: float | None = Query(None),
    pb_max: float | None = Query(None),
    roe_min: float | None = Query(None),
    rev_growth_min: float | None = Query(None),
    eps_growth_min: float | None = Query(None),
    net_margin_min: float | None = Query(None),
    div_yield_min: float | None = Query(None),
) -> dict:
    if market not in {"cn", "us"}:
        raise HTTPException(status_code=400, detail="market 必须为 cn 或 us")
    try:
        return screener.query_screener(
            market=market, preset=preset, sector=sector, q=q,
            rsi_min=rsi_min, rsi_max=rsi_max, rvol_min=rvol_min,
            chg_min=chg_min, chg_max=chg_max, min_mcap=min_mcap, min_turnover=min_turnover,
            ma_trend=ma_trend, macd_filter=macd_filter, breakout20=breakout20,
            sort_by=sort_by, sort_dir=sort_dir, limit=max(1, min(300, limit)),
            force_refresh=force_refresh,
            pe_min=pe_min, pe_max=pe_max, pb_max=pb_max, roe_min=roe_min,
            rev_growth_min=rev_growth_min, eps_growth_min=eps_growth_min,
            net_margin_min=net_margin_min, div_yield_min=div_yield_min,
        )
    except screener.ScreenerUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/symbol-profile")
def symbol_profile_api(symbol: str = Query(...)) -> dict:
    try:
        return fundamentals.get_symbol_profile(symbol)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/symbol-overview")
def symbol_overview_api(symbol: str = Query(...)) -> dict:
    result = fundamentals.get_symbol_overview(symbol)
    if not result["ok"]:
        raise HTTPException(status_code=404, detail="Unknown symbol")
    return result


@app.get("/api/bootstrap")
def bootstrap(symbols: str = Query("")) -> dict:
    all_inst = instruments()
    custom_map = db.load_custom_symbols()
    counts: dict[str, int] = {}
    for item in all_inst.values():
        if item.get("chart") == "line":
            continue
        m = item.get("market", "")
        counts[m] = counts.get(m, 0) + 1
    for sym, item in custom_map.items():
        if sym not in all_inst:
            m = item.get("market", "")
            counts[m] = counts.get(m, 0) + 1

    seed_items: dict[str, dict] = {}
    for group in (FIXED.values(), CURATED, SEEDS, custom_map.values()):
        for item in group:
            seed_items[item["symbol"]] = item
    # Include core FX majors, yields & FRED macro series for instant usability
    for sym, item in all_inst.items():
        if item.get("market") in {"yield", "macro"} or sym in {"FX:EUR/USD", "FX:USD/JPY", "FX:GBP/USD", "FX:USD/CNY", "FX:USD/CNH", "FX:USD/CHF", "FX:AUD/JPY"}:
            seed_items[sym] = item
    for sym in _watchlist_symbol_set():
        item = resolve_instrument(sym)
        if item is not None:
            seed_items[item["symbol"]] = item
    if symbols:
        for raw_sym in [s.strip() for s in symbols.split(",") if s.strip()][:100]:
            item = resolve_instrument(raw_sym)
            if item is not None:
                seed_items[item["symbol"]] = item

    total = len(all_inst) + sum(1 for k in custom_map if k not in all_inst)
    return {
        "total": total,
        "counts": counts,
        "watchlist": list(FIXED),
        "items": list(seed_items.values()),
    }


@app.get("/api/formula/preview")
def formula_preview_api(expr: str = Query(...)) -> dict:
    try:
        return {"ok": True, "item": formulas.parse_formula(expr)}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


@app.get("/api/search")
def search_api(
    q: str = Query(""),
    market: str = Query(""),
    limit: int = Query(80, ge=1, le=150),
    remote: bool = Query(True),
) -> dict:
    watched = _watchlist_symbol_set() | set(FIXED)
    return search_instruments(
        q=q,
        market=market,
        watchlist_symbols=watched,
        limit=limit,
        include_remote=remote,
    )


class CustomSymbolIn(BaseModel):
    symbol: str
    name: str
    code: str | None = None


@app.post("/api/custom-symbols")
def post_custom_symbol(payload: CustomSymbolIn) -> dict:
    base = resolve_instrument(payload.symbol)
    if base is None:
        raise HTTPException(status_code=400, detail="不支持的品种代码格式")
    label = (payload.name or base["name"]).strip()[:120]
    item = dict(base, name=label, label=label, remote=False)
    if payload.code and base.get("symbol", "").startswith("YF:"):
        item["code"] = payload.code.strip()[:24]
    db.upsert_custom_symbol(item)
    return item


def validate_watchlists(payload):
    def require(condition):
        if not condition:
            raise HTTPException(status_code=400, detail="观察清单结构或大小无效")
    def text(value, limit=100):
        return isinstance(value, str) and bool(value.strip()) and len(value) <= limit
    require(isinstance(payload, dict) and set(payload) == {"activeListId", "lists"})
    require(len(json.dumps(payload, ensure_ascii=False).encode("utf-8")) <= 262144)
    lists = payload["lists"]
    require(isinstance(lists, list) and 1 <= len(lists) <= 20)
    ids, section_ids = set(), set()
    total = 0
    for watchlist in lists:
        require(isinstance(watchlist, dict) and set(watchlist) == {"id", "name", "sections"})
        require(text(watchlist["id"]) and watchlist["id"] not in ids and text(watchlist["name"]))
        ids.add(watchlist["id"])
        sections = watchlist["sections"]
        require(isinstance(sections, list) and len(sections) <= 50)
        for section in sections:
            require(isinstance(section, dict) and {"id", "name", "items"} <= set(section)
                    and set(section) <= {"id", "name", "items", "collapsed"})
            require(text(section["id"]) and section["id"] not in section_ids and text(section["name"]))
            section_ids.add(section["id"])
            require("collapsed" not in section or isinstance(section["collapsed"], bool))
            items = section["items"]
            require(isinstance(items, list) and len(items) <= 500)
            total += len(items)
            require(total <= 2000)
            for item in items:
                require(isinstance(item, dict) and {"symbol"} <= set(item) <= {"symbol", "flag"})
                require(text(item["symbol"], 100))
                require("flag" not in item or item["flag"] in ("red", "orange", "green", "blue", "purple"))
    require(text(payload["activeListId"]) and payload["activeListId"] in ids)
    return payload


@app.get("/api/watchlists")
def get_watchlists() -> dict:
    return db.load_watchlists()


@app.put("/api/watchlists")
def put_watchlists(payload: dict = Body(...)) -> dict:
    payload = validate_watchlists(payload)
    db.save_watchlists(payload)
    return payload


@app.post("/api/quotes")
def quotes(payload: dict = Body(...)) -> dict:
    symbols = payload.get("symbols")
    if (not isinstance(symbols, list) or len(symbols) > 60
            or any(not isinstance(s, str) or len(s) > 100 for s in symbols)):
        raise HTTPException(status_code=400, detail="symbols 必须为最多 60 个代码的数组")
    return {"quotes": get_quotes(symbols), "ts": int(time.time() * 1000)}


@app.get("/api/klines")
def klines(
    symbol: str = Query(...),
    interval: str = Query("1d"),
    limit: int = Query(800, ge=50, le=10000),
    since: int | None = Query(None, ge=0),
) -> dict:
    item = resolve_instrument(symbol)
    if item is None:
        raise HTTPException(status_code=404, detail=f"unknown symbol: {symbol}")
    is_formula = item.get("market") == "formula"
    try:
        if is_formula:
            canonical = parse_interval(interval)[2]
        else:
            canonical = resolve_plan(item, interval)["canonical"]
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    try:
        bars, stale = load_bars(item, canonical, limit)
    except ValueError as exc:
        if not is_formula:
            raise
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if stale and not bars:
        raise HTTPException(status_code=503, detail="行情源暂不可用，稍后重试")
    last_bar_ts = bars[-1]["timestamp"] if bars else None
    if since is not None:
        since_ms = since * 1000 if since < 10_000_000_000 else since
        bars = [bar for bar in bars if bar["timestamp"] >= since_ms]
    return {"symbol": symbol, "interval": canonical, "count": len(bars), "bars": bars, "stale": stale,
            "lastBarTs": last_bar_ts, "serverTime": int(time.time() * 1000)}


class DrawingPrefsIn(BaseModel):
    toolDefaults: dict[str, dict] = Field(default_factory=dict)
    templates: dict[str, dict] = Field(default_factory=dict)
    mtfSync: bool = True
    updatedAt: int = 0


@app.get("/api/drawing-prefs")
def get_drawing_prefs() -> JSONResponse:
    return JSONResponse(db.load_drawing_prefs(), headers={"Cache-Control": "no-store"})


@app.put("/api/drawing-prefs")
def put_drawing_prefs(payload: DrawingPrefsIn) -> dict:
    try:
        return db.save_drawing_prefs(payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class DrawingsIn(BaseModel):
    symbol: str
    interval: str
    overlays: list[dict]
    sync: bool = False


@app.get("/api/drawings")
def get_drawings(symbol: str = Query(...), interval: str = Query(...), sync: bool = Query(False)) -> dict:
    if sync or interval == db.SYNC_DRAWINGS_INTERVAL:
        return {"symbol": symbol, "interval": interval, "sync": True,
                "overlays": db.load_drawings_synced(symbol)}
    raw = db.load_drawings(symbol, interval)
    return {"symbol": symbol, "interval": interval, "sync": False, "overlays": json.loads(raw) if raw else []}


@app.post("/api/drawings")
def post_drawings(payload: DrawingsIn) -> dict:
    sync = payload.sync or payload.interval == db.SYNC_DRAWINGS_INTERVAL
    if sync:
        db.save_drawings_synced(payload.symbol, payload.overlays)
    else:
        db.save_drawings(payload.symbol, payload.interval, json.dumps(payload.overlays, ensure_ascii=False))
    return {"ok": True, "sync": sync, "count": len(payload.overlays)}


class AlertCreateIn(BaseModel):
    symbol: str
    interval: str
    condition_type: str
    target_value: float | None = None
    note: str = ""
    webhook_url: str = ""


class AlertPatchIn(BaseModel):
    enabled: bool | None = None
    target_value: float | None = None
    note: str | None = None
    webhook_url: str | None = None


def _validate_webhook(url: str) -> str:
    clean = (url or "").strip()
    reason = webhook_error(clean)
    if reason:
        raise HTTPException(status_code=400, detail=reason)
    return clean


@app.get("/api/alerts")
def get_alerts_api() -> dict:
    return {"alerts": db.list_alerts()}


@app.post("/api/alerts")
def create_alert_api(payload: AlertCreateIn) -> dict:
    item = resolve_instrument(payload.symbol)
    if item is None:
        raise HTTPException(status_code=404, detail=f"未知品种: {payload.symbol}")
    try:
        plan = resolve_plan(item, payload.interval)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if payload.condition_type not in alerts.VALID_CONDITIONS:
        raise HTTPException(status_code=400, detail="无效的警报条件类型")
    target = payload.target_value
    if payload.condition_type in ("price_above", "price_below"):
        if target is None:
            raise HTTPException(status_code=400, detail="价格警报必须提供目标价格")
    else:
        target = None
    note = (payload.note or "").strip()[:200]
    webhook = _validate_webhook(payload.webhook_url)
    row = db.create_alert(
        {
            "id": "alt_" + uuid.uuid4().hex[:12],
            "symbol": payload.symbol,
            "interval": plan["canonical"],
            "condition_type": payload.condition_type,
            "target_value": target,
            "enabled": True,
            "note": note,
            "webhook_url": webhook,
            "created_at": int(time.time() * 1000),
        }
    )
    return row


@app.patch("/api/alerts/{alert_id}")
def patch_alert_api(alert_id: str, payload: AlertPatchIn) -> dict:
    existing = db.get_alert(alert_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="警报不存在")
    fields: dict = {}
    if payload.target_value is not None:
        fields["target_value"] = payload.target_value
    if payload.note is not None:
        fields["note"] = payload.note.strip()[:200]
    if payload.webhook_url is not None:
        fields["webhook_url"] = _validate_webhook(payload.webhook_url)
    if payload.enabled is not None:
        fields["enabled"] = bool(payload.enabled)
        if payload.enabled:
            fields["triggered_at"] = None
            fields["trigger_price"] = None
    updated = db.update_alert(alert_id, fields)
    if updated is None:
        raise HTTPException(status_code=404, detail="警报不存在")
    return updated


@app.delete("/api/alerts/{alert_id}")
def delete_alert_api(alert_id: str) -> dict:
    if not db.delete_alert(alert_id):
        raise HTTPException(status_code=404, detail="警报不存在")
    return {"ok": True}


@app.get("/api/alerts/logs")
def get_alert_logs_api(limit: int = Query(100, ge=1, le=500)) -> dict:
    return {
        "logs": db.list_alert_logs(limit),
        "unread": db.unread_alert_logs_count(),
    }


@app.post("/api/alerts/logs/read")
def mark_alert_logs_read_api() -> dict:
    db.mark_alert_logs_read()
    return {"ok": True}


@app.get("/api/news/stream")
async def news_stream_api() -> StreamingResponse:
    return StreamingResponse(
        news.sse_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@app.get("/api/news")
def news_api(
    view: str = Query("all"),
    category: str = Query("all"),
    symbol: str = Query(""),
    region: str = Query(""),
    source: str = Query("all"),
    limit: int = Query(50, ge=1, le=100),
) -> dict:
    return news.get_news(view=view, category=category,
                         symbol=symbol, region=region,
                         source=source, limit=limit)


class TranslateIn(BaseModel):
    texts: list[str]
    target: str = "zh"


@app.post("/api/news/translate")
def news_translate_api(payload: TranslateIn) -> dict:
    if payload.target not in ("zh", "en") or not 1 <= len(payload.texts) <= 20:
        raise HTTPException(status_code=422, detail="Expected 1–20 texts and a target of zh or en")
    result = news.translate_texts([text[:4000] for text in payload.texts], payload.target)
    if not result["ok"]:
        raise HTTPException(status_code=503, detail=result["error"])
    return result


@app.get("/api/calendar")
def calendar_api(
    countries: str = Query("US,CN,EU,JP,GB"),
    important: bool = Query(False),
) -> dict:
    return news.get_calendar(countries=countries, important_only=important)


@app.get("/api/earnings")
def earnings_api(
    limit: int = Query(30, ge=1, le=100),
) -> dict:
    return news.get_earnings(limit=limit)


@app.get("/favicon.ico")
def favicon() -> Response:
    return Response(status_code=204)


def _require_instrument(symbol: str) -> dict:
    if not isinstance(symbol, str) or not symbol.strip() or len(symbol) > 100:
        raise HTTPException(status_code=400, detail="symbol 必须为有效的品种代码")
    item = resolve_instrument(symbol.strip())
    if item is None:
        raise HTTPException(status_code=404, detail=f"未知品种: {symbol}")
    return item


class BacktestIn(BaseModel):
    symbol: str
    interval: str = "1d"
    strategy: str = "dif_cci_resonance"
    params: dict = Field(default_factory=dict)
    start_date: str = ""
    end_date: str = ""
    initial_capital: float = 100000.0
    fee_bps: float = 5.0
    side_mode: str = "long_short"
    stop_loss_pct: float = 0.0
    take_profit_pct: float = 0.0


@app.get("/api/mtf-signal")
def mtf_signal_api(symbol: str = Query(...)) -> dict:
    item = _require_instrument(symbol)
    try:
        return backtest.compute_mtf_signals(item["symbol"])
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/backtest")
def backtest_api(payload: BacktestIn) -> dict:
    item = _require_instrument(payload.symbol)
    fields = payload.model_dump()
    fields["symbol"] = item["symbol"]
    try:
        return backtest.run_backtest(**fields)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class RadarScanIn(BaseModel):
    universe: str = "us_sector_etf"
    intervals: list[str] = Field(default_factory=lambda: ["1d"])
    conditions: list[str] = Field(default_factory=lambda: list(radar.CONDITIONS))


def _validate_radar_scan(universe: str, intervals: list, conditions: list) -> list[str]:
    if universe not in ("watchlist", "us_sector_etf", "spx_top", "hs300_top", "crypto_top"):
        raise HTTPException(status_code=400, detail="无效的雷达市场池")
    if (not isinstance(intervals, list) or not 1 <= len(intervals) <= 8
            or any(not isinstance(v, str) for v in intervals)):
        raise HTTPException(status_code=400, detail="intervals 必须为 1–8 个周期的数组")
    if (not isinstance(conditions, list) or not conditions or len(conditions) > len(radar.CONDITIONS)
            or any(v not in radar.CONDITIONS for v in conditions)):
        raise HTTPException(status_code=400, detail="无效的雷达条件")
    try:
        return list(dict.fromkeys(parse_interval(v)[2] for v in intervals))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/radar/rules")
def radar_rules_api() -> list[dict]:
    return db.list_radar_rules()


@app.post("/api/radar/rules")
def create_radar_rule_api(payload: dict = Body(...)) -> dict:
    fields = dict(payload)
    if "webhook_url" in fields:
        if not isinstance(fields["webhook_url"], str):
            raise HTTPException(status_code=400, detail="webhook_url 必须为字符串")
        fields["webhook_url"] = _validate_webhook(fields["webhook_url"])
    if fields.get("channel_type", "webhook") not in radar.CHANNELS:
        raise HTTPException(status_code=400, detail="无效的通知渠道")
    fields["intervals"] = _validate_radar_scan(
        fields.get("universe", ""), fields.get("intervals"), fields.get("conditions"))
    try:
        return db.create_radar_rule(fields)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/radar/rules/{rule_id}")
def delete_radar_rule_api(rule_id: str) -> dict:
    if not db.delete_radar_rule(rule_id):
        raise HTTPException(status_code=404, detail="雷达规则不存在")
    return {"ok": True}


@app.post("/api/radar/scan")
def radar_scan_api(payload: RadarScanIn) -> dict:
    intervals = _validate_radar_scan(payload.universe, payload.intervals, payload.conditions)
    try:
        return radar.scan_radar(payload.universe, intervals, payload.conditions)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/radar/hits")
def radar_hits_api(limit: int = Query(100, ge=1, le=300)) -> list[dict]:
    return db.list_radar_hits(limit=limit)


class RadarWebhookIn(BaseModel):
    webhook_url: str
    channel_type: str = "webhook"


@app.post("/api/radar/test-webhook")
def radar_test_webhook_api(payload: RadarWebhookIn) -> dict:
    url = _validate_webhook(payload.webhook_url)
    if not url:
        raise HTTPException(status_code=400, detail="请提供 Webhook 链接")
    if payload.channel_type not in radar.CHANNELS:
        raise HTTPException(status_code=400, detail="无效的通知渠道")
    return radar.test_webhook(url, payload.channel_type)


@app.get("/api/rrg")
def rrg_api(group: str = Query("us_sectors"), weeks: int = Query(8, ge=4, le=16)) -> dict:
    try:
        return rrg.compute_rrg(group=group, weeks=weeks)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/macro/dashboard")
def macro_dashboard_api() -> dict:
    return macro.get_macro_dashboard()


@app.get("/api/heatmap")
def heatmap_api(universe: str = Query("us_spx")) -> dict:
    try:
        return heatmap.get_heatmap(universe=universe)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except screener.ScreenerUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


def _journal_fields(payload: dict, *, partial: bool = False) -> dict:
    fields = dict(payload)
    if not partial or "symbol" in fields:
        item = _require_instrument(fields.get("symbol", ""))
        fields["symbol"] = item["symbol"]
    if not partial or "interval" in fields:
        try:
            fields["interval"] = parse_interval(fields.get("interval", "1d"))[2]
        except (ValueError, TypeError, AttributeError) as exc:
            raise HTTPException(status_code=400, detail="无效的日志周期") from exc
    return fields


@app.get("/api/journal")
def journal_api(symbol: str = Query(""), outcome: str = Query(""), q: str = Query(""),
                limit: int = Query(200, ge=1, le=1000)) -> list[dict]:
    return db.list_journal_entries(symbol=symbol, outcome=outcome, q=q, limit=limit)


@app.post("/api/journal")
def create_journal_api(payload: dict = Body(...)) -> dict:
    fields = _journal_fields(payload)
    try:
        return db.create_journal_entry(fields)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.put("/api/journal/{entry_id}")
def update_journal_api(entry_id: str, payload: dict = Body(...)) -> dict:
    fields = _journal_fields(payload, partial=True)
    try:
        row = db.update_journal_entry(entry_id, fields)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if row is None:
        raise HTTPException(status_code=404, detail="日志不存在")
    return row


@app.delete("/api/journal/{entry_id}")
def delete_journal_api(entry_id: str) -> dict:
    if not db.delete_journal_entry(entry_id):
        raise HTTPException(status_code=404, detail="日志不存在")
    return {"ok": True}


@app.get("/api/portfolio/summary")
def portfolio_summary_api(base_currency: str = Query("USD")) -> dict:
    try:
        return portfolio.get_portfolio_summary(base_currency)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/portfolio/trades")
def portfolio_trades_api(symbol: str = Query("")) -> list[dict]:
    return db.list_portfolio_trades(symbol=symbol, limit=1000)


@app.post("/api/portfolio/trades")
def create_portfolio_trade_api(payload: dict = Body(...)) -> dict:
    fields = dict(payload)
    item = _require_instrument(fields.get("symbol", ""))
    fields["symbol"] = item["symbol"]
    fields.setdefault("currency", {"cn": "CNY", "cn_futures": "CNY", "hk": "HKD",
                                   "twse": "TWD", "tpex": "TWD"}.get(item["market"], "USD"))
    fields.setdefault("id", uuid.uuid4().hex)
    fields.setdefault("trade_ts", int(time.time() * 1000))
    try:
        portfolio.validate_trades([*db.list_portfolio_trades(limit=1000), fields])
        return db.create_portfolio_trade(fields)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/portfolio/trades/{trade_id}")
def delete_portfolio_trade_api(trade_id: str) -> dict:
    if not db.delete_portfolio_trade(trade_id):
        raise HTTPException(status_code=404, detail="成交记录不存在")
    return {"ok": True}


@app.get("/api/portfolio/symbol")
def portfolio_symbol_api(symbol: str = Query(...)) -> dict:
    item = _require_instrument(symbol)
    try:
        return portfolio.get_symbol_position(item["symbol"])
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/workspace/export")
def workspace_export_api() -> dict:
    return db.export_workspace_db()


@app.post("/api/workspace/import")
def workspace_import_api(payload: dict = Body(...)) -> dict:
    if payload.get("watchlists") is not None:
        validate_watchlists(payload["watchlists"])
    try:
        return db.import_workspace_db(payload)
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/system/prewarm")
def prewarm_status_api() -> dict:
    return {"prewarm": realtime.get_prewarm_status(), "realtime": realtime.get_realtime_status()}


@app.post("/api/system/prewarm")
def trigger_prewarm_api() -> dict:
    return realtime.trigger_prewarm()


@app.websocket("/api/ws/quotes")
async def quote_websocket(ws: WebSocket) -> None:
    await realtime.hub.register(ws)
    try:
        while True:
            raw = await ws.receive_text()
            if raw == "ping":
                await realtime.hub.send_text(ws, "pong")
                continue
            try:
                payload = json.loads(raw)
                if payload == "ping":
                    await realtime.hub.send_text(ws, "pong")
                elif isinstance(payload, dict) and payload.get("action") == "subscribe":
                    await realtime.hub.set_symbols(ws, payload.get("symbols"))
                elif isinstance(payload, dict) and payload.get("action") == "subscribe_kline":
                    if payload.get("symbol") is None:
                        raise ValueError("subscribe_kline requires a symbol and interval")
                    await realtime.hub.set_kline(ws, payload.get("symbol"), payload.get("interval"))
                elif isinstance(payload, dict) and payload.get("action") == "unsubscribe_kline":
                    await realtime.hub.set_kline(ws, None)
                else:
                    raise ValueError("请发送 subscribe 消息或 ping")
            except (ValueError, TypeError) as exc:
                await realtime.hub.send_json(ws, {"type": "error", "detail": str(exc)})
    except WebSocketDisconnect:
        pass
    finally:
        await realtime.hub.unregister(ws)


# Pages carry the versioned asset links, so browsers must revalidate them on every visit.
PAGE_HEADERS = {"Cache-Control": "no-cache"}


@app.get("/")
def index() -> FileResponse:
    return FileResponse(os.path.join(STATIC_DIR, "index.html"), headers=PAGE_HEADERS)


@app.get("/global")
def global_chart() -> FileResponse:
    return FileResponse(os.path.join(STATIC_DIR, "global.html"), headers=PAGE_HEADERS)


app.include_router(research_proxy.router)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
