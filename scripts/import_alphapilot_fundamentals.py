#!/usr/bin/env python3
"""Import AlphaPilot Parquet fundamental datasets into a fast local SQLite DB.

Reads /opt/chartsite/data/alphapilot/{metrics_ttm,profile,income,balance,ciks,financials,earnings}
and writes /opt/chartsite/data/alphapilot_fundamentals.db atomically.
"""
from __future__ import annotations

import datetime as dt
import glob
import json
import math
import os
import sqlite3
import time
from collections import defaultdict
from pathlib import Path

import pandas as pd

BASE_DIR = Path("/opt/chartsite/data/alphapilot")
DB_PATH = Path("/opt/chartsite/data/alphapilot_fundamentals.db")


def fnum(val: object, ndigits: int = 2) -> float | None:
    if val is None:
        return None
    try:
        f = float(val)
        if not math.isfinite(f):
            return None
        return round(f, ndigits)
    except (TypeError, ValueError):
        return None


def fpct(val: object, ndigits: int = 2) -> float | None:
    """Convert decimal ratio (0.195) to percentage (19.5)."""
    v = fnum(val, ndigits + 4)
    return round(v * 100.0, ndigits) if v is not None else None


def safe_div(a: float | None, b: float | None, scale: float = 1.0, ndigits: int = 2) -> float | None:
    if a is None or b is None or b == 0 or not (math.isfinite(a) and math.isfinite(b)):
        return None
    val = (a / b) * scale
    return round(val, ndigits) if math.isfinite(val) else None


def yoy_pct(curr: float | None, prev: float | None) -> float | None:
    if curr is None or prev is None or prev == 0 or not (math.isfinite(curr) and math.isfinite(prev)):
        return None
    val = ((curr - prev) / abs(prev)) * 100.0
    if not math.isfinite(val) or abs(val) > 9999:
        return None
    return round(val, 1)


def read_parquets(pattern: str, columns: list[str] | None = None) -> pd.DataFrame:
    files = sorted(glob.glob(str(BASE_DIR / pattern)))
    if not files:
        return pd.DataFrame()
    dfs = []
    for f in files:
        try:
            if columns:
                # Only read columns that exist in this file
                import pyarrow.parquet as pq
                avail = set(pq.read_schema(f).names)
                use_cols = [c for c in columns if c in avail]
                dfs.append(pd.read_parquet(f, columns=use_cols))
            else:
                dfs.append(pd.read_parquet(f))
        except Exception as exc:
            print(f"WARN: failed reading {f}: {exc}", flush=True)
    return pd.concat(dfs, ignore_index=True) if dfs else pd.DataFrame()


def _load_cn_or_hk(market: str, default_currency: str) -> list[tuple]:
    t0 = time.time()
    m_df = read_parquets(f"metrics_ttm/{market}.parquet")
    p_df = read_parquets(f"profile/{market}.parquet")
    inc_cols = [
        "symbol", "date", "filingDate", "fiscalYear", "period",
        "reportedCurrency", "revenue", "grossProfit", "operatingIncome",
        "netIncome", "epsDiluted", "eps",
    ]
    inc_df = read_parquets(f"income/{market}/*.parquet", columns=inc_cols)
    bal_cols = [
        "symbol", "date", "filingDate", "totalAssets", "totalLiabilities",
        "totalStockholdersEquity", "totalCurrentAssets", "totalCurrentLiabilities",
        "totalDebt",
    ]
    bal_df = read_parquets(f"balance/{market}/*.parquet", columns=bal_cols)

    profiles_map: dict[str, dict] = {}
    if not p_df.empty:
        for row in p_df.to_dict("records"):
            sym = str(row.get("symbol") or "").strip().upper()
            if sym:
                profiles_map[sym] = row

    metrics_map: dict[str, dict] = {}
    if not m_df.empty:
        for row in m_df.to_dict("records"):
            sym = str(row.get("symbol") or "").strip().upper()
            if sym:
                metrics_map[sym] = row

    # Latest balance sheet per symbol
    bal_map: dict[str, dict] = {}
    if not bal_df.empty:
        bal_df["symbol"] = bal_df["symbol"].astype(str).str.strip().str.upper()
        bal_df = bal_df.sort_values(["date", "filingDate"], na_position="first")
        for row in bal_df.drop_duplicates("symbol", keep="last").to_dict("records"):
            bal_map[row["symbol"]] = row

    # Income statements grouped by symbol
    q_by_sym: dict[str, list[dict]] = defaultdict(list)
    fy_by_sym: dict[str, list[dict]] = defaultdict(list)
    cur_by_sym: dict[str, str] = {}
    if not inc_df.empty:
        inc_df["symbol"] = inc_df["symbol"].astype(str).str.strip().str.upper()
        inc_df = inc_df.sort_values(["date", "filingDate"], na_position="first")
        inc_df = inc_df.drop_duplicates(["symbol", "fiscalYear", "period"], keep="last")
        q_order = {"Q1": 1, "Q2": 2, "Q3": 3, "Q4": 4}
        for row in inc_df.to_dict("records"):
            sym = row["symbol"]
            per = str(row.get("period") or "").strip().upper()
            fy = row.get("fiscalYear")
            if row.get("reportedCurrency") and isinstance(row["reportedCurrency"], str):
                cur_by_sym[sym] = row["reportedCurrency"].strip().upper()
            try:
                fy_int = int(fy)
            except (TypeError, ValueError):
                continue
            if per in q_order:
                q_by_sym[sym].append({
                    "_sort": (fy_int, q_order[per]),
                    "label": f"{fy_int % 100:02d}{per}",
                    "revenue": fnum(row.get("revenue"), 0),
                    "netIncome": fnum(row.get("netIncome"), 0),
                    "grossProfit": fnum(row.get("grossProfit"), 0),
                    "operatingIncome": fnum(row.get("operatingIncome"), 0),
                    "eps": fnum(row.get("epsDiluted") if pd.notna(row.get("epsDiluted")) else row.get("eps"), 2),
                })
            elif per == "FY":
                fy_by_sym[sym].append({
                    "_sort": fy_int,
                    "label": str(fy_int),
                    "revenue": fnum(row.get("revenue"), 0),
                    "netIncome": fnum(row.get("netIncome"), 0),
                    "grossProfit": fnum(row.get("grossProfit"), 0),
                    "operatingIncome": fnum(row.get("operatingIncome"), 0),
                    "eps": fnum(row.get("epsDiluted") if pd.notna(row.get("epsDiluted")) else row.get("eps"), 2),
                })

    all_syms = sorted(set(metrics_map) | set(profiles_map) | set(q_by_sym) | set(fy_by_sym))
    rows_out = []
    for sym in all_syms:
        m = metrics_map.get(sym, {})
        p = profiles_map.get(sym, {})
        b = bal_map.get(sym, {})
        qs = sorted(q_by_sym.get(sym, []), key=lambda x: x["_sort"])
        fys = sorted(fy_by_sym.get(sym, []), key=lambda x: x["_sort"])

        # TTM sums from last 4 quarters if available, else latest FY
        ttm_rev = ttm_ni = ttm_gp = ttm_op = None
        if len(qs) >= 4:
            last4 = qs[-4:]
            if all(x["revenue"] is not None for x in last4):
                ttm_rev = sum(x["revenue"] for x in last4)
            if all(x["netIncome"] is not None for x in last4):
                ttm_ni = sum(x["netIncome"] for x in last4)
            if all(x["grossProfit"] is not None for x in last4):
                ttm_gp = sum(x["grossProfit"] for x in last4)
            if all(x["operatingIncome"] is not None for x in last4):
                ttm_op = sum(x["operatingIncome"] for x in last4)
        elif fys:
            ttm_rev = fys[-1]["revenue"]
            ttm_ni = fys[-1]["netIncome"]
            ttm_gp = fys[-1]["grossProfit"]
            ttm_op = fys[-1]["operatingIncome"]

        # YoY growth (prefer 4Q vs prior 4Q, fallback to latest FY vs prior FY)
        rev_growth = None
        eps_growth = None
        if len(qs) >= 8:
            c4 = qs[-4:]
            p4 = qs[-8:-4]
            if all(x["revenue"] is not None for x in c4) and all(x["revenue"] is not None for x in p4):
                rev_growth = yoy_pct(sum(x["revenue"] for x in c4), sum(x["revenue"] for x in p4))
            if all(x["eps"] is not None for x in c4) and all(x["eps"] is not None for x in p4):
                eps_growth = yoy_pct(sum(x["eps"] for x in c4), sum(x["eps"] for x in p4))
            elif all(x["netIncome"] is not None for x in c4) and all(x["netIncome"] is not None for x in p4):
                eps_growth = yoy_pct(sum(x["netIncome"] for x in c4), sum(x["netIncome"] for x in p4))
        if (rev_growth is None or eps_growth is None) and len(fys) >= 2:
            if rev_growth is None:
                rev_growth = yoy_pct(fys[-1]["revenue"], fys[-2]["revenue"])
            if eps_growth is None:
                eps_growth = yoy_pct(fys[-1]["eps"], fys[-2]["eps"]) or yoy_pct(fys[-1]["netIncome"], fys[-2]["netIncome"])

        b_assets = fnum(b.get("totalAssets"), 0)
        b_liab = fnum(b.get("totalLiabilities"), 0)
        b_eq = fnum(b.get("totalStockholdersEquity"), 0)
        b_ca = fnum(b.get("totalCurrentAssets"), 0)
        b_cl = fnum(b.get("totalCurrentLiabilities"), 0)
        b_debt = fnum(b.get("totalDebt"), 0)

        if market == "hk":
            mcap = fnum(m.get("marketCap") or p.get("marketCap"), 0)
            pe = fnum(m.get("priceToEarningsRatioTTM"), 1)
            pb = fnum(m.get("priceToBookRatioTTM"), 2)
            ps = fnum(m.get("priceToSalesRatioTTM"), 2)
            roe = fpct(m.get("returnOnEquityTTM"), 1)
            roa = fpct(m.get("returnOnAssetsTTM"), 1)
            gm = fpct(m.get("grossProfitMarginTTM"), 1)
            om = fpct(m.get("operatingProfitMarginTTM"), 1)
            nm = fpct(m.get("netProfitMarginTTM"), 1)
            dy = fpct(m.get("dividendYieldTTM"), 2)
            debt_ratio = fpct(m.get("debtToAssetsRatioTTM"), 1)
            dte = fnum(m.get("debtToEquityRatioTTM"), 2)
            cr = fnum(m.get("currentRatioTTM"), 2)
            as_of = str(b.get("date") or (fys[-1]["label"] if fys else ""))
        else:  # cn
            mcap = fnum(m.get("market_cap"), 0)
            pe = fnum(m.get("pe"), 1)
            pb = fnum(m.get("pb"), 2)
            ps = fnum(m.get("ps"), 2)
            roe = fpct(m.get("roe"), 1)
            roa = fpct(m.get("roa"), 1)
            gm = safe_div(ttm_gp, ttm_rev, 100.0, 1)
            om = safe_div(ttm_op, ttm_rev, 100.0, 1)
            nm = fpct(m.get("net_margin"), 1)
            dy = fpct(m.get("dividend_yield"), 2)
            debt_ratio = fpct(m.get("liabilities_to_assets"), 1)
            dte = safe_div(b_debt if b_debt is not None else b_liab, b_eq, 1.0, 2)
            cr = safe_div(b_ca, b_cl, 1.0, 2)
            as_of = str(m.get("date") or "")[:10]

        # Fill missing ratios from statements if needed
        if pe is None and mcap and ttm_ni and ttm_ni > 0:
            pe = safe_div(mcap, ttm_ni, 1.0, 1)
        if pb is None and mcap and b_eq and b_eq > 0:
            pb = safe_div(mcap, b_eq, 1.0, 2)
        if roe is None and ttm_ni is not None and b_eq and b_eq > 0:
            roe = safe_div(ttm_ni, b_eq, 100.0, 1)
        if roa is None and ttm_ni is not None and b_assets and b_assets > 0:
            roa = safe_div(ttm_ni, b_assets, 100.0, 1)
        if nm is None:
            nm = safe_div(ttm_ni, ttm_rev, 100.0, 1)
        if gm is None:
            gm = safe_div(ttm_gp, ttm_rev, 100.0, 1)
        if om is None:
            om = safe_div(ttm_op, ttm_rev, 100.0, 1)
        if debt_ratio is None:
            debt_ratio = safe_div(b_liab, b_assets, 100.0, 1)
        if cr is None:
            cr = safe_div(b_ca, b_cl, 1.0, 2)
        if dte is None:
            dte = safe_div(b_debt if b_debt is not None else b_liab, b_eq, 1.0, 2)

        metrics = {
            "marketCap": mcap,
            "pe": pe,
            "pb": pb,
            "ps": ps,
            "roe": roe,
            "roa": roa,
            "grossMargin": gm,
            "operatingMargin": om,
            "netMargin": nm,
            "divYield": dy,
            "debtRatio": debt_ratio,
            "debtToEquity": dte,
            "currentRatio": cr,
            "revGrowth": rev_growth,
            "epsGrowth": eps_growth,
        }
        quarters_clean = [
            {"label": q["label"], "revenue": q["revenue"], "netIncome": q["netIncome"], "eps": q["eps"]}
            for q in qs[-12:]
        ]
        annuals_clean = [
            {"label": a["label"], "revenue": a["revenue"], "netIncome": a["netIncome"]}
            for a in fys[-5:]
        ]
        if all(v is None for v in metrics.values()) and not quarters_clean and not annuals_clean:
            continue

        cur = cur_by_sym.get(sym) or (str(p.get("currency") or "").strip().upper()) or default_currency
        name = str(p.get("companyName") or "").strip()
        sector = str(p.get("sector") or "").strip()
        industry = str(p.get("industry") or "").strip()
        is_etf = 1 if p.get("isEtf") is True else 0

        rows_out.append((
            market, sym, name, cur, sector, industry, is_etf, as_of,
            json.dumps(metrics, separators=(",", ":")),
            json.dumps(quarters_clean, separators=(",", ":")),
            json.dumps(annuals_clean, separators=(",", ":")),
        ))
    print(f"Prepared {market}: {len(rows_out)} symbols in {time.time() - t0:.1f}s", flush=True)
    return rows_out


def _load_us() -> list[tuple]:
    t0 = time.time()
    m_df = read_parquets("metrics_ttm/us.parquet")
    p_df = read_parquets("profile/us.parquet")
    ciks_df = read_parquets("ciks/us.parquet")
    earn_df = read_parquets("earnings/us.parquet")
    fin_df = read_parquets(
        "financials/us/*.parquet",
        columns=["cik", "item", "end", "value", "available", "span"],
    )

    profiles_map: dict[str, dict] = {}
    if not p_df.empty:
        for row in p_df.to_dict("records"):
            sym = str(row.get("symbol") or "").strip().upper()
            if sym:
                profiles_map[sym] = row

    metrics_map: dict[str, dict] = {}
    if not m_df.empty:
        for row in m_df.to_dict("records"):
            sym = str(row.get("symbol") or "").strip().upper()
            if sym:
                metrics_map[sym] = row

    # Map symbol -> latest CIK
    sym_to_cik: dict[str, str] = {}
    if not ciks_df.empty:
        ciks_df["symbol"] = ciks_df["symbol"].astype(str).str.strip().str.upper()
        ciks_df["cik"] = ciks_df["cik"].astype(str).str.strip().str.zfill(10)
        ciks_df = ciks_df.sort_values("to", na_position="first")
        for row in ciks_df.drop_duplicates("symbol", keep="last").to_dict("records"):
            sym_to_cik[row["symbol"]] = row["cik"]

    # Earnings EPS by symbol sorted by date
    eps_by_sym: dict[str, list[tuple[str, float]]] = defaultdict(list)
    if not earn_df.empty:
        earn_df["symbol"] = earn_df["symbol"].astype(str).str.strip().str.upper()
        earn_df = earn_df.dropna(subset=["eps"]).sort_values("date")
        for sym, d, eps in zip(earn_df["symbol"], earn_df["date"].astype(str), earn_df["eps"]):
            v = fnum(eps, 2)
            if v is not None:
                eps_by_sym[sym].append((d[:10], v))

    # Process SEC financials by CIK
    wanted_items = {
        "revenue", "net_income", "net_income_common", "gross_profit",
        "operating_income", "current_assets", "current_liabilities",
        "total_assets", "total_liabilities", "stockholders_equity",
        "debt", "shares_diluted",
    }
    q_by_cik: dict[str, dict[str, dict[str, float]]] = defaultdict(lambda: defaultdict(dict))
    fy_by_cik: dict[str, dict[str, dict[str, float]]] = defaultdict(lambda: defaultdict(dict))
    inst_by_cik: dict[str, dict[str, float]] = defaultdict(dict)

    if not fin_df.empty:
        fin_df = fin_df[fin_df["item"].isin(wanted_items) & fin_df["span"].isin(["Q", "FY", "I"])]
        fin_df = fin_df.dropna(subset=["cik", "end", "value"])
        fin_df["cik"] = fin_df["cik"].astype(str).str.strip().str.zfill(10)
        fin_df["end_str"] = fin_df["end"].astype(str).str.slice(0, 10)
        fin_df = fin_df.sort_values("available", na_position="first")

        # Keep latest filing for each (cik, span, item, end_str)
        fin_dedup = fin_df.drop_duplicates(["cik", "span", "item", "end_str"], keep="last")

        for cik, span, item, end_s, val in zip(
            fin_dedup["cik"], fin_dedup["span"], fin_dedup["item"],
            fin_dedup["end_str"], fin_dedup["value"],
        ):
            fv = fnum(val, 2)
            if fv is None:
                continue
            if span == "Q":
                q_by_cik[cik][end_s][item] = fv
            elif span == "FY":
                fy_by_cik[cik][end_s][item] = fv

        # Latest balance-sheet instant ('I') per (cik, item)
        inst_df = fin_dedup[fin_dedup["span"] == "I"].sort_values("end_str")
        inst_last = inst_df.drop_duplicates(["cik", "item"], keep="last")
        for cik, item, val in zip(inst_last["cik"], inst_last["item"], inst_last["value"]):
            fv = fnum(val, 2)
            if fv is not None:
                inst_by_cik[cik][item] = fv

    def _end_to_qlabel(end_s: str) -> str:
        try:
            y = int(end_s[:4])
            mo = int(end_s[5:7])
            q = (mo - 1) // 3 + 1
            return f"{y % 100:02d}Q{q}"
        except Exception:
            return end_s[:7]

    all_syms = sorted(set(metrics_map) | set(profiles_map))
    rows_out = []
    for sym in all_syms:
        m = metrics_map.get(sym, {})
        p = profiles_map.get(sym, {})
        cik = sym_to_cik.get(sym)
        q_dates = sorted(q_by_cik.get(cik, {}).items()) if cik else []
        fy_dates = sorted(fy_by_cik.get(cik, {}).items()) if cik else []
        inst = inst_by_cik.get(cik, {}) if cik else {}

        # Build quarters (last 12)
        quarters_full = []
        for end_s, items in q_dates:
            rev = fnum(items.get("revenue"), 0)
            ni = fnum(items.get("net_income") if "net_income" in items else items.get("net_income_common"), 0)
            gp = fnum(items.get("gross_profit"), 0)
            op = fnum(items.get("operating_income"), 0)
            sh = items.get("shares_diluted")
            eps = safe_div(ni, sh, 1.0, 2) if (ni is not None and sh and sh > 0) else None
            if rev is None and ni is None:
                continue
            quarters_full.append({
                "end": end_s,
                "label": _end_to_qlabel(end_s),
                "revenue": rev,
                "netIncome": ni,
                "grossProfit": gp,
                "operatingIncome": op,
                "eps": eps,
            })

        # Deduplicate consecutive same-quarter labels (keep later end date)
        dedup_q = {}
        for q in quarters_full:
            dedup_q[q["label"]] = q
        qs = list(dedup_q.values())

        # Enrich EPS from earnings/us.parquet where missing
        sym_eps = eps_by_sym.get(sym, [])
        if sym_eps and qs:
            # Match earnings announcement date within [end, end + 95 days]
            for q in qs:
                if q["eps"] is not None:
                    continue
                try:
                    ed = dt.date.fromisoformat(q["end"])
                except Exception:
                    continue
                for ad_s, ev in sym_eps:
                    try:
                        ad = dt.date.fromisoformat(ad_s)
                    except Exception:
                        continue
                    delta = (ad - ed).days
                    if 0 <= delta <= 95:
                        q["eps"] = ev
                        break

        # Build annuals (last 5, deduplicated by fiscal year)
        dedup_fy = {}
        for end_s, items in fy_dates:
            rev = fnum(items.get("revenue"), 0)
            ni = fnum(items.get("net_income") if "net_income" in items else items.get("net_income_common"), 0)
            gp = fnum(items.get("gross_profit"), 0)
            op = fnum(items.get("operating_income"), 0)
            if rev is None and ni is None:
                continue
            yr = end_s[:4]
            dedup_fy[yr] = {
                "label": yr,
                "revenue": rev,
                "netIncome": ni,
                "grossProfit": gp,
                "operatingIncome": op,
            }
        fys = list(dedup_fy.values())

        # Compute TTM margins & growth
        ttm_rev = ttm_gp = ttm_op = None
        if len(qs) >= 4:
            last4 = qs[-4:]
            if all(x["revenue"] is not None for x in last4):
                ttm_rev = sum(x["revenue"] for x in last4)
            if all(x["grossProfit"] is not None for x in last4):
                ttm_gp = sum(x["grossProfit"] for x in last4)
            if all(x["operatingIncome"] is not None for x in last4):
                ttm_op = sum(x["operatingIncome"] for x in last4)
        if ttm_rev is None and fys:
            ttm_rev = fys[-1]["revenue"]
            ttm_gp = fys[-1]["grossProfit"]
            ttm_op = fys[-1]["operatingIncome"]

        rev_growth = None
        eps_growth = None
        if len(qs) >= 8:
            c4, p4 = qs[-4:], qs[-8:-4]
            if all(x["revenue"] is not None for x in c4) and all(x["revenue"] is not None for x in p4):
                rev_growth = yoy_pct(sum(x["revenue"] for x in c4), sum(x["revenue"] for x in p4))
            if all(x["eps"] is not None for x in c4) and all(x["eps"] is not None for x in p4):
                eps_growth = yoy_pct(sum(x["eps"] for x in c4), sum(x["eps"] for x in p4))
        if eps_growth is None and len(sym_eps) >= 8:
            eps_growth = yoy_pct(sum(v for _, v in sym_eps[-4:]), sum(v for _, v in sym_eps[-8:-4]))
        if rev_growth is None and len(fys) >= 2:
            rev_growth = yoy_pct(fys[-1]["revenue"], fys[-2]["revenue"])
        if eps_growth is None and len(fys) >= 2:
            eps_growth = yoy_pct(fys[-1]["netIncome"], fys[-2]["netIncome"])

        gm = safe_div(ttm_gp, ttm_rev, 100.0, 1)
        om = safe_div(ttm_op, ttm_rev, 100.0, 1)
        cr = safe_div(inst.get("current_assets"), inst.get("current_liabilities"), 1.0, 2)
        dte = safe_div(
            inst.get("debt") if "debt" in inst else inst.get("total_liabilities"),
            inst.get("stockholders_equity"),
            1.0,
            2,
        )
        debt_ratio = fpct(m.get("liabilities_to_assets"), 1)
        if debt_ratio is None:
            debt_ratio = safe_div(inst.get("total_liabilities"), inst.get("total_assets"), 100.0, 1)

        metrics = {
            "marketCap": fnum(m.get("market_cap"), 0),
            "pe": fnum(m.get("pe"), 1),
            "pb": fnum(m.get("pb"), 2),
            "ps": fnum(m.get("ps"), 2),
            "roe": fpct(m.get("roe"), 1),
            "roa": fpct(m.get("roa"), 1),
            "grossMargin": gm,
            "operatingMargin": om,
            "netMargin": fpct(m.get("net_margin"), 1),
            "divYield": fpct(m.get("dividend_yield"), 2),
            "debtRatio": debt_ratio,
            "debtToEquity": dte,
            "currentRatio": cr,
            "revGrowth": rev_growth,
            "epsGrowth": eps_growth,
        }
        quarters_clean = [
            {"label": q["label"], "revenue": q["revenue"], "netIncome": q["netIncome"], "eps": q["eps"]}
            for q in qs[-12:]
        ]
        annuals_clean = [
            {"label": a["label"], "revenue": a["revenue"], "netIncome": a["netIncome"]}
            for a in fys[-5:]
        ]
        if all(v is None for v in metrics.values()) and not quarters_clean and not annuals_clean:
            continue

        as_of = str(m.get("date") or "")[:10]
        name = str(p.get("companyName") or "").strip()
        is_etf = 1 if p.get("isEtf") is True else 0
        rows_out.append((
            "us", sym, name, "USD", "", "", is_etf, as_of,
            json.dumps(metrics, separators=(",", ":")),
            json.dumps(quarters_clean, separators=(",", ":")),
            json.dumps(annuals_clean, separators=(",", ":")),
        ))
    print(f"Prepared us: {len(rows_out)} symbols in {time.time() - t0:.1f}s", flush=True)
    return rows_out


def main() -> None:
    t0 = time.time()
    all_rows = []
    all_rows.extend(_load_us())
    all_rows.extend(_load_cn_or_hk("cn", "CNY"))
    all_rows.extend(_load_cn_or_hk("hk", "HKD"))

    tmp_db = DB_PATH.with_suffix(".db.tmp")
    if tmp_db.exists():
        tmp_db.unlink()

    conn = sqlite3.connect(str(tmp_db))
    try:
        conn.execute("PRAGMA journal_mode=OFF")
        conn.execute("PRAGMA synchronous=OFF")
        conn.execute(
            """
            CREATE TABLE meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE profiles (
                market TEXT NOT NULL,
                symbol TEXT NOT NULL,
                name TEXT,
                currency TEXT,
                sector TEXT,
                industry TEXT,
                is_etf INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT,
                metrics_json TEXT NOT NULL,
                quarters_json TEXT NOT NULL,
                annuals_json TEXT NOT NULL,
                PRIMARY KEY (market, symbol)
            )
            """
        )
        conn.executemany(
            """
            INSERT OR REPLACE INTO profiles (
                market, symbol, name, currency, sector, industry, is_etf,
                updated_at, metrics_json, quarters_json, annuals_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            all_rows,
        )
        counts = defaultdict(int)
        for r in all_rows:
            counts[r[0]] += 1
        meta_rows = [
            ("source", "AlphaPilot"),
            ("imported_at", dt.datetime.now(dt.timezone.utc).isoformat()),
            ("counts", json.dumps(dict(counts))),
            ("total", str(len(all_rows))),
        ]
        conn.executemany("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", meta_rows)
        conn.commit()
    finally:
        conn.close()

    os.chmod(tmp_db, 0o644)
    os.replace(tmp_db, DB_PATH)
    size_mb = DB_PATH.stat().st_size / 1024 / 1024
    print(f"Built {DB_PATH} ({size_mb:.2f} MB, {len(all_rows)} profiles) in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
