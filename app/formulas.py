"""Synthetic formula instruments, e.g. ``FORMULA:INDEX:NDX/CMDTY:XAUUSD``.

Expressions are parsed with ``ast`` and evaluated by a tiny whitelisted walker.
Only numbers, + - * /, unary +/-, parentheses and symbol placeholders are allowed.
"""
from __future__ import annotations

import ast
import datetime as dt
import math
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from . import db, providers, universe, zh_names

PREFIX = "FORMULA:"
MAX_OPERANDS = 6
MAX_EXPR_LEN = 240
SOURCE = "合成公式"

_ALLOWED_BINOPS = (ast.Add, ast.Sub, ast.Mult, ast.Div)
_ALLOWED_UNARY = (ast.UAdd, ast.USub)
_WORD_RE = re.compile(r"[A-Za-z0-9_.:!^=]+")
_NUM_RE = re.compile(r"\d+(?:\.\d+)?|\.\d+")
_OPERATOR_CHARS = "/*+()"
_UTC8 = {"cn", "hk", "twse", "tpex", "cn_futures"}
_UTC9 = {"jp"}

# TradingView futures roots ("GC1!") -> ChartSite commodity codes.
_FUT_ROOTS = {
    "GC": "XAUUSD", "SI": "XAGUSD", "CL": "USOUSD", "BZ": "BRENT", "NG": "NG", "HG": "HG",
    "PL": "PL", "PA": "PA", "ES": "ES", "NQ": "NQ", "YM": "YM", "RTY": "RTY", "ZN": "ZN",
    "ZB": "ZB", "ZC": "CORN", "ZW": "WHEAT", "ZS": "SOYBEAN", "KC": "COFFEE", "SB": "SUGAR",
    "CC": "COCOA", "CT": "COTTON",
}
_ALIASES = {
    "XAU_SPOT": "XAUUSD", "XAG_SPOT": "XAGUSD",
    "LONDON_GOLD": "XAUUSD", "LONDON_SILVER": "XAGUSD",
    "GOLD": "XAUUSD", "XAU": "XAUUSD", "SILVER": "XAGUSD", "XAG": "XAGUSD",
    "USOIL": "USOUSD", "WTI": "USOUSD", "UKOIL": "BRENT", "SPX500": "SPX", "US500": "SPX",
    "NAS100": "NDX", "US100": "NDX", "US30": "DJI", "DJIA": "DJI", "USDX": "DXY",
    "UKX": "FTSE", "DE40": "DAX", "DEU40": "DAX", "HSI": "HSI", "NI225": "N225",
}
_CRYPTO_VENUES = {"BINANCE", "BYBIT", "OKX", "COINBASE", "BITSTAMP", "KRAKEN", "BITGET", "KUCOIN", "MEXC"}
_US_VENUES = {"NASDAQ", "NYSE", "AMEX", "ARCA", "NYSEARCA", "BATS", "CBOE", "OTC"}
_TV_VENUES = {
    "TVC", "OANDA", "FX", "FX_IDC", "FOREXCOM", "FXCM", "CAPITALCOM", "PEPPERSTONE", "ICE", "ICEUS",
    "COMEX", "NYMEX", "CBOT", "CME", "CME_MINI", "SP", "DJ", "INDEX", "CMDTY", "YIELD", "ECONOMICS",
    "SKILLING", "EIGHTCAP", "VANTAGE", "SAXO", "EASYMARKETS", "BLACKBULL",
}


# --------------------------------------------------------------------------- helpers

def _intervals_order() -> list[str]:
    return list(getattr(universe, "INTERVALS", None) or universe.YAHOO_INTERVALS)


def _is_number_token(text: str) -> bool:
    if not _NUM_RE.fullmatch(text):
        return False
    # 6+ digit integers are A-share codes (600519, 000807), not constants.
    return not (text.isdigit() and len(text) >= 6)


def _bare_candidates(rest: str) -> list[str]:
    raw = rest.strip()
    up = raw.upper()
    cands: list[str] = [raw]
    m = re.fullmatch(r"([A-Z]{1,3})1!", up)
    if m and m.group(1) in _FUT_ROOTS:
        up = _FUT_ROOTS[m.group(1)]
    up = _ALIASES.get(up, up)
    cands += [f"INDEX:{up}", f"CMDTY:{up}", f"YIELD:{up}"]
    if re.fullmatch(r"[A-Z]{6}", up):
        cands.append(f"FX:{up[:3]}/{up[3:]}")
    if "/" in up:
        cands.append(f"FX:{up}")
    if re.fullmatch(r"\d{6}", up):
        prefix = "sh" if up[0] in "69" else "bj" if up[0] in "48" else "sz"
        cands.append(f"{prefix}.{up}")
    elif re.fullmatch(r"\d{4}", up):
        cands.append(f"TWSE:{up}")
    cands.append(f"US:{up.replace('.', '-')}")
    cands.append(up)
    return cands


def _prefixed_candidates(prefix: str, rest: str) -> list[str]:
    p = prefix.upper()
    r = rest.strip()
    ru = r.upper()
    if p == "SSE":
        return [f"sh.{r}"]
    if p == "SZSE":
        return [f"sz.{r}"]
    if p == "BSE":
        return [f"bj.{r}"]
    if p == "HKEX":
        return [f"HK:{ru.zfill(5)}", f"HK:{ru}"]
    if p in {"TSE", "TYO"}:
        return [f"JP:{ru}"]
    if p == "LSE":
        return [f"EU:{ru}.L"]
    if p in {"XETR", "FWB", "XETRA"}:
        return [f"EU:{ru}.DE"]
    if p in {"TWSE", "TPEX"}:
        return [f"{p}:{ru}"]
    if p in _CRYPTO_VENUES:
        if ru.endswith(".P"):
            return [f"BINANCE-PERP:{ru[:-2]}"]
        return [ru]
    out: list[str] = []
    if p in _US_VENUES:
        out += [f"INDEX:{ru}", f"US:{ru.replace('.', '-')}"]
    if p in _US_VENUES or p in _TV_VENUES:
        out += _bare_candidates(r)
    return out


def _resolve_operand(token: str) -> dict | None:
    """Map a TradingView-style or ChartSite symbol to a ChartSite instrument."""
    t = (token or "").strip()
    if not t or t.upper().startswith(PREFIX):
        return None
    cands: list[str] = [t]
    prefix, sep, rest = t.partition(":")
    prefix = prefix.upper()
    if not sep:
        cands += _bare_candidates(t)
    elif rest:
        cands += _prefixed_candidates(prefix, rest)
    seen: set[str] = set()
    for cand in cands:
        if not cand or cand in seen:
            continue
        seen.add(cand)
        try:
            item = universe.resolve_instrument(cand)
        except Exception:
            item = None
        if item is not None and item.get("market") != "formula":
            return item
    if sep and prefix != "YF" and prefix not in _US_VENUES:
        return None
    bare = (rest if sep else t).strip().upper()
    yahoo_symbol = f"YF:{bare}"
    for sym, item in db.load_custom_symbols().items():
        if item.get("market") != "formula" and (
            (item.get("code") or "").upper() == bare or sym.upper() == yahoo_symbol
        ):
            return item
    if sep and prefix == "YF":
        return universe.resolve_instrument(f"YF:{rest.strip()}")
    if bare in zh_names.STATIC_ZH_NAMES:
        item = universe.resolve_instrument(yahoo_symbol)
        if item is not None:
            return item
    if not re.fullmatch(r"[A-Z0-9._^=-]{1,20}", bare) or _is_number_token(bare):
        return None
    for result in providers.search_yahoo_remote(bare, count=6):
        if (result.get("code") or "").upper() != bare and (result.get("symbol") or "").upper() != yahoo_symbol:
            continue
        item = universe.resolve_instrument(result["symbol"])
        if item is not None and item.get("market") != "formula":
            if (item.get("name") or "").upper() == bare:
                item = {**item, **{key: result[key] for key in ("name", "label") if result.get(key)}}
            return item
    return None


def _tokenize(expr: str) -> list[tuple[str, object]]:
    """Split into ('op', str) / ('num', str) / ('sym', instrument dict) tokens."""
    raw: list[tuple[str, str, int, int]] = []
    pos = 0
    while pos < len(expr):
        ch = expr[pos]
        if ch.isspace():
            pos += 1
            continue
        m = _WORD_RE.match(expr, pos)
        if m:
            raw.append(("word", m.group(), m.start(), m.end()))
            pos = m.end()
        elif ch in "+-*/()":
            raw.append(("op", ch, pos, pos + 1))
            pos += 1
        else:
            raise ValueError(f"公式含有不支持的字符: {ch}")

    out: list[tuple[str, object]] = []
    i = 0
    while i < len(raw):
        kind, text, _, _ = raw[i]
        if kind == "op":
            out.append(("op", text))
            i += 1
            continue
        # Longest join first so BRK-B, US:BRK-B or FX:USD/JPY stay single symbols.
        matched = False
        for span in (3, 2):
            j = i + 2 * (span - 1)
            if j >= len(raw):
                continue
            chain = raw[i:j + 1]
            ok = all(
                chain[k][0] == "word" if k % 2 == 0
                else chain[k][0] == "op" and chain[k][1] in "-/" and chain[k][2] == chain[k - 1][3]
                and chain[k + 1][2] == chain[k][3]
                for k in range(len(chain))
            )
            if not ok:
                continue
            joined = "".join(c[1] for c in chain)
            item = _resolve_operand(joined)
            if item is not None:
                out.append(("sym", item))
                i = j + 1
                matched = True
                break
        if matched:
            continue
        if _is_number_token(text):
            out.append(("num", text))
        else:
            item = _resolve_operand(text)
            if item is None:
                raise ValueError(f"无法识别品种: {text}")
            out.append(("sym", item))
        i += 1
    return out


def _short(item: dict) -> str:
    try:
        return universe._short_code(item) or item["symbol"]
    except Exception:
        return item["symbol"]


def _validate_tree(node: ast.AST) -> None:
    for sub in ast.walk(node):
        if isinstance(sub, (ast.Expression, ast.Name, ast.Load, ast.Attribute)):
            continue
        if isinstance(sub, ast.BinOp) and isinstance(sub.op, _ALLOWED_BINOPS):
            continue
        if isinstance(sub, _ALLOWED_BINOPS) or isinstance(sub, _ALLOWED_UNARY):
            continue
        if isinstance(sub, ast.UnaryOp) and isinstance(sub.op, _ALLOWED_UNARY):
            continue
        if (isinstance(sub, ast.Constant) and isinstance(sub.value, (int, float))
                and not isinstance(sub.value, bool)):
            continue
        raise ValueError("公式仅支持 + - * / 与括号")


def _dotted(node: ast.AST) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        return f"{_dotted(node.value)}.{node.attr}"
    raise ValueError("公式含有无效引用")


def _eval(node: ast.AST, env: dict[str, float]) -> float:
    if isinstance(node, ast.Expression):
        return _eval(node.body, env)
    if isinstance(node, ast.Constant):
        return float(node.value)
    if isinstance(node, (ast.Name, ast.Attribute)):
        return env[_dotted(node)]
    if isinstance(node, ast.UnaryOp):
        v = _eval(node.operand, env)
        return -v if isinstance(node.op, ast.USub) else v
    if isinstance(node, ast.BinOp):
        a, b = _eval(node.left, env), _eval(node.right, env)
        if isinstance(node.op, ast.Add):
            return a + b
        if isinstance(node.op, ast.Sub):
            return a - b
        if isinstance(node.op, ast.Mult):
            return a * b
        if isinstance(node.op, ast.Div):
            return a / b
    raise ValueError("公式含有不支持的运算")


def _safe_eval(tree: ast.AST, env: dict[str, float | None]) -> float | None:
    if any(v is None or not math.isfinite(v) for v in env.values()):
        return None
    try:
        value = _eval(tree, env)  # type: ignore[arg-type]
    except (ZeroDivisionError, OverflowError, KeyError, ValueError):
        return None
    return value if math.isfinite(value) else None


# --------------------------------------------------------------------------- parsing

def looks_like_formula(expr: str) -> bool:
    text = (expr or "").strip()
    if not text:
        return False
    if text.upper().startswith(PREFIX):
        return True
    has_op = any(c in text for c in _OPERATOR_CHARS)
    has_minus = "-" in text
    if not has_op and not has_minus:
        return False
    # A single known instrument (FX:USD/JPY, US:BRK-B, BTC-USD style) is not a formula.
    if _resolve_operand(text) is not None:
        return False
    if has_op:
        return True
    # Try spaced operators first so operands like BRK-B stay intact.
    spaced = re.split(r"\s+-\s*|\s*-\s+", text)
    for split in (spaced, text.split("-")):
        parts = [p.strip() for p in split]
        if (len(parts) >= 2 and all(parts) and any(not _is_number_token(p) for p in parts)
                and all(_is_number_token(p) or _resolve_operand(p) is not None for p in parts)):
            return True
    return False


def _compile(raw_expr: str) -> dict:
    raw = (raw_expr or "").strip()
    if raw.upper().startswith(PREFIX):
        raw = raw[len(PREFIX):].strip()
    if not raw:
        raise ValueError("公式不能为空")
    if len(raw) > MAX_EXPR_LEN:
        raise ValueError("公式过长")
    tokens = _tokenize(raw)

    placeholders: dict[str, str] = {}      # symbol -> placeholder
    operands: list[dict] = []
    py_parts: list[str] = []
    canon_parts: list[str] = []
    disp_parts: list[str] = []
    for kind, value in tokens:
        if kind == "op":
            op = str(value)
            py_parts.append(op)
            canon_parts.append(f" {op} " if op in "+-" else op)
            disp_parts.append(f" {op} " if op in "+-" else op)
        elif kind == "num":
            py_parts.append(str(value))
            canon_parts.append(str(value))
            disp_parts.append(str(value))
        else:
            item = value  # type: ignore[assignment]
            sym = item["symbol"]  # type: ignore[index]
            if sym not in placeholders:
                placeholders[sym] = f"v{len(placeholders)}"
                operands.append(item)  # type: ignore[arg-type]
                if len(operands) > MAX_OPERANDS:
                    raise ValueError(f"公式最多支持 {MAX_OPERANDS} 个品种")
            py_parts.append(placeholders[sym])
            canon_parts.append(sym)
            disp_parts.append(_short(item))  # type: ignore[arg-type]
    if not operands:
        raise ValueError("公式至少需要包含 1 个品种")
    try:
        tree = ast.parse(" ".join(py_parts), mode="eval")
    except SyntaxError as exc:
        raise ValueError("公式语法错误") from exc
    _validate_tree(tree)

    canonical = PREFIX + "".join(canon_parts).strip()
    display = "".join(disp_parts).strip()
    order = _intervals_order()
    sets = [set(op.get("intervals") or []) for op in operands]
    common = set.intersection(*sets) if sets else set()
    first = list(operands[0].get("intervals") or [])
    intervals = [i for i in order if i in common] + [i for i in first if i in common and i not in order]
    if not intervals:
        intervals = ["1d"]
    meta = {
        "symbol": canonical,
        "code": display,
        "name": display,
        "label": display,
        "market": "formula",
        "source": SOURCE,
        "intervals": intervals,
        "operands": [
            {"symbol": op["symbol"], "name": op.get("name") or op["symbol"],
             "market": op.get("market"), "placeholder": placeholders[op["symbol"]]}
            for op in operands
        ],
        "displayExpr": display,
        "chart": "candles",
    }
    return {"meta": meta, "tree": tree, "items": {placeholders[o["symbol"]]: o for o in operands}}


def parse_formula(raw_expr: str) -> dict:
    return dict(_compile(raw_expr)["meta"])


_CACHE: dict[str, tuple[float, dict]] = {}
_CACHE_LOCK = threading.Lock()
_CACHE_TTL = 120.0


def _compiled(symbol: str) -> dict:
    now = time.monotonic()
    with _CACHE_LOCK:
        hit = _CACHE.get(symbol)
        if hit and now - hit[0] < _CACHE_TTL:
            return hit[1]
    value = _compile(symbol)
    with _CACHE_LOCK:
        if len(_CACHE) > 256:
            _CACHE.clear()
        _CACHE[symbol] = (now, value)
    return value


def resolve_formula_instrument(symbol: str) -> dict | None:
    if not symbol or not symbol.startswith(PREFIX):
        return None
    try:
        return dict(_compiled(symbol)["meta"])
    except Exception:
        return None


# --------------------------------------------------------------------------- bars

def _tz_offset(market: str) -> dt.timezone:
    if market in _UTC8:
        return dt.timezone(dt.timedelta(hours=8))
    if market in _UTC9:
        return dt.timezone(dt.timedelta(hours=9))
    return dt.timezone.utc


def _date_key(ts_ms: int, market: str) -> str:
    return dt.datetime.fromtimestamp(ts_ms // 1000, tz=_tz_offset(market)).strftime("%Y-%m-%d")


def _step_seconds(interval: str) -> int | None:
    from .intervals import parse_interval

    count, unit, _ = parse_interval(interval)
    if unit == "m":
        return count * 60
    if unit == "h":
        return count * 3600
    return None


def _align(series: dict[str, list[dict]], markets: dict[str, str], step: int | None,
           max_fill: int) -> list[tuple[int, dict[str, dict], int]]:
    """Return [(timestamp_ms, {placeholder: bar}, real_operand_count)] in time order."""
    keyed: dict[str, dict] = {}
    first_ts: dict = {}
    for name, bars in series.items():
        table: dict = {}
        for bar in bars:
            ts = int(bar["timestamp"])
            key = ts // 1000 // step * step if step else _date_key(ts, markets[name])
            table[key] = bar
            first_ts.setdefault(key, ts if step is None else key * 1000)
        keyed[name] = table
    timeline = sorted(first_ts)
    out: list[tuple[int, dict[str, dict], int]] = []
    last: dict[str, dict | None] = {n: None for n in series}
    gap: dict[str, int] = {n: 0 for n in series}
    for key in timeline:
        row: dict[str, dict] = {}
        real = 0
        for name, table in keyed.items():
            bar = table.get(key)
            if bar is not None:
                last[name], gap[name] = bar, 0
                row[name] = bar
                real += 1
            elif last[name] is not None and gap[name] < max_fill:
                gap[name] += 1
                row[name] = last[name]  # type: ignore[assignment]
            else:
                gap[name] += 1
        if len(row) != len(series):
            continue
        if step is None and real < len(series):
            # Daily+: weekend dates exist only for 24/7 operands, skip them.
            if dt.date.fromisoformat(str(key)).weekday() >= 5:
                continue
        out.append((first_ts[key], row, real))
    return out


def load_formula_bars(symbol: str, interval: str, limit: int) -> tuple[list[dict], bool]:
    from . import history

    compiled = _compiled(symbol)
    items: dict[str, dict] = compiled["items"]
    tree = compiled["tree"]
    step = _step_seconds(interval)
    fetch = min(10000, int(limit) + 60)

    unique: dict[str, str] = {}
    for name, item in items.items():
        unique.setdefault(item["symbol"], name)
    with ThreadPoolExecutor(max_workers=min(6, len(unique)) or 1, thread_name_prefix="formula") as pool:
        jobs = {sym: pool.submit(history.load_bars, items[name], interval, fetch)
                for sym, name in unique.items()}
        results = {sym: job.result() for sym, job in jobs.items()}

    stale = any(bool(res[1]) for res in results.values())
    series = {name: results[item["symbol"]][0] for name, item in items.items()}
    if any(not bars for bars in series.values()):
        return [], stale
    markets = {name: str(item.get("market") or "") for name, item in items.items()}
    rows = _align(series, markets, step, max_fill=2 if step else 1)

    bars: list[dict] = []
    for ts, row, _ in rows:
        env = {k: {name: float(bar[k]) for name, bar in row.items()}
               for k in ("open", "high", "low", "close")}
        op = _safe_eval(tree, env["open"])
        cl = _safe_eval(tree, env["close"])
        if op is None or cl is None:
            continue
        values = [op, cl]
        for k in ("high", "low"):
            v = _safe_eval(tree, env[k])
            if v is not None:
                values.append(v)
        bars.append({"timestamp": int(ts), "open": op, "high": max(values), "low": min(values),
                     "close": cl, "volume": 0, "turnover": 0})
    bars.sort(key=lambda b: b["timestamp"])
    return bars[-limit:], stale


def get_formula_quote(symbol: str) -> dict | None:
    from . import quotes

    try:
        compiled = _compiled(symbol)
    except Exception:
        return None
    items: dict[str, dict] = compiled["items"]
    tree = compiled["tree"]
    syms = list(dict.fromkeys(item["symbol"] for item in items.values()))
    data = quotes.get_quotes(syms)

    def field(name: str) -> dict[str, float | None]:
        return {ph: quotes.number((data.get(item["symbol"]) or {}).get(name)) for ph, item in items.items()}

    price = _safe_eval(tree, field("price"))
    if price is None:
        return None
    prev = _safe_eval(tree, field("prevClose"))
    opening = _safe_eval(tree, field("open"))
    hi = _safe_eval(tree, field("high"))
    lo = _safe_eval(tree, field("low"))
    highs = [v for v in (price, opening, hi, lo) if v is not None]
    change = price - prev if prev is not None else None
    return {
        "price": price,
        "prevClose": prev,
        "change": change,
        "changePct": change / prev * 100 if change is not None and prev else None,
        "open": opening,
        "high": max(highs),
        "low": min(highs),
        "source": SOURCE,
        "ts": int(time.time() * 1000),
    }
