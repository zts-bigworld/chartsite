"""SQLite storage for the personal charting site.

One file database, WAL mode. Bars are keyed by (symbol, interval, ts) where ts is
the bar open time in epoch seconds (UTC).
"""
from __future__ import annotations

import os
import sqlite3
import json
import time
import math
import uuid
from contextlib import contextmanager
from copy import deepcopy
from pathlib import Path

_DEFAULT_DB = Path("/opt/chartsite/data/charts.db")
_LOCAL_DB = Path(__file__).resolve().parent.parent / "data" / "charts.db"
DB_PATH = os.environ.get("CHARTSITE_DB") or (str(_DEFAULT_DB) if _DEFAULT_DB.parent.exists() else str(_LOCAL_DB))
SYNC_DRAWINGS_INTERVAL = "__all__"
DEFAULT_DRAWING_PREFS = {"toolDefaults": {}, "templates": {}, "mtfSync": True, "updatedAt": 0}
DEFAULT_PRESET_GROUPS_STATE = {
    "customCategories": [], "categoryOverrides": {}, "customGroups": {}, "groupOverrides": {},
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS bars (
    symbol   TEXT    NOT NULL,
    interval TEXT    NOT NULL,
    ts       INTEGER NOT NULL,
    open     REAL    NOT NULL,
    high     REAL    NOT NULL,
    low      REAL    NOT NULL,
    close    REAL    NOT NULL,
    volume   REAL    NOT NULL DEFAULT 0,
    amount   REAL    NOT NULL DEFAULT 0,
    PRIMARY KEY (symbol, interval, ts)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS drawings (
    symbol     TEXT NOT NULL,
    interval   TEXT NOT NULL,
    payload    TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (symbol, interval)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS drawing_prefs (
    id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS watchlists (
    id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS preset_groups_state (
    id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY,
    symbol TEXT NOT NULL,
    interval TEXT NOT NULL,
    condition_type TEXT NOT NULL,
    target_value REAL,
    enabled INTEGER NOT NULL DEFAULT 1,
    note TEXT NOT NULL DEFAULT '',
    webhook_url TEXT NOT NULL DEFAULT '',
    triggered_at INTEGER,
    trigger_price REAL,
    created_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS alert_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_id TEXT NOT NULL,
    symbol TEXT NOT NULL,
    interval TEXT NOT NULL,
    condition_type TEXT NOT NULL,
    message TEXT NOT NULL,
    price REAL,
    triggered_at INTEGER NOT NULL,
    read INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS custom_symbols (
    symbol TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS zh_name_cache (
    symbol TEXT PRIMARY KEY,
    zh_name TEXT NOT NULL,
    updated_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS journal_entries (
    id TEXT PRIMARY KEY, symbol TEXT NOT NULL, interval TEXT NOT NULL,
    bar_ts INTEGER, price REAL, direction TEXT NOT NULL DEFAULT 'neutral',
    outcome TEXT NOT NULL DEFAULT 'open', tags TEXT NOT NULL DEFAULT '[]',
    title TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '',
    snapshot_b64 TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS portfolio_trades (
    id TEXT PRIMARY KEY, symbol TEXT NOT NULL, side TEXT NOT NULL,
    qty REAL NOT NULL, price REAL NOT NULL, fee REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'USD', trade_ts INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS radar_rules (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, universe TEXT NOT NULL,
    intervals TEXT NOT NULL, conditions TEXT NOT NULL,
    webhook_url TEXT NOT NULL DEFAULT '', channel_type TEXT NOT NULL DEFAULT 'webhook',
    interval_sec INTEGER NOT NULL DEFAULT 300, enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS radar_hits (
    id INTEGER PRIMARY KEY AUTOINCREMENT, rule_id TEXT NOT NULL,
    symbol TEXT NOT NULL, name TEXT NOT NULL, interval TEXT NOT NULL,
    signal_type TEXT NOT NULL, message TEXT NOT NULL, price REAL,
    hit_ts INTEGER NOT NULL
);
"""


@contextmanager
def connect():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with connect() as conn:
        conn.executescript(SCHEMA)
        conn.execute("INSERT OR IGNORE INTO watchlists VALUES (?, ?, ?)",
                     ("default", json.dumps(DEFAULT_WATCHLISTS, ensure_ascii=False), int(time.time())))
        if conn.execute("SELECT value FROM meta WHERE key=?", ("migration.london_spot_v1",)).fetchone() is None:
            conn.execute("DELETE FROM bars WHERE symbol IN ('CMDTY:XAUUSD','CMDTY:XAGUSD')")
            conn.execute("INSERT OR REPLACE INTO bars(symbol,interval,ts,open,high,low,close,volume,amount) "
                         "SELECT 'CMDTY:XAUUSD',interval,ts,open,high,low,close,volume,amount "
                         "FROM bars WHERE symbol='CMDTY:XAU_SPOT'")
            conn.execute("DELETE FROM bars WHERE symbol='CMDTY:XAU_SPOT'")
            conn.execute("INSERT OR REPLACE INTO meta(key,value) VALUES (?,?)", ("migration.london_spot_v1", "1"))


def upsert_bars(symbol: str, interval: str, rows: list[tuple]) -> int:
    """rows: (ts, open, high, low, close, volume, amount). Returns affected count."""
    if not rows:
        return 0
    with connect() as conn:
        conn.executemany(
            "INSERT INTO bars (symbol, interval, ts, open, high, low, close, volume, amount)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
            " ON CONFLICT(symbol, interval, ts) DO UPDATE SET"
            " open=excluded.open, high=excluded.high, low=excluded.low,"
            " close=excluded.close, volume=excluded.volume, amount=excluded.amount",
            [(symbol, interval, *r) for r in rows],
        )
    return len(rows)


def last_ts(symbol: str, interval: str) -> int | None:
    with connect() as conn:
        row = conn.execute(
            "SELECT MAX(ts) FROM bars WHERE symbol=? AND interval=?", (symbol, interval)
        ).fetchone()
    return row[0] if row and row[0] is not None else None


def first_ts(symbol: str, interval: str) -> int | None:
    with connect() as conn:
        row = conn.execute(
            "SELECT MIN(ts) FROM bars WHERE symbol=? AND interval=?", (symbol, interval)
        ).fetchone()
    return row[0] if row and row[0] is not None else None


def count_bars(symbol: str, interval: str) -> int:
    with connect() as conn:
        row = conn.execute(
            "SELECT COUNT(*) FROM bars WHERE symbol=? AND interval=?", (symbol, interval)
        ).fetchone()
    return int(row[0]) if row else 0


def get_bars(symbol: str, interval: str, limit: int) -> list[dict]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT ts, open, high, low, close, volume, amount FROM bars"
            " WHERE symbol=? AND interval=? ORDER BY ts DESC LIMIT ?",
            (symbol, interval, limit),
        ).fetchall()
    rows.reverse()
    return [
        {
            # KLineChart expects milliseconds
            "timestamp": r[0] * 1000,
            "open": r[1],
            "high": r[2],
            "low": r[3],
            "close": r[4],
            "volume": r[5],
            "turnover": r[6],
        }
        for r in rows
    ]


def save_drawings(symbol: str, interval: str, payload: str) -> None:
    import time

    with connect() as conn:
        conn.execute(
            "INSERT INTO drawings (symbol, interval, payload, updated_at) VALUES (?, ?, ?, ?)"
            " ON CONFLICT(symbol, interval) DO UPDATE SET"
            " payload=excluded.payload, updated_at=excluded.updated_at",
            (symbol, interval, payload, int(time.time())),
        )


def load_drawings(symbol: str, interval: str) -> str | None:
    with connect() as conn:
        row = conn.execute(
            "SELECT payload FROM drawings WHERE symbol=? AND interval=?", (symbol, interval)
        ).fetchone()
    return row[0] if row else None


def save_drawings_synced(symbol: str, overlays: list[dict]) -> None:
    save_drawings(symbol, SYNC_DRAWINGS_INTERVAL, json.dumps(overlays, ensure_ascii=False))


def load_drawings_synced(symbol: str) -> list[dict]:
    raw = load_drawings(symbol, SYNC_DRAWINGS_INTERVAL)
    if raw is not None:
        overlays = json.loads(raw)
        return overlays if isinstance(overlays, list) else []
    with connect() as conn:
        # Serialize migration with both legacy and synced saves.
        conn.execute("BEGIN IMMEDIATE")
        key = (symbol, SYNC_DRAWINGS_INTERVAL)
        row = conn.execute("SELECT payload FROM drawings WHERE symbol=? AND interval=?", key).fetchone()
        if row:
            overlays = json.loads(row[0])
            return overlays if isinstance(overlays, list) else []
        rows = conn.execute(
            "SELECT interval, payload, updated_at FROM drawings WHERE symbol=? AND interval!=?"
            " ORDER BY updated_at ASC, interval ASC", key,
        ).fetchall()
        merged = {}
        for interval, raw, _ in rows:
            try:
                overlays = json.loads(raw)
            except json.JSONDecodeError:
                continue
            if not isinstance(overlays, list):
                continue
            for index, overlay in enumerate(overlays):
                if not isinstance(overlay, dict):
                    continue
                extension = overlay.get("extendData")
                extension = dict(extension) if isinstance(extension, dict) else {}
                extension.setdefault("sourceInterval", interval)
                overlay_id = overlay.get("id")
                identity = (interval, index) if overlay_id is None else json.dumps(overlay_id)
                merged[identity] = dict(overlay, extendData=extension)
        overlays = list(merged.values())
        if overlays:
            conn.execute(
                "INSERT INTO drawings VALUES (?, ?, ?, ?)",
                (*key, json.dumps(overlays, ensure_ascii=False), int(time.time())),
            )
        return overlays


def _validate_drawing_prefs(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("drawingPrefs must be an object")
    prefs = DEFAULT_DRAWING_PREFS | payload
    for key in ("toolDefaults", "templates"):
        records = prefs[key]
        if not isinstance(records, dict) or not all(
            isinstance(name, str) and isinstance(record, dict) for name, record in records.items()
        ):
            raise ValueError(f"drawingPrefs {key} must be an object of objects")
    if not isinstance(prefs["mtfSync"], bool):
        raise ValueError("drawingPrefs mtfSync must be a boolean")
    if type(prefs["updatedAt"]) is not int or prefs["updatedAt"] < 0:
        raise ValueError("drawingPrefs updatedAt must be a nonnegative integer")
    json.dumps(payload, ensure_ascii=False, allow_nan=False)
    return deepcopy(prefs)


def _read_drawing_prefs(conn, id: str) -> dict:
    row = conn.execute("SELECT payload FROM drawing_prefs WHERE id=?", (id,)).fetchone()
    return deepcopy(DEFAULT_DRAWING_PREFS) | (json.loads(row[0]) if row else {})


def load_drawing_prefs(id: str = "default") -> dict:
    with connect() as conn:
        return _read_drawing_prefs(conn, id)


def _write_drawing_prefs(conn, payload: dict, id: str) -> None:
    prefs = deepcopy(DEFAULT_DRAWING_PREFS) | payload
    conn.execute(
        "INSERT INTO drawing_prefs VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET"
        " payload=excluded.payload, updated_at=excluded.updated_at",
        (id, json.dumps(prefs, ensure_ascii=False, allow_nan=False), prefs["updatedAt"]),
    )


def save_drawing_prefs(payload: dict, id: str = "default") -> dict:
    prefs = _validate_drawing_prefs(payload)
    with connect() as conn:
        _write_drawing_prefs(conn, prefs, id)
    return prefs


def _read_preset_groups_state(conn, id: str) -> dict:
    row = conn.execute("SELECT payload FROM preset_groups_state WHERE id=?", (id,)).fetchone()
    return deepcopy(DEFAULT_PRESET_GROUPS_STATE) | (json.loads(row[0]) if row else {})


def load_preset_groups_state(id: str = "default") -> dict:
    with connect() as conn:
        return _read_preset_groups_state(conn, id)


def _write_preset_groups_state(conn, payload: dict, id: str) -> None:
    conn.execute(
        "INSERT INTO preset_groups_state VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET"
        " payload=excluded.payload, updated_at=excluded.updated_at",
        (id, json.dumps(payload, ensure_ascii=False, allow_nan=False), int(time.time() * 1000)),
    )


def save_preset_groups_state(payload: dict, id: str = "default") -> None:
    with connect() as conn:
        _write_preset_groups_state(conn, payload, id)


@contextmanager
def edit_preset_groups_state():
    with connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        state = _read_preset_groups_state(conn, "default")
        yield state
        _write_preset_groups_state(conn, state, "default")


DEFAULT_WATCHLISTS = {
    "activeListId": "wl_default",
    "lists": [
        {"id": "wl_default", "name": "观察清单", "sections": [
            {"id": "sec_macro", "name": "SECTION 3", "items": [
                {"symbol": "INDEX:DXY"}, {"symbol": "FX:USD/JPY"},
                {"symbol": "FX:EUR/USD"}, {"symbol": "CMDTY:USOUSD"},
                {"symbol": "CMDTY:XAUUSD"}, {"symbol": "CMDTY:XAGUSD", "flag": "red"},
                {"symbol": "BTCUSDT"}]},
            {"id": "sec_us", "name": "2", "items": [
                {"symbol": "INDEX:" + code} for code in ("SPX", "DJI", "NDX", "RUT")]}]},
        {"id": "wl_asia_crypto", "name": "A股与台股", "sections": [
            {"id": "sec_asia", "name": "重点关注", "items": [
                {"symbol": code} for code in ("sh.000001", "sh.600519", "sz.300750",
                                               "TWSE:2330", "TPEX:6488", "ETHUSDT", "SOLUSDT")]}]},
        {"id": "wl_us_sector_etf", "name": "美股11大行业ETF", "sections": [
            {"id": "sec_us_sectors", "name": "11大行业 ETF", "items": [
                {"symbol": "US:" + ticker} for ticker in ("XLK", "XLF", "XLV", "XLE", "XLI", "XLY",
                                                          "XLP", "XLC", "XLU", "XLB", "XLRE")]}]},
    ],
}


def load_watchlists(id: str = "default") -> dict | None:
    with connect() as conn:
        row = conn.execute("SELECT payload FROM watchlists WHERE id=?", (id,)).fetchone()
    return json.loads(row[0]) if row else None


def save_watchlists(payload: dict, id: str = "default") -> None:
    with connect() as conn:
        conn.execute("INSERT INTO watchlists VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET "
                     "payload=excluded.payload, updated_at=excluded.updated_at",
                     (id, json.dumps(payload, ensure_ascii=False, allow_nan=False), int(time.time())))


def _alert_row_to_dict(r: tuple) -> dict:
    return {
        "id": r[0],
        "symbol": r[1],
        "interval": r[2],
        "condition_type": r[3],
        "target_value": r[4],
        "enabled": bool(r[5]),
        "note": r[6],
        "webhook_url": r[7],
        "triggered_at": r[8],
        "trigger_price": r[9],
        "created_at": r[10],
    }


def _log_row_to_dict(r: tuple) -> dict:
    return {
        "id": r[0],
        "alert_id": r[1],
        "symbol": r[2],
        "interval": r[3],
        "condition_type": r[4],
        "message": r[5],
        "price": r[6],
        "triggered_at": r[7],
        "read": bool(r[8]),
    }


def list_alerts(enabled_only: bool = False) -> list[dict]:
    sql = (
        "SELECT id, symbol, interval, condition_type, target_value, enabled,"
        " note, webhook_url, triggered_at, trigger_price, created_at FROM alerts"
    )
    if enabled_only:
        sql += " WHERE enabled = 1"
    sql += " ORDER BY created_at DESC"
    with connect() as conn:
        rows = conn.execute(sql).fetchall()
    return [_alert_row_to_dict(r) for r in rows]


def get_alert(alert_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute(
            "SELECT id, symbol, interval, condition_type, target_value, enabled,"
            " note, webhook_url, triggered_at, trigger_price, created_at"
            " FROM alerts WHERE id=?",
            (alert_id,),
        ).fetchone()
    return _alert_row_to_dict(row) if row else None


def create_alert(row: dict) -> dict:
    now_ms = int(row.get("created_at") or time.time() * 1000)
    with connect() as conn:
        conn.execute(
            "INSERT INTO alerts (id, symbol, interval, condition_type, target_value,"
            " enabled, note, webhook_url, triggered_at, trigger_price, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                row["id"],
                row["symbol"],
                row["interval"],
                row["condition_type"],
                row.get("target_value"),
                1 if row.get("enabled", True) else 0,
                row.get("note", ""),
                row.get("webhook_url", ""),
                row.get("triggered_at"),
                row.get("trigger_price"),
                now_ms,
            ),
        )
    return get_alert(row["id"])  # type: ignore[return-value]


def update_alert(alert_id: str, fields: dict) -> dict | None:
    allowed = {"target_value", "enabled", "note", "webhook_url", "triggered_at", "trigger_price"}
    updates = {k: v for k, v in fields.items() if k in allowed}
    if not updates:
        return get_alert(alert_id)
    if "enabled" in updates:
        updates["enabled"] = 1 if updates["enabled"] else 0
    set_clause = ", ".join(f"{k}=?" for k in updates)
    params = [*updates.values(), alert_id]
    with connect() as conn:
        cur = conn.execute(f"UPDATE alerts SET {set_clause} WHERE id=?", params)
        if cur.rowcount == 0:
            return None
    return get_alert(alert_id)


def delete_alert(alert_id: str) -> bool:
    with connect() as conn:
        cur = conn.execute("DELETE FROM alerts WHERE id=?", (alert_id,))
    return cur.rowcount > 0


def add_alert_log(row: dict) -> int:
    with connect() as conn:
        cur = conn.execute(
            "INSERT INTO alert_logs (alert_id, symbol, interval, condition_type,"
            " message, price, triggered_at, read) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                row["alert_id"],
                row["symbol"],
                row["interval"],
                row["condition_type"],
                row["message"],
                row.get("price"),
                int(row.get("triggered_at") or time.time() * 1000),
                1 if row.get("read") else 0,
            ),
        )
        return int(cur.lastrowid or 0)


def list_alert_logs(limit: int = 100) -> list[dict]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT id, alert_id, symbol, interval, condition_type, message, price, triggered_at, read"
            " FROM alert_logs ORDER BY triggered_at DESC, id DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [_log_row_to_dict(r) for r in rows]


def unread_alert_logs_count() -> int:
    with connect() as conn:
        row = conn.execute("SELECT COUNT(*) FROM alert_logs WHERE read = 0").fetchone()
    return int(row[0]) if row else 0


def mark_alert_logs_read() -> None:
    with connect() as conn:
        conn.execute("UPDATE alert_logs SET read = 1 WHERE read = 0")


def load_custom_symbols() -> dict[str, dict]:
    with connect() as conn:
        rows = conn.execute("SELECT symbol, payload FROM custom_symbols").fetchall()
    out: dict[str, dict] = {}
    for sym, raw in rows:
        try:
            out[sym] = json.loads(raw)
        except Exception:
            pass
    return out


def get_custom_symbol(symbol: str) -> dict | None:
    with connect() as conn:
        row = conn.execute("SELECT payload FROM custom_symbols WHERE symbol=?", (symbol,)).fetchone()
    if not row:
        return None
    try:
        return json.loads(row[0])
    except Exception:
        return None


def load_zh_names() -> dict[str, str]:
    with connect() as conn:
        conn.executescript(SCHEMA)
        rows = conn.execute("SELECT symbol, zh_name FROM zh_name_cache").fetchall()
    return {sym: zh for sym, zh in rows if sym and zh}


def upsert_zh_names(mapping: dict[str, str]) -> None:
    rows = [(str(k), str(v), int(time.time())) for k, v in (mapping or {}).items() if k and v]
    if not rows:
        return
    with connect() as conn:
        conn.executescript(SCHEMA)
        conn.executemany(
            "INSERT INTO zh_name_cache (symbol, zh_name, updated_at) VALUES (?, ?, ?)"
            " ON CONFLICT(symbol) DO UPDATE SET zh_name=excluded.zh_name, updated_at=excluded.updated_at",
            rows,
        )


def upsert_custom_symbol(item: dict) -> None:
    sym = str(item.get("symbol") or "").strip()
    if not sym:
        return
    with connect() as conn:
        conn.execute(
            "INSERT INTO custom_symbols (symbol, payload, updated_at) VALUES (?, ?, ?)"
            " ON CONFLICT(symbol) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at",
            (sym, json.dumps(item, ensure_ascii=False), int(time.time())),
        )


# New workspace records use milliseconds, matching alerts and chart timestamps.
_RECORD_DEFAULTS = {
    "journal_entries": dict(bar_ts=None, price=None, direction="neutral", outcome="open",
                            tags=[], title="", content="", snapshot_b64=""),
    "portfolio_trades": dict(fee=0.0, currency="USD", note=""),
    "radar_rules": dict(webhook_url="", channel_type="webhook", interval_sec=300,
                        enabled=True, last_run_at=None),
    "radar_hits": dict(price=None),
}
_RECORD_REQUIRED = {
    "journal_entries": {"symbol", "interval"},
    "portfolio_trades": {"symbol", "side", "qty", "price", "trade_ts"},
    "radar_rules": {"name", "universe", "intervals", "conditions"},
    "radar_hits": {"rule_id", "symbol", "name", "interval", "signal_type", "message", "hit_ts"},
}
_JSON_FIELDS = {"tags", "intervals", "conditions"}
_NUMBER_FIELDS = {"price", "qty", "fee"}
_INTEGER_FIELDS = {"bar_ts", "trade_ts", "hit_ts", "created_at", "updated_at",
                   "last_run_at", "interval_sec"}


def _record_fields(table: str, row: dict, *, partial: bool = False) -> dict:
    if not isinstance(row, dict):
        raise ValueError(f"{table}: record must be an object")
    defaults = _RECORD_DEFAULTS[table]
    allowed = set(defaults) | _RECORD_REQUIRED[table] | {"id", "created_at"}
    if table == "journal_entries":
        allowed.add("updated_at")
    if table == "radar_hits":
        allowed -= {"created_at", "id"}
    out = {} if partial else dict(defaults)
    out.update({k: v for k, v in row.items() if k in allowed})
    if not partial:
        missing = _RECORD_REQUIRED[table] - out.keys()
        if missing:
            raise ValueError(f"{table}: missing fields {', '.join(sorted(missing))}")
        now = int(time.time() * 1000)
        if table != "radar_hits":
            out.setdefault("id", uuid.uuid4().hex)
            out.setdefault("created_at", now)
        if table == "journal_entries":
            out.setdefault("updated_at", now)
    nullable = {"bar_ts", "price", "last_run_at"}
    if table == "portfolio_trades":
        nullable.discard("price")
    for key, value in list(out.items()):
        if value is None and key in nullable:
            continue
        if key in _JSON_FIELDS:
            if isinstance(value, str):
                try:
                    value = json.loads(value)
                except (ValueError, TypeError) as exc:
                    raise ValueError(f"{key} must be a JSON array of strings") from exc
            if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
                raise ValueError(f"{key} must be an array of strings")
            out[key] = json.dumps(value, ensure_ascii=False, allow_nan=False)
        elif key == "enabled":
            if not isinstance(value, (bool, int)) or value not in (0, 1):
                raise ValueError("enabled must be a boolean")
            out[key] = int(value)
        elif key in _NUMBER_FIELDS | _INTEGER_FIELDS:
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise ValueError(f"{key} must be a finite number")
            if key in _INTEGER_FIELDS:
                if value != int(value):
                    raise ValueError(f"{key} must be an integer")
                out[key] = int(value)
        elif not isinstance(value, str):
            raise ValueError(f"{key} must be a string")
        elif key in {"id", "symbol", "interval", "side", "universe", "name", "rule_id", "signal_type"} and not value.strip():
            raise ValueError(f"{key} cannot be empty")
    if "qty" in out and out["qty"] <= 0:
        raise ValueError("qty must be positive")
    if table == "portfolio_trades" and "price" in out and out["price"] <= 0:
        raise ValueError("price must be positive")
    if "fee" in out and out["fee"] < 0:
        raise ValueError("fee cannot be negative")
    if "interval_sec" in out and out["interval_sec"] < 1:
        raise ValueError("interval_sec must be positive")
    return out


def _decode_record(row) -> dict | None:
    if row is None:
        return None
    out = dict(row)
    for key in _JSON_FIELDS & out.keys():
        out[key] = json.loads(out[key])
    if "enabled" in out:
        out["enabled"] = bool(out["enabled"])
    return out


def _select_records(table: str, where: str = "", args: tuple = (), order: str = "created_at DESC, id DESC",
                    limit: int | None = None) -> list[dict]:
    sql = f"SELECT * FROM {table}" + (f" WHERE {where}" if where else "") + f" ORDER BY {order}"
    if limit is not None:
        sql += " LIMIT ?"
        args = (*args, max(0, int(limit)))
    with connect() as conn:
        conn.row_factory = sqlite3.Row
        return [_decode_record(r) for r in conn.execute(sql, args).fetchall()]


def _get_record(table: str, record_id: str) -> dict | None:
    rows = _select_records(table, "id=?", (record_id,), limit=1)
    return rows[0] if rows else None


def _insert_record(conn, table: str, row: dict, *, merge: bool = False) -> int:
    columns = ", ".join(row)
    marks = ", ".join("?" for _ in row)
    sql = f"INSERT INTO {table} ({columns}) VALUES ({marks})"
    if merge:
        key = "symbol" if table == "custom_symbols" else "id"
        sql += f" ON CONFLICT({key}) DO UPDATE SET " + ", ".join(
            f"{k}=excluded.{k}" for k in row if k != key)
    cur = conn.execute(sql, tuple(row.values()))
    return int(cur.lastrowid or 0)


def _create_record(table: str, row: dict) -> dict:
    fields = _record_fields(table, row)
    with connect() as conn:
        _insert_record(conn, table, fields)
    return _get_record(table, fields["id"])


def _update_record(table: str, record_id: str, fields: dict) -> dict | None:
    updates = _record_fields(table, fields, partial=True)
    updates.pop("id", None)
    updates.pop("created_at", None)
    if table == "journal_entries":
        updates["updated_at"] = int(time.time() * 1000)
    if updates:
        clause = ", ".join(f"{key}=?" for key in updates)
        with connect() as conn:
            conn.execute(f"UPDATE {table} SET {clause} WHERE id=?", (*updates.values(), record_id))
    return _get_record(table, record_id)


def _delete_record(table: str, record_id: str) -> bool:
    with connect() as conn:
        cur = conn.execute(f"DELETE FROM {table} WHERE id=?", (record_id,))
    return cur.rowcount > 0


def list_journal_entries(symbol: str = "", outcome: str = "", q: str = "", limit: int = 200) -> list[dict]:
    filters, args = [], []
    for key, value in (("symbol", symbol), ("outcome", outcome)):
        if value:
            filters.append(f"{key}=?")
            args.append(value)
    if q:
        filters.append("(instr(title, ?) > 0 OR instr(content, ?) > 0 OR instr(tags, ?) > 0)")
        args.extend([q] * 3)
    return _select_records("journal_entries", " AND ".join(filters), tuple(args), limit=limit)


def get_journal_entry(entry_id: str) -> dict | None:
    return _get_record("journal_entries", entry_id)


def create_journal_entry(row: dict) -> dict:
    return _create_record("journal_entries", row)


def update_journal_entry(entry_id: str, fields: dict) -> dict | None:
    return _update_record("journal_entries", entry_id, fields)


def delete_journal_entry(entry_id: str) -> bool:
    return _delete_record("journal_entries", entry_id)


def list_portfolio_trades(symbol: str = "", limit: int = 500) -> list[dict]:
    return _select_records("portfolio_trades", "symbol=?" if symbol else "", (symbol,) if symbol else (),
                           order="trade_ts DESC, id DESC", limit=limit)


def create_portfolio_trade(row: dict) -> dict:
    return _create_record("portfolio_trades", row)


def delete_portfolio_trade(trade_id: str) -> bool:
    return _delete_record("portfolio_trades", trade_id)


def list_radar_rules(enabled_only: bool = False) -> list[dict]:
    return _select_records("radar_rules", "enabled=1" if enabled_only else "")


def get_radar_rule(rule_id: str) -> dict | None:
    return _get_record("radar_rules", rule_id)


def create_radar_rule(row: dict) -> dict:
    return _create_record("radar_rules", row)


def update_radar_rule(rule_id: str, fields: dict) -> dict | None:
    return _update_record("radar_rules", rule_id, fields)


def delete_radar_rule(rule_id: str) -> bool:
    with connect() as conn:
        cur = conn.execute("DELETE FROM radar_rules WHERE id=?", (rule_id,))
        conn.execute("DELETE FROM radar_hits WHERE rule_id=?", (rule_id,))
    return cur.rowcount > 0


def add_radar_hit(row: dict) -> int:
    fields = _record_fields("radar_hits", row)
    with connect() as conn:
        return _insert_record(conn, "radar_hits", fields)


def list_radar_hits(limit: int = 100) -> list[dict]:
    return _select_records("radar_hits", order="hit_ts DESC, id DESC", limit=limit)


def export_workspace_db() -> dict:
    """Export all configuration records (bars and event logs are not settings)."""
    with connect() as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("BEGIN")
        tables = {}
        for table in ("watchlists", "drawings", "alerts", "custom_symbols", "journal_entries",
                      "portfolio_trades", "radar_rules"):
            tables[table] = [dict(r) for r in conn.execute(f"SELECT * FROM {table}").fetchall()]
        preset_groups_state = _read_preset_groups_state(conn, "default")
        drawing_prefs = _read_drawing_prefs(conn, "default")
    watchlists = next((json.loads(r["payload"]) for r in tables["watchlists"] if r["id"] == "default"), None)
    return {"version": 1, "exportedAt": int(time.time() * 1000), "watchlists": watchlists,
            "drawings": tables["drawings"], "alerts": [_decode_record(r) for r in tables["alerts"]],
            "customSymbols": [json.loads(r["payload"]) for r in tables["custom_symbols"]],
            "journal": [_decode_record(r) for r in tables["journal_entries"]],
            "portfolioTrades": tables["portfolio_trades"],
            "radarRules": [_decode_record(r) for r in tables["radar_rules"]],
            "presetGroupsState": preset_groups_state, "drawingPrefs": drawing_prefs}


def _validate_preset_groups_state(state: dict) -> None:
    def nonempty(value):
        return isinstance(value, str) and bool(value.strip())

    if not isinstance(state, dict):
        raise ValueError("presetGroupsState must be an object")
    state = DEFAULT_PRESET_GROUPS_STATE | state
    categories = state["customCategories"]
    if not isinstance(categories, list) or not all(
        isinstance(entry, dict) and all(nonempty(entry.get(k)) for k in ("id", "label"))
        for entry in categories
    ):
        raise ValueError("invalid preset group customCategories")
    if len({entry["id"] for entry in categories}) != len(categories):
        raise ValueError("duplicate preset category id")
    for key in ("categoryOverrides", "customGroups", "groupOverrides"):
        records = state[key]
        if not isinstance(records, dict):
            raise ValueError(f"invalid preset group {key}")
        for id, record in records.items():
            if not nonempty(id) or not isinstance(record, dict):
                raise ValueError(f"invalid preset group {key} record")
            if key == "customGroups" and not all(nonempty(record.get(k)) for k in ("name", "categoryId")):
                raise ValueError("custom group requires a name and categoryId")
            for field in ("name", "shortName", "categoryId", "benchmarkSymbol", "label"):
                if field in record and not isinstance(record[field], str):
                    raise ValueError(f"invalid preset group {field}")
            if "deleted" in record and not isinstance(record["deleted"], bool):
                raise ValueError("invalid preset group deleted flag")
            if "updatedAt" in record and type(record["updatedAt"]) is not int:
                raise ValueError("invalid preset group updatedAt")
            if "items" in record and (not isinstance(record["items"], list) or not all(
                isinstance(item, dict) and nonempty(item.get("symbol")) for item in record["items"]
            )):
                raise ValueError("invalid preset group items")


def _validate_workspace_watchlists(value: dict) -> None:
    if not isinstance(value, dict) or not isinstance(value.get("lists"), list):
        raise ValueError("watchlists must contain a lists array")
    ids = set()
    for watchlist in value["lists"]:
        if not isinstance(watchlist, dict) or not all(isinstance(watchlist.get(k), str) and watchlist[k]
                                                    for k in ("id", "name")):
            raise ValueError("invalid watchlist")
        if watchlist["id"] in ids or not isinstance(watchlist.get("sections"), list):
            raise ValueError("invalid watchlist sections or duplicate id")
        ids.add(watchlist["id"])
        for section in watchlist["sections"]:
            if not isinstance(section, dict) or not all(isinstance(section.get(k), str) for k in ("id", "name")):
                raise ValueError("invalid watchlist section")
            if not isinstance(section.get("items"), list) or not all(
                isinstance(item, dict) and isinstance(item.get("symbol"), str) and item["symbol"].strip()
                for item in section["items"]
            ):
                raise ValueError("invalid watchlist items")
    if not isinstance(value.get("activeListId"), str) or value["activeListId"] not in ids:
        raise ValueError("watchlists activeListId must reference an existing list")


def import_workspace_db(payload: dict) -> dict:
    """Validate the entire backup first, then merge it in one SQLite transaction."""
    from .security import webhook_error

    if not isinstance(payload, dict):
        raise ValueError("workspace backup must be an object")
    if type(payload.get("version", 1)) is not int or payload.get("version", 1) != 1:
        raise ValueError("unsupported workspace backup version")
    # Reject non-JSON objects and nonfinite numeric values before touching storage.
    json.dumps(payload, ensure_ascii=False, allow_nan=False)
    if "presetGroupsState" in payload:
        _validate_preset_groups_state(payload["presetGroupsState"])
    if "drawingPrefs" in payload:
        _validate_drawing_prefs(payload["drawingPrefs"])
    mapping = {"drawings": "drawings", "alerts": "alerts", "customSymbols": "custom_symbols",
               "journal": "journal_entries", "portfolioTrades": "portfolio_trades", "radarRules": "radar_rules"}
    staged = {}
    now = int(time.time() * 1000)
    for key, table in mapping.items():
        rows = payload.get(key, [])
        if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
            raise ValueError(f"{key} must be an array of objects")
        staged[table] = []
        for source in rows:
            row = dict(source)
            if table in _RECORD_DEFAULTS:
                if not isinstance(row.get("id"), str) or not row["id"].strip():
                    raise ValueError(f"{key}: id is required")
                row = _record_fields(table, row)
            elif table == "alerts":
                required = ("id", "symbol", "interval", "condition_type")
                if not all(isinstance(row.get(k), str) and row[k].strip() for k in required):
                    raise ValueError("invalid alert fields")
                row = {k: row[k] for k in required} | {
                    "target_value": source.get("target_value"), "enabled": source.get("enabled", True),
                    "note": source.get("note", ""), "webhook_url": source.get("webhook_url", ""),
                    "triggered_at": source.get("triggered_at"), "trigger_price": source.get("trigger_price"),
                    "created_at": source.get("created_at", now)}
                if type(row["enabled"]) not in (bool, int) or row["enabled"] not in (0, 1):
                    raise ValueError("invalid alert enabled flag")
                row["enabled"] = int(row["enabled"])
                for k in ("target_value", "trigger_price", "triggered_at", "created_at"):
                    v = row[k]
                    if v is None and k != "created_at":
                        continue
                    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
                        raise ValueError(f"invalid alert {k}")
                    if k in ("triggered_at", "created_at") and v != int(v):
                        raise ValueError(f"alert {k} must be an integer")
                if not isinstance(row["note"], str):
                    raise ValueError("alert note must be a string")
            elif table == "drawings":
                if not all(isinstance(row.get(k), str) and row[k].strip() for k in ("symbol", "interval")):
                    raise ValueError("invalid drawing key")
                drawing = row.get("payload")
                if isinstance(drawing, str):
                    drawing = json.loads(drawing)
                if not isinstance(drawing, (list, dict)):
                    raise ValueError("drawing payload must be a JSON array or object")
                row = {"symbol": row["symbol"], "interval": row["interval"],
                       "payload": json.dumps(drawing, ensure_ascii=False, allow_nan=False), "updated_at": now // 1000}
            else:
                if not all(isinstance(row.get(k), str) and row[k].strip() for k in ("symbol", "name", "market", "code")):
                    raise ValueError("invalid custom symbol")
                if "intervals" in row and (not isinstance(row["intervals"], list) or
                                            not all(isinstance(v, str) for v in row["intervals"])):
                    raise ValueError("custom symbol intervals must be an array of strings")
                for field in ("source", "code", "label", "chart", "unit"):
                    if field in row and row[field] is not None and not isinstance(row[field], str):
                        raise ValueError(f"custom symbol {field} must be a string")
                if "source" in row and (not isinstance(row["source"], str) or not row["source"].strip()):
                    raise ValueError("custom symbol source must be a nonempty string")
                if "code" in row and (not isinstance(row["code"], str) or not row["code"].strip()):
                    raise ValueError("custom symbol code must be a nonempty string")
                row = {"symbol": row["symbol"], "payload": json.dumps(row, ensure_ascii=False, allow_nan=False),
                       "updated_at": now // 1000}
            if "webhook_url" in row:
                if not isinstance(row["webhook_url"], str):
                    raise ValueError("webhook_url must be a string")
                row["webhook_url"] = row["webhook_url"].strip()
                if row["webhook_url"] and webhook_error(row["webhook_url"]):
                    row["webhook_url"] = ""
            staged[table].append(row)
    watchlists = payload.get("watchlists")
    if watchlists is not None:
        _validate_workspace_watchlists(watchlists)
    counts = {"watchlists": 0, **{key: len(staged[table]) for key, table in mapping.items()}}
    with connect() as conn:
        if "presetGroupsState" in payload:
            _write_preset_groups_state(conn, payload["presetGroupsState"], "default")
        if "drawingPrefs" in payload:
            _write_drawing_prefs(conn, payload["drawingPrefs"], "default")
        if watchlists is not None:
            existing = conn.execute("SELECT payload FROM watchlists WHERE id='default'").fetchone()
            current = json.loads(existing[0]) if existing else {"lists": []}
            merged = {r["id"]: r for r in current["lists"]}
            merged.update({r["id"]: r for r in watchlists["lists"]})
            combined = dict(watchlists, lists=list(merged.values()))
            conn.execute("INSERT INTO watchlists VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET "
                         "payload=excluded.payload, updated_at=excluded.updated_at",
                         ("default", json.dumps(combined, ensure_ascii=False), now // 1000))
            counts["watchlists"] = len(watchlists["lists"])
        for table, rows in staged.items():
            for row in rows:
                if table == "drawings":
                    conn.execute("INSERT INTO drawings VALUES (?, ?, ?, ?) ON CONFLICT(symbol, interval) "
                                 "DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at",
                                 tuple(row.values()))
                else:
                    _insert_record(conn, table, row, merge=True)
    return {"ok": True, "counts": counts}
