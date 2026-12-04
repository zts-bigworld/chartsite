#!/usr/bin/env python3
"""Strict v10 CDP acceptance against a running Chartsite (no server writes).

VPS: python tests/e2e_v10_browser.py
Requires the project's existing websockets dependency and headless Chromium.
An isolated, disposable browser profile lives under --output-dir. Fetch interception
is enabled before navigation and blocks mutations to all three protected API trees,
including nested alert URLs, for fetch, XHR, forms and sendBeacon alike.
"""
from __future__ import annotations

import argparse
import base64
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import urllib.request
from urllib.parse import parse_qs, unquote, urlsplit


READY = """window.ChartSite?.getState().ready &&
    ChartSite.getChart()?.getDataList().length > 20 && !!ChartSite.drawingToolbar"""


def require(condition, message):
    # Deliberately retain assertions even under python -O.
    if not condition:
        raise AssertionError(message)


class Browser:
    def __init__(self, ws, base, output, static_dir=None):
        self.ws = ws
        self.base = base.rstrip("/")
        self.output = output
        self.static_dir = static_dir.resolve() if static_dir else None
        self.seq = 0
        self.pending_intercepts = set()
        self.writes = []
        self.errors = []
        self.mock_drawings = {}
        self.mock_prefs = None
        self.mock_preset_index = None
        self.mock_preset_details = {}

    def send(self, method, params=None):
        self.seq += 1
        self.ws.send(json.dumps({"id": self.seq, "method": method, "params": params or {}}))
        return self.seq

    def event(self, message):
        method, p = message.get("method"), message.get("params", {})
        if method == "Fetch.requestPaused":
            request = p["request"]
            url = urlsplit(request["url"])
            path = unquote(url.path).rstrip("/")
            protected = any(path == root or path.startswith(root + "/") for root in
                            ("/api/watchlists", "/api/drawings", "/api/alerts", "/api/drawing-prefs", "/api/preset-groups"))
            method_name = request["method"].upper()
            response = None
            if protected and method_name not in {"GET", "HEAD", "OPTIONS"}:
                self.writes.append({"path": path, "method": method_name})
                payload = {}
                try:
                    if request.get("postData"):
                        payload = json.loads(request["postData"])
                except Exception:
                    payload = {}
                if path == "/api/drawings" and isinstance(payload, dict) and payload.get("symbol"):
                    is_sync = bool(payload.get("sync")) or payload.get("interval") == "__all__"
                    key = (payload["symbol"], "__all__" if is_sync else payload.get("interval", "1d"))
                    overlays = payload.get("overlays") if isinstance(payload.get("overlays"), list) else []
                    self.mock_drawings[key] = overlays
                    resp_obj = {"ok": True, "sync": is_sync, "count": len(overlays)}
                    response = (json.dumps(resp_obj, ensure_ascii=False).encode("utf-8"), "application/json")
                elif path == "/api/drawing-prefs" and isinstance(payload, dict):
                    self.mock_prefs = {
                        "toolDefaults": payload.get("toolDefaults") or {},
                        "templates": payload.get("templates") or {},
                        "mtfSync": payload.get("mtfSync", True),
                        "updatedAt": int(payload.get("updatedAt") or int(time.time() * 1000)),
                    }
                    response = (json.dumps(self.mock_prefs, ensure_ascii=False).encode("utf-8"), "application/json")
                elif path == "/api/preset-groups/reset":
                    self.mock_preset_index = None
                    self.mock_preset_details.clear()
                    response = (b'{"ok":true}', "application/json")
                elif path.startswith("/api/preset-groups/") and method_name == "PUT" and not path.startswith("/api/preset-groups/categories/"):
                    gid = path.split("/")[-1]
                    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                    if self.mock_preset_index is None:
                        with opener.open(f"{self.base}/api/preset-groups", timeout=10) as r:
                            self.mock_preset_index = json.load(r)
                    if gid not in self.mock_preset_details:
                        with opener.open(f"{self.base}/api/preset-groups/{gid}", timeout=10) as r:
                            self.mock_preset_details[gid] = json.load(r)
                    detail = self.mock_preset_details[gid]
                    if isinstance(payload, dict):
                        if "name" in payload and payload["name"]:
                            detail["name"] = payload["name"].strip()
                        if "shortName" in payload and payload["shortName"] is not None:
                            detail["shortName"] = str(payload["shortName"]).strip()
                    detail["isModified"] = True
                    for entry in self.mock_preset_index.get("groups", []):
                        if entry.get("id") == gid:
                            entry["name"] = detail["name"]
                            entry["shortName"] = detail.get("shortName", "")
                            entry["isModified"] = True
                    self.mock_preset_index["hasCustomChanges"] = True
                    response = (json.dumps(detail, ensure_ascii=False).encode("utf-8"), "application/json")
                else:
                    response = (b'{"ok":true}', "application/json")
            elif method_name == "GET" and path == "/api/drawings":
                qs = parse_qs(url.query)
                sym = (qs.get("symbol") or [""])[0]
                iv = (qs.get("interval") or ["1d"])[0]
                is_sync = (qs.get("sync") or [""])[0] in {"1", "true", "True"} or iv == "__all__"
                key = (sym, "__all__" if is_sync else iv)
                if key in self.mock_drawings:
                    resp_obj = {"symbol": sym, "interval": iv, "sync": is_sync, "overlays": self.mock_drawings[key]}
                    response = (json.dumps(resp_obj, ensure_ascii=False).encode("utf-8"), "application/json")
            elif method_name == "GET" and path == "/api/drawing-prefs" and self.mock_prefs is not None:
                response = (json.dumps(self.mock_prefs, ensure_ascii=False).encode("utf-8"), "application/json")
            elif method_name == "GET" and path == "/api/preset-groups" and self.mock_preset_index is not None:
                response = (json.dumps(self.mock_preset_index, ensure_ascii=False).encode("utf-8"), "application/json")
            elif method_name == "GET" and path.startswith("/api/preset-groups/"):
                gid = path.split("/")[-1]
                if gid in self.mock_preset_details:
                    response = (json.dumps(self.mock_preset_details[gid], ensure_ascii=False).encode("utf-8"), "application/json")
            elif self.static_dir and (url.scheme, url.netloc) == (
                    urlsplit(self.base).scheme, urlsplit(self.base).netloc):
                # Optional pre-deployment check: exercise this checkout, without
                # replacing files on an already running server.
                name = {"": "index.html", "/global": "global.html"}.get(path)
                if path.startswith("/static/"):
                    name = path[len("/static/"):]
                if name:
                    target = (self.static_dir / name).resolve()
                    if target.is_relative_to(self.static_dir) and target.is_file():
                        mime = {".js": "text/javascript", ".css": "text/css",
                                ".html": "text/html", ".svg": "image/svg+xml"}
                        response = (target.read_bytes(), mime.get(target.suffix, "application/octet-stream"))
            if response is not None:
                body, mime = response
                ident = self.send("Fetch.fulfillRequest", {
                    "requestId": p["requestId"], "responseCode": 200,
                    "responseHeaders": [{"name": "Content-Type", "value": mime + "; charset=utf-8"},
                                        {"name": "Cache-Control", "value": "no-store"}],
                    "body": base64.b64encode(body).decode("ascii"),
                })
            else:
                ident = self.send("Fetch.continueRequest", {"requestId": p["requestId"]})
            self.pending_intercepts.add(ident)
        elif method == "Runtime.exceptionThrown":
            self.errors.append({"kind": "uncaught", "details": p["exceptionDetails"]})
        elif method == "Runtime.consoleAPICalled" and p["type"] in {"error", "assert"}:
            self.errors.append({"kind": "console", "args": [
                a.get("value", a.get("description")) for a in p.get("args", [])]})
        elif method == "Log.entryAdded" and p["entry"]["level"] == "error":
            self.errors.append({"kind": "log", "details": p["entry"]})
        elif method == "Network.responseReceived" and p["response"]["status"] >= 500:
            self.errors.append({"kind": "http", "status": p["response"]["status"],
                                "url": p["response"]["url"]})

    def call(self, method, params=None, timeout=70):
        ident = self.send(method, params)
        deadline = time.monotonic() + timeout
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("CDP timeout: " + method)
            message = json.loads(self.ws.recv(timeout=remaining))
            response_id = message.get("id")
            if response_id == ident or response_id in self.pending_intercepts:
                self.pending_intercepts.discard(response_id)
                if "error" in message:
                    raise RuntimeError(f"CDP {method}: {message['error']}")
                if response_id == ident:
                    return message.get("result", {})
            else:
                self.event(message)

    def js(self, expression):
        result = self.call("Runtime.evaluate", {
            "expression": expression, "awaitPromise": True, "returnByValue": True,
        })
        if "exceptionDetails" in result:
            raise AssertionError(f"Browser assertion/evaluation: {result['exceptionDetails']}")
        return result.get("result", {}).get("value")

    def wait(self, expression, timeout=35):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            result = self.js(expression)
            if result:
                return result
            time.sleep(0.15)
        raise AssertionError("Timed out: " + expression)

    def settle(self, seconds=0.3):
        # Continue servicing interception and collecting events during waits.
        self.js(f"new Promise(resolve => setTimeout(resolve, {int(seconds * 1000)}))")

    def check(self, expression, message):
        require(self.js(expression), message)

    def resize(self, width, height):
        self.call("Emulation.setDeviceMetricsOverride", {
            "width": width, "height": height, "deviceScaleFactor": 1, "mobile": False,
        })
        self.wait(f"innerWidth === {width} && innerHeight === {height}")
        self.settle()

    def mouse(self, kind, x, y, button="none", **extra):
        self.call("Input.dispatchMouseEvent", {
            "type": kind, "x": x, "y": y, "button": button, **extra,
        })

    def click_at(self, x, y, button="left"):
        self.mouse("mouseMoved", x, y)
        self.mouse("mousePressed", x, y, button, buttons=1 if button == "left" else 2, clickCount=1)
        self.mouse("mouseReleased", x, y, button, buttons=0, clickCount=1)
        self.settle(0.08)

    def rect(self, selector):
        return self.js(f"""(() => {{
          const el = document.querySelector({json.dumps(selector)});
          if (!el) throw new Error('Missing element: ' + {json.dumps(selector)});
          const r = el.getBoundingClientRect();
          return {{x:r.x, y:r.y, width:r.width, height:r.height}};
        }})()""")

    def click(self, selector):
        self.js(f"document.querySelector({json.dumps(selector)})?.scrollIntoView({{block:'nearest'}})")
        r = self.rect(selector)
        require(r["width"] > 0 and r["height"] > 0, "Invisible click target: " + selector)
        self.click_at(r["x"] + r["width"] / 2, r["y"] + r["height"] / 2)

    def key(self, key):
        vk = {"Escape": 27, "Enter": 13, "ArrowRight": 39, "ArrowLeft": 37, "F2": 113}[key]
        for phase in ("keyDown", "keyUp"):
            self.call("Input.dispatchKeyEvent", {"type": phase, "key": key, "code": key,
                                                "windowsVirtualKeyCode": vk})

    def dblclick(self, selector):
        self.js(f"document.querySelector({json.dumps(selector)})?.scrollIntoView({{block:'nearest'}})")
        r = self.rect(selector)
        require(r["width"] > 0 and r["height"] > 0, "Invisible dblclick target: " + selector)
        x, y = r["x"] + r["width"] / 2, r["y"] + r["height"] / 2
        self.mouse("mouseMoved", x, y)
        for count in (1, 2):
            self.mouse("mousePressed", x, y, "left", buttons=1, clickCount=count)
            self.mouse("mouseReleased", x, y, "left", buttons=0, clickCount=count)
        self.settle(0.15)

    def screenshot(self, name):
        data = self.call("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": False})
        (self.output / name).write_bytes(base64.b64decode(data["data"]))


def test_write_gate(b):
    """Verify the CDP write gate itself, including query strings/nested routes."""
    before = len(b.writes)
    b.check("""(async () => {
      for (const [path, method] of [
        ['/api/watchlists?v10_probe=1', 'PUT'], ['/api/drawings?v10_probe=1', 'POST'],
        ['/api/alerts?v10_probe=1', 'POST'], ['/api/alerts/v10-probe', 'PATCH'],
        ['/api/alerts/logs/read?v10_probe=1', 'POST'], ['/api/alerts/v10-probe', 'DELETE']
      ]) {
        const r = await fetch(path, {method, headers:{'Content-Type':'application/json'}, body:'{}'});
        if (!r.ok || (await r.json()).ok !== true) return false;
      }
      return true;
    })()""", "Write interception did not fulfill probes")
    require(len(b.writes) == before + 6, "A protected write escaped CDP interception")


def test_right_panel(b):
    b.wait("!!document.querySelector('.wl-detail') && !!document.querySelector('.wl-columns')")
    b.settle(0.6)
    before = b.js("ChartSite.getChart().getVisibleRange()")
    require(before and all(isinstance(before.get(k), (int, float)) for k in ("from", "to")),
            "Missing numeric chart range")
    for selector in (".wl-scroll", ".wl-columns", ".wl-detail"):
        r = b.rect(selector)
        require(r["width"] > 0 and r["height"] > 0, "Invisible wheel target: " + selector)
        b.mouse("mouseMoved", r["x"] + r["width"] / 2, r["y"] + r["height"] / 2)
        b.mouse("mouseWheel", r["x"] + r["width"] / 2, r["y"] + r["height"] / 2,
                deltaX=0, deltaY=300)
        b.settle()
        after = b.js("ChartSite.getChart().getVisibleRange()")
        require(before["from"] == after["from"] and before["to"] == after["to"],
                f"{selector} wheel changed chart range: {before} -> {after}")
    b.check("""(() => {
      const d=document.querySelector('.wl-detail'), s=document.querySelector('.wl-scroll');
      return d.scrollTop > 0 || (s.scrollHeight > s.clientHeight && s.scrollTop > 0);
    })()""", "Wheel did not scroll either right-panel region")
    # The detail must itself overflow to prove preservation, even if list scrolling
    # satisfied the assertion above. Never make this test pass by injecting filler.
    b.check("document.querySelector('.wl-detail').scrollTop > 0", "Detail was not scrolled")
    top = b.js("document.querySelector('.wl-detail').scrollTop")
    b.js("ChartSite.emitEvent('symbolChanged', {symbol: ChartSite.getState().symbol})")
    b.settle(0.5)
    require(b.js("document.querySelector('.wl-detail').scrollTop") == top,
            "Live detail refresh reset scrollTop")
    b.js("""(() => {
      const s=ChartSite.getState(), q=s.latestQuotes?.[s.symbol];
      const price=q?.price ?? s.bars.at(-1).close;
      ChartSite.emitEvent('realtimeQuotes', [{...q, symbol:s.symbol, price}]);
    })()""")
    b.settle()
    require(b.js("document.querySelector('.wl-detail').scrollTop") == top,
            "Quote DOM update reset detail scrollTop")
    print("TEST_1_RIGHT_PANEL_PASSED", flush=True)


def test_subpanes(b):
    if b.js("document.querySelectorAll('.tv-subpane-legend').length") < 2:
        b.click("#indicatorsTrigger")
        for name in ("difCci", "vol", "rsi"):
            selector = f'[data-indicator="{name}"] [data-ind-action="eye"]'
            b.wait(f"!!document.querySelector({json.dumps(selector)})")
            if b.js(f"document.querySelector({json.dumps(selector)}).getAttribute('aria-pressed')") != "true":
                b.click(selector)
        b.js("ChartSite.indicators.closeManager()")
    b.wait("document.querySelectorAll('.tv-subpane-legend').length >= 2")
    b.settle()
    b.check("""[...document.querySelectorAll('.tv-subpane-legend')].every(el =>
      el.getBoundingClientRect().height > 0 && getComputedStyle(el).flexDirection === 'column' &&
      Math.abs(el.getBoundingClientRect().left - document.getElementById('indicatorLegend').getBoundingClientRect().left) <= 12)
    """, "Subpane legend direction/alignment mismatch")
    b.click(".tv-subpane-legend .tv-ind-collapse-btn")
    b.check("""(() => {
      const hosts=[...document.querySelectorAll('.tv-subpane-legend')];
      return hosts.length >= 2 && hosts.every(el =>
        el.querySelector('.tv-ind-legend-list').hidden === true &&
        Number(el.querySelector('.tv-ind-count')?.textContent) === hosts.length) &&
        localStorage.getItem('chartsite.subpaneLegendCollapsed.v1') === 'true';
    })()""", "Subpane collapse/count/storage did not synchronize")
    b.screenshot("v10_subpanes_sync.png")
    b.click(".tv-subpane-legend .tv-ind-collapse-btn")
    b.check("""document.querySelectorAll('.tv-subpane-legend').length >= 2 &&
      [...document.querySelectorAll('.tv-subpane-legend .tv-ind-legend-list')].every(el => el.hidden === false) &&
      localStorage.getItem('chartsite.subpaneLegendCollapsed.v1') === 'false'""",
            "Subpane expand did not synchronize")
    print("TEST_2_SUBPANES_PASSED", flush=True)


def test_yaxis_wheel(b):
    probe = """(() => {
      const c = ChartSite.getChart();
      const panes = c.getAllDrawPanes();
      const info = p => {
        const axis = p.getAxisComponent(), r = axis.getRange();
        const rect = c.getDom(p.getId(), 'yAxis').getBoundingClientRect();
        const xr = c.getVisibleRange();
        return {id: p.getId(), from: r.from, to: r.to, range: r.range, auto: axis.getAutoCalcTickFlag(),
                x: rect.x + rect.width / 2, y: rect.y + rect.height / 2,
                xr: [xr.from, xr.to, c.getBarSpace().bar ?? c.getBarSpace()]};
      };
      const sub = panes.find(p => p.getId() !== 'candle_pane' && p.getId() !== 'xAxis' && p.getYAxisWidget());
      return {candle: panes.find(p => p.getId() === 'candle_pane') ? info(panes.find(p => p.getId() === 'candle_pane')) : null,
              sub: sub ? info(sub) : null};
    })()"""

    def state(which):
        s = b.js(probe)[which]
        require(s is not None, "Missing pane for Y-axis wheel test: " + which)
        return s

    def wheel(s, dx, dy, modifiers=0):
        b.mouse("mouseMoved", s["x"], s["y"])
        b.call("Input.dispatchMouseEvent", {"type": "mouseWheel", "x": s["x"], "y": s["y"],
                                            "deltaX": dx, "deltaY": dy, "modifiers": modifiers})
        b.settle(0.15)

    def dblclick(s):
        b.mouse("mouseMoved", s["x"], s["y"])
        for count in (1, 2):
            b.mouse("mousePressed", s["x"], s["y"], "left", buttons=1, clickCount=count)
            b.mouse("mouseReleased", s["x"], s["y"], "left", buttons=0, clickCount=count)
        b.settle(0.2)

    has_panes = b.js("""(() => {
      const ps = ChartSite.getChart().getAllDrawPanes();
      return ps.some(p => p.getId() === 'candle_pane') &&
        ps.filter(p => p.getId() !== 'candle_pane' && p.getId() !== 'xAxis' && p.getYAxisWidget()).length >= 2;
    })()""")
    if not has_panes:
        return

    initial = state("candle")
    wheel(initial, 0, -120)
    zoomed = state("candle")
    require(zoomed["range"] < initial["range"] * 0.95, "Wheel up did not zoom in Y-axis")
    require(zoomed["auto"] is False, "Wheel zoom did not disable auto range")
    require(zoomed["xr"] == initial["xr"], "Y wheel zoom changed X-axis")

    wheel(zoomed, 0, 240)
    out = state("candle")
    require(out["range"] > zoomed["range"] * 1.1, "Wheel down did not zoom out Y-axis")
    require(out["xr"] == zoomed["xr"], "Y wheel zoom-out changed X-axis")

    wheel(out, 0, -120, 8)
    up = state("candle")
    require((up["from"] + up["to"]) / 2 > (out["from"] + out["to"]) / 2, "Shift+wheel up did not pan up")
    require(abs(up["range"] - out["range"]) / out["range"] < 0.01, "Shift+wheel up changed range")
    require(up["xr"] == out["xr"], "Shift+wheel up changed X-axis")

    wheel(up, 120, 0, 8)
    down = state("candle")
    require((down["from"] + down["to"]) / 2 < (up["from"] + up["to"]) / 2, "Windows Shift+wheel did not pan down")
    require(abs(down["range"] - up["range"]) / up["range"] < 0.01, "Windows Shift+wheel changed range")
    require(down["xr"] == up["xr"], "Windows Shift+wheel changed X-axis")

    dblclick(down)
    require(state("candle")["auto"] is True, "Candle Y-axis double-click did not restore auto range")

    before = state("sub")
    wheel(before, 0, -120)
    after = state("sub")
    require(after["range"] < before["range"] * 0.95, "Sub-pane wheel up did not zoom in")
    require(after["auto"] is False, "Sub-pane wheel did not disable auto range")
    require(after["xr"] == before["xr"], "Sub-pane Y wheel changed X-axis")
    dblclick(after)
    require(state("sub")["auto"] is True, "Sub-pane Y-axis double-click did not restore auto range")
    b.check("""![...document.querySelectorAll('.tv-modal, [role="dialog"]')].some(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    })""", "Sub-pane Y-axis double-click opened a modal/dialog")

    locked = state("candle")
    b.js("ChartSite.getChart().setPaneOptions({id: 'candle_pane', axisOptions: {scrollZoomEnabled: false}})")
    try:
        wheel(locked, 0, -120)
        held = state("candle")
        require(abs(held["range"] - locked["range"]) < 1e-12 * max(1, abs(locked["range"])),
                "Locked Y-axis changed range on wheel")
        require(held["xr"] == locked["xr"], "Locked Y-axis wheel changed X-axis")
    finally:
        b.js("""(() => {
          const c = ChartSite.getChart();
          c.setPaneOptions({id: 'candle_pane', axisOptions: {scrollZoomEnabled: true}});
          c.getAllDrawPanes().find(p => p.getId() === 'candle_pane').getAxisComponent().setAutoCalcTickFlag(true);
          c.adjustPaneViewport(false, true, true, true);
        })()""")
    print("TEST_YAXIS_WHEEL_PASSED", flush=True)

def test_zen(b):
    b.click("#zenTrigger")
    b.wait("document.body.classList.contains('zen-mode')")
    b.settle(0.25)
    b.check("""document.getElementById('chartWorkspace').getBoundingClientRect().width >= 1430 &&
      document.getElementById('chart').getBoundingClientRect().width >= 1430 &&
      document.getElementById('chart').getBoundingClientRect().height >= 850 &&
      document.getElementById('zenExitBtn').getBoundingClientRect().width > 50""",
            "Zen workspace/chart dimensions or exit control failed")
    b.check("""[...document.querySelectorAll('#chart canvas')].some(canvas => {
      if (canvas.width < 100 || canvas.height < 100) return false;
      const ctx=canvas.getContext('2d');
      if (!ctx) return false;
      const w=Math.min(400,canvas.width), h=Math.min(300,canvas.height);
      const data=ctx.getImageData(Math.floor((canvas.width-w)/2), Math.floor((canvas.height-h)/2), w,h).data;
      const colors=new Set();
      let opaque=0;
      for (let i=0;i<data.length;i+=4) {
        if (data[i+3]) { opaque++; colors.add(`${data[i]},${data[i+1]},${data[i+2]},${data[i+3]}`); }
      }
      return opaque > 100 && colors.size > 1;
    })""", "Zen canvas is transparent/uniform: chart did not render")
    b.screenshot("v10_zen.png")
    b.key("Escape")
    b.wait("!document.body.classList.contains('zen-mode')")
    b.wait("document.getElementById('watchlistPanel').getBoundingClientRect().width >= 260")
    print("TEST_3_ZEN_PASSED", flush=True)


def test_intervals(b):
    for width, height in ((1440, 900), (1280, 800)):
        b.resize(width, height)
        b.check(f"""(() => {{
          const iv=document.getElementById('intervals').getBoundingClientRect();
          const add=document.querySelector('#intervals .iv-add').getBoundingClientRect();
          const bar=document.getElementById('topToolbar');
          return iv.width >= 150 && add.width > 0 && add.left > 0 && add.right < {width} &&
            bar.scrollWidth <= bar.clientWidth + 4;
        }})()""", f"Timeframe switcher clipped/toolbar overflow at {width}px")
        b.screenshot(f"v10_home_{width}.png")
    b.resize(1440, 900)
    # Choose a supported symbol, when the initial market cannot provide intraday.
    b.check("ChartSite.supportsInterval(ChartSite.getCurrentSymbol(), '1h') && "
            "ChartSite.supportsInterval(ChartSite.getCurrentSymbol(), '4h')",
            "Selected symbol must support 1h and 4h for pinned-panel acceptance")
    if b.js("ChartSite.getState().interval") == "1h":
        b.js("ChartSite.setInterval('1d')")
        b.wait(READY, 65)
    b.click("#intervals .iv-add")
    b.wait("!!document.querySelector('#intervalPopover:not([hidden])')")
    b.click("#ivPinPanelBtn")
    b.check("""document.getElementById('ivPinPanelBtn').getAttribute('aria-pressed') === 'true' &&
      localStorage.getItem('chartsite.intervalPopoverPinned.v1') === 'true'""", "Panel pin did not persist")
    b.js("""window.__v10PanelClosed = false;
      window.__v10PanelObserver = new MutationObserver(records => {
        if (records.some(r => r.attributeName === 'hidden')) window.__v10PanelClosed = true;
      });
      __v10PanelObserver.observe(document.getElementById('intervalPopover'), {attributes:true});""")
    for interval in ("1h", "4h"):
        b.js(f"""(() => {{
          const button=[...document.querySelectorAll('#presetIntervals .iv-preset > button:first-child')]
            .find(el => el.textContent.endsWith('({interval})'));
          if (!button || button.disabled) throw new Error('Unavailable interval: {interval}');
          button.click();
        }})()""")
        b.check("document.getElementById('intervalPopover').hidden === false", "Panel closed on interval click")
        b.wait(f"ChartSite.getState().interval === '{interval}' && ({READY})", 65)
        b.check("!window.__v10PanelClosed && document.getElementById('intervalPopover').hidden === false",
                "Pinned panel closed during interval reload")
    b.js("""(() => {
      const pane=ChartSite.getChart().getDom('candle_pane','main');
      const r=pane.getBoundingClientRect(), p=document.getElementById('intervalPopover').getBoundingClientRect();
      if (r.left+r.width/2 > p.left && r.left+r.width/2 < p.right &&
          r.top+r.height/2 > p.top && r.top+r.height/2 < p.bottom) {
        // Move the draggable panel clear of the actual chart click target.
        document.getElementById('intervalPopover').style.left='8px';
      }
    })()""")
    r = b.js("""(() => {const r=ChartSite.getChart().getDom('candle_pane','main').querySelector('canvas')
      .getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};})()""")
    b.check(f"!!document.elementFromPoint({r['x']},{r['y']})?.closest('#chart')",
            "Pinned panel obscures canvas click")
    b.click_at(r["x"], r["y"])
    b.check("!window.__v10PanelClosed && document.getElementById('intervalPopover').hidden === false",
            "Pinned panel closed after canvas click")
    b.screenshot("v10_pinned_iv.png")
    b.js("__v10PanelObserver.disconnect()")
    b.click("#ivClosePanelBtn")
    b.check("document.getElementById('intervalPopover').hidden === true", "Panel close button failed")
    print("TEST_4_INTERVALS_PASSED", flush=True)


def test_fib_and_path(b):
    # Use a live overlay instance's registered createPointFigures function, not a
    # copied Fibonacci formula. Actual bar points and the live pane set geometry.
    b.check("""(() => {
      const chart=ChartSite.getChart(), bars=chart.getDataList(), range=chart.getVisibleRange();
      const first=Math.max(0,Math.ceil(range.from)+5), last=Math.min(bars.length-1,Math.floor(range.to)-8);
      if (last-first < 6) throw new Error('Insufficient visible bars');
      const points=[0.2,0.45,0.65].map(f => {
        const i=Math.round(first+(last-first)*f);
        return {dataIndex:i,timestamp:bars[i].timestamp,value:bars[i].close};
      });
      const id=chart.createOverlay({name:'tvFibExtension', points});
      if (!id) throw new Error('tvFibExtension registration missing');
      try {
        const inspect=() => {
          const inst=chart.getOverlayById(id), coordinates=chart.convertToPixel(inst.points,{paneId:'candle_pane'});
          const pane=chart.getDom('candle_pane','main').getBoundingClientRect();
          const bounding={width:pane.width,height:pane.height};
          const figures=inst.createPointFigures({coordinates,bounding,overlay:inst,precision:{price:2}});
          const lines=figures.filter(f => f.type==='line' && f.attrs.coordinates?.length===2 &&
            Math.abs(f.attrs.coordinates[0].y-f.attrs.coordinates[1].y)<0.001);
          if (lines.length < 3) throw new Error('No rendered Fibonacci level lines');
          return {lines,c2:coordinates[2],width:bounding.width};
        };
        let result=inspect();
        if (!(result.c2.x > 2 && result.c2.x < result.width-20)) throw new Error('Invalid P3 position');
        if (!result.lines.every(f => f.attrs.coordinates[0].x >= result.c2.x-1 &&
            f.attrs.coordinates[1].x >= result.width-20)) throw new Error('Fib did not extend right from P3');
        chart.overrideOverlay({id,extendData:{extend:'left'}});
        result=inspect();
        if (!result.lines.every(f => f.attrs.coordinates[0].x <= 2 &&
            f.attrs.coordinates[1].x <= result.c2.x+1 &&
            f.attrs.coordinates[1].x >= result.c2.x-1)) throw new Error('Fib left extension failed');
        return true;
      } finally { chart.removeOverlay(id); }
    })()""", "Fibonacci P3 extension failed")
    b.js("window.__v10OldOverlayIds = ChartSite.getState().overlays.map(o=>o.id); "
         "ChartSite.drawingToolbar.armTool('tvPath')")
    b.check("!document.getElementById('drawingHintPill').hidden && "
            "document.getElementById('drawingHintPill').textContent.includes('右键')",
            "Path right-click hint missing")
    pane = b.js("""(() => { const r=ChartSite.getChart().getDom('candle_pane','main')
      .getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; })()""")
    b.settle(0.65)  # Also separate the first vertex from Test 4's canvas click.
    for index, (xf, yf) in enumerate(((0.22, 0.6), (0.39, 0.85), (0.56, 0.6)), 1):
        x, y = pane["x"] + pane["width"] * xf, pane["y"] + pane["height"] * yf
        b.check(f"document.elementFromPoint({x},{y})?.tagName === 'CANVAS' && "
                f"!!document.elementFromPoint({x},{y})?.closest('#chart')",
                "Path click is obscured by a floating toolbar")
        b.click_at(x, y)
        # KLineChart has its own double-click timing in addition to CDP's
        # clickCount. Distinct vertices must not accidentally become a dblclick.
        b.settle(0.65)
        b.check(f"ChartSite.getChart().getOverlayById(ChartSite.drawingToolbar.getState().inProgressId)"
                f"?.points.length >= {index}", f"Path vertex {index} click was not committed")
    x, y = pane["x"] + pane["width"] * 0.7, pane["y"] + pane["height"] * 0.5
    b.mouse("mouseMoved", x, y)
    b.settle(0.1)
    b.click_at(x, y, "right")
    b.wait("""ChartSite.getState().overlays.some(o => o.name==='tvPath' && !__v10OldOverlayIds.includes(o.id))""")
    b.js("""window.__v10PathId=ChartSite.getState().overlays.find(o =>
      o.name==='tvPath' && !__v10OldOverlayIds.includes(o.id)).id""")
    try:
        b.check("""(() => {const inst=ChartSite.getChart().getOverlayById(__v10PathId);
          return !!inst && !inst.isDrawing() && inst.points.length >= 3 &&
            document.getElementById('drawingHintPill').hidden === true;})()""",
                "Right-click deleted the path, left it drawing, or left the hint visible")
        b.js("ChartSiteDrawingSettings.open(__v10PathId)")
        b.wait("!!document.querySelector('dialog.tv-ds-dialog[open]')")
        b.js("""(() => {
          const modal=document.querySelector('dialog.tv-ds-dialog[open]');
          const end=modal.querySelector('select[aria-label="终点符号"]');
          if (!end) throw new Error('Missing endMarker control');
          end.value='diamond'; end.dispatchEvent(new Event('change',{bubbles:true}));
          const label=[...modal.querySelectorAll('label')].find(el => el.textContent.includes('显示折点圆点'));
          const node=label?.querySelector('input[type="checkbox"]');
          if (!node) throw new Error('Missing nodeMarker control');
          if (!node.checked) node.click();
        })()""")
        b.check("""(() => {const ext=ChartSite.getChart().getOverlayById(__v10PathId).extendData;
          return ext.endMarker==='diamond' && ext.nodeMarker===true;})()""", "Path symbol controls did not update overlay")
        b.screenshot("v10_path_settings.png")
        b.click("dialog.tv-ds-dialog .tv-ds-ok")
        b.check("!document.querySelector('dialog.tv-ds-dialog[open]')", "Path settings did not close")
    finally:
        b.js("""document.querySelector('dialog.tv-ds-dialog[open] .tv-ds-close')?.click();
          ChartSite.removeOverlayById(__v10PathId); ChartSite.drawingToolbar.cancelTool();""")
    b.check("!ChartSite.getChart().getOverlayById(__v10PathId)", "Test path was not removed")
    print("TEST_5_FIB_PATH_PASSED", flush=True)



def test_mtf_drawing_sync_and_layout(b):
    b.resize(1440, 900)
    if b.js("ChartSite.getState().interval") != "1d":
        b.js("ChartSite.setInterval('1d')")
        b.wait(READY, 65)
    b.check("ChartSite.getDrawingMtfSync() === true", "MTF drawing sync should default to enabled")
    ids = b.js("""(() => {
      const bars = ChartSite.getDisplayBars();
      const n = bars.length;
      const pA = bars[Math.max(0, n - 25)];
      const pB = bars[Math.max(0, n - 10)];
      const pC = bars[Math.max(0, n - 4)];
      const futureTs = bars[n - 1].timestamp + 5 * 86400000;
      const pathId = ChartSite.addOverlayProgrammatic({
        name: 'tvPath',
        extendData: { e2eTag: 'v10_mtf_path' },
        points: [
          {timestamp: pA.timestamp, value: pA.low},
          {timestamp: pB.timestamp, value: pB.high},
          {timestamp: pC.timestamp, value: pC.close},
        ],
      });
      const segId = ChartSite.addOverlayProgrammatic({
        name: 'segment',
        extendData: { e2eTag: 'v10_mtf_seg' },
        points: [
          {timestamp: pB.timestamp, value: pB.low},
          {timestamp: futureTs, value: pC.close},
        ],
      });
      const pathInst = ChartSite.getChart().getOverlayById(pathId);
      if (pathInst?.isDrawing?.()) {
        pathInst.forceComplete?.();
        ChartSite.getChart().getChartStore().getOverlayStore().progressInstanceComplete();
      }
      return {pathId, segId, futureTs};
    })()""")
    try:
        b.js("ChartSite.scheduleSave(true)")
        b.settle(0.25)
        target_iv = "1h" if b.js("ChartSite.supportsInterval(ChartSite.getCurrentSymbol(), '1h')") else "1w"
        b.js(f"ChartSite.setInterval({json.dumps(target_iv)})")
        b.wait(f"ChartSite.getState().interval === {json.dumps(target_iv)} && ({READY})", 65)
        b.settle(0.35)
        b.check("""(() => {
          const chart = ChartSite.getChart();
          const rect = document.getElementById('chart').getBoundingClientRect();
          if (rect.width < 400 || rect.height < 250) return false;
          const candle = chart.getDrawPaneById('candle_pane');
          const yRange = candle?.getAxisComponent()?.getRange();
          const candleRect = chart.getDom('candle_pane', 'main')?.getBoundingClientRect();
          if (!candleRect || candleRect.height < 120) return false;
          if (!yRange || !Number.isFinite(yRange.from) || !Number.isFinite(yRange.to) || yRange.to <= yRange.from) return false;
          const bars = chart.getDataList().slice(-40);
          const minLow = Math.min(...bars.map(x => x.low)), maxHigh = Math.max(...bars.map(x => x.high));
          if (yRange.to < minLow || yRange.from > maxHigh) return false;
          const overlays = ChartSite.getState().overlays;
          const path = overlays.find(o => o.extendData?.e2eTag === 'v10_mtf_path');
          const seg = overlays.find(o => o.extendData?.e2eTag === 'v10_mtf_seg');
          if (!path || !seg) return false;
          const pathInst = chart.getOverlayById(path.id);
          return !!pathInst && !pathInst.isDrawing();
        })()""", "Cross-interval MTF drawing sync or chart layout/Y-axis range deformed")
        b.js("ChartSite.setInterval('1d')")
        b.wait(f"ChartSite.getState().interval === '1d' && ({READY})", 65)
        b.settle(0.35)
        b.check(f"""(() => {{
          const seg = ChartSite.getState().overlays.find(o => o.extendData?.e2eTag === 'v10_mtf_seg');
          const path = ChartSite.getState().overlays.find(o => o.extendData?.e2eTag === 'v10_mtf_path');
          const pathInst = path && ChartSite.getChart().getOverlayById(path.id);
          return !!seg && Math.abs(seg.points[1].timestamp - {ids['futureTs']}) <= 2 * 86400000 &&
            !!pathInst && !pathInst.isDrawing();
        }})()""", "Roundtrip back to 1d corrupted future anchor or left path drawing")
    finally:
        b.js("""(() => {
          for (const ov of ChartSite.getState().overlays.slice()) {
            if (ov.extendData?.e2eTag === 'v10_mtf_path' || ov.extendData?.e2eTag === 'v10_mtf_seg') ChartSite.removeOverlayById(ov.id);
          }
          ChartSite.scheduleSave(true);
        })()""")
        b.mock_drawings.clear()
        b.settle(0.2)
    print("TEST_MTF_SYNC_LAYOUT_PASSED", flush=True)


def test_preset_group_dblclick_rename(b):
    b.click('.wl-mode-tabs button[data-mode="preset"]')
    b.wait("document.querySelectorAll('.wl-preset-groups [data-group]').length > 0")
    b.settle(0.2)
    first_gid = b.js("document.querySelector('.wl-preset-groups [data-group].active')?.dataset.group || document.querySelector('.wl-preset-groups [data-group]')?.dataset.group")
    require(first_gid, "No preset group button found")
    if b.js(f"document.querySelector('.wl-preset-groups [data-group=\"{first_gid}\"]').classList.contains('active')") is not True:
        b.click(f'.wl-preset-groups [data-group="{first_gid}"]')
        b.wait(f"document.querySelector('.wl-preset-groups [data-group=\"{first_gid}\"].active')")
    try:
        b.dblclick(f'.wl-preset-groups [data-group="{first_gid}"]')
        b.wait("!!document.querySelector('.wl-preset-groups input.wl-preset-inline-rename')")
        b.js("""(() => {
          const inp = document.querySelector('.wl-preset-groups input.wl-preset-inline-rename');
          inp.focus();
          inp.value = 'E2E重命名';
        })()""")
        b.key("Enter")
        b.wait(f"document.querySelector('.wl-preset-groups [data-group=\"{first_gid}\"]')?.textContent.includes('E2E重命名')")
        b.call("Page.reload")
        b.wait(READY, 65)
        b.wait("document.querySelectorAll('.wl-preset-groups [data-group]').length > 0")
        b.check(f"document.querySelector('.wl-preset-groups [data-group=\"{first_gid}\"]')?.textContent.includes('E2E重命名')",
                "Preset group double-click rename did not persist across reload")
    finally:
        b.mock_preset_index = None
        b.mock_preset_details.clear()
        b.click('.wl-mode-tabs button[data-mode="self"]')
        b.settle(0.2)
    print("TEST_PRESET_DBLCLICK_RENAME_PASSED", flush=True)


def test_drawing_prefs_persistence(b):
    b.js("""(() => {
      localStorage.removeItem('chartsite.drawingDefaults.v1');
      localStorage.removeItem('chartsite.drawingTemplates.v1');
      localStorage.removeItem('chartsite.drawingPrefsMeta.v1');
    })()""")
    b.mock_prefs = None
    path_id = b.js("""(() => {
      const bars = ChartSite.getDisplayBars();
      const n = bars.length;
      const id = ChartSite.addOverlayProgrammatic({
        name: 'tvPath',
        extendData: { e2eTag: 'v10_prefs_path' },
        points: [
          {timestamp: bars[n - 20].timestamp, value: bars[n - 20].low},
          {timestamp: bars[n - 10].timestamp, value: bars[n - 10].high},
        ],
      });
      const inst = ChartSite.getChart().getOverlayById(id);
      if (inst?.isDrawing?.()) {
        inst.forceComplete?.();
        ChartSite.getChart().getChartStore().getOverlayStore().progressInstanceComplete();
      }
      return id;
    })()""")
    try:
        b.js(f"ChartSiteDrawingSettings.open({json.dumps(path_id)})")
        b.wait("!!document.querySelector('dialog.tv-ds-dialog[open]')")
        b.js("""(() => {
          const modal = document.querySelector('dialog.tv-ds-dialog[open]');
          const end = modal.querySelector('select[aria-label="终点符号"]');
          end.value = 'diamond';
          end.dispatchEvent(new Event('change', {bubbles: true}));
          const colorInp = modal.querySelector('input.tv-ds-swatch-inp');
          colorInp.value = '#089981';
          colorInp.dispatchEvent(new Event('input', {bubbles: true}));
        })()""")
        b.click("dialog.tv-ds-dialog .tv-ds-ok")
        b.wait("!document.querySelector('dialog.tv-ds-dialog[open]')")
        b.settle(0.45)
        b.check("""(() => {
          const def = ChartSiteDrawingSettings.getToolDefault('tvPath');
          return def?.endMarker === 'diamond' && def?.color === '#089981';
        })()""", "Drawing tool default did not auto-save on OK")
        require(b.mock_prefs and b.mock_prefs["toolDefaults"].get("tvPath", {}).get("endMarker") == "diamond",
                "Drawing preferences did not sync to server PUT /api/drawing-prefs")

        b.call("Page.reload")
        b.wait(READY, 65)
        b.js("ChartSite.drawingToolbar.armTool('tvPath')")
        b.wait("!!ChartSite.drawingToolbar.getState().inProgressId")
        b.check("""(() => {
          const id = ChartSite.drawingToolbar.getState().inProgressId;
          const ov = ChartSite.getChart().getOverlayById(id);
          return ov?.extendData?.endMarker === 'diamond' && ov?.extendData?.color === '#089981';
        })()""", "Armed tvPath did not auto-apply persisted identifier configuration after reload")
    finally:
        b.js("""(() => {
          ChartSite.drawingToolbar.cancelTool();
          for (const ov of ChartSite.getState().overlays.slice()) {
            if (ov.extendData?.e2eTag === 'v10_prefs_path') ChartSite.removeOverlayById(ov.id);
          }
          ChartSite.scheduleSave(true);
          localStorage.removeItem('chartsite.drawingDefaults.v1');
          localStorage.removeItem('chartsite.drawingTemplates.v1');
          localStorage.removeItem('chartsite.drawingPrefsMeta.v1');
        })()""")
        b.mock_prefs = None
        b.mock_drawings.clear()
        b.settle(0.2)
    print("TEST_DRAWING_PREFS_PASSED", flush=True)


def test_better_interface_a11y(b):
    b.check("""(() => {
      const st = document.getElementById('status');
      const sym = document.getElementById('symbolTrigger');
      return st?.getAttribute('role') === 'status' && st?.getAttribute('aria-live') === 'polite' &&
        !!sym?.getAttribute('aria-label');
    })()""", "Topbar status/symbolTrigger ARIA attributes missing")
    temp_id = b.js("""(() => {
      const bars = ChartSite.getDisplayBars();
      const n = bars.length;
      const id = ChartSite.addOverlayProgrammatic({
        name: 'segment',
        points: [
          {timestamp: bars[n - 15].timestamp, value: bars[n - 15].low},
          {timestamp: bars[n - 5].timestamp, value: bars[n - 5].high},
        ],
      });
      const ov = ChartSite.getChart().getOverlayById(id);
      ov?.onSelected?.({overlay: ov});
      return id;
    })()""")
    try:
        b.wait("!document.getElementById('overlayStyleBar').hidden")
        b.check("""[...document.querySelectorAll('#overlayStyleBar button')].every(btn =>
          !!(btn.getAttribute('aria-label') || btn.textContent.trim()))""",
                "Style bar icon button missing accessible name")
        b.js(f"ChartSiteDrawingSettings.open({json.dumps(temp_id)})")
        b.wait("!!document.querySelector('dialog.tv-ds-dialog[open]')")
        b.check("""(() => {
          const tabs = document.querySelector('dialog.tv-ds-dialog .tv-ds-tabs');
          const first = tabs?.querySelector('[role="tab"]');
          return tabs?.getAttribute('role') === 'tablist' && !!first && first.getAttribute('aria-selected') === 'true';
        })()""", "Drawing settings modal missing tablist/tab ARIA roles")
        b.settle(0.1)
        b.js("document.querySelector('dialog.tv-ds-dialog .tv-ds-tab[role=\"tab\"]').focus()")
        b.key("ArrowRight")
        b.check("document.activeElement?.getAttribute('role') === 'tab' && document.activeElement?.getAttribute('aria-selected') === 'true' && document.activeElement?.dataset.tab !== 'styles'",
                "Drawing settings modal ArrowRight tab navigation failed")
        b.key("Escape")
        b.wait("!document.querySelector('dialog.tv-ds-dialog[open]')")
    finally:
        b.js(f"""document.querySelector('dialog.tv-ds-dialog[open] .tv-ds-close')?.click();
          ChartSite.removeOverlayById({json.dumps(temp_id)});
          ChartSite.scheduleSave(true);""")
        b.mock_drawings.clear()
        b.settle(0.2)
    print("TEST_BETTER_INTERFACE_A11Y_PASSED", flush=True)

def test_search_modal_and_london_spot(b):
    b.resize(1440, 900)
    catalog = b.js("""(async () => {
      const [gold, silver, boot] = await Promise.all([
        ChartSite.api('/api/search?q=' + encodeURIComponent('伦敦金') + '&remote=0'),
        ChartSite.api('/api/search?q=' + encodeURIComponent('伦敦银') + '&remote=0'),
        ChartSite.api('/api/bootstrap?symbols=CMDTY%3AXAUUSD,CMDTY%3AXAGUSD,CMDTY%3AXAU_SPOT'),
      ]);
      return {gold: gold.items, silver: silver.items, boot: boot.items};
    })()""")
    for symbol, label, source, code, results in (
        ("CMDTY:XAUUSD", "伦敦金", "Twelve Data", "XAU/USD", catalog["gold"]),
        ("CMDTY:XAGUSD", "伦敦银", "Sina Spot", "XAG", catalog["silver"]),
    ):
        for items in (results, catalog["boot"]):
            rows = [item for item in items if item["symbol"] == symbol]
            require(len(rows) == 1 and label in rows[0]["label"] and rows[0]["source"] == source
                    and rows[0]["code"] == code, "London spot search/bootstrap mismatch: " + symbol)
            require(not any(item["symbol"] == "CMDTY:XAU_SPOT" for item in items),
                    "Legacy London gold appears as a duplicate")

    b.click('#symbolTrigger')
    b.wait("!document.getElementById('symbolSearchBackdrop').hidden")
    b.click('.search-market-pill[data-market="all"]')
    b.js("document.getElementById('globalSymbolQuery').focus()")
    b.check("""(() => {
      const input = document.getElementById('globalSymbolQuery');
      const field = getComputedStyle(input.closest('.search-field'));
      const probe = document.createElement('div');
      probe.style.color = 'var(--focus)';
      document.body.append(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();
      return getComputedStyle(input).outlineStyle === 'none' && field.boxShadow !== 'none' &&
        parseFloat(field.borderTopWidth) > 0 && field.borderTopColor === expected;
    })()""", "Search input must have one visible parent focus ring")
    b.call('Input.insertText', {'text': '伦敦金'})
    b.wait("!document.querySelector('.search-clear-btn').hidden && document.querySelectorAll('.search-result').length > 0")
    b.check("""(() => {
      const rows = [...document.querySelectorAll('.search-result')];
      return rows.length === 1 && rows[0].innerText.includes('伦敦金') &&
        rows[0].innerText.includes('Twelve Data') && !rows[0].innerText.includes('XAU_SPOT') &&
        document.querySelector('.search-results-caption').innerText.includes('商品 · 1 项');
    })()""", "London gold search must show its single canonical entry")
    b.screenshot('v10_search_modal.png')
    b.click('.search-clear-btn')
    b.check("document.getElementById('globalSymbolQuery').value === '' && document.querySelector('.search-clear-btn').hidden && document.activeElement.id === 'globalSymbolQuery'",
            "Search clear button did not reset text, visibility and focus")
    b.key('Escape')
    b.wait("document.getElementById('symbolSearchBackdrop').hidden")
    b.check("document.activeElement.id === 'symbolTrigger'", "Search did not return focus to its opener")

    bars = b.js("""(async () => {
      const [daily, fourHour] = await Promise.all(['1d', '4h'].map(interval =>
        ChartSite.api('/api/klines?symbol=CMDTY%3AXAUUSD&interval=' + interval + '&limit=10000')));
      return {daily: daily.bars.at(-1), fourHour: fourHour.bars.at(-1)};
    })()""")
    require(bars.get('daily') and bars.get('fourHour'), 'London gold latest candles are missing')
    daily, four_hour = bars['daily'], bars['fourHour']
    day_ms = 86_400_000
    require(daily['timestamp'] % day_ms == 0 and
            daily['timestamp'] // day_ms == four_hour['timestamp'] // day_ms,
            'London gold 1d/4h latest dates disagree or daily open is not UTC midnight')
    require(daily['close'] > 0 and four_hour['close'] > 0 and
            abs(daily['close'] - four_hour['close']) / daily['close'] < 0.005,
            'London gold 1d/4h latest prices disagree by at least 0.5%')

    previous = b.js("({symbol: ChartSite.getState().symbol, interval: ChartSite.getState().interval, sync: ChartSite.getDrawingMtfSync()})")
    overlay_id = 'overlay_1796282413988_1'
    gold_key = ('CMDTY:XAUUSD', '__all__')
    previous_mock = b.mock_drawings.get(gold_key)
    try:
        b.js("ChartSite.ensureSymbols(['CMDTY:XAUUSD'])")
        b.js("ChartSite.chooseSymbol('CMDTY:XAU_SPOT')")
        b.wait("ChartSite.getState().symbol === 'CMDTY:XAUUSD' && (" + READY + ")", 65)
        b.js("ChartSite.setDrawingMtfSync(true, {fromPrefsSync: true})")
        b.js("ChartSite.setInterval('1d')")
        b.wait("ChartSite.getState().interval === '1d' && (" + READY + ")", 65)
        b.js("ChartSite.scheduleSave(true)")
        b.mock_drawings[gold_key] = [{
            'id': overlay_id, 'name': 'segment', 'extendData': {'sourceInterval': '4h'},
            'points': [{'dataIndex': 2006, 'value': daily['close']},
                       {'dataIndex': 2007, 'value': daily['close'] * 1.001}],
        }]
        b.js('ChartSite.reload()')
        b.wait(READY, 65)
        b.check("""(() => {
          const chart = ChartSite.getChart(), bars = chart.getDataList();
          const overlay = chart.getOverlayById('overlay_1796282413988_1');
          if (!overlay || overlay.isDrawing?.()) return false;
          const p = overlay.points[0], n = bars.length;
          if (n < 2018) return false; // A short fixture cannot catch reuse of index 2006.
          const index = Number.isFinite(p.dataIndex) ? p.dataIndex : bars.findIndex(x => x.timestamp === p.timestamp);
          return index !== 2006 && index >= n - 12 && index <= n + 12;
        })()""", "Legacy 4h drawing stretched to bar 2006 instead of the daily chart's right edge")
    finally:
        if previous_mock is None:
            b.mock_drawings.pop(gold_key, None)
        else:
            b.mock_drawings[gold_key] = previous_mock
        b.js('ChartSite.reload()')
        b.wait(READY, 65)
        b.js('ChartSite.chooseSymbol(' + json.dumps(previous['symbol']) + ')')
        b.wait(READY, 65)
        b.js('ChartSite.setInterval(' + json.dumps(previous['interval']) + ')')
        b.wait(READY, 65)
        b.js('ChartSite.setDrawingMtfSync(' + json.dumps(previous['sync']) + ', {fromPrefsSync: true})')
        b.wait(READY, 65)
    print('TEST_SEARCH_MODAL_LONDON_SPOT_PASSED', flush=True)


def test_mobile_responsive(b):
    b.resize(390, 844)
    b.call("Page.navigate", {"url": b.base + "/"})
    b.wait(READY, 65)
    try:
        b.check("""(() => {
          const panel = document.getElementById('watchlistPanel').getBoundingClientRect();
          const left = document.getElementById('leftDrawingBar').getBoundingClientRect();
          const ws = document.getElementById('chartWorkspace').getBoundingClientRect();
          const wt = document.getElementById('watchlistToggle').getBoundingClientRect();
          const dt = document.getElementById('mobileDrawToggle').getBoundingClientRect();
          const bar = document.getElementById('topToolbar');
          return document.body.classList.contains('watchlist-collapsed') &&
            panel.width === 0 && left.width === 0 && ws.width >= 385 &&
            wt.width >= 28 && wt.right <= 390 && dt.width >= 28 && dt.right <= 390 &&
            bar.scrollWidth <= 394;
        })()""", "Mobile initial collapsed layout or topbar bounds failed")
        b.screenshot("v10_mobile_chart.png")

        b.click("#watchlistToggle")
        b.wait("!document.body.classList.contains('watchlist-collapsed') && document.getElementById('watchlistPanel').getBoundingClientRect().width >= 260")
        b.check("""(() => {
          const close = document.querySelector('.wl-mobile-close')?.getBoundingClientRect();
          const backdrop = document.getElementById('mobileDrawerBackdrop');
          const chg = document.querySelector('.wl-col-change')?.getBoundingClientRect();
          return close && close.width >= 24 && backdrop && !backdrop.hidden && (!chg || chg.width === 0);
        })()""", "Mobile watchlist drawer controls or 3-column layout failed")
        b.screenshot("v10_mobile_watchlist.png")

        b.click(".wl-mobile-close")
        b.wait("document.body.classList.contains('watchlist-collapsed')")

        b.click("#watchlistToggle")
        b.wait("!document.body.classList.contains('watchlist-collapsed')")
        b.click_at(15, 220)
        b.wait("document.body.classList.contains('watchlist-collapsed')")

        b.click("#watchlistToggle")
        b.wait("!document.body.classList.contains('watchlist-collapsed')")
        target_sel = ".wl-row[data-symbol='CMDTY:XAGUSD']" if b.js("ChartSite.getState().symbol !== 'CMDTY:XAGUSD'") else ".wl-row[data-symbol='CMDTY:XAUUSD']"
        b.click(target_sel)
        b.wait("document.body.classList.contains('watchlist-collapsed') && (" + READY + ")", 65)

        b.click("#mobileDrawToggle")
        b.wait("document.body.classList.contains('mobile-draw-open') && document.getElementById('leftDrawingBar').getBoundingClientRect().width >= 44")
        b.click("#mobileDrawToggle")
        b.wait("!document.body.classList.contains('mobile-draw-open') && document.getElementById('leftDrawingBar').getBoundingClientRect().width === 0")
    finally:
        b.resize(1440, 900)
        b.call("Page.navigate", {"url": b.base + "/"})
        b.wait(READY, 65)
    print("TEST_MOBILE_RESPONSIVE_PASSED", flush=True)


def test_global(b):
    b.call("Page.navigate", {"url": b.base + "/global"})
    b.wait("document.readyState === 'complete' && window.__v10WidgetConfigs?.length > 0", 65)
    b.check(r"""(() => {
      const config=window.__v10WidgetConfigs.at(-1);
      const header=document.querySelector('header'), r=header.getBoundingClientRect();
      const luminance=el => {
        const rgb=getComputedStyle(el).backgroundColor.match(/[\d.]+/g)?.map(Number);
        return rgb?.length >= 3 && (rgb.length<4 || rgb[3]>0) &&
          rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722 > 180;
      };
      return config.theme==='light' && getComputedStyle(document.documentElement).colorScheme==='light' &&
        luminance(document.body) && luminance(header) && r.width >= 1430 && r.height > 20 &&
        header.innerText.includes('CHART') && document.getElementById('globalChart').getBoundingClientRect().height > 200;
    })()""", "Global header/page/widget is not cleanly rendered in light theme")
    b.check("""(async () => {
      const text=await (await fetch('/static/global.js')).text();
      return /theme\\s*:\\s*['\"]light['\"]/.test(text) && !/theme\\s*:\\s*['\"]dark['\"]/.test(text);
    })()""", "global.js widget config contains a dark theme")
    b.settle(1)
    b.screenshot("v10_global.png")
    print("TEST_6_GLOBAL_PASSED", flush=True)


def run(b):
    for domain in ("Runtime", "Page", "Log", "Network"):
        b.call(domain + ".enable")
    b.call("Network.setCacheDisabled", {"cacheDisabled": True})
    b.call("Network.setBypassServiceWorker", {"bypass": True})
    if b.static_dir:
        # A fulfilled main document has no resolved IP address. Modern Chromium
        # consequently requires this origin-scoped permission for local WebSockets.
        b.call("Browser.grantPermissions", {"origin": b.base, "permissions": ["loopbackNetwork"]})
    b.call("Fetch.enable", {"patterns": [{"urlPattern": "*", "requestStage": "Request"}]})
    # Capture the actual script-created widget config before its external loader
    # can remove the script node. Do not stub external widgets or their errors.
    b.call("Page.addScriptToEvaluateOnNewDocument", {"source": """
      window.__v10WidgetConfigs=[];
      new MutationObserver(records => {
        for (const r of records) for (const n of r.addedNodes) {
          if (n.nodeType!==1) continue;
          const scripts=n.matches('script') ? [n] : n.querySelectorAll('script');
          for (const script of scripts) if (script.src.includes('embed-widget-advanced-chart')) {
            window.__v10WidgetConfigs.push(JSON.parse(script.textContent));
          }
        }
      }).observe(document, {childList:true,subtree:true});
    """})
    b.resize(1440, 900)
    b.call("Page.navigate", {"url": b.base + "/"})
    b.wait(READY, 65)
    test_write_gate(b)
    for test in (test_right_panel, test_subpanes, test_yaxis_wheel, test_zen, test_intervals, test_fib_and_path, test_mtf_drawing_sync_and_layout, test_preset_group_dblclick_rename, test_drawing_prefs_persistence, test_better_interface_a11y, test_search_modal_and_london_spot, test_mobile_responsive, test_global):
        test(b)
    b.settle(1)
    print("V10_ALL_ERRORS:", json.dumps(b.errors, ensure_ascii=False), flush=True)
    require(not b.errors, "Uncaught exceptions, console errors or HTTP 5xx detected")
    print("TEST_7_ERRORS_PASSED", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:8080")
    parser.add_argument("--chromium", default="/usr/local/bin/chromium")
    parser.add_argument("--output-dir", type=Path, default=Path("/tmp/v10-verify"))
    parser.add_argument("--static-dir", type=Path, help="Optionally serve checkout static files via CDP (no deployment)")
    args = parser.parse_args()
    if os.name == "nt":
        require(args.output_dir.resolve().drive.upper() == "D:",
                "On Windows explicitly set --output-dir under D:\\DevCache (no C: fallback)")
    require(Path(args.chromium).is_file(), "Chromium not found: " + args.chromium)
    if args.static_dir:
        require((args.static_dir / "index.html").is_file(), "--static-dir must contain index.html")
    from websockets.sync.client import connect

    args.output_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="chrome-", dir=args.output_dir, ignore_cleanup_errors=True) as profile, \
            (args.output_dir / "chromium.log").open("w", encoding="utf-8", newline="\n") as log:
        chrome = subprocess.Popen([
            args.chromium, "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
            "--window-size=1440,1080", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0",
            "--remote-debugging-address=127.0.0.1", "--user-data-dir=" + profile, "about:blank",
        ], stdout=subprocess.DEVNULL, stderr=log)
        b = None
        passed = False
        try:
            port_file = Path(profile) / "DevToolsActivePort"
            deadline = time.monotonic() + 20
            while not port_file.exists() and time.monotonic() < deadline and chrome.poll() is None:
                time.sleep(0.1)
            require(port_file.exists(), "Chromium CDP did not start; inspect chromium.log")
            port = port_file.read_text(encoding="utf-8").splitlines()[0]
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with opener.open(f"http://127.0.0.1:{port}/json/list", timeout=5) as response:
                pages = json.load(response)
            page = next(p for p in pages if p["type"] == "page")
            with connect(page["webSocketDebuggerUrl"], max_size=40_000_000) as ws:
                b = Browser(ws, args.base_url, args.output_dir, args.static_dir)
                try:
                    run(b)
                    passed = True
                except Exception:
                    try:
                        b.screenshot("v10_failure.png")
                    except Exception as screenshot_error:
                        print("Failure screenshot unavailable:", str(screenshot_error), flush=True)
                    print("V10_ALL_ERRORS:", json.dumps(b.errors, ensure_ascii=False), flush=True)
                    raise
        finally:
            chrome.terminate()
            try:
                chrome.wait(timeout=12)
            except subprocess.TimeoutExpired:
                chrome.kill()
                chrome.wait(timeout=5)
            if b:
                (args.output_dir / "v10_results.json").write_text(json.dumps({
                    "passed": passed, "base_url": b.base,
                    "static_dir": str(b.static_dir) if b.static_dir else None,
                    "intercepted_writes": b.writes, "errors": b.errors,
                }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    (args.output_dir / "v10_failure.png").unlink(missing_ok=True)
    print("ALL_V10_BROWSER_CHECKS_PASSED", flush=True)


if __name__ == "__main__":
    main()
