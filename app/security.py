"""Hardening layer: SSRF-safe webhooks, request rate limiting, Cloudflare Access.

Three responsibilities, deliberately kept dependency-free except for the optional
PyJWT when Access verification is enabled:

1. ``webhook_error`` validates a user-supplied webhook URL: scheme, port, and
   every resolved address must be globally routable. It is called on creation
   *and* again right before dispatch, which defeats the usual "store now,
   resolve later" and DNS-rebinding tricks within one poll cycle.
2. ``RateLimitMiddleware`` bounds request volume per client, with tighter
   budgets for write endpoints and for ``/api/search`` (which fans out to Yahoo).
3. ``AccessGate`` verifies the ``Cf-Access-Jwt-Assertion`` header against the
   team's JWKS. Disabled unless CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD are set;
   once set it fails closed (missing PyJWT aborts startup instead of silently
   running unauthenticated).

The origin is expected to listen on 127.0.0.1 only. ``CF-Connecting-IP`` is
trusted solely when the TCP peer is loopback, i.e. cloudflared or an SSH tunnel.
"""
from __future__ import annotations

import ipaddress
import os
import socket
import threading
import time
from functools import partial
from urllib.parse import urlsplit

from starlette.concurrency import run_in_threadpool
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

try:  # optional, only needed when Cloudflare Access verification is enabled
    import jwt
    from jwt import PyJWKClient
except ImportError:  # pragma: no cover - exercised only on minimal installs
    jwt = None
    PyJWKClient = None


LOOPBACK = {"127.0.0.1", "::1", "localhost"}
DEFAULT_WEBHOOK_PORTS = (80, 443)
EXEMPT_PATHS = {"/healthz", "/favicon.ico"}
WRITE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}

# rule -> (requests, window seconds)
RATE_RULES = {
    "write": (30, 60.0),
    "search": (20, 60.0),
    "quotes": (90, 60.0),
    "read": (600, 60.0),
}


def _allowed_webhook_ports() -> set[int]:
    raw = os.environ.get("CHARTSITE_WEBHOOK_PORTS", "")
    ports = {int(p) for p in raw.replace(" ", "").split(",") if p.isdigit()}
    return ports or set(DEFAULT_WEBHOOK_PORTS)


def _is_public_address(ip: ipaddress._BaseAddress) -> bool:
    """Reject anything that is not a globally routable unicast address."""
    if not ip.is_global:
        return False
    if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast:
        return False
    if ip.is_reserved or ip.is_unspecified:
        return False
    return True


def webhook_error(url: str) -> str | None:
    """Return a human-readable rejection reason, or None when the URL is safe."""
    clean = (url or "").strip()
    if not clean:
        return None
    if len(clean) > 500:
        return "Webhook 链接过长"
    try:
        parts = urlsplit(clean)
    except ValueError:
        return "Webhook 链接格式无效"
    if parts.scheme not in ("http", "https"):
        return "Webhook 链接需以 http:// 或 https:// 开头"
    if not parts.hostname:
        return "Webhook 链接缺少主机名"
    if parts.username or parts.password:
        return "Webhook 链接不允许包含账号或密码"
    try:
        port = parts.port or (443 if parts.scheme == "https" else 80)
    except ValueError:
        return "Webhook 端口无效"

    allowed_ports = _allowed_webhook_ports()
    if port not in allowed_ports:
        return f"Webhook 端口 {port} 不在允许范围（{sorted(allowed_ports)}）"

    host = parts.hostname.strip("[]")
    try:
        literal = ipaddress.ip_address(host.split("%", 1)[0])
    except ValueError:
        literal = None
    if literal is not None:
        return None if _is_public_address(literal) else "Webhook 目标必须是公网地址"

    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        return f"Webhook 域名无法解析（{exc.strerror or exc}）"
    except OSError as exc:
        return f"Webhook 域名解析失败（{exc}）"
    if not infos:
        return "Webhook 域名没有解析结果"
    for info in infos:
        try:
            ip = ipaddress.ip_address(str(info[4][0]).split("%", 1)[0])
        except ValueError:
            continue
        if not _is_public_address(ip):
            return f"Webhook 解析到受限地址 {ip}"
    return None


class _Counters:
    """Thread-safe fixed-window counters with lazy garbage collection."""

    def __init__(self) -> None:
        self._hits: dict[tuple[str, str], tuple[float, int]] = {}
        self._lock = threading.Lock()
        self._last_gc = time.monotonic()

    def hit(self, rule: str, client: str, limit: int, window: float) -> tuple[bool, int]:
        now = time.monotonic()
        key = (rule, client)
        with self._lock:
            self._collect(now, window)
            start, count = self._hits.get(key, (now, 0))
            if now - start >= window:
                start, count = now, 0
            count += 1
            self._hits[key] = (start, count)
            retry = max(1, int(window - (now - start)) + 1)
        return count <= limit, retry

    def _collect(self, now: float, window: float) -> None:
        if now - self._last_gc < 60.0:
            return
        self._last_gc = now
        cutoff = now - max(window, 60.0) * 2
        for key in [k for k, (start, _) in self._hits.items() if start < cutoff]:
            self._hits.pop(key, None)


COUNTERS = _Counters()


def _client_ip(request: Request) -> str:
    peer = request.client.host if request.client else "unknown"
    if peer in LOOPBACK:
        forwarded = (request.headers.get("cf-connecting-ip") or "").strip()
        if forwarded:
            return forwarded[:64]
    return peer


def _rule_for(method: str, path: str) -> str:
    if path == "/api/search":
        return "search"
    if path == "/api/quotes":
        return "quotes"
    if method in WRITE_METHODS:
        return "write"
    return "read"


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Per-client fixed-window limiter plus conservative response headers."""

    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        if path not in EXEMPT_PATHS and request.method != "OPTIONS":
            rule = _rule_for(request.method, path)
            limit, window = RATE_RULES[rule]
            allowed, retry = COUNTERS.hit(rule, _client_ip(request), limit, window)
            if not allowed:
                return JSONResponse(
                    {"detail": "请求过于频繁，请稍后重试"},
                    status_code=429,
                    headers={"Retry-After": str(retry), "Cache-Control": "no-store"},
                )

        response: Response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        response.headers.setdefault(
            "Permissions-Policy", "geolocation=(), microphone=(), camera=()"
        )
        if path.startswith(("/api/", "/research/api/")):
            response.headers.setdefault("Cache-Control", "no-store")
        return response


class AccessGate(BaseHTTPMiddleware):
    """Reject requests without a valid Cloudflare Access JWT.

    Signature, issuer and audience are all verified; the JWKS is cached and
    refreshed on unknown key ids, so key rotation does not require a restart.
    """

    def __init__(self, app, team_domain: str, aud: str):
        super().__init__(app)
        self.team = team_domain.rstrip("/")
        self.aud = aud
        self.allow_local = os.environ.get("CHARTSITE_ACCESS_ALLOW_LOCAL", "1") != "0"
        self._jwks = PyJWKClient(
            f"{self.team}/cdn-cgi/access/certs", cache_keys=True, lifespan=300
        )

    def _verify(self, token: str) -> dict:
        signing_key = self._jwks.get_signing_key_from_jwt(token)
        return jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            audience=self.aud,
            issuer=self.team,
            options={"require": ["exp", "iat", "aud", "iss"]},
        )

    async def dispatch(self, request: Request, call_next):
        if request.url.path in EXEMPT_PATHS:
            return await call_next(request)
        peer = request.client.host if request.client else ""
        # A direct loopback connection (SSH tunnel, local curl) never passed
        # through the edge, so it carries no Cf-Connecting-IP and no Cf-Ray.
        # Either header being present means the request did traverse Cloudflare,
        # so the local shortcut must not apply even if the peer is loopback.
        if (
            self.allow_local
            and peer in LOOPBACK
            and not request.headers.get("cf-connecting-ip")
            and not request.headers.get("cf-ray")
        ):
            return await call_next(request)
        token = (request.headers.get("cf-access-jwt-assertion") or "").strip()
        if not token:
            return JSONResponse({"detail": "需要 Cloudflare Access 身份"}, status_code=403)
        try:
            await run_in_threadpool(self._verify, token)
        except Exception as exc:  # noqa: BLE001 - details are logged, not returned
            log_reason = type(exc).__name__
            return JSONResponse(
                {"detail": f"Access 令牌无效（{log_reason}）"}, status_code=403
            )
        return await call_next(request)


def access_gate_from_env():
    """Return a configured AccessGate factory, or None when Access is disabled."""
    team = (os.environ.get("CF_ACCESS_TEAM_DOMAIN") or "").strip().rstrip("/")
    aud = (os.environ.get("CF_ACCESS_AUD") or "").strip()
    if not team and not aud:
        return None
    if not (team and aud):
        raise RuntimeError(
            "CF_ACCESS_TEAM_DOMAIN 与 CF_ACCESS_AUD 必须同时设置，否则拒绝启动"
        )
    if not team.startswith("https://"):
        raise RuntimeError("CF_ACCESS_TEAM_DOMAIN 必须是 https://<team>.cloudflareaccess.com")
    if jwt is None:
        raise RuntimeError("已启用 Access 校验但缺少依赖：pip install 'PyJWT[crypto]'")
    return partial(AccessGate, team_domain=team, aud=aud)


def describe_security() -> dict:
    return {
        "access_gate": bool(os.environ.get("CF_ACCESS_AUD")),
        "access_allow_local": os.environ.get("CHARTSITE_ACCESS_ALLOW_LOCAL", "1") != "0",
        "webhook_ports": sorted(_allowed_webhook_ports()),
        "rate_rules": {k: f"{v[0]}/{int(v[1])}s" for k, v in RATE_RULES.items()},
    }
