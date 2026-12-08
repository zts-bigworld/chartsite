"""Long-only weighted-cost portfolio accounting and current FX valuation."""
from __future__ import annotations

import math
import logging
import time
from decimal import Decimal

from . import db, quotes
from .universe import resolve_instrument

CURRENCIES = {"USD", "CNY", "HKD", "TWD"}
FX_DEFAULTS = {"CNY": 7.25, "HKD": 7.78, "TWD": 32.5}
log = logging.getLogger(__name__)


def _number(value):
    if isinstance(value, bool):
        return None
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def _ledger(trades: list[dict]) -> dict:
    """Replay the DB's (trade_ts, id) order; reject shorts and mixed currencies."""
    for row in trades:
        if not isinstance(row, dict):
            raise ValueError("交易必须是对象")
        if not isinstance(row.get("symbol"), str) or not row["symbol"].strip():
            raise ValueError("交易缺少 symbol")
        if row.get("side") not in ("buy", "sell"):
            raise ValueError("side 必须为 buy 或 sell")
        if not isinstance(row.get("currency", "USD"), str) or row.get("currency", "USD") not in CURRENCIES:
            raise ValueError("currency 必须为 USD/CNY/HKD/TWD")
        for field in ("qty", "price", "fee"):
            value = _number(row.get(field, 0 if field == "fee" else None))
            if value is None or (value < 0 if field == "fee" else value <= 0):
                raise ValueError(f"{field} 必须为有限{'非负' if field == 'fee' else '正'}数")
        ts = row.get("trade_ts")
        if _number(ts) is None or ts != int(ts) or ts < 0:
            raise ValueError("trade_ts 必须为非负整数毫秒时间戳")
        if not isinstance(row.get("id", ""), str):
            raise ValueError("交易 id 必须为字符串")
    ledger = {}
    for row in sorted(trades, key=lambda r: (r["trade_ts"], r.get("id", ""))):
        symbol, currency = row["symbol"], row.get("currency", "USD")
        state = ledger.setdefault(symbol, dict(qty=Decimal(0), cost=Decimal(0),
                                              realized=Decimal(0), currency=currency, trades=[]))
        if state["currency"] != currency:
            raise ValueError(f"{symbol}: 同一品种的交易币种必须一致")
        qty, price, fee = (Decimal(str(row.get(k, 0))) for k in ("qty", "price", "fee"))
        if row["side"] == "buy":
            state["qty"] += qty
            state["cost"] += qty * price + fee
        else:
            if qty > state["qty"]:
                raise ValueError(f"{symbol}: 卖出数量超过当时持仓")
            carried = state["cost"] * qty / state["qty"]
            state["realized"] += qty * price - fee - carried
            state["qty"] -= qty
            state["cost"] = state["cost"] - carried if state["qty"] else Decimal(0)
        state["trades"].append(dict(row))
        if any(not math.isfinite(float(state[k])) for k in ("qty", "cost", "realized")):
            raise ValueError(f"{symbol}: 交易金额超出支持范围")
    return ledger


def validate_trades(trades: list[dict]) -> None:
    """Validate a proposed complete ledger before a create/delete is persisted."""
    _ledger(trades)


def _safe_quotes(symbols: list[str]) -> dict:
    if not symbols:
        return {}
    try:
        return quotes.get_quotes(symbols)
    except Exception as exc:
        log.warning("Portfolio quote batch unavailable: %s", exc)
        return {}


def _summary(ledger: dict, base_currency: str) -> dict:
    if base_currency not in {"USD", "CNY"}:
        raise ValueError("base_currency 必须为 USD 或 CNY")
    active = [symbol for symbol, state in ledger.items() if state["qty"]]
    batch = _safe_quotes(active)
    fx_batch = _safe_quotes([f"FX:USD/{ccy}" for ccy in FX_DEFAULTS])
    rates, fallback = {"USD": 1.0}, []
    for ccy, default in FX_DEFAULTS.items():
        rate = _number((fx_batch.get(f"FX:USD/{ccy}") or {}).get("price"))
        rates[ccy] = rate if rate is not None and rate > 0 else default
        if rate is None or rate <= 0:
            fallback.append(ccy)
    factors = {ccy: rates[base_currency] / rate for ccy, rate in rates.items()}
    positions = []
    realized = sum(float(s["realized"]) * factors[s["currency"]] for s in ledger.values())
    for symbol in active:
        state = ledger[symbol]
        qty, cost = float(state["qty"]), float(state["cost"])
        quote = batch.get(symbol) or {}
        price = _number(quote.get("price"))
        if price is not None and price < 0:
            price = None
        value = qty * price if price is not None else None
        pnl = value - cost if value is not None else None
        factor = factors[state["currency"]]
        item = resolve_instrument(symbol) or {}
        positions.append(dict(symbol=symbol, name=item.get("name") or symbol,
                              qty=qty, currency=state["currency"], avgCost=cost / qty,
                              costBasis=cost, price=price, marketValue=value,
                              unrealizedPnl=pnl, unrealizedPct=pnl / cost * 100 if pnl is not None and cost else None,
                              realizedPnl=float(state["realized"]), costBasisBase=cost * factor,
                              marketValueBase=value * factor if value is not None else None,
                              unrealizedPnlBase=pnl * factor if pnl is not None else None,
                              realizedPnlBase=float(state["realized"]) * factor,
                              quoteMissing=price is None, quoteStale=bool(quote.get("stale"))))
    complete = all(not p["quoteMissing"] for p in positions)
    cost = sum(p["costBasisBase"] for p in positions)
    value = sum(p["marketValueBase"] for p in positions) if complete else None
    pnl = value - cost if value is not None else None
    for p in positions:
        p["weightPct"] = p["marketValueBase"] / value * 100 if value else (0.0 if complete else None)
    positions.sort(key=lambda p: p["marketValueBase"] or 0, reverse=True)
    return dict(baseCurrency=base_currency, updatedAt=int(time.time() * 1000),
                fxRates=rates, fxFallbackCurrencies=fallback, valuationComplete=complete,
                positions=positions,
                totals=dict(marketValue=value, costBasis=cost, unrealizedPnl=pnl,
                            unrealizedPct=pnl / cost * 100 if pnl is not None and cost else (0.0 if complete else None),
                            realizedPnl=realized, totalPnl=pnl + realized if pnl is not None else None),
                allocation=[dict(symbol=p["symbol"], name=p["name"], marketValue=p["marketValueBase"],
                                 weightPct=p["weightPct"]) for p in positions])


def get_portfolio_summary(base_currency: str = "USD") -> dict:
    return _summary(_ledger(db.list_portfolio_trades(limit=1000)), base_currency)


def get_symbol_position(symbol: str) -> dict:
    ledger = _ledger(db.list_portfolio_trades(symbol=symbol, limit=1000))
    state = ledger.get(symbol)
    summary = _summary(ledger, "USD")
    position = next((p for p in summary["positions"] if p["symbol"] == symbol), None)
    if position is None:
        item = resolve_instrument(symbol) or {}
        currency = state["currency"] if state else {"cn": "CNY", "hk": "HKD", "twse": "TWD", "tpex": "TWD"}.get(item.get("market"), "USD")
        position = dict(symbol=symbol, name=item.get("name") or symbol, avgCost=0.0,
                        qty=0.0, currency=currency, unrealizedPct=0.0,
                        realizedPnl=float(state["realized"]) if state else 0.0)
    return {**position, "trades": state["trades"] if state else []}
