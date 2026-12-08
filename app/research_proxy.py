"""Stream Research Agent traffic through ChartSite's existing middleware."""

import logging
import os
from urllib.parse import quote, unquote

import httpx
from anyio import CancelScope
from fastapi import APIRouter, Request
from starlette.background import BackgroundTask
from starlette.datastructures import Headers
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
from starlette.types import Receive, Scope, Send

from .security import LOOPBACK, WRITE_METHODS

router = APIRouter()
log = logging.getLogger(__name__)

_REQUEST_HEADERS = {
    "accept", "content-type", "authorization", "x-access-token", "range",
    "if-none-match", "if-modified-since", "user-agent",
}
_RESPONSE_HEADERS = {
    "content-type", "content-disposition", "cache-control", "etag", "last-modified",
    "www-authenticate", "x-content-type-options", "referrer-policy", "accept-ranges", "content-range",
    "x-total-count", "x-existing-run",
}
_UNAVAILABLE = "研报服务暂不可用，请稍后重试"
_UNAVAILABLE_HTML = """<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>研报服务暂不可用</title>
<style>
body { color-scheme: dark; margin: 0; background: #101417; color: #e6edf0;
       font: 16px/1.6 system-ui, sans-serif; }
main { max-width: 36rem; margin: 10vh auto; padding: 1.5rem; }
a { color: #79e0cd; margin-inline-end: 1rem; }
button { padding: .3rem .8rem; border: 1px solid #79e0cd; border-radius: .4rem;
         background: #192e2e; color: #79e0cd; font: inherit; cursor: pointer; }
</style>
<main>
  <h1>研报服务暂不可用</h1>
  <p>请稍后重试。</p>
  <a href="/">返回看盘</a><button type="button" onclick="location.reload()">重试</button>
</main>
</html>"""

_upstream: httpx.URL | None = None
_client: httpx.AsyncClient | None = None


def init_research_proxy() -> None:
    global _upstream, _client
    try:
        upstream = httpx.URL(os.environ.get("RESEARCH_UPSTREAM_URL", "http://127.0.0.1:8090").rstrip("/"))
        if (upstream.scheme not in {"http", "https"} or upstream.host not in LOOPBACK
                or upstream.userinfo or upstream.query or upstream.fragment):
            raise ValueError
    except (httpx.InvalidURL, ValueError):
        log.error("RESEARCH_UPSTREAM_URL must be a loopback HTTP(S) URL without credentials, query or fragment")
        _upstream = None
        return
    _upstream = upstream.copy_with(query=None, fragment=None)
    if _client is None:
        _client = httpx.AsyncClient(
            limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
            timeout=httpx.Timeout(connect=5.0, read=180.0, write=60.0, pool=10.0),
            follow_redirects=False,
            trust_env=False,
        )


async def close_research_proxy() -> None:
    global _upstream, _client
    client, _client = _client, None
    _upstream = None
    if client is not None:
        await client.aclose()


def set_client_for_tests(client: httpx.AsyncClient) -> None:
    """Inject a mock client before startup. Shutdown owns its cleanup."""
    global _client
    _client = client


def _forward_headers(headers: Headers | httpx.Headers, allowed: set[str]) -> dict[str, str]:
    connection = {
        token.strip().lower()
        for name, value in headers.items() if name.lower() == "connection"
        for token in value.split(",")
    }
    return {name: headers[name] for name in allowed - connection if name in headers}


def _unavailable(subpath: str) -> Response:
    if subpath.startswith("api/"):
        return JSONResponse({"detail": _UNAVAILABLE}, status_code=503, headers={"Cache-Control": "no-store"})
    if not subpath:
        return HTMLResponse(_UNAVAILABLE_HTML, status_code=503, headers={
            "Cache-Control": "no-cache", "Referrer-Policy": "no-referrer",
        })
    return Response(status_code=503, headers={"Cache-Control": "no-store"})


class _UpstreamResponse(StreamingResponse):
    def __init__(self, upstream: httpx.Response, headers: dict[str, str]):
        self.upstream = upstream
        super().__init__(
            upstream.aiter_bytes(), status_code=upstream.status_code,
            headers=headers, background=BackgroundTask(upstream.aclose),
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            # A downstream disconnect can skip the background task.
            if not self.upstream.is_closed:
                with CancelScope(shield=True):
                    await self.upstream.aclose()


@router.get("/research", include_in_schema=False)
async def research_redirect(request: Request) -> RedirectResponse:
    query = "?" + request.url.query if request.url.query else ""
    return RedirectResponse("/research/" + query, status_code=307)


@router.api_route(
    "/research/{subpath:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
    include_in_schema=False,
)
async def research(request: Request, subpath: str) -> Response:
    if ".." in unquote(subpath).replace("\\", "/").split("/"):
        return JSONResponse({"detail": "无效的研报路径"}, status_code=400, headers={"Cache-Control": "no-store"})

    client, upstream = _client, _upstream
    if client is None or upstream is None:
        return _unavailable(subpath)

    path = upstream.raw_path.rstrip(b"/") + b"/" + quote(subpath).encode("ascii")
    query = request.scope["query_string"]
    url = upstream.copy_with(raw_path=path + (b"?" + query if query else b""))
    headers = _forward_headers(request.headers, _REQUEST_HEADERS)
    token = os.environ.get("RESEARCH_ACCESS_TOKEN", "").strip()
    if token:
        headers["x-access-token"] = token
    headers.update({"accept-encoding": "identity", "x-forwarded-prefix": "/research"})
    body = request.stream() if request.method in WRITE_METHODS else None
    # Building the request directly avoids merging the shared client's cookies.
    outbound = httpx.Request(request.method, url, headers=headers, content=body)
    try:
        response = await client.send(outbound, stream=True)
    except (httpx.ConnectError, httpx.TimeoutException, httpx.RemoteProtocolError):
        return _unavailable(subpath)

    response_headers = _forward_headers(response.headers, _RESPONSE_HEADERS)
    if not subpath:
        response_headers["cache-control"] = "no-cache"
    elif subpath.startswith("api/"):
        response_headers["cache-control"] = "no-store"
    elif subpath.startswith("static/"):
        response_headers.setdefault("cache-control", "public, max-age=3600")
    return _UpstreamResponse(response, response_headers)
