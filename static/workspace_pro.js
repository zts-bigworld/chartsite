/* ChartSite P3 — workspace_pro.js
   Multi-pane layout · Command palette (Ctrl+K) · Zen mode (Alt+Z) ·
   MTF resonance strip · WebSocket realtime quotes · Overlay markers   */
(function () {
  'use strict';

  /* ── Helpers ──────────────────────────────────────────────────────── */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }
  function debounce(fn, ms) {
    var t;
    return function () {
      var args = arguments, ctx = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(ctx, args); }, ms);
    };
  }
  function svgI(name, size) {
    var CI = window.ChartSiteIcons;
    return CI ? CI.svg(name, size || 16) : '';
  }

  /* ═══════════════════════════════════════════════════════════════════
     1. SPLIT SCREEN
  ═══════════════════════════════════════════════════════════════════ */

  var SPLIT_KEY = 'chartsite.splitLayout.v1';
  var subCharts = []; /* { pane, chartEl, chart, symbol, interval, _bars, _unsub } */
  var isSyncingCrosshair = false;

  function readSplitState() {
    try {
      var v = JSON.parse(localStorage.getItem(SPLIT_KEY) || 'null');
      if (v && typeof v === 'object') return v;
    } catch (_) {}
    return { mode: '1', syncMode: 'symbol_mtf', panes: [], presets: [] };
  }

  var splitState = readSplitState();

  function saveSplitState() {
    try { localStorage.setItem(SPLIT_KEY, JSON.stringify(splitState)); } catch (_) {}
  }

  var PANE_COUNT = { '1': 0, '2h': 1, '2v': 1, '4': 3, '6': 5 };

  function applyGridCss(stage, mode) {
    stage.classList.remove('wsp-grid', 'wsp-2h', 'wsp-2v', 'wsp-4', 'wsp-6');
    if (mode !== '1') stage.classList.add('wsp-grid', 'wsp-' + mode);
  }

  function disposeSubCharts() {
    subCharts.forEach(function (sc) {
      if (sc._unsub) { try { sc._unsub(); } catch (_) {} }
      if (sc.chart) { try { klinecharts.dispose(sc.chartEl); } catch (_) {} }
      if (sc.pane && sc.pane.parentNode) sc.pane.parentNode.removeChild(sc.pane);
    });
    subCharts = [];
  }

  function createSubPane(stage, index) {
    var CS = window.ChartSite;
    var cfg = CS.getChartSettings ? CS.getChartSettings() : {};
    var st  = CS.getState ? CS.getState() : {};
    var paneData = splitState.panes[index + 1] || {};
    var sym = paneData.symbol || st.symbol || '';
    var iv  = paneData.interval || (['1h', '4h', '1d', '1w'][index] || '1d');

    var pane = document.createElement('div');
    pane.className = 'wsp-pane wsp-sub-pane';
    pane.id = 'wspSubPane' + index;

    /* compact header */
    var hdr = document.createElement('div');
    hdr.className = 'wsp-pane-header';

    var symBtn = document.createElement('button');
    symBtn.type = 'button';
    symBtn.className = 'wsp-sym-btn';
    symBtn.textContent = sym ? sym.split(':').pop() : '\u2014';
    symBtn.title = '\u70b9\u51fb\u5207\u6362\u54c1\u79cd';

    var ivSel = document.createElement('select');
    ivSel.className = 'wsp-iv-sel';
    ['15m', '1h', '4h', '1d', '1w'].forEach(function (opt) {
      var o = document.createElement('option');
      o.value = opt; o.textContent = opt;
      if (opt === iv) o.selected = true;
      ivSel.appendChild(o);
    });

    var setMainBtn = document.createElement('button');
    setMainBtn.type = 'button';
    setMainBtn.className = 'wsp-set-main-btn';
    setMainBtn.textContent = '\u8bbe\u4e3a\u4e3b\u56fe';

    hdr.appendChild(symBtn);
    hdr.appendChild(ivSel);
    hdr.appendChild(setMainBtn);
    pane.appendChild(hdr);

    /* chart element */
    var chartEl = document.createElement('div');
    chartEl.className = 'wsp-sub-chart';
    chartEl.id = 'wspSubChart' + index;
    pane.appendChild(chartEl);
    stage.appendChild(pane);

    /* init klinecharts */
    var subChart = klinecharts.init('wspSubChart' + index);
    var subStyles = {
      grid: { show: false, horizontal: { show: false }, vertical: { show: false } },
      candle: {
        type: 'candle_solid',
        bar: {
          upColor: cfg.upColor || '#66bb6a', downColor: cfg.downColor || '#f7525f',
          noChangeColor: '#787b86',
          upBorderColor: '#000', downBorderColor: '#000', noChangeBorderColor: '#000',
          upWickColor: '#000', downWickColor: '#000', noChangeWickColor: '#000',
        },
        priceMark: {
          high: { show: false }, low: { show: false },
          last: { show: true, upColor: '#087963', downColor: '#ba263c', noChangeColor: '#5d606b',
            line: { show: true, style: 'dashed', size: 1, dashedValue: [4, 4] },
            text: { show: true, color: '#fff', size: 12, weight: 700 } },
        },
        tooltip: { showRule: 'none' },
      },
      xAxis: { axisLine: { show: true, color: '#000' }, tickLine: { show: true, color: '#000' }, tickText: { color: '#000', size: 11 } },
      yAxis: { axisLine: { show: true, color: '#000' }, tickLine: { show: true, color: '#000' }, tickText: { color: '#000', size: 11 } },
      crosshair: {
        horizontal: { line: { color: '#1848cc', style: 'dashed', dashedValue: [4, 4] }, text: { color: '#fff', backgroundColor: '#131722', size: 11 } },
        vertical:   { line: { color: '#1848cc', style: 'dashed', dashedValue: [4, 4] }, text: { color: '#fff', backgroundColor: '#131722', size: 11 } },
      },
    };
    subChart.setStyles(subStyles);
    var resolvedTz = CS.getResolvedTimezone ? CS.getResolvedTimezone() : 'Asia/Shanghai';
    subChart.setTimezone(resolvedTz);
    try { subChart.setBarSpace(3); } catch (_) {}
    CS.priceAxis?.attachWheel?.(subChart);

    var sc = { pane: pane, chartEl: chartEl, chart: subChart, symbol: sym, interval: iv, _bars: [], _unsub: null };
    subCharts.push(sc);

    /* events */
    symBtn.onclick = function () {
      CS.openSymbolSearch({ title: '\u9009\u62e9\u526f\u56fe\u54c1\u79cd', mode: 'choose', onSelect: function (item) {
        sc.symbol = item.symbol;
        symBtn.textContent = item.symbol.split(':').pop();
        updateSplitPaneState(index, item.symbol, sc.interval);
        loadSubChartData(sc);
      }});
    };
    ivSel.onchange = function () {
      sc.interval = ivSel.value;
      updateSplitPaneState(index, sc.symbol, sc.interval);
      loadSubChartData(sc);
    };
    setMainBtn.onclick = function () {
      if (sc.symbol) CS.chooseSymbol && CS.chooseSymbol(sc.symbol);
    };

    /* crosshair sync */
    var crosshairCb = function (data) {
      if (isSyncingCrosshair || !data) return;
      var k = data.kLineData || data.data;
      if (!k || !k.timestamp) return;
      isSyncingCrosshair = true;
      try { syncCrosshairToOthers(subChart, k.timestamp); } finally { isSyncingCrosshair = false; }
    };
    subChart.subscribeAction('onCrosshairChange', crosshairCb);
    chartEl.addEventListener('mouseleave', function () {
      if (isSyncingCrosshair) return;
      isSyncingCrosshair = true;
      try { hideAllCrosshairs(); } finally { isSyncingCrosshair = false; }
    });
    sc._unsub = function () { subChart.unsubscribeAction('onCrosshairChange', crosshairCb); };

    loadSubChartData(sc);
    return sc;
  }

  function updateSplitPaneState(subIndex, symbol, interval) {
    while (splitState.panes.length <= subIndex + 1) splitState.panes.push({});
    splitState.panes[subIndex + 1] = { symbol: symbol, interval: interval };
    saveSplitState();
  }

  function syncSubChartDrawings(sc, overlaysOverride = null) {
    const CS = window.ChartSite;
    sc.chart.removeOverlay({ groupId: 'tv_drawings' });
    if (!CS.getDrawingMtfSync?.() || !sc._bars?.length) return;
    const overlays = overlaysOverride ?? (sc.symbol === CS.getCurrentSymbol()?.symbol ? CS.getOverlays() : []);
    const unit = /[My]$/.test(sc.interval) ? 'M' : sc.interval.replace(/^\d+/, '');
    for (const ov of overlays) {
      if (ov.visible === false || ov.extendData?.visibility?.[unit] === false) continue;
      try {
        const id = sc.chart.createOverlay({
          ...ov, id: 'wsp_' + ov.id, groupId: 'tv_drawings', lock: true,
          points: CS.mapOverlayPointsForBars(ov.points, sc._bars, ov.extendData?.sourceInterval),
        });
        const inst = id ? sc.chart.getOverlayById(id) : null;
        if (inst?.isDrawing?.()) {
          inst.forceComplete?.();
          sc.chart.getChartStore?.().getOverlayStore?.().progressInstanceComplete?.();
        }
      } catch (error) {
        console.warn('Split chart drawing restore failed', ov.name, error);
      }
    }
  }

  async function refreshSubChartDrawings(sc) {
    const CS = window.ChartSite;
    const { symbol, interval, _bars } = sc;
    const request = sc._drawingRequest = (sc._drawingRequest || 0) + 1;
    if (!CS.getDrawingMtfSync?.() || !_bars?.length || sc._barsSymbol !== symbol || sc._barsInterval !== interval) {
      syncSubChartDrawings(sc, []);
      return;
    }
    if (symbol === CS.getCurrentSymbol()?.symbol) {
      if (CS.getState().ready) syncSubChartDrawings(sc);
      return;
    }
    const query = new URLSearchParams({ symbol, interval, sync: '1' });
    try {
      const data = await CS.api('/api/drawings?' + query);
      if (subCharts.includes(sc) && request === sc._drawingRequest && sc._bars === _bars &&
          sc.symbol === symbol && sc.interval === interval) syncSubChartDrawings(sc, data.overlays || []);
    } catch (error) {
      console.warn('Split chart drawings could not be loaded', error);
    }
  }

  function loadSubChartData(sc) {
    const { symbol, interval } = sc;
    if (!symbol) return;
    const CS = window.ChartSite;
    const request = sc._dataRequest = (sc._dataRequest || 0) + 1;
    syncSubChartDrawings(sc, []);
    const query = new URLSearchParams({ symbol, interval, limit: '800' });
    CS.api('/api/klines?' + query)
      .then(function (data) {
        if (!subCharts.includes(sc) || request !== sc._dataRequest) return;
        sc._bars = data.bars || [];
        sc._barsSymbol = symbol;
        sc._barsInterval = interval;
        sc.chart.applyNewData(sc._bars);
        try { sc.chart.createIndicator({ name: 'EMA', calcParams: [8, 13, 144, 169] }, true, { id: 'candle_pane' }); } catch (_) {}
        try { sc.chart.createIndicator('DIF_CCI_SIGNAL', true, null); } catch (_) {}
        refreshSubChartDrawings(sc);
      })
      .catch(function () {});
  }

  function syncCrosshairToOthers(sourceChart, timestamp) {
    var CS = window.ChartSite;
    var allCharts = [];
    var mainChart = CS.getChart();
    if (mainChart) allCharts.push({ chart: mainChart, bars: (CS.getState ? CS.getState().bars : []) || [] });
    subCharts.forEach(function (sc) {
      if (sc.chart !== sourceChart) allCharts.push({ chart: sc.chart, bars: sc._bars });
    });
    allCharts.forEach(function (item) {
      var chart = item.chart, bars = item.bars;
      if (chart === sourceChart || !bars.length) return;
      try {
        var idx = bars.length - 1;
        for (var i = 0; i < bars.length; i++) {
          if (bars[i].timestamp >= timestamp) { idx = i; break; }
        }
        var pt = chart.convertToPixel({ dataIndex: idx }, { paneId: 'candle_pane' });
        if (pt && typeof pt.x === 'number') {
          chart.executeAction('OnCrosshairChange', { x: pt.x, y: 0 });
        }
      } catch (_) {}
    });
  }

  function hideAllCrosshairs() {
    var CS = window.ChartSite;
    var mc = CS.getChart();
    if (mc) { try { mc.executeAction('OnCrosshairChange', { x: -1, y: -1 }); } catch (_) {} }
    subCharts.forEach(function (sc) {
      try { sc.chart.executeAction('OnCrosshairChange', { x: -1, y: -1 }); } catch (_) {}
    });
  }

  var MAIN_STAGE_IDS = ['chart', 'chartWatermark', 'chartHeaderOverlay', 'chartBottomStamp', 'backtestClearBadge'];

  function ensureMainCell(stage, active) {
    var cell = $('wspMainCell');
    if (active) {
      if (!cell) {
        cell = document.createElement('div');
        cell.id = 'wspMainCell';
        cell.className = 'wsp-pane wsp-main-pane';
        stage.insertBefore(cell, stage.firstChild);
      }
      MAIN_STAGE_IDS.forEach(function (id) {
        var el = $(id);
        if (el && el.parentNode !== cell) cell.appendChild(el);
      });
    } else if (cell) {
      while (cell.firstChild) {
        stage.insertBefore(cell.firstChild, cell);
      }
      if (cell.parentNode) cell.parentNode.removeChild(cell);
    }
  }

  function switchSplitMode(mode) {
    var stage = $('chartStage');
    var CS = window.ChartSite;
    if (!stage) return;
    disposeSubCharts();
    ensureMainCell(stage, mode !== '1');
    applyGridCss(stage, mode);
    splitState.mode = mode;
    saveSplitState();
    var count = PANE_COUNT[mode] || 0;
    for (var i = 0; i < count; i++) createSubPane(stage, i);
    function resizeAll() {
      var mc = CS.getChart();
      if (mc) { try { mc.resize(); } catch (_) {} }
      subCharts.forEach(function (sc) { try { sc.chart.resize(); } catch (_) {} });
      CS.updateChartLayout && CS.updateChartLayout();
    }
    setTimeout(resizeAll, 50);
    setTimeout(resizeAll, 180);
  }

  function showLayoutPopover(anchor) {
    hideLayoutPopover();
    var pop = document.createElement('div');
    pop.id = 'wspLayoutPopover';

    var title = document.createElement('div');
    title.className = 'wsp-layout-title';
    title.textContent = '\u591a\u56fe\u5e03\u5c40';
    pop.appendChild(title);

    var btns = document.createElement('div');
    btns.className = 'wsp-layout-grid';
    var modes = [
      { id: '1',  label: '\u5355\u56fe', icon: 'layout1'  },
      { id: '2h', label: '\u5de6\u53f3', icon: 'layout2h' },
      { id: '2v', label: '\u4e0a\u4e0b', icon: 'layout2v' },
      { id: '4',  label: '\u56db\u5c4f', icon: 'layout4'  },
      { id: '6',  label: '\u516d\u5c4f', icon: 'layout6'  },
    ];
    modes.forEach(function (m) {
      var b = document.createElement('button');
      b.type = 'button';
      b.dataset.mode = m.id;
      b.className = 'wsp-layout-btn' + (splitState.mode === m.id ? ' active' : '');
      b.innerHTML = svgI(m.icon, 18) + '<span>' + esc(m.label) + '</span>';
      b.onclick = function () { switchSplitMode(m.id); hideLayoutPopover(); };
      btns.appendChild(b);
    });
    pop.appendChild(btns);

    var sep = document.createElement('div'); sep.className = 'wsp-layout-sep'; pop.appendChild(sep);

    var syncTitle = document.createElement('div');
    syncTitle.className = 'wsp-sync-title';
    syncTitle.textContent = '\u8054\u52a8\u6a21\u5f0f';
    pop.appendChild(syncTitle);

    var syncModes = [
      { id: 'symbol_mtf',  label: '\u540c\u54c1\u79cd\u591a\u5468\u671f' },
      { id: 'crosshair',   label: '\u4ec5\u540c\u6b65\u5341\u5b57\u7ebf' },
      { id: 'independent', label: '\u5b8c\u5168\u72ec\u7acb' },
    ];
    syncModes.forEach(function (sm) {
      var lbl = document.createElement('label');
      lbl.className = 'wsp-sync-opt';
      var inp = document.createElement('input');
      inp.type = 'radio'; inp.name = 'wspSyncMode'; inp.value = sm.id;
      if (splitState.syncMode === sm.id) inp.checked = true;
      inp.onchange = function () { splitState.syncMode = sm.id; saveSplitState(); };
      lbl.appendChild(inp);
      lbl.appendChild(document.createTextNode(sm.label));
      pop.appendChild(lbl);
    });

    document.body.appendChild(pop);
    var r = anchor.getBoundingClientRect();
    pop.style.top  = (r.bottom + 4) + 'px';
    pop.style.left = Math.max(4, Math.min(r.left, innerWidth - 270)) + 'px';

    setTimeout(function () {
      function closePtr(e) {
        if (!$('wspLayoutPopover') || $('wspLayoutPopover').contains(e.target) || e.target === anchor) return;
        hideLayoutPopover();
        document.removeEventListener('pointerdown', closePtr, true);
      }
      document.addEventListener('pointerdown', closePtr, true);
    }, 0);
  }

  function hideLayoutPopover() {
    var el = $('wspLayoutPopover');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  /* ═══════════════════════════════════════════════════════════════════
     2. COMMAND PALETTE (Ctrl+K)
  ═══════════════════════════════════════════════════════════════════ */

  var cmdPaletteOpen = false;
  var cmdSelectedIndex = -1;
  var cmdEscHandler = null;

  var COMMANDS = [
    { label: '\u5207\u6362 1\u65f6 \u5468\u671f', action: function () { window.ChartSite.setInterval('1h'); } },
    { label: '\u5207\u6362 4\u65f6 \u5468\u671f', action: function () { window.ChartSite.setInterval('4h'); } },
    { label: '\u5207\u6362 \u65e5\u7ebf \u5468\u671f', action: function () { window.ChartSite.setInterval('1d'); } },
    { label: '\u5207\u6362 \u5468\u7ebf \u5468\u671f', action: function () { window.ChartSite.setInterval('1w'); } },
    { label: '\u5355\u56fe\u6a21\u5f0f', action: function () { switchSplitMode('1'); } },
    { label: '\u5de6\u53f3\u53cc\u56fe', action: function () { switchSplitMode('2h'); } },
    { label: '\u4e0a\u4e0b\u53cc\u56fe', action: function () { switchSplitMode('2v'); } },
    { label: '\u56db\u5206\u5c4f', action: function () { switchSplitMode('4'); } },
    { label: '\u516d\u5206\u5c4f', action: function () { switchSplitMode('6'); } },
    { label: '\u5f00\u542f\u4e13\u6ce8\u770b\u76d8 (Zen)', kbd: 'Alt+Z', action: function () { toggleZenMode(); } },
    { label: '\u8df3\u8f6c\u5230\u65e5\u671f\u2026', kbd: 'Alt+G', action: function () { var e = window.ChartSiteExtras; if (e) e.showJumpModal(); } },
    { label: '\u91cf\u5316\u4e2d\u5fc3 \u00b7 \u7b56\u7565\u56de\u6d4b', action: function () { openQuantHub('backtest', {}); } },
    { label: '\u91cf\u5316\u4e2d\u5fc3 \u00b7 \u4fe1\u53f7\u96f7\u8fbe', action: function () { openQuantHub('radar', {}); } },
    { label: '\u91cf\u5316\u4e2d\u5fc3 \u00b7 \u5e02\u573a\u70ed\u529b\u56fe', action: function () { openQuantHub('heatmap', {}); } },
    { label: '\u91cf\u5316\u4e2d\u5fc3 \u00b7 \u677f\u5757\u8f6e\u52a8 RRG', action: function () { openQuantHub('rrg', {}); } },
    { label: '\u91cf\u5316\u4e2d\u5fc3 \u00b7 \u5b8f\u89c2\u9a7e\u9a76\u8231', action: function () { openQuantHub('macro', {}); } },
    { label: '\u91cf\u5316\u4e2d\u5fc3 \u00b7 \u6301\u4ed3\u8d26\u672c', action: function () { openQuantHub('portfolio', {}); } },
    { label: '\u91cf\u5316\u4e2d\u5fc3 \u00b7 \u590d\u76d8\u65e5\u8bb0', action: function () { openQuantHub('journal', {}); } },
    { label: '\u91cf\u5316\u4e2d\u5fc3 \u00b7 \u5907\u4efd\u5bfc\u51fa', action: function () { openQuantHub('system', {}); } },
    { label: '\u6253\u5f00\u9009\u80a1\u5668', kbd: 'Alt+S', action: function () { var t = $('screenerTrigger'); if (t) t.click(); } },
    { label: '\u6253\u5f00\u65b0\u95fb', action: function () { var t = $('newsTrigger'); if (t) t.click(); } },
  ];

  var cmdSearchDebounced = debounce(function (q) {
    if (!cmdPaletteOpen || !q) return;
    window.ChartSite.api('/api/search?q=' + encodeURIComponent(q) + '&limit=12&remote=0')
      .then(function (res) {
        if (!cmdPaletteOpen) return;
        var items = Array.isArray(res && res.items) ? res.items : [];
        renderCmdSymbols(items);
      }).catch(function () {});
  }, 120);

  function openCommandPalette() {
    if (cmdPaletteOpen) return;
    cmdPaletteOpen = true;
    cmdSelectedIndex = -1;

    var backdrop = document.createElement('div');
    backdrop.id = 'cmdPaletteBackdrop';

    var dialog = document.createElement('div');
    dialog.id = 'cmdPaletteDialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', '\u5168\u5c40\u547d\u4ee4\u9762\u677f');

    var searchWrap = document.createElement('div');
    searchWrap.className = 'cmd-search-wrap';
    searchWrap.innerHTML = svgI('search', 16);

    var input = document.createElement('input');
    input.type = 'text';
    input.id = 'cmdInput';
    input.placeholder = '\u641c\u7d22\u547d\u4ee4\u6216\u54c1\u79cd\u2026';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', '\u547d\u4ee4\u6216\u54c1\u79cd\u641c\u7d22');
    searchWrap.appendChild(input);
    dialog.appendChild(searchWrap);

    var list = document.createElement('div');
    list.className = 'cmd-list';
    list.id = 'cmdList';
    dialog.appendChild(list);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);

    renderCmdCommands('');
    setTimeout(function () { input.focus(); }, 30);

    input.addEventListener('input', function () {
      var q = input.value.trim();
      cmdSelectedIndex = -1;
      renderCmdCommands(q);
      if (q) cmdSearchDebounced(q);
    });

    input.addEventListener('keydown', function (e) {
      var items = list.querySelectorAll('.cmd-item');
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        cmdSelectedIndex = Math.min(cmdSelectedIndex + 1, items.length - 1);
        updateCmdSelection(items);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        cmdSelectedIndex = Math.max(cmdSelectedIndex - 1, 0);
        updateCmdSelection(items);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        var sel = list.querySelector('.cmd-item.selected');
        if (sel) sel.click();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeCommandPalette();
      }
    });

    backdrop.addEventListener('pointerdown', function (e) {
      if (e.target === backdrop) closeCommandPalette();
    });

    cmdEscHandler = function (e) {
      if (e.key === 'Escape' && cmdPaletteOpen) {
        e.preventDefault();
        e.stopPropagation();
        closeCommandPalette();
      }
    };
    document.addEventListener('keydown', cmdEscHandler, true);
  }

  function updateCmdSelection(items) {
    items.forEach(function (el, i) {
      el.classList.toggle('selected', i === cmdSelectedIndex);
      if (i === cmdSelectedIndex) el.scrollIntoView({ block: 'nearest' });
    });
  }

  function renderCmdCommands(q) {
    var list = $('cmdList');
    if (!list) return;
    list.innerHTML = '';
    var lower = q.toLowerCase();
    var matched = q ? COMMANDS.filter(function (c) { return c.label.toLowerCase().includes(lower); }) : COMMANDS.slice(0, 12);
    if (!matched.length) {
      var empty = document.createElement('div');
      empty.className = 'cmd-empty';
      empty.textContent = q ? '\u6b63\u5728\u641c\u7d22\u54c1\u79cd\u2026' : '\u6682\u65e0\u547d\u4ee4';
      list.appendChild(empty);
      return;
    }
    var title = document.createElement('div');
    title.className = 'cmd-group-title';
    title.textContent = '\u547d\u4ee4';
    list.appendChild(title);
    matched.forEach(function (cmd) {
      var item = document.createElement('div');
      item.className = 'cmd-item';
      item.tabIndex = 0;
      item.innerHTML =
        '<span class="cmd-item-icon">' + svgI('command', 14) + '</span>' +
        '<span class="cmd-item-label">' + esc(cmd.label) + '</span>' +
        (cmd.kbd ? '<span class="cmd-item-kbd">' + esc(cmd.kbd) + '</span>' : '');
      item.onclick = function () { closeCommandPalette(); cmd.action(); };
      list.appendChild(item);
    });
  }

  function renderCmdSymbols(items) {
    var list = $('cmdList');
    if (!list) return;
    var prev = list.querySelector('.cmd-sym-section');
    if (prev) list.removeChild(prev);
    if (!items.length) return;
    var section = document.createElement('div');
    section.className = 'cmd-sym-section';
    var title = document.createElement('div');
    title.className = 'cmd-group-title';
    title.textContent = '\u54c1\u79cd';
    section.appendChild(title);
    items.slice(0, 8).forEach(function (sym) {
      var item = document.createElement('div');
      item.className = 'cmd-item';
      item.tabIndex = 0;
      var code = sym.code || (sym.symbol || '').replace(/^[^:]+:/, '');
      item.innerHTML =
        '<span class="cmd-item-icon">' + svgI('candles', 14) + '</span>' +
        '<span class="cmd-item-label">' + esc(code) +
          (sym.name ? ' <small style="color:#aaa">' + esc(sym.name) + '</small>' : '') +
        '</span>';
      item.onclick = function () {
        closeCommandPalette();
        window.ChartSite.chooseSymbol && window.ChartSite.chooseSymbol(sym.symbol);
      };
      section.appendChild(item);
    });
    list.appendChild(section);
    if (cmdSelectedIndex >= 0) {
      var allItems = list.querySelectorAll('.cmd-item');
      allItems.forEach(function (el, i) { el.classList.toggle('selected', i === cmdSelectedIndex); });
    }
  }

  function closeCommandPalette() {
    cmdPaletteOpen = false;
    if (cmdEscHandler) {
      document.removeEventListener('keydown', cmdEscHandler, true);
      cmdEscHandler = null;
    }
    var bd = $('cmdPaletteBackdrop');
    if (bd && bd.parentNode) bd.parentNode.removeChild(bd);
  }

  /* ═══════════════════════════════════════════════════════════════════
     3. ZEN MODE (Alt+Z)
  ═══════════════════════════════════════════════════════════════════ */

  var zenActive = false;
  var statusKey = 'chartsite.statusDrawer.v2';
  var statusOpen = { normal: false, zen: false };
  try {
    var savedStatus = JSON.parse(localStorage.getItem(statusKey));
    Object.keys(statusOpen).forEach(function (mode) {
      if (savedStatus && typeof savedStatus[mode] === 'boolean') statusOpen[mode] = savedStatus[mode];
    });
  } catch (_) { /* Use defaults when storage is unavailable. */ }

  function syncStatusDrawer() {
    var open = statusOpen[zenActive ? 'zen' : 'normal'];
    $('chartStatusToggle').setAttribute('aria-expanded', String(open));
    $('chartStatusDrawer').toggleAttribute('inert', !open);
  }

  function toggleStatusDrawer() {
    var mode = zenActive ? 'zen' : 'normal';
    statusOpen[mode] = !statusOpen[mode];
    syncStatusDrawer();
    try { localStorage.setItem(statusKey, JSON.stringify(statusOpen)); } catch (_) {}
  }

  function refreshZenFloatingBar() {
    if (!zenActive) return;
    var CS = window.ChartSite;
    var st = CS.getKlineTarget();
    var symbolLabel = $('zenSymbolLabel');
    var strip = $('zenIntervalStrip');
    symbolLabel.textContent = st.symbol ? st.symbol.split(':').pop() : '—';
    symbolLabel.title = symbolLabel.textContent;

    var visible = CS.getPinnedIntervals();
    if (st.interval && !visible.includes(st.interval)) visible.push(st.interval);
    var buttons = Array.from(strip.children);
    var changed = buttons.length !== visible.length ||
      buttons.some(function (button, i) { return button.value !== visible[i]; });
    var focusedInterval = changed && strip.contains(document.activeElement) ? document.activeElement.value : null;
    if (changed) {
      buttons = visible.map(function (iv) {
        var button = document.createElement('button');
        button.type = 'button';
        button.value = iv;
        button.textContent = CS.formatIntervalLabel(iv);
        button.title = iv;
        button.onclick = function () { CS.setInterval(iv); };
        return button;
      });
      strip.replaceChildren.apply(strip, buttons);
    }
    var supported = new Set(CS.getSupportedIntervals(visible));
    var activeBtn;
    buttons.forEach(function (button) {
      var active = button.value === st.interval;
      if (active) {
        changed = changed || !button.classList.contains('on');
        activeBtn = button;
      }
      button.classList.toggle('on', active);
      button.setAttribute('aria-pressed', String(active));
      button.disabled = !supported.has(button.value);
    });
    if (focusedInterval) {
      var focusBtn = buttons.find(function (button) { return button.value === focusedInterval && !button.disabled; });
      (focusBtn || (activeBtn && !activeBtn.disabled ? activeBtn : $('zenIntervalMoreBtn'))).focus({ preventScroll: true });
    }
    if (changed && activeBtn) activeBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function toggleZenMode() {
    var CS = window.ChartSite;
    zenActive = !zenActive;
    document.body.classList.toggle('zen-mode', zenActive);
    syncStatusDrawer();
    var trigger = $('zenTrigger');
    if (trigger) {
      trigger.setAttribute('aria-pressed', String(zenActive));
      trigger.classList.toggle('on', zenActive);
    }
    refreshZenFloatingBar();
    function resizeAll() {
      var mc = CS.getChart();
      if (mc) { try { mc.resize(); } catch (_) {} }
      subCharts.forEach(function (sc) { try { sc.chart.resize(); } catch (_) {} });
      CS.updateChartLayout && CS.updateChartLayout();
      window.dispatchEvent(new Event('resize'));
    }
    requestAnimationFrame(resizeAll);
    setTimeout(resizeAll, 90);
  }

  /* ═══════════════════════════════════════════════════════════════════
     4. MTF RESONANCE STRIP (#mtfStrip)
  ═══════════════════════════════════════════════════════════════════ */

  var mtfPeriods = [
    { iv: '1h', label: '1\u65f6' },
    { iv: '4h', label: '4\u65f6' },
    { iv: '1d', label: '\u65e5' },
    { iv: '1w', label: '\u5468' },
  ];

  var mtfSignalCache = {};
  var mtfCurrentSymbol = '';

  var MTF_CSS = {
    bull_full: 'bull-full', bull_pre: 'bull-pre',
    bear_full: 'bear-full', bear_pre: 'bear-pre',
    neutral: '', unsupported: 'unsupported',
  };
  var MTF_LABEL = {
    bull_full: '\u591a\u5934\u5171\u632f',
    bull_pre:  '\u591a\u5934\u9884\u5907',
    bear_full: '\u7a7a\u5934\u5171\u632f',
    bear_pre:  '\u7a7a\u5934\u9884\u5907',
    neutral:   '\u4e2d\u6027',
    unsupported: '\u2014',
  };

  var fetchMtfSignal = debounce(function (symbol) {
    if (!symbol) return;
    window.ChartSite.api('/api/mtf-signal?symbol=' + encodeURIComponent(symbol))
      .then(function (data) {
        mtfSignalCache[symbol] = data;
        if (mtfCurrentSymbol === symbol) renderMtfStrip(symbol, data);
      }).catch(function () {
        if (mtfCurrentSymbol === symbol) renderMtfStrip(symbol, null);
      });
  }, 300);

  function normalizeMtfMap(data) {
    if (!data) return null;
    if (Array.isArray(data.items)) {
      var map = {};
      data.items.forEach(function (it) { if (it && it.interval) map[it.interval] = it; });
      return map;
    }
    return data;
  }

  function renderMtfStrip(symbol, data) {
    var strip = $('mtfStrip');
    if (!strip) return;
    strip.removeAttribute('hidden');
    strip.innerHTML = '';

    var lbl = document.createElement('span');
    lbl.className = 'mtf-label';
    lbl.textContent = 'MTF';
    strip.appendChild(lbl);

    var mtfMap = normalizeMtfMap(data);

    mtfPeriods.forEach(function (p) {
      var sig = mtfMap && mtfMap[p.iv];
      var supported = sig && sig.supported !== false;
      var status = !sig ? 'unsupported' : !supported ? 'unsupported' : (sig.state || sig.status || 'neutral');
      var cls = MTF_CSS[status] || '';
      var tipText = (sig && sig.stateLabel) || MTF_LABEL[status] || '\u4e2d\u6027';

      if (sig && supported) {
        var detail = sig.detail || sig;
        var parts = [];
        var bigDif = detail.bigDIF != null ? detail.bigDIF : detail.bigDif;
        var tunnel = detail.emaTrend != null ? detail.emaTrend : detail.emaTunnel;
        if (bigDif != null) parts.push('Big DIF: ' + Number(bigDif).toFixed(2));
        if (detail.cci13 != null) parts.push('CCI13: ' + Number(detail.cci13).toFixed(1));
        if (detail.cci89 != null) parts.push('CCI89: ' + Number(detail.cci89).toFixed(1));
        if (tunnel != null) parts.push('EMA\u9699\u9053: ' + tunnel);
        if (parts.length) tipText += ' | ' + parts.join(' | ');
      }

      var pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'mtf-pill' + (cls ? ' ' + cls : '') + (status === 'unsupported' ? ' unsupported' : '');
      pill.title = p.iv + ' \u00b7 ' + tipText;
      pill.setAttribute('aria-label', p.iv + ' \u00b7 ' + tipText);

      var dirHtml = '';
      if (status === 'bull_full' || status === 'bull_pre') {
        dirHtml = '<span class="mtf-dir" aria-hidden="true">\u25b2</span>';
      } else if (status === 'bear_full' || status === 'bear_pre') {
        dirHtml = '<span class="mtf-dir" aria-hidden="true">\u25bc</span>';
      } else if (status === 'neutral') {
        dirHtml = '<span class="mtf-dir" aria-hidden="true">\u00b7</span>';
      }
      pill.innerHTML = '<span class="mtf-dot"></span>' + dirHtml + '<span>' + esc(p.label) + '</span>';

      if (status !== 'unsupported') {
        pill.onclick = function () { window.ChartSite.setInterval && window.ChartSite.setInterval(p.iv); };
      } else {
        pill.disabled = true;
      }
      strip.appendChild(pill);
    });
  }

  function updateMtfStrip(symbol) {
    mtfCurrentSymbol = symbol || '';
    renderMtfStrip(symbol, symbol ? (mtfSignalCache[symbol] || null) : null);
    if (symbol) fetchMtfSignal(symbol);
  }

  /* ═══════════════════════════════════════════════════════════════════
     5. WEBSOCKET REALTIME QUOTES
  ═══════════════════════════════════════════════════════════════════ */

  var wsState = {
    ws: null, connected: false,
    subscribedCount: 0, lastMessageAt: null,
    reconnectDelay: 3000, reconnectTimer: null,
    subscribedSymbols: [], klineKey: '',
  };

  function connectWs() {
    clearTimeout(wsState.reconnectTimer);
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    var url = proto + '//' + location.host + '/api/ws/quotes';
    var ws;
    try { ws = new WebSocket(url); } catch (e) { scheduleWsReconnect(); return; }
    wsState.ws = ws;

    ws.onopen = function () {
      wsState.connected = true;
      wsState.reconnectDelay = 3000;
      updateWsDot(true);
      sendWsSubscribe();
      syncKlineSubscription();
    };
    ws.onmessage = function (e) {
      wsState.lastMessageAt = Date.now();
      try {
        var msg = JSON.parse(e.data);
        if (msg && msg.type === 'quotes' && Array.isArray(msg.items)) {
          handleRealtimeQuotes(msg.items);
        } else if (msg?.type === 'kline') {
          window.ChartSite.acceptKline(msg);
        }
      } catch (_) {}
    };
    ws.onclose = function () {
      wsState.connected = false;
      wsState.ws = null;
      wsState.klineKey = '';
      updateWsDot(false);
      scheduleWsReconnect();
    };
    ws.onerror = function () { /* onclose fires after onerror */ };
  }

  function scheduleWsReconnect() {
    clearTimeout(wsState.reconnectTimer);
    wsState.reconnectTimer = setTimeout(connectWs, wsState.reconnectDelay);
    wsState.reconnectDelay = Math.min(30000, wsState.reconnectDelay * 2);
  }

  function sendWsSubscribe() {
    if (!wsState.ws || wsState.ws.readyState !== 1) return;
    var CS = window.ChartSite;
    var symSet = new Set();
    var st = CS.getState ? CS.getState() : {};
    if (st.symbol) symSet.add(st.symbol);
    var wlFn = CS.getWatchlistSymbols;
    if (wlFn) {
      var wlSet = wlFn();
      if (wlSet && typeof wlSet.forEach === 'function') wlSet.forEach(function (s) { symSet.add(s); });
    }
    var syms = Array.from(symSet);
    wsState.subscribedSymbols = syms;
    wsState.subscribedCount = syms.length;
    try { wsState.ws.send(JSON.stringify({ action: 'subscribe', symbols: syms })); } catch (_) {}
  }

  // Keep this list aligned with BINANCE_KLINE_INTERVALS in app/realtime.py.
  const nativeKlineIntervals = new Set(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w']);
  function syncKlineSubscription() {
    const ws = wsState.ws;
    if (ws?.readyState !== WebSocket.OPEN) return;
    const {symbol, interval, market} = window.ChartSite.getKlineTarget();
    const key = symbol && (market === 'crypto' || market === 'crypto_perp') && nativeKlineIntervals.has(interval) ? symbol + '/' + interval : '';
    if (key === wsState.klineKey) return;
    if (key) ws.send(JSON.stringify({action: 'subscribe_kline', symbol, interval}));
    else ws.send(JSON.stringify({action: 'unsubscribe_kline'}));
    wsState.klineKey = key;
  }

  function handleRealtimeQuotes(items) {
    var CS = window.ChartSite;
    CS.emitEvent && CS.emitEvent('realtimeQuotes', items);
    /* update WS status text */
    var dot = $('wsStatusDot');
    if (dot) dot.title = 'WS \u5b9e\u65f6\u76f4\u8fde \u00b7 ' + items.length + ' \u6761';
    var txt = $('wsStatusText');
    if (txt) txt.textContent = '\u5b9e\u65f6';
    var badge = $('wsStatusBadge');
    if (badge) badge.classList.add('is-connected');
  }

  function updateWsDot(connected) {
    var dot = $('wsStatusDot');
    if (dot) {
      dot.className = connected ? 'ws-dot connected' : 'ws-dot';
      dot.title = connected ? 'WS \u5b9e\u65f6\u76f4\u8fde' : 'WS \u672a\u8fde\u63a5';
    }
    var txt = $('wsStatusText');
    if (txt) txt.textContent = connected ? '\u5b9e\u65f6' : '\u79bb\u7ebf';
    var badge = $('wsStatusBadge');
    if (badge) badge.classList.toggle('is-connected', connected);
  }

  /* ═══════════════════════════════════════════════════════════════════
     6. OVERLAY MARKERS (Backtest / Position / Journal)
  ═══════════════════════════════════════════════════════════════════ */

  function registerCustomOverlays() {
    if (typeof klinecharts === 'undefined' || !klinecharts.registerOverlay) return;

    try {
      klinecharts.registerOverlay({
        name: 'backtestBuy',
        totalStep: 1,
        needDefaultPointFigure: false,
        needDefaultXAxisFigure: false,
        needDefaultYAxisFigure: false,
        createPointFigures: function (ctx) {
          var cs = ctx.coordinates;
          if (!cs || !cs[0]) return [];
          var x = cs[0].x, y = cs[0].y;
          return [
            { type: 'circle', attrs: { x: x, y: y, r: 7 }, styles: { style: 'fill', color: '#089981', borderColor: '#056b55', borderSize: 1 } },
            { type: 'text', attrs: { x: x, y: y, text: 'B', align: 'center', baseLine: 'middle' }, styles: { color: '#fff', size: 10, weight: 'bold', family: 'Arial' } },
          ];
        },
      });
    } catch (_) {}

    try {
      klinecharts.registerOverlay({
        name: 'backtestSell',
        totalStep: 1,
        needDefaultPointFigure: false,
        needDefaultXAxisFigure: false,
        needDefaultYAxisFigure: false,
        createPointFigures: function (ctx) {
          var cs = ctx.coordinates;
          if (!cs || !cs[0]) return [];
          var x = cs[0].x, y = cs[0].y;
          return [
            { type: 'circle', attrs: { x: x, y: y, r: 7 }, styles: { style: 'fill', color: '#f23645', borderColor: '#b01e30', borderSize: 1 } },
            { type: 'text', attrs: { x: x, y: y, text: 'S', align: 'center', baseLine: 'middle' }, styles: { color: '#fff', size: 10, weight: 'bold', family: 'Arial' } },
          ];
        },
      });
    } catch (_) {}

    try {
      klinecharts.registerOverlay({
        name: 'journalMark',
        totalStep: 1,
        needDefaultPointFigure: false,
        needDefaultXAxisFigure: false,
        needDefaultYAxisFigure: false,
        createPointFigures: function (ctx) {
          var cs = ctx.coordinates;
          if (!cs || !cs[0]) return [];
          var x = cs[0].x, y = cs[0].y - 14;
          return [
            { type: 'circle', attrs: { x: x, y: y, r: 6 }, styles: { style: 'fill', color: '#2962ff', borderColor: '#1848cc', borderSize: 1 } },
            { type: 'text', attrs: { x: x, y: y, text: 'N', align: 'center', baseLine: 'middle' }, styles: { color: '#fff', size: 9, weight: 'bold', family: 'Arial' } },
          ];
        },
      });
    } catch (_) {}
  }

  var backtestOverlayIds = [];

  function clearBacktestMarkers() {
    var chart = window.ChartSite.getChart();
    if (!chart) return;
    backtestOverlayIds.forEach(function (id) { try { chart.removeOverlay(id); } catch (_) {} });
    backtestOverlayIds = [];
    var badge = $('backtestClearBadge');
    if (badge) badge.style.display = 'none';
  }

  function renderBacktestMarkers(trades, strategyLabel) {
    var CS = window.ChartSite;
    var chart = CS.getChart();
    if (!chart) return;
    clearBacktestMarkers();
    if (!trades || !trades.length) return;
    function addMarker(name, ts, price) {
      if (!ts || price == null) return;
      try {
        var id = chart.createOverlay({
          name: name,
          groupId: 'transient',
          points: [{ timestamp: ts, value: price }],
          lock: true,
        });
        if (id) backtestOverlayIds.push(id);
      } catch (_) {}
    }
    trades.forEach(function (trade) {
      if (trade.entryTs != null && trade.entryPrice != null) {
        var isShort = trade.side === 'short';
        addMarker(isShort ? 'backtestSell' : 'backtestBuy', trade.entryTs, trade.entryPrice);
        if (trade.exitTs != null && trade.exitPrice != null) {
          addMarker(isShort ? 'backtestBuy' : 'backtestSell', trade.exitTs, trade.exitPrice);
        }
        return;
      }
      if (!trade.timestamp) return;
      var isBuy = trade.type === 'buy' || trade.side === 'buy' || trade.action === 'buy';
      addMarker(isBuy ? 'backtestBuy' : 'backtestSell', trade.timestamp, trade.price);
    });
    var badge = $('backtestClearBadge');
    if (badge) {
      badge.style.display = 'block';
      badge.textContent = (strategyLabel || '\u56de\u6d4b\u6807\u70b9') + ' \u00d7\u6e05\u9664';
    }
  }

  var POS_SHOW_KEY = 'chartsite.showPosOverlay.v1';
  var posOverlayIds = [];

  function refreshPositionOverlay() {
    var CS = window.ChartSite;
    var chart = CS.getChart();
    if (!chart) return;
    posOverlayIds.forEach(function (id) { try { chart.removeOverlay(id); } catch (_) {} });
    posOverlayIds = [];
    var show = true;
    try { show = JSON.parse(localStorage.getItem(POS_SHOW_KEY) || 'true'); } catch (_) {}
    if (!show) return;
    var sym = (CS.getState ? CS.getState() : {}).symbol;
    if (!sym) return;
    CS.api('/api/portfolio/symbol?symbol=' + encodeURIComponent(sym))
      .then(function (data) {
        if (!data) return;
        var avg = data.avgCost != null ? data.avgCost : data.avgPrice;
        var c2 = CS.getChart();
        if (!c2) return;
        if (avg > 0 && (data.qty == null || Number(data.qty) > 0)) {
          try {
            var id = c2.createOverlay({
              name: 'horizontalStraightLine',
              groupId: 'transient',
              points: [{ value: avg }],
              lock: true,
              styles: {
                line: { color: '#2962ff', style: 'dashed', size: 1.5, dashedValue: [6, 4] },
                text: { color: '#2962ff', size: 11, weight: 600, offset: [4, 0] },
              },
              extendData: '\u6301\u4ed3\u5747\u4ef7',
            });
            if (id) posOverlayIds.push(id);
          } catch (_) {}
        }
        if (Array.isArray(data.trades)) {
          data.trades.forEach(function (trade) {
            var ts = trade.trade_ts || trade.timestamp;
            if (!ts || trade.price == null) return;
            var isBuy = trade.type === 'buy' || trade.side === 'buy';
            try {
              var tid = c2.createOverlay({
                name: isBuy ? 'backtestBuy' : 'backtestSell',
                groupId: 'transient',
                points: [{ timestamp: ts, value: trade.price }],
                lock: true,
              });
              if (tid) posOverlayIds.push(tid);
            } catch (_) {}
          });
        }
      }).catch(function () {});
  }

  var journalOverlayIds = [];

  function findBarPriceForTs(bars, ts) {
    if (!Array.isArray(bars) || !bars.length || !ts) return null;
    var best = null;
    for (var i = 0; i < bars.length; i++) {
      if (bars[i].timestamp <= ts) best = bars[i];
      else break;
    }
    var bar = best || bars[0];
    return bar ? (bar.high != null ? bar.high : bar.close) : null;
  }

  function refreshJournalMarkers() {
    var CS = window.ChartSite;
    var chart = CS.getChart();
    if (!chart) return;
    journalOverlayIds.forEach(function (id) { try { chart.removeOverlay(id); } catch (_) {} });
    journalOverlayIds = [];
    var sym = (CS.getState ? CS.getState() : {}).symbol;
    if (!sym) return;
    CS.api('/api/journal?symbol=' + encodeURIComponent(sym))
      .then(function (data) {
        var entries = Array.isArray(data) ? data : (data && Array.isArray(data.entries) ? data.entries : []);
        var c2 = CS.getChart();
        if (!c2 || !entries.length) return;
        var bars = (CS.getState ? CS.getState().bars : []) || [];
        entries.forEach(function (entry) {
          var ts = entry.bar_ts || entry.timestamp;
          if (!ts) return;
          var price = entry.price != null ? entry.price : (entry.close != null ? entry.close : findBarPriceForTs(bars, ts));
          if (price == null) return;
          try {
            var id = c2.createOverlay({
              name: 'journalMark',
              groupId: 'transient',
              points: [{ timestamp: ts, value: price }],
              lock: true,
              extendData: entry.id,
            });
            if (id) journalOverlayIds.push(id);
          } catch (_) {}
        });
      }).catch(function () {});
  }

  /* ═══════════════════════════════════════════════════════════════════
     QUANT HUB ROUTER
  ═══════════════════════════════════════════════════════════════════ */

  function openQuantHub(section, opts) {
    var CS = window.ChartSite;
    CS.runTopAction && CS.runTopAction('quantHub', { section: section || 'backtest', opts: opts || {} });
  }

  /* ═══════════════════════════════════════════════════════════════════
     UI INJECTION
  ═══════════════════════════════════════════════════════════════════ */

  function injectTopbarButtons() {
    var toolbar = $('topToolbar');
    if (!toolbar) return;
    if ($('layoutTrigger') && $('layoutTrigger')._wspWired) return;

    var spacer = toolbar.querySelector('.spacer');

    function mkBtn(id, iconName, title) {
      var b = document.createElement('button');
      b.id = id; b.type = 'button';
      b.className = 'tv-top-button icon-button';
      b.title = title; b.setAttribute('aria-label', title);
      b.innerHTML = svgI(iconName, 16);
      return b;
    }

    /* Wire or inject layoutTrigger / zenTrigger */
    var layoutBtn = $('layoutTrigger');
    var zenBtn    = $('zenTrigger');
    if (!layoutBtn) {
      /* Buttons not in HTML — inject them before spacer */
      var sep = document.createElement('div'); sep.className = 'tv-separator';
      layoutBtn = mkBtn('layoutTrigger', 'layoutGrid', '\u591a\u56fe\u5206\u5c4f\u5e03\u5c40');
      zenBtn    = mkBtn('zenTrigger',    'zen',        '\u4e13\u6ce8\u770b\u76d8 (Alt+Z)');
      if (spacer) {
        toolbar.insertBefore(sep, spacer);
        toolbar.insertBefore(layoutBtn, spacer);
        toolbar.insertBefore(zenBtn, spacer);
      } else {
        toolbar.appendChild(sep);
        toolbar.appendChild(layoutBtn);
        toolbar.appendChild(zenBtn);
      }
    }
    layoutBtn.onclick = function (e) { e.stopPropagation(); showLayoutPopover(layoutBtn); };
    if (zenBtn) zenBtn.onclick = function () { toggleZenMode(); };
    layoutBtn._wspWired = true;

    /* quantHubTrigger onclick wired by quant_hub.js — skip here */

    /* Always inject cmdPaletteTrigger if absent */
    if (!$('cmdPaletteTrigger')) {
      var cmdBtn = mkBtn('cmdPaletteTrigger', 'command', '\u5168\u5c40\u547d\u4ee4\u9762\u677f (Ctrl+K)');
      if (spacer) toolbar.insertBefore(cmdBtn, spacer);
      else toolbar.appendChild(cmdBtn);
    }
    var cmdTrigger = $('cmdPaletteTrigger');
    if (cmdTrigger && !cmdTrigger._wspWired) {
      cmdTrigger.onclick = function () { openCommandPalette(); };
      cmdTrigger._wspWired = true;
    }

    /* WS status badge and dot */
    if (!$('wsStatusBadge')) {
      var wsBadge = document.createElement('span');
      wsBadge.id = 'wsStatusBadge';
      var wsDotEl = document.createElement('span');
      wsDotEl.id = 'wsStatusDot'; wsDotEl.className = 'ws-dot'; wsDotEl.setAttribute('aria-hidden', 'true');
      var wsTextEl = document.createElement('span');
      wsTextEl.id = 'wsStatusText'; wsTextEl.textContent = '\u79bb\u7ebf';
      wsBadge.setAttribute('role', 'status');
      wsBadge.appendChild(wsDotEl);
      wsBadge.appendChild(wsTextEl);
      var statusEl2 = $('status');
      if (statusEl2 && statusEl2.parentNode) {
        statusEl2.parentNode.insertBefore(wsBadge, statusEl2.nextSibling);
      } else if (spacer) {
        toolbar.insertBefore(wsBadge, spacer);
      } else {
        toolbar.appendChild(wsBadge);
      }
    } else if (!$('wsStatusDot')) {
      /* badge exists in HTML but dot/text are inside it */
      var existingBadge = $('wsStatusBadge');
      if (!existingBadge.querySelector('#wsStatusDot')) {
        var wsDot2 = document.createElement('span');
        wsDot2.id = 'wsStatusDot'; wsDot2.className = 'ws-dot'; wsDot2.setAttribute('aria-hidden', 'true');
        existingBadge.prepend(wsDot2);
      }
    }
  }

  function injectMtfStrip() {
    var overlay = $('chartStatusDrawer').firstElementChild;
    if (!overlay || $('mtfStrip')) return;
    var strip = document.createElement('div');
    strip.id = 'mtfStrip';
    overlay.appendChild(strip);
  }

  function injectZenFloatingBar() {
    if ($('zenFloatingBar')) return;
    var bar = document.createElement('div');
    bar.id = 'zenFloatingBar';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '专注看盘');
    bar.innerHTML =
      '<span id="zenSymbolLabel"></span>' +
      '<div id="zenIntervalStrip" role="group" aria-label="时间周期"></div>' +
      '<button type="button" id="zenIntervalMoreBtn" title="全部周期与自定义" aria-label="全部周期与自定义" aria-controls="intervalPopover" aria-expanded="false">▾</button>' +
      '<button type="button" id="zenExitBtn">退出专注 (Esc)</button>';
    var more = bar.querySelector('#zenIntervalMoreBtn');
    more.onclick = function (e) {
      e.stopPropagation();
      window.ChartSite.toggleIntervalPopover(more);
    };
    bar.querySelector('#zenExitBtn').onclick = toggleZenMode;
    document.body.appendChild(bar);
  }

  function injectBacktestBadge() {
    var stage = $('chartStage');
    if (!stage || $('backtestClearBadge')) return;
    var badge = document.createElement('button');
    badge.type = 'button'; badge.id = 'backtestClearBadge';
    badge.onclick = clearBacktestMarkers;
    stage.appendChild(badge);
  }

  /* ═══════════════════════════════════════════════════════════════════
     EXPOSE PUBLIC API ON ChartSite
  ═══════════════════════════════════════════════════════════════════ */

  function exposeApi() {
    var CS = window.ChartSite;
    CS.toggleZenMode          = toggleZenMode;
    CS.openCommandPalette     = openCommandPalette;
    CS.closeCommandPalette    = closeCommandPalette;
    CS.openQuantHub           = openQuantHub;
    CS.renderBacktestMarkers  = renderBacktestMarkers;
    CS.clearBacktestMarkers   = clearBacktestMarkers;
    CS.refreshPositionOverlay = refreshPositionOverlay;
    CS.refreshJournalMarkers  = refreshJournalMarkers;
    CS.setSplitMode           = switchSplitMode;
    CS.getRealtimeClientState = function () {
      return {
        connected:       wsState.connected,
        subscribedCount: wsState.subscribedCount,
        lastMessageAt:   wsState.lastMessageAt,
      };
    };
  }

  /* ═══════════════════════════════════════════════════════════════════
     INIT
  ═══════════════════════════════════════════════════════════════════ */

  function init() {
    var CS = window.ChartSite;
    if (!CS) { setTimeout(init, 50); return; }

    injectTopbarButtons();
    injectMtfStrip();
    syncStatusDrawer();
    $('chartStatusToggle').addEventListener('click', toggleStatusDrawer);
    injectZenFloatingBar();
    injectBacktestBadge();
    registerCustomOverlays();
    exposeApi();

    /* keyboard shortcuts */
    document.addEventListener('keydown', function (e) {
      /* Ctrl+K / Cmd+K */
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (cmdPaletteOpen) closeCommandPalette(); else openCommandPalette();
        return;
      }
      if (zenActive && !e.defaultPrevented && !e.repeat && !e.isComposing &&
          !e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'i' &&
          !e.target.isContentEditable && !e.target.closest?.('input, select, textarea, dialog, [role="dialog"]')) {
        e.preventDefault();
        toggleStatusDrawer();
        return;
      }
      /* Alt+Z — not inside input / dialog */
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'z') {
        var tg = e.target;
        var inInput = tg && (['INPUT','SELECT','TEXTAREA'].indexOf(tg.tagName) >= 0 ||
          tg.isContentEditable ||
          (typeof tg.closest === 'function' && (tg.closest('[role="dialog"]') || tg.closest('dialog'))));
        if (!inInput) { e.preventDefault(); toggleZenMode(); }
        return;
      }
      /* Esc — exit zen if no other dialog open */
      if (e.key === 'Escape' && !e.defaultPrevented && zenActive && !cmdPaletteOpen) {
        var dlgs = document.querySelectorAll('dialog:not([hidden]),[role="dialog"]:not([hidden])');
        var hasOther = false;
        for (var di = 0; di < dlgs.length; di++) {
          if (dlgs[di].getClientRects().length > 0) { hasOther = true; break; }
        }
        if (hasOther) return;
        if (!$('intervalPopover').hidden) {
          e.preventDefault();
          e.stopPropagation();
          CS.closeIntervalPopover();
          $('zenIntervalMoreBtn').focus();
          return;
        }
        e.preventDefault();
        toggleZenMode();
      }
    }, true);

    /* ChartSite event wiring */
    CS.onEvent('barsLoading', syncKlineSubscription);
    CS.onEvent('intervalsChanged', refreshZenFloatingBar);
    CS.onEvent('symbolChanged', function (d) {
      subCharts.forEach(refreshSubChartDrawings);
      refreshZenFloatingBar();
      var sym = d && d.symbol;
      updateMtfStrip(sym);
      if (sym) {
        sendWsSubscribe();
        if (splitState.syncMode === 'symbol_mtf' && subCharts.length) {
          subCharts.forEach(function (sc) {
            if (sc.symbol !== sym) {
              sc.symbol = sym;
              var sb = sc.pane.querySelector('.wsp-sym-btn');
              if (sb) sb.textContent = sym.split(':').pop();
              loadSubChartData(sc);
            }
          });
        }
        refreshPositionOverlay();
        refreshJournalMarkers();
      }
    });

    const syncMatchingSubCharts = () => {
      const symbol = CS.getCurrentSymbol()?.symbol;
      for (const sc of subCharts) {
        if (sc.symbol === symbol) refreshSubChartDrawings(sc);
      }
    };
    for (const event of ['overlayDrawEnd', 'overlayChanged', 'overlayRemoved', 'barsLoaded']) {
      CS.onEvent(event, syncMatchingSubCharts);
    }
    CS.onEvent('drawingMtfSyncChanged', () => subCharts.forEach(refreshSubChartDrawings));

    CS.onEvent('barsLoaded', function (d) {
      refreshZenFloatingBar();
      var sym = d && d.symbol;
      updateMtfStrip(sym);
      refreshPositionOverlay();
      refreshJournalMarkers();
    });

    CS.onEvent('watchlistChanged', function () { sendWsSubscribe(); });

    CS.onEvent('catalogLoaded', function () {
      var st = CS.getState ? CS.getState() : {};
      if (st.symbol) updateMtfStrip(st.symbol);
    });

    CS.onEvent('chartInited', function (d) {
      var chart = d && d.chart;
      if (!chart || !subCharts.length) return;
      /* subscribe main chart crosshair for multi-pane sync */
      var mainCb = function (data) {
        if (isSyncingCrosshair || !subCharts.length || !data) return;
        var k = data.kLineData || data.data;
        if (!k || !k.timestamp) return;
        isSyncingCrosshair = true;
        try { syncCrosshairToOthers(chart, k.timestamp); } finally { isSyncingCrosshair = false; }
      };
      chart.subscribeAction('onCrosshairChange', mainCb);
      var chartEl = $('chart');
      if (chartEl) {
        chartEl.addEventListener('mouseleave', function () {
          if (isSyncingCrosshair || !subCharts.length) return;
          isSyncingCrosshair = true;
          try { hideAllCrosshairs(); } finally { isSyncingCrosshair = false; }
        });
      }
    });

    /* resize all sub-charts on window resize */
    window.addEventListener('resize', function () {
      subCharts.forEach(function (sc) { try { sc.chart.resize(); } catch (_) {} });
    });

    /* start WebSocket */
    connectWs();

    /* restore split layout if previously active */
    if (splitState.mode && splitState.mode !== '1') {
      switchSplitMode(splitState.mode);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 0);
  }

})();
