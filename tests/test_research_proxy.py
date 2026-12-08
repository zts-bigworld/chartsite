"""Offline coverage for the research router and ChartSite's middleware stack."""

import gzip
from contextlib import contextmanager
from email.parser import BytesParser
from email.policy import default
from time import time
from types import SimpleNamespace

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from starlette.middleware import Middleware

from app import main, research_proxy, security


@pytest.fixture
def portal(monkeypatch):
    monkeypatch.delenv("RESEARCH_UPSTREAM_URL", raising=False)
    monkeypatch.delenv("RESEARCH_ACCESS_TOKEN", raising=False)
    monkeypatch.setattr(security, "COUNTERS", security._Counters())
    for module, name in (
        (main.db, "init_db"), (main.alerts, "start_alert_worker"), (main.news, "start_news_worker"),
        (main.screener, "start_screener_worker"), (main.radar, "start_radar_worker"),
        (main.realtime, "start_prewarm_worker"),
    ):
        monkeypatch.setattr(module, name, lambda: None)

    async def skip_realtime():
        pass

    monkeypatch.setattr(main.realtime, "start_realtime_loops", skip_realtime)

    @contextmanager
    def start(upstream, *, gate=False, transport=httpx.MockTransport):
        app = main.app
        middleware = [entry for entry in app.user_middleware if entry.cls is not main._gate]
        if gate:
            middleware.insert(1, Middleware(security.AccessGate, team_domain="https://team.example.test", aud="offline"))

        proxied = httpx.AsyncClient(transport=transport(upstream), trust_env=False)
        research_proxy.set_client_for_tests(proxied)
        with monkeypatch.context() as config:
            config.setattr(app, "user_middleware", middleware)
            config.setattr(app, "middleware_stack", None)
            with TestClient(app, client=("127.0.0.1", 50000)) as client:
                yield client
        assert proxied.is_closed

    return start


def unexpected_upstream(request):
    pytest.fail(f"Unexpected upstream request to {request.url.path}")


def test_redirect_preserves_query(portal):
    with portal(unexpected_upstream) as client:
        response = client.get("/research?tab=feed&q=NVDA", follow_redirects=False)
    assert response.status_code == 307
    assert response.headers["Location"] == "/research/?tab=feed&q=NVDA"


@pytest.mark.parametrize("browser_headers", [{}, {"X-Access-Token": "browser-token"}])
def test_server_token_and_research_response_headers(portal, monkeypatch, browser_headers):
    monkeypatch.setenv("RESEARCH_ACCESS_TOKEN", "  server-token  ")

    def upstream(request):
        assert request.headers.get_list("x-access-token") == ["server-token"]
        return httpx.Response(200, headers={"X-Total-Count": "1952", "X-Existing-Run": "42"})

    with portal(upstream) as client:
        response = client.get("/research/api/status", headers=browser_headers)
    assert response.status_code == 200
    assert response.headers["X-Total-Count"] == "1952"
    assert response.headers["X-Existing-Run"] == "42"


def test_html_stream_preserves_safe_headers_and_closes(portal):
    class Page(httpx.AsyncByteStream):
        closed = False

        async def __aiter__(self):
            yield b"<h1>Alpha"
            yield b" Desk</h1>"

        async def aclose(self):
            self.closed = True

    stream = Page()

    def upstream(request):
        assert str(request.url) == "http://127.0.0.1:8090/"
        return httpx.Response(200, stream=stream, headers={
            "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public",
            "Connection": "keep-alive, ETag", "Keep-Alive": "timeout=5",
            "Transfer-Encoding": "chunked", "Content-Length": "999", "Content-Encoding": "identity",
            "Server": "internal", "Date": "Sat, 05 Dec 2026 12:00:00 GMT",
            "ETag": '"hop-by-hop"', "Referrer-Policy": "no-referrer",
        })

    with portal(upstream) as client:
        response = client.get("/research/", headers={"Accept-Encoding": "identity"})
        assert stream.closed
    assert response.status_code == 200
    assert response.text == "<h1>Alpha Desk</h1>"
    assert response.headers["Content-Type"] == "text/html; charset=utf-8"
    assert response.headers["Cache-Control"] == "no-cache"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["Referrer-Policy"] == "no-referrer"
    assert not {"connection", "keep-alive", "transfer-encoding", "content-length", "content-encoding",
                "server", "date", "etag"}.intersection(response.headers)


@pytest.mark.parametrize("cache_control", [None, "public, max-age=600"])
def test_static_cache_and_conditional_request(portal, cache_control):
    def upstream(request):
        assert request.url.raw_path == b"/static/app.js?v=3"
        headers = {"Content-Type": "text/javascript", "ETag": '"app-v3"',
                   "Last-Modified": "Sat, 05 Dec 2026 12:00:00 GMT"}
        if cache_control:
            headers["Cache-Control"] = cache_control
        if request.headers.get("if-none-match") == headers["ETag"]:
            assert request.headers["if-modified-since"] == headers["Last-Modified"]
            return httpx.Response(304, headers=headers)
        return httpx.Response(200, content=b"const loaded = true;", headers=headers)

    with portal(upstream) as client:
        response = client.get("/research/static/app.js?v=3")
        assert response.status_code == 200
        assert response.text == "const loaded = true;"
        assert response.headers["Cache-Control"] == (cache_control or "public, max-age=3600")
        cached = client.get("/research/static/app.js?v=3", headers={
            "If-None-Match": response.headers["ETag"], "If-Modified-Since": response.headers["Last-Modified"],
        })
    assert cached.status_code == 304
    assert cached.content == b""
    assert cached.headers["ETag"] == '"app-v3"'


def test_api_strips_browser_and_upstream_cookies_and_forwards_auth(portal):
    def upstream(request):
        assert request.url.raw_path == b"/api/status?q=A%2FB%2BC&part=1&part=2"
        assert request.headers["host"] == "127.0.0.1:8090"
        assert request.headers["accept-encoding"] == "identity"
        assert request.headers["x-forwarded-prefix"] == "/research"
        assert request.headers["x-access-token"] == "research-token"
        assert request.headers["authorization"] == "Bearer research-token"
        assert not {"cookie", "cf-access-jwt-assertion", "connection", "user-agent"}.intersection(request.headers)
        return httpx.Response(200, json={"ready": True}, headers={
            "Cache-Control": "public", "Set-Cookie": "upstream=ignored; Path=/",
        })

    with portal(upstream) as client:
        for _ in range(2):
            response = client.get("/research/api/status?q=A%2FB%2BC&part=1&part=2", headers={
                "Host": "charts.example.test", "Cookie": "browser=private",
                "Cf-Access-Jwt-Assertion": "edge-token", "X-Forwarded-Prefix": "/forged",
                "X-Access-Token": "research-token", "Authorization": "Bearer research-token",
                "Connection": "User-Agent", "User-Agent": "drop-because-hop-by-hop",
            })
            assert response.status_code == 200
            assert response.json() == {"ready": True}
            assert response.headers["Cache-Control"] == "no-store"
            assert "Set-Cookie" not in response.headers


def test_multipart_upload_streams_to_upstream(portal):
    class CheckStream(httpx.MockTransport):
        async def handle_async_request(self, request):
            assert isinstance(request.stream, httpx.AsyncByteStream)
            assert not isinstance(request.stream, httpx.ByteStream)
            assert request.headers["Transfer-Encoding"] == "chunked"
            return await super().handle_async_request(request)

    pdf = b"%PDF-1.6\r\n\x00\xff\r\n%%EOF"

    def upstream(request):
        assert (request.method, request.url.path) == ("POST", "/api/ingest/pdf")
        content_type = request.headers["Content-Type"].encode("ascii")
        form = BytesParser(policy=default).parsebytes(b"Content-Type: " + content_type + b"\r\n\r\n" + request.content)
        parts = {part.get_param("name", header="content-disposition"): part for part in form.iter_parts()}
        assert parts["file"].get_filename() == "report.pdf"
        assert parts["file"].get_content_type() == "application/pdf"
        assert parts["file"].get_payload(decode=True) == pdf
        assert parts["title"].get_payload(decode=True) == b"NVDA"
        return httpx.Response(201, json={"document": {"id": 42}})

    with portal(upstream, transport=CheckStream) as client:
        response = client.post("/research/api/ingest/pdf", files={"file": ("report.pdf", pdf, "application/pdf")},
                               data={"title": "NVDA"})
    assert response.status_code == 201
    assert response.json() == {"document": {"id": 42}}
    assert response.headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize("failure", [httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout,
                                     httpx.RemoteProtocolError])
def test_unavailable_upstream_isolated_from_chart_routes(portal, failure):
    def upstream(request):
        raise failure("private upstream error", request=request)

    with portal(upstream) as client:
        api = client.get("/research/api/status")
        page = client.get("/research/")
        health = client.get("/healthz")
        chart = client.get("/")
        assert health.status_code == chart.status_code == 200
        assert health.json() == {"ok": True}
        assert 'id="chart"' in chart.text
    assert api.status_code == page.status_code == 503
    assert api.headers["Cache-Control"] == "no-store"
    assert api.json() == {"detail": "研报服务暂不可用，请稍后重试"}
    assert page.headers["Cache-Control"] == "no-cache"
    assert page.headers["Content-Type"].startswith("text/html")
    assert 'href="/">返回看盘</a>' in page.text
    assert '<button type="button" onclick="location.reload()">重试</button>' in page.text
    assert "private upstream error" not in page.text


@pytest.mark.parametrize("path", ["%2E%2E/etc/passwd", "folder/%2E%2E%2Fother", "%252e%252e/etc/passwd",
                                  "folder%5c..%5cother"])
def test_rejects_path_traversal(portal, path):
    with portal(unexpected_upstream) as client:
        response = client.get("/research/" + path)
    assert response.status_code == 400


@pytest.mark.parametrize("url", ["http://example.test:8090", "http://localhost.example.test",
                                 "http://127.0.0.1@example.test", "file://localhost/static"])
def test_rejects_non_loopback_upstream(portal, monkeypatch, url):
    monkeypatch.setenv("RESEARCH_UPSTREAM_URL", url)
    with portal(unexpected_upstream) as client:
        assert client.get("/research/api/status").status_code == 503
        assert client.get("/").status_code == 200


def test_access_gate_applies_to_chart_and_research(portal, monkeypatch):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    claims = {"iss": "https://team.example.test", "sub": "tester", "iat": int(time()), "exp": int(time()) + 300}
    valid = jwt.encode({**claims, "aud": "offline"}, key, algorithm="RS256")
    invalid = jwt.encode({**claims, "aud": "other"}, key, algorithm="RS256")

    def signing_key(self, token):
        return SimpleNamespace(key=key.public_key())

    monkeypatch.setattr(security.PyJWKClient, "get_signing_key_from_jwt", signing_key)
    monkeypatch.setenv("CHARTSITE_ACCESS_ALLOW_LOCAL", "1")

    def upstream(request):
        assert "Cf-Access-Jwt-Assertion" not in request.headers
        return httpx.Response(200, json={"research": True})

    paths = ("/", "/api/system/prewarm", "/research/", "/research/api/status")
    with portal(upstream, gate=True) as client:
        for path in paths:
            assert client.get(path).status_code == 200
            for edge in ({"Cf-Ray": "test-ray"}, {"Cf-Connecting-Ip": "192.0.2.10"}):
                blocked = client.get(path, headers=edge)
                assert blocked.status_code == 403
                assert blocked.headers["X-Frame-Options"] == "DENY"
                if "/api/" in path:
                    assert blocked.headers["Cache-Control"] == "no-store"
            assert client.get(path, headers={"Cf-Ray": "test-ray", "Cf-Access-Jwt-Assertion": invalid}).status_code == 403
            assert client.get(path, headers={"Cf-Ray": "test-ray", "Cf-Access-Jwt-Assertion": valid}).status_code == 200
        assert client.get("/healthz", headers={"Cf-Ray": "test-ray"}).status_code == 200


def test_upstream_compression_is_decoded_before_chartsite_gzip(portal):
    payload = b"large research payload\n" * 250

    def upstream(request):
        assert request.headers["Accept-Encoding"] == "identity"
        return httpx.Response(200, content=gzip.compress(payload), headers={"Content-Encoding": "gzip"})

    with portal(upstream) as client:
        with client.stream("GET", "/research/static/asset", headers={"Accept-Encoding": "gzip"}) as response:
            assert response.headers["Content-Encoding"] == "gzip"
            assert gzip.decompress(b"".join(response.iter_raw())) == payload


def test_pdf_byte_range_keeps_download_headers(portal):
    def upstream(request):
        assert request.headers["Range"] == "bytes=0-3"
        return httpx.Response(206, content=b"%PDF", headers={
            "Accept-Ranges": "bytes", "Content-Range": "bytes 0-3/100",
            "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="report.pdf"',
            "X-Content-Type-Options": "nosniff",
        })

    with portal(upstream) as client:
        response = client.get("/research/api/documents/42/pdf", headers={"Range": "bytes=0-3"})
    assert response.status_code == 206
    assert response.content == b"%PDF"
    assert response.headers["Accept-Ranges"] == "bytes"
    assert response.headers["Content-Range"] == "bytes 0-3/100"
    assert response.headers["Content-Type"] == "application/pdf"
    assert response.headers["Content-Disposition"] == 'attachment; filename="report.pdf"'
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["Cache-Control"] == "no-store"
