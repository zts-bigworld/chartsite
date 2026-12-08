/* Left drawing sidebar, flyouts, draggable favorites bar, and selected overlay style toolbar */
(() => {
  'use strict';

  const CS = window.ChartSite;
  const D = window.ChartSiteDrawings;
  if (!CS || !D) return;

  const FAV_TOOLS_KEY = 'chartsite.favTools.v1';
  const FAV_POS_KEY = 'chartsite.favBarPos.v1';
  const FAV_SHOW_KEY = 'chartsite.favBarShow.v1';
  const FAV_COLLAPSED_KEY = 'chartsite.favCollapsed.v1';
  const MAGNET_KEY = 'chartsite.magnetMode.v1';
  const GROUP_ACTIVE_KEY = 'chartsite.groupActiveTools.v1';
  const LONG_PRESS_KEY = 'chartsite.longPressTooltip.v1';

  const PALETTE = ['#2962ff', '#131722', '#f23645', '#089981', '#ff9800', '#7e57c2', '#787b86'];
  const FREEHAND_TOOLS = new Set(['tvBrush', 'tvHighlighter']);
  const MULTI_POINT_TOOLS = new Set(['tvPath', 'tvPolyline']);
  const HOTKEYS = { KeyT: 'segment', KeyH: 'horizontalStraightLine', KeyJ: 'horizontalRayLine', KeyV: 'verticalStraightLine', KeyC: 'tvCrossLine', KeyF: 'tvFibRetracement' };
  const SHIFT_HOTKEYS = { KeyR: 'tvRect' };

  function readStored(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch (_) { return fallback; }
  }
  function saveStored(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) { /* ignore */ }
  }

  function sanitizeFavs(raw) {
    if (!Array.isArray(raw)) return [...D.DEFAULT_FAV_TOOLS];
    const clean = [];
    for (const k of raw) {
      if (D.TOOLS_META[k] && !clean.includes(k)) clean.push(k);
    }
    return clean;
  }

  const ui = {
    activeTool: null,
    inProgressId: null,
    rulerId: null,
    rulerCompleted: false,
    magnetMode: ['normal', 'weak_magnet', 'strong_magnet'].includes(readStored(MAGNET_KEY, 'normal'))
      ? readStored(MAGNET_KEY, 'normal')
      : 'normal',
    continuous: false,
    allLocked: false,
    allHidden: false,
    zoomMode: false,
    isZoomed: false,
    favTools: sanitizeFavs(readStored(FAV_TOOLS_KEY, D.DEFAULT_FAV_TOOLS)),
    favShow: readStored(FAV_SHOW_KEY, true) !== false,
    favCollapsed: readStored(FAV_COLLAPSED_KEY, false) === true,
    favPos: readStored(FAV_POS_KEY, null),
    groupActive: readStored(GROUP_ACTIVE_KEY, {}),
    flyoutOpen: null, // group id | 'cursor' | 'trash' | null
    brushCaptureEl: null,
    zoomCaptureEl: null,
    cursorTool: null, // 'spotlight' | 'eraser' | null
    cursorCleanup: null,
    longPress: readStored(LONG_PRESS_KEY, false) === true,
    eraseHandledAt: 0,
  };

  let sidebarEl, favBarEl, styleBarEl, flyoutEl, chartStageEl, drawingHintEl;
  let favCtxMenuEl, favCtxTrigger, favCtxEvents;
  CS.isDrawingPointerBusy = () => Boolean(ui.activeTool || ui.zoomMode || ui.brushCaptureEl || ui.inProgressId || ui.cursorTool === 'eraser');
  let _sbPos = null; // dragged position {x,y} for style bar
  let _sbPop = null; // current open popover/menu element
  CS._drawingToolbarActive = true;

  function activeCrosshairIcon() {
    if (ui.cursorTool && D.CURSOR_TOOLS?.[ui.cursorTool]) return D.CURSOR_TOOLS[ui.cursorTool].icon;
    const mode = CS.getCrosshairMode?.() || 'crosshair';
    return mode === 'dot' ? 'cursor_dot' : mode === 'arrow' ? 'cursor_arrow' : 'cursor_crosshair';
  }

  function isDialogOpen() {
    if (document.querySelector('dialog[open]')) return true;
    return Array.from(document.querySelectorAll('[role="dialog"],.modal-backdrop,.symbol-search-backdrop'))
      .some((el) => !el.hidden && el.getClientRects().length > 0);
  }

  function buildInitialStyle(toolKey, defaultKey = toolKey) {
    const meta = D.TOOLS_META[toolKey];
    const color = meta?.defaultColor || D.DEFAULT_STYLE.color;
    const defaults = window.ChartSiteDrawingSettings;
    return buildStylePatch({ name: toolKey }, {
      color,
      lineWidth: D.DEFAULT_STYLE.lineWidth,
      lineStyle: D.DEFAULT_STYLE.lineStyle,
      fillAlpha: D.DEFAULT_STYLE.fillAlpha,
      ...defaults?.getToolDefault(toolKey),
      ...(defaultKey !== toolKey ? defaults?.getToolDefault(defaultKey) : null),
    });
  }

  function buildStylePatch(overlay, patch) {
    const prevExt = (overlay && overlay.extendData) || {};
    const fallback = D.TOOLS_META[overlay?.name]?.defaultColor || D.DEFAULT_STYLE.color;
    const ext = {
      color: prevExt.color || overlay?.styles?.line?.color || fallback,
      lineWidth: prevExt.lineWidth || overlay?.styles?.line?.size || D.DEFAULT_STYLE.lineWidth,
      lineStyle: D.resolveStyle(overlay, fallback).lineStyle,
      fillAlpha: prevExt.fillAlpha ?? D.DEFAULT_STYLE.fillAlpha,
      ...prevExt,
      ...patch,
    };
    const resolved = D.resolveStyle({ extendData: ext, styles: overlay?.styles }, fallback);
    const { dashedValue, kfStyle } = resolved;
    const styles = {
      ...(overlay?.styles || {}),
      line: {
        ...(overlay?.styles?.line || {}),
        style: kfStyle,
        size: resolved.lineWidth,
        color: resolved.color,
        dashedValue,
        smooth: false,
      },
      text: {
        ...(overlay?.styles?.text || {}),
        color: ext.textColor || overlay?.styles?.text?.color || resolved.color,
      },
    };
    for (const shape of ['rect', 'polygon']) {
      styles[shape] = {
        ...(overlay?.styles?.[shape] || {}),
        style: ext.showBackground !== false ? 'stroke_fill' : 'stroke',
        borderColor: resolved.color,
        borderSize: resolved.lineWidth,
        borderStyle: kfStyle,
        borderDashedValue: dashedValue,
        color: resolved.fillColor,
      };
    }
    return { extendData: ext, styles };
  }

  function clearInProgressDrawing() {
    const chart = CS.getChart();
    if (chart && ui.inProgressId) {
      try {
        const inst = chart.getOverlayById(ui.inProgressId);
        if (inst && inst.isDrawing()) chart.removeOverlay(ui.inProgressId);
      } catch (_) { /* ignore */ }
    }
    ui.inProgressId = null;
  }

  function clearRuler() {
    const chart = CS.getChart();
    if (chart && ui.rulerId) {
      try { chart.removeOverlay(ui.rulerId); } catch (_) { /* ignore */ }
    }
    ui.rulerId = null;
    ui.rulerCompleted = false;
  }

  function stopSpecialModes() {
    if (ui.brushCaptureEl) {
      ui.brushCaptureEl.remove();
      ui.brushCaptureEl = null;
    }
    if (ui.zoomCaptureEl) {
      ui.zoomCaptureEl.remove();
      ui.zoomCaptureEl = null;
    }
    ui.zoomMode = false;
  }

  function armTool(toolKey) {
    const chart = CS.getChart();
    const st = CS.getState();
    if (!chart || !st.ready) return;
    closeFlyout();
    stopCursorTool();
    stopSpecialModes();
    clearInProgressDrawing();
    if (toolKey !== 'tvRuler') clearRuler();

    ui.activeTool = toolKey;
    for (const grp of D.DRAWING_GROUPS) {
      if (grp.items.includes(toolKey)) {
        ui.groupActive[grp.id] = toolKey;
        saveStored(GROUP_ACTIVE_KEY, ui.groupActive);
      }
    }
    renderLeftSidebar();
    renderFloatingFavBar();

    if (FREEHAND_TOOLS.has(toolKey)) {
      startBrushCapture(toolKey);
      return;
    }

    if (toolKey === 'tvRuler') {
      ui.rulerCompleted = false;
      ui.rulerId = chart.createOverlay({
        name: 'tvRuler',
        groupId: 'transient',
        mode: ui.magnetMode,
        ...CS.getOverlayEvents(chart),
      });
      ui.inProgressId = ui.rulerId;
      return;
    }

    // Sticker sub-tool (e.g. tvSticker_star) → create tvSticker with stickerId
    const meta = D.TOOLS_META[toolKey];
    const actualName = (meta?.baseTool === 'tvSticker') ? 'tvSticker' : toolKey;
    const styleSpec = buildInitialStyle(actualName, toolKey);

    // For sticker sub-tools, inject stickerId from meta
    if (meta?.baseTool === 'tvSticker' && meta.stickerId != null) {
      styleSpec.extendData.stickerId = meta.stickerId;
    }

    ui.inProgressId = chart.createOverlay({
      name: actualName,
      groupId: 'tv_drawings',
      mode: ui.magnetMode,
      ...styleSpec,
      ...CS.getOverlayEvents(chart),
    });
  }

  function finishMultiPoint() {
    const chart = CS.getChart();
    const toolKey = ui.activeTool;
    const inst = ui.inProgressId ? chart?.getOverlayById(ui.inProgressId) : null;
    if (!chart || !inst || !inst.isDrawing() || !MULTI_POINT_TOOLS.has(toolKey)) return false;
    const raw = (inst.points || []).slice(0, -1)
      .filter((p) => Number.isFinite(p?.value))
      .map((p) => ({ timestamp: p.timestamp, value: p.value, dataIndex: p.dataIndex }));
    let px = chart.convertToPixel(raw, { paneId: 'candle_pane' }) || [];
    if (!Array.isArray(px)) px = [px];
    const pts = [];
    let lastPx = null;
    raw.forEach((p, i) => {
      const c = px[i];
      if (lastPx && c && Math.hypot(c.x - lastPx.x, c.y - lastPx.y) <= 3) return; // double-click duplicate
      pts.push(p);
      if (c) lastPx = c;
    });
    if (pts.length < 2) return false;
    const styleSpec = buildStylePatch(inst, {});
    clearInProgressDrawing();
    // addOverlayProgrammatic emits overlayDrawEnd synchronously; rearm continuous mode here only.
    ui.activeTool = null;
    const completedId = CS.addOverlayProgrammatic({ name: toolKey, points: pts, mode: ui.magnetMode, ...styleSpec });
    const completed = completedId ? chart.getOverlayById(completedId) : null;
    if (completed) {
      // In v9.8.12, supplying fewer than totalStep - 1 points still creates a drawing instance.
      completed.forceComplete();
      chart.getChartStore().getOverlayStore().progressInstanceComplete();
    }
    if (!ui.continuous) {
      ui.activeTool = null;
      renderLeftSidebar();
      renderFloatingFavBar();
    } else {
      armTool(toolKey);
    }
    return true;
  }

  function cancelTool() {
    clearInProgressDrawing();
    stopSpecialModes();
    ui.activeTool = null;
    renderLeftSidebar();
    renderFloatingFavBar();
  }

  function syncDrawingHint() {
    if (!drawingHintEl) return;
    const tool = ui.activeTool;
    drawingHintEl.hidden = !tool;
    if (!tool) { drawingHintEl.textContent = ''; return; }
    drawingHintEl.textContent = MULTI_POINT_TOOLS.has(tool)
      ? '路径绘制：左键添加节点 · 右键 / 双击 / Enter 结束 · Esc 取消'
      : tool === 'tvFibExtension'
        ? '斐波那契扩展：点击 3 个锚点（默认从第 3 点向右延长）· Esc 取消'
        : `${D.TOOLS_META[tool]?.label || tool}：在图表点击定位 · Esc 取消`;
  }

  /* ---------------- freehand brush capture ---------------- */

  function startBrushCapture(toolKey = 'tvBrush') {
    const chart = CS.getChart();
    const pane = chart?.getDom('candle_pane', 'main');
    if (!pane || !chartStageEl) return;

    const canvas = document.createElement('canvas');
    canvas.className = 'tv-brush-capture';
    const stageRect = chartStageEl.getBoundingClientRect();
    const paneRect = pane.getBoundingClientRect();
    canvas.style.left = `${paneRect.left - stageRect.left}px`;
    canvas.style.top = `${paneRect.top - stageRect.top}px`;
    canvas.style.width = `${paneRect.width}px`;
    canvas.style.height = `${paneRect.height}px`;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.round(paneRect.width * dpr);
    canvas.height = Math.round(paneRect.height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    let drawing = false;
    let pts = [];
    const isHighlighter = toolKey === 'tvHighlighter';
    const defaults = window.ChartSiteDrawingSettings?.getToolDefault(toolKey) || {};
    const color = defaults.color || D.TOOLS_META[toolKey].defaultColor;
    const width = Number(defaults.lineWidth) || D.DEFAULT_STYLE.lineWidth;
    const col = isHighlighter ? D.hexToRgba(color, defaults.highlightAlpha ?? 38) : color;
    const previewWidth = isHighlighter ? Math.max(6, Math.min(30, width * 6)) : width;

    const relPoint = (ev) => {
      const r = canvas.getBoundingClientRect();
      return { x: Math.max(0, Math.min(r.width, ev.clientX - r.left)), y: Math.max(0, Math.min(r.height, ev.clientY - r.top)) };
    };

    canvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      canvas.setPointerCapture(ev.pointerId);
      drawing = true;
      pts = [relPoint(ev)];
      ctx.clearRect(0, 0, paneRect.width, paneRect.height);
      ctx.strokeStyle = col;
      ctx.lineWidth = previewWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (!drawing) return;
      const p = relPoint(ev);
      const last = pts.at(-1);
      if (Math.hypot(p.x - last.x, p.y - last.y) < 5) return;
      pts.push(p);
      ctx.clearRect(0, 0, paneRect.width, paneRect.height);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (const q of pts) ctx.lineTo(q.x, q.y);
      ctx.stroke();
    });

    const finish = () => {
      if (!drawing) return;
      drawing = false;
      ctx.clearRect(0, 0, paneRect.width, paneRect.height);
      if (pts.length >= 2) {
        // Cap saved points cleanly at ~110 samples
        const step = Math.max(1, Math.ceil(pts.length / 110));
        const sampled = pts.filter((_, i) => i === 0 || i === pts.length - 1 || i % step === 0);
        const converted = chart.convertFromPixel(sampled, { paneId: 'candle_pane' }) || [];
        const valid = converted.filter((pt) => Number.isFinite(pt?.value) && (pt.timestamp != null || pt.dataIndex != null));
        if (valid.length >= 2) {
          const styleSpec = buildInitialStyle(toolKey);
          CS.addOverlayProgrammatic({
            name: toolKey,
            points: valid,
            mode: 'normal',
            ...styleSpec,
          });
        }
      }
      if (!ui.continuous) {
        cancelTool();
      }
    };

    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
    ui.brushCaptureEl = canvas;
    chartStageEl.append(canvas);
  }

  /* ---------------- B2 cursor tools: spotlight & eraser ---------------- */

  function stopCursorTool() {
    if (ui.cursorCleanup) {
      try { ui.cursorCleanup(); } catch (_) { /* ignore */ }
    }
    ui.cursorCleanup = null;
    ui.cursorTool = null;
  }

  function setCursorTool(tool) {
    stopCursorTool();
    if (tool === 'spotlight' || tool === 'eraser') {
      clearInProgressDrawing();
      stopSpecialModes();
      ui.activeTool = null;
      ui.cursorTool = tool;
      ui.cursorCleanup = tool === 'spotlight' ? startSpotlight() : startEraser();
    }
    renderLeftSidebar();
    renderFloatingFavBar();
  }

  function startSpotlight() {
    const glow = document.createElement('div');
    glow.className = 'tv-spotlight';
    glow.hidden = true;
    chartStageEl.append(glow);
    const onMove = (ev) => {
      const r = chartStageEl.getBoundingClientRect();
      glow.hidden = false;
      glow.style.transform = `translate(${ev.clientX - r.left}px, ${ev.clientY - r.top}px)`;
    };
    const onLeave = () => { glow.hidden = true; };
    chartStageEl.addEventListener('pointermove', onMove, { passive: true });
    chartStageEl.addEventListener('pointerleave', onLeave);
    chartStageEl.classList.add('tv-spotlight-mode');
    return () => {
      chartStageEl.removeEventListener('pointermove', onMove);
      chartStageEl.removeEventListener('pointerleave', onLeave);
      chartStageEl.classList.remove('tv-spotlight-mode');
      glow.remove();
    };
  }

  const LINE_LIKE_INFINITE = new Set(['straightLine', 'horizontalStraightLine', 'verticalStraightLine', 'tvCrossLine']);
  const BOX_LIKE = new Set(['tvRect', 'tvPriceRange', 'tvLongPosition', 'tvShortPosition', 'tvFixedRangeVP', 'tvDateRange', 'tvDatePriceRange', 'tvGannBox', 'tvGannSquare', 'tvGannSquareFixed', 'tvFibSpeedFan', 'tvCircle', 'tvEllipse', 'tvTriangle', 'tvRotatedRect', 'tvBarsPattern', 'tvFlatChannel', 'tvDisjointChannel', 'parallelStraightLine', 'tvRegressionTrend', 'tvXabcd', 'tvCypher', 'tvHeadShoulders', 'tvPatternTriangle']);
  const CARD_LIKE = new Set(['tvText', 'tvCallout', 'tvNote', 'tvPriceNote', 'tvPin', 'tvTable', 'tvComment', 'tvPriceLabel', 'tvSignpost', 'tvImageStamp', 'tvPostCard', 'tvIdeaCard', 'tvFlagMark', 'tvArrowUp', 'tvArrowDown', 'tvAnchoredVwap', 'tvAnchoredVP']);

  function segDist(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    if (!(l2 > 0)) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  /** Geometric fallback: nearest visible, unlocked drawing within a few pixels of `pt` (pane coords). */
  function hitTestDrawing(pt) {
    const chart = CS.getChart();
    if (!chart) return null;
    let best = null;
    for (const ov of CS.getState().overlays || []) {
      const inst = chart.getOverlayById(ov.id);
      if (!inst || inst.visible === false || inst.lock) continue;
      const pts = (inst.points || []).filter((p) => Number.isFinite(p?.value));
      if (!pts.length) continue;
      let px = chart.convertToPixel(pts.map((p) => ({ timestamp: p.timestamp, dataIndex: p.dataIndex, value: p.value })), { paneId: 'candle_pane' }) || [];
      if (!Array.isArray(px)) px = [px];
      px = px.filter((c) => Number.isFinite(c?.x) && Number.isFinite(c?.y));
      if (!px.length) continue;
      let d = Infinity;
      if (inst.name === 'horizontalStraightLine' || inst.name === 'horizontalRayLine' || inst.name === 'priceLine') d = Math.abs(pt.y - px[0].y);
      else if (inst.name === 'verticalStraightLine') d = Math.abs(pt.x - px[0].x);
      else if (inst.name === 'tvCrossLine') d = Math.min(Math.abs(pt.y - px[0].y), Math.abs(pt.x - px[0].x));
      else {
        for (const c of px) d = Math.min(d, Math.hypot(pt.x - c.x, pt.y - c.y));
        for (let i = 1; i < px.length; i++) d = Math.min(d, segDist(pt, px[i - 1], px[i]));
        if (LINE_LIKE_INFINITE.has(inst.name) && px.length >= 2) {
          const a = px[0];
          const b = px[1];
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          if (len > 0) d = Math.min(d, Math.abs((b.y - a.y) * pt.x - (b.x - a.x) * pt.y + b.x * a.y - b.y * a.x) / len);
        }
        if (BOX_LIKE.has(inst.name) && px.length >= 2) {
          const xs = px.map((c) => c.x);
          const ys = px.map((c) => c.y);
          if (pt.x >= Math.min(...xs) && pt.x <= Math.max(...xs) && pt.y >= Math.min(...ys) && pt.y <= Math.max(...ys)) d = 0;
        }
      }
      const limit = CARD_LIKE.has(inst.name) ? 26 : 8;
      if (d <= limit && (!best || d < best.d)) best = { id: ov.id, d };
    }
    return best?.id || null;
  }

  function eraseOverlay(id) {
    const chart = CS.getChart();
    const inst = id ? chart?.getOverlayById(id) : null;
    if (!inst || inst.lock || inst.groupId !== 'tv_drawings') return false;
    ui.eraseHandledAt = performance.now();
    return CS.removeOverlayById(id);
  }

  function startEraser() {
    const chartEl = document.getElementById('chart');
    if (!chartEl) return () => {};
    chartEl.classList.add('tv-eraser-mode');
    let press = null;
    const onDown = (ev) => {
      if (ev.button !== 0) return;
      press = { x: ev.clientX, y: ev.clientY, t: performance.now() };
    };
    const onUp = (ev) => {
      if (!press) return;
      const p = press;
      press = null;
      if (Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > 5) return; // a pan, not a click
      setTimeout(() => {
        if (ui.cursorTool !== 'eraser' || ui.eraseHandledAt >= p.t) return;
        const pane = CS.getChart()?.getDom('candle_pane', 'main');
        if (!pane) return;
        const r = pane.getBoundingClientRect();
        if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return;
        const id = hitTestDrawing({ x: ev.clientX - r.left, y: ev.clientY - r.top });
        if (id) eraseOverlay(id);
      }, 40);
    };
    chartEl.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    return () => {
      chartEl.classList.remove('tv-eraser-mode');
      chartEl.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
    };
  }

  /* ---------------- B2 long-press value tooltip ---------------- */

  function fmtNum(v, dec) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    return n.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }
  function fmtVolume(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
    if (a >= 1e3) return `${(n / 1e3).toFixed(2)}K`;
    return String(Math.round(n));
  }

  function buildValueCard(clientX, clientY) {
    const chart = CS.getChart();
    const pane = chart?.getDom('candle_pane', 'main');
    if (!chart || !pane) return null;
    const r = pane.getBoundingClientRect();
    const conv = chart.convertFromPixel([{ x: clientX - r.left, y: clientY - r.top }], { paneId: 'candle_pane' });
    const hit = Array.isArray(conv) ? conv[0] : conv;
    const list = chart.getDataList() || [];
    if (!list.length || !Number.isFinite(hit?.dataIndex)) return null;
    const idx = Math.max(0, Math.min(list.length - 1, Math.round(hit.dataIndex)));
    const bar = list[idx];
    if (!bar) return null;
    const dec = CS.getPriceDecimals?.() ?? 2;
    const prev = idx > 0 ? list[idx - 1].close : bar.open;
    const chg = bar.close - prev;
    const pct = prev ? (chg / prev) * 100 : 0;
    const el = document.createElement('div');
    el.className = 'tv-value-tip';
    const add = (cls, label, value, color) => {
      const row = document.createElement('div');
      row.className = cls;
      const a = document.createElement('span');
      a.textContent = label;
      const b = document.createElement('b');
      b.textContent = value;
      if (color) b.style.color = color;
      row.append(a, b);
      el.append(row);
    };
    const head = document.createElement('div');
    head.className = 'tv-value-tip-head';
    try {
    head.textContent = new Intl.DateTimeFormat('zh-CN', { timeZone: CS.getResolvedTimezone?.() || 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(bar.timestamp);
    } catch (_) {
      head.textContent = String(bar.timestamp);
    }
    el.append(head);
    const col = chg >= 0 ? '#089981' : '#f23645';
    add('tv-value-tip-row', '开', fmtNum(bar.open, dec));
    add('tv-value-tip-row', '高', fmtNum(bar.high, dec));
    add('tv-value-tip-row', '低', fmtNum(bar.low, dec));
    add('tv-value-tip-row', '收', fmtNum(bar.close, dec), col);
    add('tv-value-tip-row', '涨跌', `${chg >= 0 ? '+' : ''}${fmtNum(chg, dec)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`, col);
    add('tv-value-tip-row', '成交量', fmtVolume(bar.volume));
    let indRows = 0;
    try {
      const panes = chart.getIndicatorByPaneId();
      for (const [, byName] of panes || []) {
        for (const [, ind] of byName || []) {
          const res = ind?.result?.[idx];
          if (!res || indRows >= 12) continue;
          const parts = [];
          for (const fig of ind.figures || []) {
            const v = res[fig.key];
            if (!fig.title) continue; // helper series (e.g. bar origins) carry no title
            if (Number.isFinite(v)) parts.push(`${fig.title.replace(/[:：]\s*$/, '')} ${fmtNum(v, ind.precision ?? dec)}`);
          }
          if (!parts.length) continue;
          if (!indRows) {
            const sep = document.createElement('div');
            sep.className = 'tv-value-tip-sep';
            el.append(sep);
          }
          add('tv-value-tip-row ind', ind.shortName || ind.name, parts.slice(0, 4).join('  '));
          indRows += 1;
        }
      }
    } catch (_) { /* indicators optional */ }
    return el;
  }

  function bindLongPressTooltip() {
    const chartEl = document.getElementById('chart');
    if (!chartEl) return;
    let timer = 0;
    let start = null;
    let tip = null;
    const hide = () => {
      clearTimeout(timer);
      timer = 0;
      start = null;
      if (tip) { tip.remove(); tip = null; }
    };
    chartEl.addEventListener('pointerdown', (ev) => {
      hide();
      if (!ui.longPress || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      if (ui.activeTool || ui.cursorTool === 'eraser') return;
      const pane = CS.getChart()?.getDom('candle_pane', 'main');
      const r = pane?.getBoundingClientRect();
      if (!r || ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return;
      start = { x: ev.clientX, y: ev.clientY };
      timer = setTimeout(() => {
        if (!start) return;
        tip = buildValueCard(start.x, start.y);
        if (!tip) return;
        document.body.append(tip);
        const w = tip.offsetWidth || 200;
        const h = tip.offsetHeight || 160;
        const left = start.x + 16 + w > window.innerWidth - 6 ? start.x - 16 - w : start.x + 16;
        const top = Math.max(6, Math.min(window.innerHeight - h - 6, start.y - h / 2));
        tip.style.left = `${Math.max(6, left)}px`;
        tip.style.top = `${top}px`;
      }, 350);
    }, true);
    window.addEventListener('pointermove', (ev) => {
      if (start && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 6) hide();
    }, true);
    window.addEventListener('pointerup', hide, true);
    window.addEventListener('pointercancel', hide, true);
    window.addEventListener('blur', hide);
  }

  /* ---------------- box zoom capture ---------------- */

  function startZoomBox() {
    const chart = CS.getChart();
    const pane = chart?.getDom('candle_pane', 'main');
    if (!pane || !chartStageEl) return;
    closeFlyout();
    stopSpecialModes();
    clearInProgressDrawing();
    ui.activeTool = null;
    ui.zoomMode = true;
    renderLeftSidebar();
    renderFloatingFavBar();

    const layer = document.createElement('div');
    layer.className = 'tv-zoom-capture';
    const stageRect = chartStageEl.getBoundingClientRect();
    const paneRect = pane.getBoundingClientRect();
    layer.style.left = `${paneRect.left - stageRect.left}px`;
    layer.style.top = `${paneRect.top - stageRect.top}px`;
    layer.style.width = `${paneRect.width}px`;
    layer.style.height = `${paneRect.height}px`;

    const box = document.createElement('div');
    box.className = 'tv-zoom-rect';
    box.hidden = true;
    layer.append(box);

    let start = null;
    const rel = (ev) => {
      const r = layer.getBoundingClientRect();
      return { x: Math.max(0, Math.min(r.width, ev.clientX - r.left)), y: Math.max(0, Math.min(r.height, ev.clientY - r.top)) };
    };

    layer.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      layer.setPointerCapture(ev.pointerId);
      start = rel(ev);
      box.hidden = false;
      Object.assign(box.style, { left: `${start.x}px`, top: `${start.y}px`, width: '0px', height: '0px' });
    });

    layer.addEventListener('pointermove', (ev) => {
      if (!start) return;
      const cur = rel(ev);
      Object.assign(box.style, {
        left: `${Math.min(start.x, cur.x)}px`,
        top: `${Math.min(start.y, cur.y)}px`,
        width: `${Math.abs(cur.x - start.x)}px`,
        height: `${Math.abs(cur.y - start.y)}px`,
      });
    });

    const endZoom = (ev) => {
      if (!start) return;
      const cur = rel(ev);
      const dx = Math.abs(cur.x - start.x);
      start = null;
      stopSpecialModes();
      if (dx >= 12) {
        const bLeft = parseFloat(box.style.left) || 0;
        const bWidth = parseFloat(box.style.width) || 0;
        const conv = chart.convertFromPixel([{ x: bLeft }, { x: bLeft + bWidth }], { paneId: 'candle_pane' }) || [];
        const total = CS.getDisplayBars().length;
        if (conv.length === 2 && Number.isFinite(conv[0]?.dataIndex) && Number.isFinite(conv[1]?.dataIndex) && total > 0) {
          const lo = Math.max(0, Math.round(Math.min(conv[0].dataIndex, conv[1].dataIndex)));
          const hi = Math.min(total - 1, Math.round(Math.max(conv[0].dataIndex, conv[1].dataIndex)));
          const span = Math.max(4, hi - lo + 1);
          const space = Math.max(1, Math.min(50, paneRect.width / span));
          chart.setBarSpace(space);
          chart.scrollToDataIndex(hi, 0);
          ui.isZoomed = true;
        }
      }
      renderLeftSidebar();
    };

    layer.addEventListener('pointerup', endZoom);
    layer.addEventListener('pointercancel', () => {
      start = null;
      stopSpecialModes();
      renderLeftSidebar();
    });
    ui.zoomCaptureEl = layer;
    chartStageEl.append(layer);
  }

  function resetZoom() {
    const chart = CS.getChart();
    if (!chart) return;
    chart.setBarSpace(3);
    chart.setOffsetRightDistance(30);
    chart.scrollToRealTime();
    ui.isZoomed = false;
    renderLeftSidebar();
  }

  /* ---------------- flyout menus & favorites ---------------- */

  function toggleFavorite(toolKey) {
    if (ui.favTools.includes(toolKey)) {
      ui.favTools = ui.favTools.filter((k) => k !== toolKey);
    } else {
      ui.favTools = [...ui.favTools, toolKey];
    }
    saveStored(FAV_TOOLS_KEY, ui.favTools);
    renderFloatingFavBar();
    if (ui.flyoutOpen) {
      const anchor = sidebarEl.querySelector(`[data-flyout-id="${ui.flyoutOpen}"]`);
      if (anchor) openFlyout(ui.flyoutOpen, anchor, true);
    }
  }

  function syncFlyoutTriggers() {
    sidebarEl?.querySelectorAll('.tv-lb-caret').forEach(caret => {
      const item = caret.closest('.tv-lb-item');
      const open = item.querySelector('.tv-lb-btn').dataset.flyoutId === ui.flyoutOpen;
      item.classList.toggle('flyout-open', open);
      caret.setAttribute('aria-expanded', String(open));
    });
  }

  function closeFlyout() {
    ui.flyoutOpen = null;
    syncFlyoutTriggers();
    if (flyoutEl) {
      flyoutEl.hidden = true;
      flyoutEl.replaceChildren();
    }
  }

  function flyoutRow({ icon, label, kbd = '', on = false, onPick, starKey = null, dataKey = '' }) {
    const row = document.createElement('div');
    row.className = 'tv-flyout-row';
    const pickBtn = document.createElement('button');
    pickBtn.type = 'button';
    pickBtn.className = 'tv-flyout-btn' + (on ? ' on' : '');
    if (dataKey) pickBtn.dataset.tool = dataKey;
    pickBtn.innerHTML = `<span class="tv-flyout-ic">${D.iconSvg(icon, 22)}</span>`;
    const name = document.createElement('span');
    name.className = 'tv-flyout-label';
    name.textContent = label;
    pickBtn.append(name);
    if (kbd) {
      const k = document.createElement('span');
      k.className = 'tv-flyout-kbd';
      k.textContent = kbd;
      pickBtn.append(k);
    }
    pickBtn.onclick = onPick;
    row.append(pickBtn);
    if (starKey) {
      const starBtn = document.createElement('button');
      starBtn.type = 'button';
      const isFav = ui.favTools.includes(starKey);
      starBtn.className = 'tv-flyout-star' + (isFav ? ' on' : '');
      starBtn.title = isFav ? '从收藏栏移除' : '添加到浮动收藏栏';
      starBtn.setAttribute('aria-label', starBtn.title);
      starBtn.innerHTML = D.iconSvg('star', 22);
      starBtn.onclick = (ev) => {
        ev.stopPropagation();
        toggleFavorite(starKey);
      };
      row.append(starBtn);
    } else {
      const pad = document.createElement('span');
      pad.className = 'tv-flyout-star-pad';
      row.append(pad);
    }
    return row;
  }

  function flyoutSection(title, first) {
    const sec = document.createElement('div');
    sec.className = 'tv-flyout-section' + (first ? ' first' : '') + (title ? '' : ' untitled');
    if (title) sec.textContent = title;
    return sec;
  }

  function setLongPress(on) {
    ui.longPress = Boolean(on);
    saveStored(LONG_PRESS_KEY, ui.longPress);
  }

  function openFlyout(id, anchor, forceSame = false) {
    if (!forceSame && ui.flyoutOpen === id) {
      closeFlyout();
      return;
    }
    ui.flyoutOpen = id;
    flyoutEl.replaceChildren();
    flyoutEl.dataset.flyout = id;
    const keepScroll = forceSame ? flyoutEl.scrollTop : 0;

    if (id === 'cursor') {
      const curMode = CS.getCrosshairMode?.() || 'crosshair';
      D.CURSOR_GROUP.sections.forEach((sec, si) => {
        if (si > 0) flyoutEl.append(flyoutSection('', false));
        for (const key of sec.items) {
          const meta = D.CURSOR_TOOLS[key];
          const isMode = ['crosshair', 'dot', 'arrow'].includes(key);
          const on = isMode ? !ui.cursorTool && curMode === key : ui.cursorTool === key;
          flyoutEl.append(flyoutRow({
            icon: meta.icon,
            label: meta.label,
            on,
            dataKey: key,
            onPick: () => {
              closeFlyout();
              if (isMode) {
                stopCursorTool();
                CS.setCrosshairMode(key);
                cancelTool();
              } else {
                setCursorTool(key);
              }
            },
          }));
        }
      });
      flyoutEl.append(flyoutSection('', false));
      const sw = document.createElement('label');
      sw.className = 'tv-flyout-switch-row';
      const txt = document.createElement('span');
      txt.textContent = '长按时显示数值工具提示';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'tv-switch' + (ui.longPress ? ' on' : '');
      toggle.setAttribute('role', 'switch');
      toggle.setAttribute('aria-checked', String(ui.longPress));
      toggle.setAttribute('aria-label', txt.textContent);
      toggle.onclick = (ev) => {
        ev.preventDefault();
        setLongPress(!ui.longPress);
        toggle.classList.toggle('on', ui.longPress);
        toggle.setAttribute('aria-checked', String(ui.longPress));
      };
      sw.append(txt, toggle);
      flyoutEl.append(sw);
    } else if (id === 'hideOptions') {
      // Hide/Show options flyout (C1)
      const makeHideBtn = (label, action) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tv-flyout-btn';
        b.innerHTML = `<span>${label}</span>`;
        b.onclick = () => { closeFlyout(); action(); };
        return b;
      };
      flyoutEl.append(makeHideBtn('隐藏所有绘图', () => { ui.allHidden = true; CS.setAllOverlaysVisible(false); renderLeftSidebar(); }));
      flyoutEl.append(makeHideBtn('隐藏所有指标', () => {
        const chart = CS.getChart();
        if (chart) chart.setStyles({ indicator: { tooltip: { showRule: 'none' } } });
        CS.emitEvent('hideAllIndicators', {});
      }));
      flyoutEl.append(makeHideBtn('隐藏所有警报线', () => {
        const chart = CS.getChart();
        if (chart) chart.overrideOverlay({ groupId: 'alert_lines', visible: false });
        CS.emitEvent('hideAllAlerts', {});
      }));
      flyoutEl.append(makeHideBtn('全部显示', () => {
        ui.allHidden = false; CS.setAllOverlaysVisible(true);
        const chart = CS.getChart();
        if (chart) {
          chart.setStyles({ indicator: { tooltip: { showRule: 'always' } } });
          chart.overrideOverlay({ groupId: 'alert_lines', visible: true });
        }
        CS.emitEvent('showAll', {});
        renderLeftSidebar();
      }));
    } else if (id === 'trash') {
      const selId = CS.getSelectedOverlayId();
      const delSel = document.createElement('button');
      delSel.type = 'button';
      delSel.className = 'tv-flyout-btn';
      delSel.disabled = !selId;
      delSel.innerHTML = `${D.iconSvg('trash', 22)}<span>移除选中绘图</span>`;
      delSel.onclick = () => {
        if (selId) CS.removeOverlayById(selId);
        closeFlyout();
      };
      const delAll = document.createElement('button');
      delAll.type = 'button';
      delAll.className = 'tv-flyout-btn danger';
      delAll.innerHTML = `${D.iconSvg('trash', 22)}<span>移除全部绘图</span>`;
      delAll.onclick = () => {
        closeFlyout();
        CS.clearAllDrawings();
      };
      flyoutEl.append(delSel, delAll);
    } else {
      const group = D.DRAWING_GROUPS.find((g) => g.id === id);
      if (!group) return;
      const sections = Array.isArray(group.sections) && group.sections.length
        ? group.sections
        : [{ title: group.label, items: group.items }];
      sections.forEach((sec, si) => {
        flyoutEl.append(flyoutSection(sec.title, si === 0));
        for (const toolKey of sec.items) {
          const meta = D.TOOLS_META[toolKey];
          if (!meta) continue;
          flyoutEl.append(flyoutRow({
            icon: toolKey,
            label: meta.label,
            kbd: meta.hotkey || '',
            on: ui.activeTool === toolKey,
            starKey: toolKey,
            dataKey: toolKey,
            onPick: () => armTool(toolKey),
          }));
        }
      });
    }

    flyoutEl.hidden = false;
    syncFlyoutTriggers();
    positionFlyout(anchor);
    flyoutEl.scrollTop = keepScroll;
  }

  function positionFlyout(anchor = sidebarEl?.querySelector('[data-flyout-id="' + ui.flyoutOpen + '"]')) {
    if (!ui.flyoutOpen || !anchor || flyoutEl.hidden) return;
    const ar = anchor.getBoundingClientRect();
    const maxH = Math.max(160, window.innerHeight - 58);
    flyoutEl.style.maxHeight = `${maxH}px`;
    const fh = Math.min(flyoutEl.offsetHeight || 180, maxH);
    const fw = flyoutEl.offsetWidth || 240;
    flyoutEl.style.left = `${Math.max(4, Math.min(ar.right + 4, window.innerWidth - fw - 8))}px`;
    flyoutEl.style.top = `${Math.max(48, Math.min(ar.top - 4, window.innerHeight - fh - 8))}px`;
  }

  /* ---------------- render Left Sidebar ---------------- */

  function renderLeftSidebar() {
    syncDrawingHint();
    if (!sidebarEl) return;
    const prevScroll = sidebarEl.scrollTop;
    sidebarEl.replaceChildren();
    sidebarEl.classList.add('tv-leftbar');

    const makeBtn = (iconKey, title, { active = false, badge = '', hasCarets = false, flyoutId = '', onClick, onCaret } = {}) => {
      const wrap = document.createElement('div');
      wrap.className = 'tv-lb-item';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tv-lb-btn' + (active ? ' on' : '');
      btn.title = title;
      btn.setAttribute('aria-label', title);
      btn.innerHTML = D.iconSvg(iconKey, 26);
      if (flyoutId) btn.dataset.flyoutId = flyoutId;
      btn.onclick = onClick;
      wrap.append(btn);

      if (badge) {
        const b = document.createElement('span');
        b.className = 'tv-lb-badge';
        b.textContent = badge;
        wrap.append(b);
      }
      if (hasCarets) {
        const caret = document.createElement('button');
        caret.type = 'button';
        caret.className = 'tv-lb-caret';
        caret.title = `${title}菜单`;
        caret.setAttribute('aria-label', caret.title);
        caret.innerHTML = '<svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true"><path d="M9 1v8H1Z" fill="currentColor"/></svg>';
        caret.setAttribute('aria-haspopup', 'true');
        caret.addEventListener('pointerdown', ev => ev.stopPropagation());
        caret.onclick = (ev) => {
          ev.stopPropagation();
          ev.preventDefault();
          onCaret?.(btn);
        };
        caret.onkeydown = (ev) => {
          if (!['Enter', ' ', 'ArrowRight'].includes(ev.key)) return;
          ev.preventDefault();
          ev.stopPropagation();
          if (!ev.repeat) caret.click();
        };
        btn.oncontextmenu = (ev) => {
          ev.preventDefault();
          openFlyout(flyoutId, btn);
        };
        wrap.append(caret);
      }
      return wrap;
    };

    // 1. Cursor selector
    const cursorLabel = ui.cursorTool ? `光标：${D.CURSOR_TOOLS[ui.cursorTool]?.label || ''}` : '光标样式';
    sidebarEl.append(makeBtn(activeCrosshairIcon(), cursorLabel, {
      active: Boolean(ui.cursorTool),
      hasCarets: true,
      flyoutId: 'cursor',
      onClick: () => cancelTool(),
      onCaret: (btn) => openFlyout('cursor', btn),
    }));

    // 2. 6 Drawing tool groups
    for (const grp of D.DRAWING_GROUPS) {
      const curTool = grp.items.includes(ui.groupActive[grp.id]) ? ui.groupActive[grp.id] : grp.defaultTool;
      const meta = D.TOOLS_META[curTool];
      const isGrpActive = grp.items.includes(ui.activeTool);
      sidebarEl.append(makeBtn(curTool, `${grp.label}：${meta?.label || curTool}`, {
        active: isGrpActive,
        hasCarets: true,
        flyoutId: grp.id,
        onClick: () => armTool(curTool),
        onCaret: (btn) => openFlyout(grp.id, btn),
      }));
    }

    const div1 = document.createElement('div');
    div1.className = 'tv-lb-div';
    sidebarEl.append(div1);

    // 3. Ruler (Measure)
    sidebarEl.append(makeBtn('ruler', '测距尺', {
      active: ui.activeTool === 'tvRuler',
      onClick: () => armTool('tvRuler'),
    }));

    // 4. Box Zoom & Reset Zoom
    sidebarEl.append(makeBtn('zoomIn', '框选放大', {
      active: ui.zoomMode,
      onClick: () => (ui.zoomMode ? stopSpecialModes() || renderLeftSidebar() : startZoomBox()),
    }));
    if (ui.isZoomed) {
      sidebarEl.append(makeBtn('zoomReset', '还原缩放', {
        onClick: resetZoom,
      }));
    }

    const div2 = document.createElement('div');
    div2.className = 'tv-lb-div';
    sidebarEl.append(div2);

    // 5. Magnet Mode
    const magLabel = ui.magnetMode === 'weak_magnet' ? '磁铁：弱吸附' : ui.magnetMode === 'strong_magnet' ? '磁铁：强吸附' : '磁铁：关闭';
    const magBadge = ui.magnetMode === 'weak_magnet' ? '弱' : ui.magnetMode === 'strong_magnet' ? '强' : '';
    sidebarEl.append(makeBtn('magnet', magLabel, {
      active: ui.magnetMode !== 'normal',
      badge: magBadge,
      onClick: () => {
        const order = ['normal', 'weak_magnet', 'strong_magnet'];
        ui.magnetMode = order[(order.indexOf(ui.magnetMode) + 1) % order.length];
        saveStored(MAGNET_KEY, ui.magnetMode);
        const chart = CS.getChart();
        if (chart) chart.overrideOverlay({ groupId: 'tv_drawings', mode: ui.magnetMode });
        if (ui.inProgressId && chart) chart.overrideOverlay({ id: ui.inProgressId, mode: ui.magnetMode });
        renderLeftSidebar();
      },
    }));

    // 6. Continuous Drawing Mode
    sidebarEl.append(makeBtn('stayDrawing', '保持绘图模式（连续画图）', {
      active: ui.continuous,
      onClick: () => {
        ui.continuous = !ui.continuous;
        renderLeftSidebar();
      },
    }));

    const mtfSync = CS.getDrawingMtfSync?.() ?? true;
    sidebarEl.append(makeBtn('mtfSync', mtfSync
      ? '多周期同步画图：已开启（画线跨时间周期共享）'
      : '多周期同步画图：已关闭（仅当前周期独立保存）', {
      active: mtfSync,
      badge: mtfSync ? '多' : '',
      onClick: () => CS.setDrawingMtfSync?.(!CS.getDrawingMtfSync?.()),
    }));
    sidebarEl.lastElementChild.querySelector('button').setAttribute('aria-pressed', String(mtfSync));

    // 7. Lock All Drawings
    sidebarEl.append(makeBtn(ui.allLocked ? 'lockClosed' : 'lockOpen', ui.allLocked ? '解锁所有绘图' : '锁定所有绘图', {
      active: ui.allLocked,
      onClick: () => {
        ui.allLocked = !ui.allLocked;
        CS.setAllOverlaysLock(ui.allLocked);
        renderLeftSidebar();
        syncSelectedStyleBar();
      },
    }));

    // 8. Hide/Show All Drawings (with caret flyout for more hide options)
    sidebarEl.append(makeBtn(ui.allHidden ? 'eyeOff' : 'eye', ui.allHidden ? '显示所有绘图' : '隐藏所有绘图', {
      active: ui.allHidden,
      hasCarets: true,
      flyoutId: 'hideOptions',
      onClick: () => {
        ui.allHidden = !ui.allHidden;
        CS.setAllOverlaysVisible(!ui.allHidden);
        renderLeftSidebar();
      },
      onCaret: (btn) => openFlyout('hideOptions', btn),
    }));

    // 9. Delete / Trash
    sidebarEl.append(makeBtn('trash', '删除画线', {
      hasCarets: true,
      flyoutId: 'trash',
      onClick: () => {
        const selId = CS.getSelectedOverlayId();
        if (selId) CS.removeOverlayById(selId);
        else CS.clearAllDrawings();
      },
      onCaret: (btn) => openFlyout('trash', btn),
    }));

    // Bottom spacer + Object Tree + Floating Favorites toggle
    const footSpacer = document.createElement('div');
    footSpacer.className = 'tv-lb-spacer';
    sidebarEl.append(footSpacer);

    // Object Tree entry (C1)
    sidebarEl.append(makeBtn('objectTree', '对象树', {
      onClick: () => { CS.emitEvent('toggleObjectTree', {}); },
    }));

    sidebarEl.append(makeBtn('star', ui.favShow ? '隐藏浮动收藏工具栏' : '显示浮动收藏工具栏', {
      active: ui.favShow,
      onClick: () => {
        if (!ui.favTools.length) {
          CS.setStatus?.('收藏绘图栏暂无工具，请在左侧绘图菜单中点亮星标添加');
          return;
        }
        ui.favShow = !ui.favShow;
        saveStored(FAV_SHOW_KEY, ui.favShow);
        renderLeftSidebar();
        renderFloatingFavBar();
      },
    }));

    // Scroll hint for short viewports (TradingView shows a chevron band at the bottom)
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'tv-lb-more';
    more.title = '更多工具';
    more.setAttribute('aria-label', '向下滚动查看更多工具');
    more.innerHTML = D.iconSvg('chevronDown', 18);
    more.onclick = () => sidebarEl.scrollBy({ top: Math.max(96, sidebarEl.clientHeight * 0.6), behavior: 'smooth' });
    sidebarEl.append(more);
    sidebarEl.scrollTop = prevScroll;
    syncFlyoutTriggers();
    syncSidebarScrollHint();
  }

  function syncSidebarScrollHint() {
    if (!sidebarEl) return;
    positionFlyout();
    const more = sidebarEl.querySelector('.tv-lb-more');
    if (!more) return;
    const overflow = sidebarEl.scrollHeight - sidebarEl.clientHeight;
    const atEnd = sidebarEl.scrollTop >= overflow - 2;
    more.classList.toggle('off', !(overflow > 2) || atEnd);
    more.tabIndex = more.classList.contains('off') ? -1 : 0;
  }

  /* ---------------- Floating Quick-Drawing Favorites Bar ---------------- */

  function clampFavPosition() {
    if (!favBarEl || favBarEl.hidden || !chartStageEl) return;
    const sw = chartStageEl.clientWidth || 800;
    const sh = chartStageEl.clientHeight || 500;
    favBarEl.style.left = '8px';
    const bw = favBarEl.offsetWidth || 320;
    const bh = favBarEl.offsetHeight || 36;
    const maxL = Math.max(8, sw - bw - 76);
    const maxT = Math.max(6, sh - bh - 44);
    const defLeft = Math.max(14, Math.min(maxL, sw - bw - 90));
    const header = document.getElementById('chartHeaderOverlay');
    const defTop = Math.max(86, header ? header.offsetTop + header.offsetHeight + 10 : 86);
    const left = Math.max(8, Math.min(maxL, ui.favPos?.left ?? defLeft));
    const top = Math.max(6, Math.min(maxT, ui.favPos?.top ?? defTop));
    favBarEl.style.left = `${left}px`;
    favBarEl.style.top = `${top}px`;
  }

  function setFavCollapsed(collapsed) {
    ui.favCollapsed = collapsed;
    saveStored(FAV_COLLAPSED_KEY, ui.favCollapsed);
    renderFloatingFavBar();
    document.getElementById('favDrawerToggle')?.focus({ preventScroll: true });
  }

  function closeFavContextMenu() {
    if (!favCtxMenuEl) return;
    favCtxEvents.abort();
    favCtxMenuEl.remove();
    favCtxMenuEl = null;
    if (favCtxTrigger?.isConnected) favCtxTrigger.focus({ preventScroll: true });
    favCtxTrigger = null;
  }

  function openFavContextMenu(toolKey, x, y, triggerBtn) {
    closeFavContextMenu();
    _closeSbPop();
    closeFlyout();
    const meta = D.TOOLS_META[toolKey];
    const menu = favCtxMenuEl = document.createElement('div');
    favCtxTrigger = triggerBtn;
    favCtxEvents = new AbortController();
    const { signal } = favCtxEvents;
    menu.className = 'tv-fav-ctx-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '收藏绘图键操作');
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'tv-fav-ctx-item danger';
    item.setAttribute('role', 'menuitem');
    item.innerHTML = D.iconSvg('trash', 16);
    item.append(`从收藏栏移除「${meta.label}」`);
    item.onclick = () => {
      closeFavContextMenu();
      if (ui.activeTool === toolKey) cancelTool();
      toggleFavorite(toolKey);
      CS.setStatus?.(`已从收藏栏移除「${meta.label}」，可在左侧绘图菜单点亮星标重新添加`);
    };
    menu.append(item);
    document.body.append(menu);
    menu.style.left = `${Math.max(8, Math.min(x, document.documentElement.clientWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, document.documentElement.clientHeight - menu.offsetHeight - 8))}px`;
    item.focus({ preventScroll: true });
    window.addEventListener('keydown', ev => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      closeFavContextMenu();
    }, { capture: true, signal });
    document.addEventListener('pointerdown', ev => {
      if (!menu.contains(ev.target)) closeFavContextMenu();
    }, { capture: true, signal });
    window.addEventListener('scroll', closeFavContextMenu, { capture: true, signal });
    window.addEventListener('resize', closeFavContextMenu, { signal });
  }

  function renderFloatingFavBar() {
    if (!favBarEl) return;
    closeFavContextMenu();
    favBarEl.hidden = !ui.favShow || ui.favTools.length === 0;
    favBarEl.classList.toggle('collapsed', ui.favCollapsed);
    if (favBarEl.hidden) return;
    favBarEl.replaceChildren();

    const grip = document.createElement('div');
    grip.className = 'tv-fav-grip';
    grip.title = '拖动收藏栏';
    grip.innerHTML = D.iconSvg('grip', 18);
    grip.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const startX = ev.clientX;
      const startY = ev.clientY;
      const origLeft = parseFloat(favBarEl.style.left) || 180;
      const origTop = parseFloat(favBarEl.style.top) || 30;
      const onMove = (me) => {
        ui.favPos = {
          left: origLeft + (me.clientX - startX),
          top: origTop + (me.clientY - startY),
        };
        clampFavPosition();
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        saveStored(FAV_POS_KEY, ui.favPos);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
    favBarEl.append(grip);

    const divider = () => {
      const el = document.createElement('span');
      el.className = 'tv-fav-div';
      el.setAttribute('aria-hidden', 'true');
      return el;
    };
    favBarEl.append(divider());

    if (ui.favCollapsed) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'tv-fav-collapsed-pill';
      pill.title = `展开收藏工具栏（${ui.favTools.length} 个收藏工具）`;
      pill.setAttribute('aria-label', pill.title);
      pill.setAttribute('aria-expanded', 'false');
      pill.onclick = () => setFavCollapsed(false);
      pill.innerHTML = D.iconSvg('star', 16);
      const count = document.createElement('span');
      count.textContent = String(ui.favTools.length);
      pill.append(count);
      favBarEl.append(pill);
    } else {
      const tools = document.createElement('div');
      tools.className = 'tv-fav-tools';
      for (const toolKey of ui.favTools) {
        const meta = D.TOOLS_META[toolKey];
        if (!meta) continue;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tv-fav-btn' + (ui.activeTool === toolKey ? ' on' : '');
        btn.title = `${meta.label}（右键可从收藏栏移除）`;
        btn.setAttribute('aria-label', meta.label);
        btn.dataset.tool = toolKey;
        btn.innerHTML = D.iconSvg(toolKey, 23);
        btn.onclick = () => armTool(toolKey);
        btn.addEventListener('contextmenu', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          openFavContextMenu(toolKey, ev.clientX, ev.clientY, btn);
        });
        tools.append(btn);
      }
      favBarEl.append(tools);
    }

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.id = 'favDrawerToggle';
    toggle.className = 'tv-fav-btn tv-fav-toggle';
    toggle.title = ui.favCollapsed ? '展开收藏工具栏' : '收起收藏工具栏';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(!ui.favCollapsed));
    toggle.innerHTML = window.ChartSiteIcons.svg(ui.favCollapsed ? 'chevronRight' : 'chevronLeft', 20);
    toggle.onclick = () => setFavCollapsed(!ui.favCollapsed);
    favBarEl.append(divider(), toggle);

    clampFavPosition();
    requestAnimationFrame(clampFavPosition);
  }

  /* ---------------- Selected-Overlay Style Toolbar & Text Editor ---------------- */

  /* Editable text-bearing overlays: field specs for the edit dialog. */
  const EDIT_SPECS = {
    tvText: { title: '编辑文字', fields: [{ name: 'text', label: '内容', maxlength: 80 }] },
    tvCallout: { title: '编辑标注文字', fields: [{ name: 'text', label: '内容（价格标签留空则显示价格）', maxlength: 80 }] },
    tvNote: { title: '编辑笔记', fields: [{ name: 'text', label: '笔记内容', type: 'textarea', maxlength: 600 }] },
    tvPriceNote: { title: '编辑价格笔记', fields: [{ name: 'text', label: '注释（价格自动显示）', type: 'textarea', maxlength: 300 }] },
    tvPin: { title: '编辑置顶标记', fields: [{ name: 'text', label: '短标（可留空）', maxlength: 24 }] },
    tvTable: { title: '编辑表格', fields: [{ name: 'text', label: '每行一条，列之间用 | 分隔（最多 10 行 × 5 列）', type: 'textarea', maxlength: 800, placeholder: '指标|数值\nRSI|55.2' }] },
    tvComment: { title: '编辑评论', fields: [{ name: 'text', label: '评论内容', type: 'textarea', maxlength: 600 }] },
    tvPriceLabel: { title: '编辑价格标签', fields: [{ name: 'text', label: '附加备注（价格自动显示）', maxlength: 30 }] },
    tvSignpost: { title: '编辑指示牌', fields: [{ name: 'text', label: '牌面文字', type: 'textarea', maxlength: 120 }] },
    tvPostCard: { title: '编辑帖子', fields: [{ name: 'title', label: '标题', maxlength: 40 }, { name: 'text', label: '正文', type: 'textarea', maxlength: 800 }] },
    tvIdeaCard: {
      title: '编辑观点',
      fields: [
        { name: 'direction', label: '方向', type: 'select', options: [['long', '看多'], ['short', '看空'], ['neutral', '中性']] },
        { name: 'text', label: '观点摘要', type: 'textarea', maxlength: 600 },
      ],
    },
    tvImageStamp: {
      title: '插入图片',
      fields: [
        { name: 'imageSrc', label: '图片 URL（http/https）或选择本地图片', maxlength: 2048, placeholder: 'https://…' },
        { name: 'imageFile', label: '本地图片（自动压缩）', type: 'file' },
        { name: 'imageTitle', label: '标题', maxlength: 20 },
      ],
    },
    tvArrowUp: { title: '编辑箭头文字', fields: [{ name: 'text', label: '文字（可留空）', maxlength: 30 }] },
    tvArrowDown: { title: '编辑箭头文字', fields: [{ name: 'text', label: '文字（可留空）', maxlength: 30 }] },
  };
  const isEditable = (name) => Boolean(EDIT_SPECS[name]);

  /** Downscale an image file to a JPEG data URL small enough for /api/drawings. */
  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type)) { reject(new Error('请选择图片文件')); return; }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('无法解码图片'));
        img.onload = () => {
          let maxSide = 320;
          let quality = 0.82;
          for (let attempt = 0; attempt < 5; attempt++) {
            const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
            const w = Math.max(1, Math.round(img.naturalWidth * s));
            const h = Math.max(1, Math.round(img.naturalHeight * s));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            const url = canvas.toDataURL('image/jpeg', quality);
            if (url.length <= 120000 || attempt === 4) { resolve(url); return; }
            maxSide = Math.round(maxSide * 0.75);
            quality = Math.max(0.5, quality - 0.1);
          }
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  function openTextEditDialog(overlayId) {
    const chart = CS.getChart();
    const ov = chart?.getOverlayById(overlayId);
    if (!ov) return;
    const spec = EDIT_SPECS[ov.name] || EDIT_SPECS.tvText;
    const ext = ov.extendData || {};
    const dialog = document.createElement('dialog');
    dialog.className = 'wl-dialog tv-text-dialog';
    const form = document.createElement('form');
    const h = document.createElement('h3');
    h.textContent = spec.title;
    form.append(h);
    const inputs = {};
    let pendingImage = null;
    const err = document.createElement('div');
    err.className = 'tv-text-dialog-err';
    err.hidden = true;
    for (const f of spec.fields) {
      const label = document.createElement('label');
      label.append(document.createTextNode(f.label));
      let el;
      if (f.type === 'textarea') {
        el = document.createElement('textarea');
        el.rows = 4;
      } else if (f.type === 'select') {
        el = document.createElement('select');
        for (const [v, t] of f.options) el.append(new Option(t, v));
      } else {
        el = document.createElement('input');
        el.type = f.type === 'file' ? 'file' : 'text';
        if (f.type === 'file') el.accept = 'image/*';
        el.autocomplete = 'off';
      }
      el.name = f.name;
      if (f.maxlength) el.maxLength = f.maxlength;
      if (f.placeholder) el.placeholder = f.placeholder;
      if (f.type !== 'file') el.value = ext[f.name] != null ? String(ext[f.name]) : (f.type === 'select' ? f.options[0][0] : '');
      if (f.name === 'imageSrc' && typeof ext.imageSrc === 'string' && ext.imageSrc.startsWith('data:')) {
        el.value = '';
        el.placeholder = '已使用本地图片（重新输入 URL 可替换）';
      }
      if (f.type === 'file') {
        el.onchange = async () => {
          err.hidden = true;
          try {
            pendingImage = await compressImageFile(el.files?.[0]);
          } catch (e) {
            pendingImage = null;
            err.textContent = e.message;
            err.hidden = false;
          }
        };
      }
      label.append(el);
      form.append(label);
      inputs[f.name] = el;
    }
    form.append(err);
    const actions = document.createElement('div');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = '取消';
    cancel.dataset.cancel = '';
    const save = document.createElement('button');
    save.type = 'submit';
    save.textContent = '保存';
    actions.append(cancel, save);
    form.append(actions);
    dialog.append(form);
    document.body.appendChild(dialog);
    cancel.onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const patch = {};
      for (const f of spec.fields) {
        if (f.type === 'file') continue;
        patch[f.name] = inputs[f.name].value.trim();
      }
      if (ov.name === 'tvImageStamp') {
        const url = patch.imageSrc;
        if (pendingImage) patch.imageSrc = pendingImage;
        else if (url) {
          if (!/^https?:\/\/\S+$/i.test(url)) {
            err.textContent = '请输入以 http:// 或 https:// 开头的图片地址';
            err.hidden = false;
            return;
          }
        } else if (typeof ext.imageSrc === 'string' && ext.imageSrc) {
          patch.imageSrc = ext.imageSrc;
        }
      }
      const latest = CS.getChart()?.getOverlayById(overlayId);
      if (latest) CS.updateOverlay(overlayId, buildStylePatch(latest, patch));
      dialog.close();
    };
    dialog.showModal();
    const first = inputs[spec.fields[0].name];
    if (first && first.type !== 'file') first.focus();
    if (first?.select) first.select();
  }

  /* ---------------- style bar helpers ---------------- */

  function _sbDiv() { const d = document.createElement('div'); d.className = 'tv-sb-div'; return d; }

  function _closeSbPop() {
    if (_sbPop) { _sbPop.remove(); _sbPop = null; }
    styleBarEl?.querySelector('.tv-sb-markers-btn')?.setAttribute('aria-expanded', 'false');
  }

  function _positionPop(pop, anchor, above) {
    pop.style.visibility = 'hidden';
    document.body.append(pop);
    const r = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    let left = r.left;
    if (left + pw > window.innerWidth - 8) left = window.innerWidth - pw - 8;
    let top = above ? r.top - ph - 4 : r.bottom + 4;
    if (above && top < 4) top = r.bottom + 4;
    if (!above && top + ph > window.innerHeight - 8) top = r.top - ph - 4;
    pop.style.left = `${Math.max(4, left)}px`;
    pop.style.top  = `${Math.max(4, top)}px`;
    pop.style.visibility = '';
  }

  function _outsideClose(el, getAnchor) {
    setTimeout(() => {
      document.addEventListener('pointerdown', function h(e) {
        if (!el.contains(e.target) && !getAnchor?.()?.contains(e.target)) { if (_sbPop === el) _closeSbPop(); else el.remove(); document.removeEventListener('pointerdown', h); }
      });
    }, 0);
  }

  function _openColorPop(anchor, currentColor, onConfirm) {
    _closeSbPop();
    const pop = document.createElement('div'); pop.className = 'tv-sb-popover'; _sbPop = pop;
    const pal = document.createElement('div'); pal.className = 'tv-sb-pop-row';
    for (const c of PALETTE) {
      const sw = document.createElement('button'); sw.type = 'button';
      sw.className = 'tv-sb-pop-swatch' + (D.normalizeHex(currentColor) === c ? ' on' : '');
      sw.style.backgroundColor = c;
      sw.onclick = () => { onConfirm(c); _closeSbPop(); };
      pal.append(sw);
    }
    const pk = document.createElement('input'); pk.type = 'color'; pk.className = 'tv-sb-pop-custom';
    pk.value = D.normalizeHex(currentColor, '#2962ff');
    pk.oninput = () => onConfirm(D.normalizeHex(pk.value));
    pk.onchange = () => _closeSbPop();
    pal.append(pk); pop.append(pal);
    _positionPop(pop, anchor, true); _outsideClose(pop);
  }

  function _openFillPop(anchor, curColor, curAlpha, onColor, onAlpha) {
    _closeSbPop();
    const pop = document.createElement('div'); pop.className = 'tv-sb-popover'; _sbPop = pop;
    const pal = document.createElement('div'); pal.className = 'tv-sb-pop-row';
    for (const c of PALETTE) {
      const sw = document.createElement('button'); sw.type = 'button';
      sw.className = 'tv-sb-pop-swatch' + (D.normalizeHex(curColor) === c ? ' on' : '');
      sw.style.backgroundColor = c;
      sw.onclick = () => { onColor(c); _closeSbPop(); };
      pal.append(sw);
    }
    const pk = document.createElement('input'); pk.type = 'color'; pk.className = 'tv-sb-pop-custom';
    pk.value = D.normalizeHex(curColor, '#2962ff');
    pk.oninput = () => onColor(D.normalizeHex(pk.value));
    pk.onchange = () => _closeSbPop();
    pal.append(pk); pop.append(pal);
    // Alpha slider
    const aRow = document.createElement('div'); aRow.className = 'tv-sb-pop-alpha';
    const aChk = document.createElement('div'); aChk.className = 'tv-sb-pop-alpha-chk';
    const aFill = document.createElement('div'); aFill.className = 'tv-sb-pop-alpha-fill'; aFill.style.opacity = curAlpha ?? 0.1;
    const aRng = document.createElement('input'); aRng.type = 'range'; aRng.className = 'tv-sb-pop-alpha-rng';
    aRng.min = '0'; aRng.max = '1'; aRng.step = '0.01'; aRng.value = curAlpha ?? 0.1;
    aRng.oninput = () => { aFill.style.opacity = aRng.value; onAlpha(Number(aRng.value)); };
    aChk.append(aFill, aRng); aRow.append(aChk); pop.append(aRow);
    _positionPop(pop, anchor, true); _outsideClose(pop);
  }

  function updateStyleDefault(cur, patch) {
    const spec = buildStylePatch(cur, patch);
    if (CS.updateOverlay(cur.id, spec)) window.ChartSiteDrawingSettings?.saveToolDefault(cur.name, spec.extendData);
  }

  function _openWidthPop(anchor, selId, st) {
    _closeSbPop();
    const pop = document.createElement('div'); pop.className = 'tv-sb-popover tv-sb-line-pop'; _sbPop = pop;
    const wRow = document.createElement('div'); wRow.className = 'tv-sb-pop-row';
    for (const w of [1, 2, 3, 4]) {
      const btn = document.createElement('button'); btn.type = 'button';
      btn.className = 'tv-sb-pop-w-btn' + (Math.round(Number(st.lineWidth || 1)) === w ? ' on' : '');
      btn.title = `${w}px`;
      btn.innerHTML = `<svg width="26" height="12" viewBox="0 0 26 12" fill="none"><line x1="2" y1="6" x2="24" y2="6" stroke="currentColor" stroke-width="${w}"/></svg>`;
      btn.onclick = () => {
        for (const b of wRow.children) b.classList.remove('on'); btn.classList.add('on');
        const cur = CS.getChart()?.getOverlayById(selId);
        if (cur) updateStyleDefault(cur, { lineWidth: w });
        syncSelectedStyleBar();
      };
      wRow.append(btn);
    }
    pop.append(wRow);
    _positionPop(pop, anchor, true); _outsideClose(pop);
  }

  function _openLineStylePop(anchor, selId, st) {
    _closeSbPop();
    const pop = document.createElement('div'); pop.className = 'tv-sb-popover tv-sb-line-pop'; _sbPop = pop;
    const lsRow = document.createElement('div'); lsRow.className = 'tv-sb-pop-row';
    for (const [lsKey, lsLabel, da] of [['solid','实线',''],['dashed','虚线','4 3'],['dotted','点线','1.5 2.5']]) {
      const btn = document.createElement('button'); btn.type = 'button';
      btn.className = 'tv-sb-pop-ls-btn' + (st.lineStyle === lsKey ? ' on' : '');
      btn.title = lsLabel;
      btn.innerHTML = `<svg width="30" height="12" viewBox="0 0 30 12" fill="none"><line x1="2" y1="6" x2="28" y2="6" stroke="currentColor" stroke-width="1.5"${da?` stroke-dasharray="${da}"`:''}/></svg>`;
      btn.onclick = () => {
        for (const b of lsRow.children) b.classList.remove('on'); btn.classList.add('on');
        const cur = CS.getChart()?.getOverlayById(selId);
        if (cur) updateStyleDefault(cur, { lineStyle: lsKey });
        syncSelectedStyleBar();
      };
      lsRow.append(btn);
    }
    pop.append(lsRow);
    _positionPop(pop, anchor, true); _outsideClose(pop);
  }

  function _openPathMarkersPop(anchor, selId, ov) {
    const wasOpen = _sbPop?.classList.contains('tv-sb-markers-pop') && _sbPop.dataset.overlayId === selId;
    _closeSbPop();
    if (wasOpen) return;
    const pop = document.createElement('div');
    pop.className = 'tv-sb-popover tv-sb-markers-pop';
    pop.dataset.overlayId = selId;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '端点与节点符号');
    _sbPop = pop;
    anchor.setAttribute('aria-expanded', 'true');
    const st = ov.extendData || {};
    const title = document.createElement('strong');
    title.textContent = '端点与节点符号';
    pop.append(title);

    function update(patch) {
      const cur = CS.getChart()?.getOverlayById(selId);
      if (!cur) { _closeSbPop(); return; }
      const spec = buildStylePatch(cur, patch);
      if (CS.updateOverlay(selId, spec)) {
        window.ChartSiteDrawingSettings?.saveToolDefault(cur.name, spec.extendData);
      }
    }
    function row(text, control) {
      const label = document.createElement('label');
      label.className = 'tv-sb-marker-row';
      const caption = document.createElement('span'); caption.textContent = text;
      label.append(caption, control); pop.append(label);
      return label;
    }
    function markerSelect(text, key, fallback) {
      const select = document.createElement('select');
      for (const { id, label } of D.PATH_MARKERS) {
        const option = document.createElement('option');
        option.value = id; option.textContent = label; select.append(option);
      }
      select.value = st[key] || fallback;
      select.onchange = () => update({ [key]: select.value });
      row(text, select);
    }
    markerSelect('终点符号', 'endMarker', ov.name === 'tvPath' ? 'arrow' : 'none');
    markerSelect('起点符号', 'startMarker', 'none');
    const size = document.createElement('input');
    size.type = 'range'; size.min = '6'; size.max = '18'; size.step = '1';
    size.value = Math.max(6, Math.min(18, Number(st.markerSize) || 10));
    const sizeRow = row('符号大小', size);
    const sizeValue = document.createElement('output'); sizeValue.textContent = size.value;
    sizeRow.append(sizeValue);
    size.oninput = () => { sizeValue.textContent = size.value; update({ markerSize: Number(size.value) }); };
    const nodes = document.createElement('input'); nodes.type = 'checkbox'; nodes.checked = Boolean(st.nodeMarker);
    row('显示折点圆点', nodes);
    nodes.onchange = () => update({ nodeMarker: nodes.checked });
    pop.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault(); ev.stopPropagation();
      _closeSbPop();
      styleBarEl?.querySelector('.tv-sb-markers-btn')?.focus();
    });
    pop.addEventListener('focusout', (ev) => {
      if (ev.relatedTarget && !pop.contains(ev.relatedTarget) && !ev.relatedTarget.closest?.('.tv-sb-markers-btn')) _closeSbPop();
    });
    _positionPop(pop, anchor, true); _outsideClose(pop, () => styleBarEl?.querySelector('.tv-sb-markers-btn'));
    pop.querySelector('select').focus();
  }

  function _openMoreMenu(anchor, selId, ov) {
    _closeSbPop();
    const menu = document.createElement('div'); menu.className = 'tv-sb-menu'; _sbPop = menu;
    function mItem(label, fn) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'tv-sb-menu-item';
      b.textContent = label; b.onclick = () => { _closeSbPop(); fn(); }; menu.append(b);
    }
    mItem('克隆', () => CS.cloneOverlay?.(selId));
    mItem('置于顶层', () => CS.bringToFront?.(selId));
    mItem('置于底层', () => CS.sendToBack?.(selId));
    mItem('隐藏', () => CS.updateOverlay(selId, { visible: false }));
    const sep = document.createElement('div'); sep.className = 'tv-sb-menu-sep'; menu.append(sep);
    mItem('重置默认样式', () => {
      const def = window.ChartSiteDrawingSettings?.getToolDefault(ov.name);
      if (!def) return;
      const cur = CS.getChart()?.getOverlayById(selId);
      if (cur) CS.updateOverlay(selId, buildStylePatch(cur, def));
    });
    _positionPop(menu, anchor, true); _outsideClose(menu);
  }

  function _openSbTplMenu(anchor, selId, ov) {
    _closeSbPop();
    const menu = document.createElement('div'); menu.className = 'tv-sb-menu'; _sbPop = menu;
    const chart = CS.getChart(); const cur = chart?.getOverlayById(selId); const E = cur?.extendData || {};
    const DSM = window.ChartSiteDrawingSettings;
    if (DSM) {
      const tpls = DSM.listTemplates(ov.name);
      for (const { name, data } of tpls) {
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'tv-sb-menu-item';
        btn.textContent = name; btn.onclick = () => { _closeSbPop(); DSM.applyTemplate(selId, data); };
        menu.append(btn);
      }
      if (tpls.length) { const sep = document.createElement('div'); sep.className = 'tv-sb-menu-sep'; menu.append(sep); }
    }
    const saveBtn = document.createElement('button'); saveBtn.type = 'button'; saveBtn.className = 'tv-sb-menu-item';
    saveBtn.textContent = '保存当前样式为模板…';
    saveBtn.onclick = () => {
      _closeSbPop();
      const name = (prompt('模板名称：') || '').trim();
      if (name && DSM) DSM.saveTemplate(ov.name, name, E);
    };
    menu.append(saveBtn);
    _positionPop(menu, anchor, true); _outsideClose(menu);
  }

  function _setupSbDrag(barEl, handleEl) {
    if (_sbPos && chartStageEl) {
      const sr = chartStageEl.getBoundingClientRect();
      const bw = barEl.offsetWidth || 400, bh = barEl.offsetHeight || 40;
      const x = Math.max(0, Math.min(_sbPos.x, sr.width - bw));
      const y = Math.max(0, Math.min(_sbPos.y, sr.height - bh));
      barEl.style.left = `${x}px`; barEl.style.top = `${y}px`; barEl.style.transform = 'none';
    }
    handleEl.style.cursor = 'grab';
    handleEl.onpointerdown = (e) => {
      e.preventDefault(); handleEl.style.cursor = 'grabbing';
      const r = barEl.getBoundingClientRect(), sr = chartStageEl.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY, sl = r.left - sr.left, st = r.top - sr.top;
      barEl.style.transform = 'none';
      function onMove(ev) {
        const sr2 = chartStageEl.getBoundingClientRect();
        const nx = Math.max(0, Math.min(sl + ev.clientX - sx, sr2.width - barEl.offsetWidth));
        const ny = Math.max(0, Math.min(st + ev.clientY - sy, sr2.height - barEl.offsetHeight));
        barEl.style.left = `${nx}px`; barEl.style.top = `${ny}px`; _sbPos = { x: nx, y: ny };
      }
      function onUp() { handleEl.style.cursor = 'grab'; document.removeEventListener('pointermove', onMove); document.removeEventListener('pointerup', onUp); }
      document.addEventListener('pointermove', onMove); document.addEventListener('pointerup', onUp);
    };
  }

  /* ---------------- syncSelectedStyleBar (C3b redesign) ---------------- */

  function syncSelectedStyleBar() {
    if (!styleBarEl) return;
    const selId = CS.getSelectedOverlayId();
    const ov = selId ? CS.getChart()?.getOverlayById(selId) : null;
    if (!ov) { styleBarEl.hidden = true; _closeSbPop(); return; }
    if (_sbPop?.classList.contains('tv-sb-markers-pop') && _sbPop.dataset.overlayId !== selId) _closeSbPop();

    const st = buildStylePatch(ov, {}).extendData;
    const name = ov.name;

    // Per-tool capability flags
    const FIB_N     = new Set(['tvFibRetracement','tvFibExtension','tvFibChannel']);
    const CHANNEL_N = new Set(['parallelStraightLine','tvFlatChannel','tvDisjointChannel','tvRegressionTrend','tvPitchfork','tvSchiffPitchfork']);
    const SHAPE_N   = new Set(['tvRect','tvCircle','tvEllipse','tvTriangle','tvArc','tvArrow','tvCallout','tvPath','tvPolyline','tvWave']);
    const TEXT_N    = new Set(['tvText','tvNote','tvBalloon','tvGhostFeed','tvCallout']);
    const LINE_N    = new Set(['segment','rayLine','straightLine','horizontalStraightLine','horizontalRayLine','horizontalSegment','verticalStraightLine','priceLine']);
    const hasFill   = SHAPE_N.has(name) || CHANNEL_N.has(name) || FIB_N.has(name) || name === 'tvLongPosition' || name === 'tvShortPosition';
    const hasText   = TEXT_N.has(name) || SHAPE_N.has(name) || LINE_N.has(name);

    styleBarEl.hidden = false;
    styleBarEl.replaceChildren();

    // ⋮⋮ Drag handle
    const dragHandle = document.createElement('div');
    dragHandle.className = 'tv-sb-drag';
    dragHandle.innerHTML = D.iconSvg('grip', 20);
    dragHandle.title = '拖动';
    styleBarEl.append(dragHandle);

    // ▤ Template
    const tplBtn = document.createElement('button'); tplBtn.type = 'button';
    tplBtn.className = 'tv-sb-icon tv-sb-tpl'; tplBtn.title = '模板';
    tplBtn.setAttribute('aria-label', '模板');
    tplBtn.innerHTML = D.iconSvg('template', 20) + '<svg class="tv-sb-caret" width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2.5 4.5 3.5 3.5 3.5-3.5"/></svg>';
    tplBtn.onclick = () => _openSbTplMenu(tplBtn, selId, ov);
    styleBarEl.append(tplBtn, _sbDiv());

    // 🖊 Line color
    const lineColorBtn = document.createElement('button'); lineColorBtn.type = 'button';
    lineColorBtn.className = 'tv-sb-color-btn'; lineColorBtn.title = '线条颜色';
    lineColorBtn.setAttribute('aria-label', '线条颜色');
    lineColorBtn.innerHTML = `<span class="tv-sb-btn-icon" aria-hidden="true">${D.iconSvg('edit', 20)}</span><span class="tv-sb-btn-strip" aria-hidden="true" style="background:${D.normalizeHex(st.color, '#2962ff')}"></span>`;
    lineColorBtn.onclick = () => _openColorPop(lineColorBtn, st.color || '#2962ff', (c) => {
      const cur = CS.getChart()?.getOverlayById(selId);
      if (cur) updateStyleDefault(cur, FIB_N.has(name) ? { color: c, singleColor: c, useSingleColor: true } : { color: c });
      syncSelectedStyleBar();
    });
    styleBarEl.append(lineColorBtn);

    // 🪣 Fill color (conditional)
    if (hasFill) {
      const fColor = D.normalizeHex(st.fillColor || st.bgColor || st.color, '#2962ff');
      const alpha = Number(st.fillAlpha);
      const fAlpha = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha > 0 && alpha < 1 ? alpha : alpha / 100)) : D.DEFAULT_STYLE.fillAlpha / 100;
      const fillBtn = document.createElement('button'); fillBtn.type = 'button';
      fillBtn.className = 'tv-sb-color-btn'; fillBtn.title = '填充颜色';
      fillBtn.setAttribute('aria-label', '填充颜色');
      fillBtn.innerHTML = `<span class="tv-sb-btn-icon" aria-hidden="true">${_bucketSvg()}</span><span class="tv-sb-btn-strip tv-sb-btn-checker" aria-hidden="true" style="--fc:${fColor};--fa:${fAlpha}"></span>`;
      fillBtn.onclick = () => _openFillPop(fillBtn, fColor, fAlpha,
        (c) => { const cur = CS.getChart()?.getOverlayById(selId); if (cur) updateStyleDefault(cur, { fillColor: c, bgColor: c }); syncSelectedStyleBar(); },
        (a) => { const cur = CS.getChart()?.getOverlayById(selId); if (cur) updateStyleDefault(cur, { fillAlpha: Math.round(a * 100), bgAlpha: a }); syncSelectedStyleBar(); }
      );
      styleBarEl.append(fillBtn);
    }

    // T Text color (conditional)
    if (hasText) {
      const tColorBtn = document.createElement('button'); tColorBtn.type = 'button';
      tColorBtn.className = 'tv-sb-color-btn'; tColorBtn.title = '文字颜色';
      tColorBtn.setAttribute('aria-label', '文字颜色');
      tColorBtn.innerHTML = `<span class="tv-sb-btn-icon tv-sb-t-icon" aria-hidden="true">T</span><span class="tv-sb-btn-strip" aria-hidden="true" style="background:${D.normalizeHex(st.textColor || '#131722')}"></span>`;
      tColorBtn.onclick = () => _openColorPop(tColorBtn, st.textColor || '#131722', (c) => {
        const cur = CS.getChart()?.getOverlayById(selId);
        if (cur) updateStyleDefault(cur, { textColor: c });
        syncSelectedStyleBar();
      });
      styleBarEl.append(tColorBtn);
    }

    // Separate line width and line style controls.
    const lineW = Math.round(Number(st.lineWidth || 1.5));
    const widthBtn = document.createElement('button'); widthBtn.type = 'button';
    widthBtn.className = 'tv-sb-ls-btn'; widthBtn.title = '线宽';
    widthBtn.setAttribute('aria-label', '线宽');
    widthBtn.innerHTML = `<svg width="22" height="10" viewBox="0 0 22 10" fill="none" aria-hidden="true"><line x1="1" y1="5" x2="21" y2="5" stroke="currentColor" stroke-width="${lineW}"/></svg><span>${lineW}px</span>`;
    widthBtn.onclick = () => _openWidthPop(widthBtn, selId, st);
    const lsBtn = document.createElement('button'); lsBtn.type = 'button';
    lsBtn.className = 'tv-sb-icon'; lsBtn.title = '线型';
    lsBtn.setAttribute('aria-label', '线型');
    lsBtn.innerHTML = D.iconSvg(st.lineStyle === 'dashed' ? 'lineDashed' : st.lineStyle === 'dotted' ? 'lineDotted' : 'lineSolid', 20);
    lsBtn.onclick = () => _openLineStylePop(lsBtn, selId, st);
    styleBarEl.append(widthBtn, lsBtn, _sbDiv());

    if (MULTI_POINT_TOOLS.has(name)) {
      const markersBtn = document.createElement('button'); markersBtn.type = 'button';
      markersBtn.className = 'tv-sb-ls-btn tv-sb-markers-btn';
      markersBtn.textContent = '符号'; markersBtn.title = '端点与节点符号';
      markersBtn.setAttribute('aria-label', '端点与节点符号');
      markersBtn.setAttribute('aria-haspopup', 'dialog');
      markersBtn.setAttribute('aria-expanded', String(Boolean(_sbPop?.classList.contains('tv-sb-markers-pop'))));
      markersBtn.onclick = () => _openPathMarkersPop(markersBtn, selId, CS.getChart()?.getOverlayById(selId) || ov);
      styleBarEl.append(markersBtn, _sbDiv());
    }

    // ⚙ Settings
    const settingsBtn = document.createElement('button'); settingsBtn.type = 'button';
    settingsBtn.className = 'tv-sb-icon'; settingsBtn.title = '设置';
    settingsBtn.setAttribute('aria-label', '设置');
    settingsBtn.innerHTML = D.iconSvg('settings', 20);
    settingsBtn.onclick = () => window.ChartSiteDrawingSettings?.open(selId);
    styleBarEl.append(settingsBtn);

    // ⏰+ Alert
    const alertBtn = document.createElement('button'); alertBtn.type = 'button';
    alertBtn.className = 'tv-sb-icon'; alertBtn.title = '设置警报';
    alertBtn.setAttribute('aria-label', '设置警报');
    alertBtn.innerHTML = D.iconSvg('alert', 20);
    alertBtn.onclick = () => {
      const price = ov.points?.[0]?.value ?? ov.extendData?.price ?? null;
      if (price != null) CS.openAlertWithPrice?.(price);
    };
    styleBarEl.append(alertBtn, _sbDiv());

    // 🔒 Lock
    const lockBtn = document.createElement('button'); lockBtn.type = 'button';
    lockBtn.className = 'tv-sb-icon' + (ov.lock ? ' on' : '');
    lockBtn.title = ov.lock ? '解锁此绘图' : '锁定此绘图';
    lockBtn.setAttribute('aria-label', ov.lock ? '解锁此绘图' : '锁定此绘图');
    lockBtn.innerHTML = D.iconSvg(ov.lock ? 'lockClosed' : 'lockOpen', 20);
    lockBtn.onclick = () => { CS.updateOverlay(selId, { lock: !ov.lock }); syncSelectedStyleBar(); };

    // 🗑 Delete
    const delBtn = document.createElement('button'); delBtn.type = 'button';
    delBtn.className = 'tv-sb-icon danger'; delBtn.title = '删除绘图 (Delete)';
    delBtn.setAttribute('aria-label', '删除绘图');
    delBtn.innerHTML = D.iconSvg('trash', 20);
    delBtn.onclick = () => CS.removeOverlayById(selId);

    // ⋯ More
    const moreBtn = document.createElement('button'); moreBtn.type = 'button';
    moreBtn.className = 'tv-sb-icon'; moreBtn.title = '更多选项';
    moreBtn.setAttribute('aria-label', '更多选项');
    moreBtn.innerHTML = D.iconSvg('more', 20);
    moreBtn.onclick = () => _openMoreMenu(moreBtn, selId, ov);

    styleBarEl.append(lockBtn, delBtn, moreBtn);
    for (const decoration of styleBarEl.querySelectorAll('svg, .tv-sb-btn-icon, .tv-sb-btn-strip')) {
      decoration.setAttribute('aria-hidden', 'true');
    }

    // Apply drag
    _setupSbDrag(styleBarEl, dragHandle);
  }

  function _bucketSvg() {
    return '<svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3 1 7l4 4m0-8 7 7-4 4-7-7M15 15c0 1.1.9 2 2 2s2-.9 2-2c0-1.5-2-3.5-2-3.5S15 13.5 15 15z"/></svg>';
  }

  /* ---------------- init & event wiring ---------------- */

  function bind() {
    const ids = CS.getContainerIds();
    sidebarEl = document.getElementById(ids.leftDrawingBar);
    chartStageEl = document.getElementById('chartStage');
    if (!sidebarEl || !chartStageEl) return;

    flyoutEl = document.createElement('div');
    flyoutEl.id = 'drawingFlyout';
    flyoutEl.className = 'tv-flyout';
    flyoutEl.hidden = true;
    document.body.append(flyoutEl);

    favBarEl = document.createElement('div');
    favBarEl.id = 'floatingFavBar';
    favBarEl.className = 'tv-fav-bar';
    favBarEl.setAttribute('aria-label', '常用画线收藏栏');
    chartStageEl.append(favBarEl);

    styleBarEl = document.createElement('div');
    styleBarEl.id = 'overlayStyleBar';
    styleBarEl.className = 'tv-style-bar';
    styleBarEl.hidden = true;
    chartStageEl.append(styleBarEl);

    drawingHintEl = document.createElement('div');
    drawingHintEl.id = 'drawingHintPill';
    drawingHintEl.hidden = true;
    drawingHintEl.setAttribute('role', 'status');
    chartStageEl.append(drawingHintEl);

    renderLeftSidebar();
    renderFloatingFavBar();

    // Small read-only/automation surface for other modules and headless checks.
    CS.drawingToolbar = {
      armTool,
      cancelTool,
      setCursorTool,
      getState: () => ({ activeTool: ui.activeTool, cursorTool: ui.cursorTool, longPress: ui.longPress, inProgressId: ui.inProgressId, flyoutOpen: ui.flyoutOpen }),
    };

    const favPositionObserver = new ResizeObserver(clampFavPosition);
    favPositionObserver.observe(chartStageEl);
    const headerOverlay = document.getElementById('chartHeaderOverlay');
    if (headerOverlay) favPositionObserver.observe(headerOverlay);
    window.addEventListener('resize', clampFavPosition);
    window.addEventListener('resize', () => positionFlyout());
    CS.onEvent('drawingMtfSyncChanged', renderLeftSidebar);

    document.addEventListener('pointerdown', (ev) => {
      if (ui.flyoutOpen && !flyoutEl.contains(ev.target) && !ev.target?.closest?.('.tv-lb-caret') &&
          !(ev.button === 2 && ev.target?.closest?.('.tv-lb-btn[data-flyout-id]'))) {
        closeFlyout();
      }
      if (ui.rulerCompleted && ev.target?.closest?.('#chart')) {
        clearRuler();
      }
    }, true);

    document.addEventListener('keydown', (ev) => {
      if (ev.target?.closest?.('input,select,textarea,[contenteditable="true"]') || isDialogOpen()) return;
      if (ev.key === 'Escape') {
        if (ui.flyoutOpen) { closeFlyout(); return; }
        if (ui.rulerId) clearRuler();
        if (ui.activeTool || ui.zoomMode || ui.brushCaptureEl) {
          ev.preventDefault();
          cancelTool();
          return;
        }
        if (ui.cursorTool) {
          ev.preventDefault();
          setCursorTool(null);
          return;
        }
      }
      // Drawing hotkeys. Alt+Shift+R draws a rectangle, while Alt+R opens research.
      if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.repeat) {
        const code = ev.code || (ev.key && ev.key.length === 1 ? `Key${ev.key.toUpperCase()}` : '');
        const tool = ev.shiftKey ? SHIFT_HOTKEYS[code] : HOTKEYS[code];
        if (tool && D.TOOLS_META[tool]) {
          ev.preventDefault();
          ev.stopPropagation();
          armTool(tool);
          return;
        }
      }
      if (ev.key === 'Enter' && MULTI_POINT_TOOLS.has(ui.activeTool) && ui.inProgressId) {
        if (finishMultiPoint()) ev.preventDefault();
        return;
      }
      if (ev.key === 'Delete' || ev.key === 'Backspace') {
        const selId = CS.getSelectedOverlayId();
        if (selId) {
          ev.preventDefault();
          CS.removeOverlayById(selId);
        }
      }
    });

    const chartEl = document.getElementById('chart');
    let rightFinishGuardUntil = 0;
    // KLineChart handles button 2 on mousedown, before contextmenu. Intercept it first.
    chartEl?.addEventListener('mousedown', (ev) => {
      if (ev.button === 2 && MULTI_POINT_TOOLS.has(ui.activeTool) && ui.inProgressId) {
        ev.preventDefault();
        ev.stopPropagation();
        rightFinishGuardUntil = performance.now() + 450;
        if (!finishMultiPoint()) cancelTool();
      }
    }, true);
    chartEl?.addEventListener('contextmenu', (ev) => {
      if ((MULTI_POINT_TOOLS.has(ui.activeTool) && ui.inProgressId) || performance.now() < rightFinishGuardUntil) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    }, true);
    // Keep the library's native double-click completion, with a fallback for an active path.
    chartEl?.addEventListener('dblclick', () => {
      if (MULTI_POINT_TOOLS.has(ui.activeTool) && ui.inProgressId) finishMultiPoint();
      else if (!MULTI_POINT_TOOLS.has(ui.activeTool) && !isDialogOpen()) {
        const selId = CS.getSelectedOverlayId();
        if (selId) window.ChartSiteDrawingSettings?.open(selId);
      }
    });

    sidebarEl.addEventListener('scroll', syncSidebarScrollHint, { passive: true });
    new ResizeObserver(syncSidebarScrollHint).observe(sidebarEl);
    bindLongPressTooltip();

    CS.onEvent('overlayDrawEnd', ({ overlay }) => {
      ui.inProgressId = null;
      if (overlay?.name === 'tvText' && !overlay?.extendData?.text) {
        setTimeout(() => openTextEditDialog(overlay.id), 30);
      }
      if (overlay?.name === 'tvImageStamp' && !overlay?.extendData?.imageSrc) {
        setTimeout(() => openTextEditDialog(overlay.id), 30);
      }
      if (ui.continuous && ui.activeTool && !FREEHAND_TOOLS.has(ui.activeTool)) {
        const nextTool = ui.activeTool;
        setTimeout(() => {
          if (ui.continuous && ui.activeTool === nextTool) armTool(nextTool);
        }, 20);
      } else {
        ui.activeTool = null;
        renderLeftSidebar();
        renderFloatingFavBar();
      }
    });

    CS.onEvent('transientDrawEnd', ({ overlay }) => {
      if (overlay?.name === 'tvRuler') {
        ui.inProgressId = null;
        ui.rulerId = overlay.id;
        ui.rulerCompleted = true;
        ui.activeTool = null;
        renderLeftSidebar();
        renderFloatingFavBar();
      }
    });

    CS.onEvent('overlayDoubleClick', ({ overlay }) => {
      if (!overlay || MULTI_POINT_TOOLS.has(ui.activeTool)) return;
      if (isEditable(overlay.name)) { openTextEditDialog(overlay.id); return; }
      window.ChartSiteDrawingSettings?.open(overlay.id);
    });

    CS.onEvent('overlaySelected', ({ overlay } = {}) => {
      if (ui.cursorTool === 'eraser' && overlay?.id) {
        ui.eraseHandledAt = performance.now();
        const id = overlay.id;
        setTimeout(() => eraseOverlay(id), 0);
        return;
      }
      syncSelectedStyleBar();
    });
    CS.onEvent('overlayDeselected', () => { if (styleBarEl) styleBarEl.hidden = true; _closeSbPop(); });
    CS.onEvent('overlayChanged', syncSelectedStyleBar);
    CS.onEvent('overlayRemoved', syncSelectedStyleBar);
    CS.onEvent('chartInited', () => {
      ui.inProgressId = null;
      ui.rulerId = null;
      ui.rulerCompleted = false;
      const chart = CS.getChart();
      if (chart && ui.magnetMode !== 'normal') {
        chart.overrideOverlay({ groupId: 'tv_drawings', mode: ui.magnetMode });
      }
      syncSelectedStyleBar();
      renderLeftSidebar();
      renderFloatingFavBar();
    });
    CS.onEvent('symbolChanged', () => {
      cancelTool();
      clearRuler();
      ui.isZoomed = false;
      if (styleBarEl) styleBarEl.hidden = true;
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind, { once: true });
  } else {
    bind();
  }
})();
