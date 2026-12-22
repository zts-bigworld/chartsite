"""Read-only SQLite lookup for AlphaPilot fundamental profiles (US / CN / HK)."""
from __future__ import annotations

import json
import logging
import sqlite3
from pathlib import Path

log = logging.getLogger(__name__)

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "alphapilot_fundamentals.db"


def _connect() -> sqlite3.Connection | None:
    if not DB_PATH.exists():
        return None
    conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True, timeout=2.0)
    conn.row_factory = sqlite3.Row
    return conn


def _candidates(symbol: str, market: str) -> list[tuple[str, str]]:
    """Map a ChartSite symbol into candidate (market, ap_symbol) lookup keys."""
    s = (symbol or "").strip()
    if not s:
        return []

    if market == "us":
        raw = s.split(":", 1)[1] if ":" in s else s
        raw = raw.upper()
        cands = [raw]
        if "." in raw:
            cands.append(raw.replace(".", "-"))
        if "-" in raw:
            cands.append(raw.replace("-", "."))
        return [("us", c) for c in dict.fromkeys(cands)]

    if market == "cn":
        low = s.lower()
        code = ""
        suffix = ""
        if low.startswith("sh."):
            code, suffix = s[3:], ".SS"
        elif low.startswith("sz."):
            code, suffix = s[3:], ".SZ"
        elif low.startswith("bj."):
            code, suffix = s[3:], ".BJ"
        elif ":" in s:
            code = s.split(":", 1)[1]
        else:
            up = s.upper()
            if up.endswith(".SH"):
                code, suffix = up[:-3], ".SS"
            elif up.endswith((".SS", ".SZ", ".BJ")):
                return [("cn", up)]
            else:
                code = up

        code = code.strip().upper()
        if not code:
            return []
        if suffix:
            return [("cn", f"{code}{suffix}")]
        if code.startswith(("6", "9")):
            return [("cn", f"{code}.SS"), ("cn", f"{code}.SZ")]
        if code.startswith(("0", "2", "3")):
            return [("cn", f"{code}.SZ"), ("cn", f"{code}.SS")]
        return [("cn", f"{code}.BJ"), ("cn", f"{code}.SZ"), ("cn", f"{code}.SS")]

    if market == "hk":
        raw = s.split(":", 1)[1] if ":" in s else s
        raw = raw.strip().upper()
        if raw.endswith(".HK"):
            raw = raw[:-3]
        cands = [f"{raw}.HK"]
        if raw.isdigit():
            n = int(raw)
            cands.insert(0, f"{n:04d}.HK")
            cands.append(f"{n:05d}.HK")
        return [("hk", c) for c in dict.fromkeys(cands)]

    return []


def get_stock_profile(symbol: str, market: str) -> dict | None:
    """Return a ChartSite-compatible stock profile dict from AlphaPilot DB, or None."""
    if market not in {"us", "cn", "hk"}:
        return None
    cands = _candidates(symbol, market)
    if not cands:
        return None

    conn = None
    try:
        conn = _connect()
        if conn is None:
            return None
        row = None
        for mkt, ap_sym in cands:
            row = conn.execute(
                "SELECT * FROM profiles WHERE market = ? AND symbol = ?",
                (mkt, ap_sym),
            ).fetchone()
            if row is not None:
                break
        if row is None:
            return None

        metrics = json.loads(row["metrics_json"]) if row["metrics_json"] else None
        quarters = json.loads(row["quarters_json"]) if row["quarters_json"] else []
        annuals = json.loads(row["annuals_json"]) if row["annuals_json"] else []

        has_metrics = isinstance(metrics, dict) and any(v is not None for v in metrics.values())
        if not has_metrics and not quarters and not annuals:
            return None

        currency_fallback = "CNY" if market == "cn" else ("HKD" if market == "hk" else "USD")
        return {
            "ok": True,
            "kind": "stock",
            "symbol": symbol,
            "currency": row["currency"] or currency_fallback,
            "source": "AlphaPilot",
            "asOf": row["updated_at"] or "",
            "companyName": row["name"] or "",
            "sector": row["sector"] or "",
            "industry": row["industry"] or "",
            "metrics": metrics if has_metrics else None,
            "quarters": quarters,
            "annuals": annuals,
        }
    except Exception as exc:
        log.warning("AlphaPilot fundamentals lookup failed for %s: %s", symbol, exc)
        return None
    finally:
        if conn is not None:
            conn.close()


def get_status() -> dict:
    """Return metadata about the local AlphaPilot fundamentals DB."""
    conn = None
    try:
        conn = _connect()
        if conn is None:
            return {"available": False}
        rows = conn.execute("SELECT key, value FROM meta").fetchall()
        meta = {r["key"]: r["value"] for r in rows}
        counts = json.loads(meta.get("counts", "{}"))
        return {
            "available": True,
            "source": meta.get("source", "AlphaPilot"),
            "importedAt": meta.get("imported_at", ""),
            "total": int(meta.get("total", "0")),
            "counts": counts,
        }
    except Exception as exc:
        log.warning("AlphaPilot status check failed: %s", exc)
        return {"available": False, "error": str(exc)}
    finally:
        if conn is not None:
            conn.close()
