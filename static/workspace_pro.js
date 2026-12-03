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

  function loadSubChartData(sc) {
    if (!sc.symbol) return;
    var CS = window.ChartSite;
    CS.api('/api/klines?symbol=' + encodeURIComponent(sc.symbol) +
      '&interval=' + encodeURIComponent(sc.interval) + '&limit=800')
      .then(function (data) {
        sc._bars = data.bars || [];
        sc.chart.applyNewData(sc._bars);
        try { sc.chart.createIndicator({ name: 'EMA', calcParams: [8, 13, 144, 169] }, true, { id: 'candle_pane' }); } catch (_) {}
        try { sc.chart.createIndicator('DIF_CCI_SIGNAL', true, null); } catch (_) {}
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
      { id: '1',  label: '\u5355\u56fe' },
      { id: '2h', label: '\u5de6\u53f3' },
      { id: '2v', label: '\u4e0a\u4e0b' },
      { id: '4',  label: '\u56db\u5c4f' },
      { id: '6',  label: '\u516d\u5c4f' },
    ];
    modes.forEach(function (m) {
      var b = document.createElement('button');
      b.type = 'button';
      b.dataset.mode = m.id;
      b.className = 'wsp-layout-btn' + (splitState.mode === m.id ? ' active' : '');
      b.innerHTML = svgI('layoutGrid', 18) + '<span>' + esc(m.label) + '</span>';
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

  function toggleZenMode() {
    var CS = window.ChartSite;
    zenActive = !zenActive;
    document.body.classList.toggle('zen-mode', zenActive);
    setTimeout(function () {
      var mc = CS.getChart();
      if (mc) { try { mc.resize(); } catch (_) {} }
      subCharts.forEach(function (sc) { try { sc.chart.resize(); } catch (_) {} });
      CS.updateChartLayout && CS.updateChartLayout();
    }, 50);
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
      pill.innerHTML = '<span class="mtf-dot"></span><span>' + esc(p.label) + '</span>';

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
    subscribedSymbols: [],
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
    };
    ws.onmessage = function (e) {
      wsState.lastMessageAt = Date.now();
      try {
        var msg = JSON.parse(e.data);
        if (msg && msg.type === 'quotes' && Array.isArray(msg.items)) {
          handleRealtimeQuotes(msg.items);
        }
      } catch (_) {}
    };
    ws.onclose = function () {
      wsState.connected = false;
      wsState.ws = null;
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

  function handleRealtimeQuotes(items) {
    var CS = window.ChartSite;
    CS.emitEvent && CS.emitEvent('realtimeQuotes', items);
    /* update WS dot title */
    var dot = $('wsStatusDot');
    if (dot) dot.title = 'WS \u5b9e\u65f6\u76f4\u8fde \u00b7 ' + items.length + ' \u6761';
  }

  function updateWsDot(connected) {
    var dot = $('wsStatusDot');
    if (!dot) return;
    dot.className = connected ? 'ws-dot connected' : 'ws-dot';
    dot.title = connected ? 'WS \u5b9e\u65f6\u76f4\u8fde' : 'WS \u672a\u8fde\u63a5';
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
     STYLES INJECTION
  ═══════════════════════════════════════════════════════════════════ */

  function injectStyles() {
    if ($('wspStyles')) return;
    var s = document.createElement('style');
    s.id = 'wspStyles';
    s.textContent =
      /* split grid */
      '.wsp-grid{display:grid;gap:1px;background:#d8d0b0;overflow:hidden}' +
      '.wsp-2h{grid-template-columns:1fr 1fr;grid-template-rows:1fr}' +
      '.wsp-2v{grid-template-columns:1fr;grid-template-rows:1fr 1fr}' +
      '.wsp-4{grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr}' +
      '.wsp-6{grid-template-columns:1fr 1fr 1fr;grid-template-rows:1fr 1fr}' +
      /* main + sub-pane */
      '.wsp-main-pane{position:relative;overflow:hidden;min-width:0;min-height:0;background:#fffdea}' +
      '.wsp-sub-pane{display:flex;flex-direction:column;overflow:hidden;min-width:0;min-height:0;background:#fffdea}' +
      '#chartStage.wsp-grid #chartWatermark,#chartStage.wsp-grid #chartBottomStamp{display:none!important}' +
      '#chartStage.wsp-grid #chartHeaderOverlay{max-width:calc(100% - 56px)}' +
      '.wsp-pane-header{display:flex;align-items:center;gap:4px;padding:2px 6px;background:#FFFEF7;border-bottom:1px solid #e0d9c0;min-height:26px;flex-shrink:0}' +
      '.wsp-sym-btn{font-size:12px;font-weight:700;color:#1a1a2e;background:none;border:none;cursor:pointer;padding:2px 4px;border-radius:3px;white-space:nowrap}' +
      '.wsp-sym-btn:hover{background:#f0ead0}' +
      '.wsp-iv-sel{font-size:11px;border:1px solid #d0c8a0;border-radius:3px;background:#FFFEF7;padding:1px 2px;cursor:pointer;color:#333}' +
      '.wsp-set-main-btn{font-size:11px;color:#2962ff;background:none;border:none;cursor:pointer;padding:1px 6px;margin-left:auto;border-radius:3px;white-space:nowrap}' +
      '.wsp-set-main-btn:hover{background:#e8f0fe}' +
      '.wsp-sub-chart{flex:1;min-height:0;min-width:0}' +
      /* layout popover */
      '#wspLayoutPopover{position:fixed;z-index:10001;background:#FFFEF7;border:1px solid #d0c8a0;border-radius:8px;box-shadow:0 4px 20px rgba(0,0,0,.12);padding:12px;min-width:260px}' +
      '.wsp-layout-title{font-size:11px;color:#888;margin-bottom:8px;font-weight:700;text-transform:uppercase;letter-spacing:.5px}' +
      '.wsp-layout-grid{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}' +
      '.wsp-layout-btn{display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 10px;border:1.5px solid #d0c8a0;border-radius:6px;background:#FFFDEA;cursor:pointer;font-size:11px;color:#555}' +
      '.wsp-layout-btn.active,.wsp-layout-btn:hover{border-color:#2962ff;color:#2962ff;background:#f0f4ff}' +
      '.wsp-sync-title{font-size:11px;color:#888;margin-bottom:4px;font-weight:600}' +
      '.wsp-sync-opt{display:flex;align-items:center;gap:5px;font-size:12px;padding:2px 0;cursor:pointer;color:#333}' +
      '.wsp-sync-opt input{accent-color:#2962ff}' +
      '.wsp-layout-sep{height:1px;background:#e0d9c0;margin:8px 0}' +
      /* zen mode */
      'body.zen-mode #topToolbar{display:none!important}' +
      'body.zen-mode #leftDrawingBar{display:none!important}' +
      'body.zen-mode #watchlistPanel{display:none!important}' +
      'body.zen-mode #chartBottomBar{display:none!important}' +
      'body.zen-mode #newsDrawer{display:none!important}' +
      'body.zen-mode #screenerDrawer{display:none!important}' +
      'body.zen-mode #workspaceGrid{height:100vh!important}' +
      'body.zen-mode #chartWorkspace{height:100vh!important}' +
      'body.zen-mode #chartStage{height:100vh!important}' +
      /* zen exit button */
      '#zenExitBtn{position:fixed;top:12px;right:12px;z-index:9999;background:rgba(255,253,234,.9);border:1px solid #d0c8a0;border-radius:6px;padding:5px 12px;font-size:12px;color:#333;cursor:pointer;backdrop-filter:blur(4px);display:none;box-shadow:0 2px 8px rgba(0,0,0,.1)}' +
      '#zenExitBtn:hover{background:#fdf0d0}' +
      'body.zen-mode #zenExitBtn{display:block}' +
      /* mtf strip */
      '#mtfStrip{display:flex;align-items:center;gap:3px;padding:2px 4px;flex-wrap:nowrap;overflow:hidden}' +
      '.mtf-label{font-size:10px;font-weight:700;color:#888;letter-spacing:.5px;margin-right:1px;flex-shrink:0}' +
      '.mtf-pill{display:inline-flex;align-items:center;gap:3px;padding:1px 5px;border-radius:10px;font-size:10px;font-weight:600;background:#f5f0e0;color:#666;border:1px solid transparent;cursor:pointer;white-space:nowrap;flex-shrink:0;line-height:1.6}' +
      '.mtf-pill:hover:not([disabled]){opacity:.8}' +
      '.mtf-pill .mtf-dot{width:5px;height:5px;border-radius:50%;background:#bbb;flex-shrink:0}' +
      '.mtf-pill.bull-full{background:#e6f4f1;color:#089981;border-color:#089981}' +
      '.mtf-pill.bull-full .mtf-dot{background:#089981}' +
      '.mtf-pill.bull-pre{background:#f0f9f5;color:#3da35d}' +
      '.mtf-pill.bull-pre .mtf-dot{background:#66bb6a}' +
      '.mtf-pill.bear-full{background:#fdf1f1;color:#f23645;border-color:#f23645}' +
      '.mtf-pill.bear-full .mtf-dot{background:#f23645}' +
      '.mtf-pill.bear-pre{background:#fff4f4;color:#e05050}' +
      '.mtf-pill.bear-pre .mtf-dot{background:#ff8a80}' +
      '.mtf-pill.unsupported{opacity:.4;cursor:not-allowed}' +
      /* command palette */
      '#cmdPaletteBackdrop{position:fixed;inset:0;z-index:20000;background:rgba(0,0,0,.28);display:flex;align-items:flex-start;justify-content:center;padding-top:80px}' +
      '#cmdPaletteDialog{background:#FFFDEA;border:1px solid #d0c8a0;border-radius:10px;box-shadow:0 8px 40px rgba(0,0,0,.18);width:100%;max-width:560px;overflow:hidden}' +
      '.cmd-search-wrap{display:flex;align-items:center;padding:12px 14px;border-bottom:1px solid #e8e0c0;gap:8px}' +
      '.cmd-search-wrap svg{color:#999;flex-shrink:0}' +
      '#cmdInput{flex:1;border:none;outline:none;background:none;font-size:15px;color:#1a1a2e;min-width:0}' +
      '.cmd-list{max-height:360px;overflow-y:auto;padding:4px 0}' +
      '.cmd-item{display:flex;align-items:center;gap:10px;padding:8px 14px;cursor:pointer;color:#333;font-size:13px}' +
      '.cmd-item:hover,.cmd-item.selected{background:#f5f0e0;color:#2962ff}' +
      '.cmd-item-icon{width:18px;flex-shrink:0;color:#888;display:flex;align-items:center}' +
      '.cmd-item-label{flex:1}' +
      '.cmd-item-kbd{font-size:11px;color:#aaa;font-family:monospace}' +
      '.cmd-group-title{font-size:10px;font-weight:700;color:#bbb;letter-spacing:.8px;padding:6px 14px 2px;text-transform:uppercase}' +
      '.cmd-empty{padding:20px 14px;color:#aaa;font-size:13px;text-align:center}' +
      /* backtest badge */
      '#backtestClearBadge{position:absolute;top:48px;left:50%;transform:translateX(-50%);z-index:100;background:rgba(255,253,234,.92);border:1px solid #d0c8a0;border-radius:20px;padding:3px 14px;font-size:12px;color:#555;cursor:pointer;display:none;backdrop-filter:blur(4px);white-space:nowrap}' +
      '#backtestClearBadge:hover{background:#fdf0d0}' +
      /* ws dot */
      '.ws-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#bbb;margin-left:5px;vertical-align:middle;transition:background .4s;flex-shrink:0}' +
      '.ws-dot.connected{background:#089981}';
    document.head.appendChild(s);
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
      cmdBtn.onclick = function () { openCommandPalette(); };
      if (spacer) toolbar.insertBefore(cmdBtn, spacer);
      else toolbar.appendChild(cmdBtn);
    }

    /* WS dot */
    if (!$('wsStatusDot')) {
      var wsDot = document.createElement('span');
      wsDot.id = 'wsStatusDot'; wsDot.className = 'ws-dot'; wsDot.title = 'WS \u672a\u8fde\u63a5';
      var statusEl = $('status');
      if (statusEl && statusEl.parentNode) {
        statusEl.parentNode.insertBefore(wsDot, statusEl.nextSibling);
      } else if (spacer) {
        toolbar.insertBefore(wsDot, spacer);
      } else {
        toolbar.appendChild(wsDot);
      }
    }
  }

  function injectMtfStrip() {
    var overlay = $('chartHeaderOverlay');
    if (!overlay || $('mtfStrip')) return;
    var strip = document.createElement('div');
    strip.id = 'mtfStrip';
    overlay.appendChild(strip);
  }

  function injectZenExitBtn() {
    if ($('zenExitBtn')) return;
    var btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'zenExitBtn';
    btn.textContent = '\u9000\u51fa\u4e13\u6ce8\u6a21\u5f0f (Alt+Z)';
    btn.onclick = function () { toggleZenMode(); };
    document.body.appendChild(btn);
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

    injectStyles();
    injectTopbarButtons();
    injectMtfStrip();
    injectZenExitBtn();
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
      if (e.key === 'Escape' && zenActive && !cmdPaletteOpen) {
        var dlgs = document.querySelectorAll('dialog:not([hidden]),[role="dialog"]:not([hidden])');
        var hasOther = false;
        for (var di = 0; di < dlgs.length; di++) {
          if (dlgs[di].getClientRects().length > 0) { hasOther = true; break; }
        }
        if (!hasOther) { e.preventDefault(); toggleZenMode(); }
      }
    }, true);

    /* ChartSite event wiring */
    CS.onEvent('symbolChanged', function (d) {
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

    CS.onEvent('barsLoaded', function (d) {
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
