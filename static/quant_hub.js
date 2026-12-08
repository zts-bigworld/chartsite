/* ChartSite P4 — quant_hub.js
   量化与分析中心 (Quant Hub) — 8 workbench tabs
   Alt+Q shortcut · #quantHubTrigger · ChartSite.openQuantHub() API */
(function () {
  'use strict';

  /* ── Helpers ─────────────────────────────────────────────────────── */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m];
    });
  }
  function fmt(n, d) {
    if (n == null || n !== n) return '--';
    return Number(n).toFixed(d == null ? 2 : d);
  }
  function fmtPct(n) {
    if (n == null || n !== n) return '--';
    return (n * 100).toFixed(2) + '%';
  }
  function fmtPctVal(n) {
    if (n == null || n !== n) return '--';
    return Number(n).toFixed(2) + '%';
  }
  function fmtNum(n) {
    if (n == null || n !== n) return '--';
    var a = Math.abs(n);
    if (a >= 1e12) return (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9)  return (n / 1e9).toFixed(2)  + 'B';
    if (a >= 1e6)  return (n / 1e6).toFixed(2)  + 'M';
    if (a >= 1e3)  return (n / 1e3).toFixed(2)  + 'K';
    return Number(n).toFixed(2);
  }
  function ce(tag, cls) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    return el;
  }
  function svgI(name, size) {
    var CI = window.ChartSiteIcons;
    return CI ? CI.svg(name, size || 14) : '';
  }
  function colorForChange(c) {
    if (c > 5)  return '#089981';
    if (c > 2)  return '#26a69a';
    if (c > 0)  return '#66bb6a';
    if (c === 0) return '#a0a0b0';
    if (c > -2) return '#ef5350';
    if (c > -5) return '#e53935';
    return '#f23645';
  }
  function interpolateColor(c) {
    /* c in percent (e.g. -8..+8); 0 = neutral grey, positive = green, negative = red */
    var t = Math.min(Math.abs(c) / 5, 1);
    var r, g, b;
    if (c >= 0) {
      r = Math.round(226 - t * 218); g = Math.round(228 - t * 75); b = Math.round(234 - t * 105);
    } else {
      r = Math.round(226 + t * 16);  g = Math.round(228 - t * 174); b = Math.round(234 - t * 165);
    }
    return '#' + ('0' + Math.max(0,Math.min(255,r)).toString(16)).slice(-2) +
                 ('0' + Math.max(0,Math.min(255,g)).toString(16)).slice(-2) +
                 ('0' + Math.max(0,Math.min(255,b)).toString(16)).slice(-2);
  }
  function lumOk(hex) {
    var r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16);
    return (0.299*r + 0.587*g + 0.114*b) > 128 ? '#131722' : '#fff';
  }
  /**
   * Render warm-cream shimmer skeleton rows for initial loading states.
   * @param {number} rows - Number of shimmer bars to render
   */
  function skeletonHtml(rows) {
    var widths = ['wide', 'mid', 'narrow', 'wide', 'mid'];
    var html = '<div class="qh-skel-wrap">';
    for (var i = 0; i < (rows || 4); i++) {
      html += '<div class="qh-skel-row ' + widths[i % widths.length] + '"></div>';
    }
    return html + '</div>';
  }
  function csApi(url, opts) {
    var CS = window.ChartSite;
    if (CS && CS.api) return CS.api(url, opts);
    return fetch(url, opts).then(function(r) {
      if (!r.ok) return r.json().then(function(e) { throw new Error(e.detail || r.statusText); });
      return r.json();
    });
  }
  /* ── Tab definitions ─────────────────────────────────────────── */
  var TABS = [
    { id: 'backtest',  label: '\u7b56\u7565\u56de\u6d4b',    icon: 'backtest'  },
    { id: 'radar',     label: '\u4fe1\u53f7\u96f7\u8fbe',    icon: 'radar'     },
    { id: 'heatmap',   label: '\u5e02\u573a\u70ed\u529b\u56fe', icon: 'heatmap' },
    { id: 'rrg',       label: '\u677f\u5757\u8f6e\u52a8 RRG', icon: 'rrg'      },
    { id: 'macro',     label: '\u5b8f\u89c2\u9a7e\u9a76\u8231', icon: 'macro'  },
    { id: 'portfolio', label: '\u6301\u4ed3\u8d26\u672c',    icon: 'portfolio' },
    { id: 'journal',   label: '\u590d\u76d8\u65e5\u8bb0',    icon: 'journal'   },
    { id: 'system',    label: '\u5b9e\u65f6\u4e0e\u5907\u4efd', icon: 'backup' },
  ];

  /* ── Modal state ─────────────────────────────────────────────── */
  var modalOpen = false;
  var currentTab = 'backtest';
  var prevFocus = null;
  var panels = {};
  var initialized = false;

  /* ── Open / close ────────────────────────────────────────────── */
  function openModal(tabId, opts) {
    if (!initialized) buildModal();
    var tab = tabId || currentTab || 'backtest';
    if (tab === 'backup') tab = 'system';
    prevFocus = document.activeElement;
    if (!$('quantHubBackdrop')) buildModal();
    document.body.appendChild($('quantHubBackdrop') || buildModal() || $('quantHubBackdrop'));
    var bd = $('quantHubBackdrop');
    bd.removeAttribute('hidden');
    bd.style.display = 'flex';
    modalOpen = true;
    switchTab(tab, opts);
    var closeBtn = $('quantHubClose');
    if (closeBtn) closeBtn.focus();
    document.addEventListener('keydown', onModalKey, true);
  }

  function closeModal() {
    var bd = $('quantHubBackdrop');
    if (bd) { bd.style.display = 'none'; }
    modalOpen = false;
    document.removeEventListener('keydown', onModalKey, true);
    if (prevFocus && prevFocus.focus) { try { prevFocus.focus(); } catch (_) {} }
  }

  function onModalKey(e) {
    if (!modalOpen) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeModal(); return; }
    if (e.key === 'Tab') {
      var modal = $('quantHubModal');
      if (!modal) return;
      var focusable = Array.from(modal.querySelectorAll(
        'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
      ));
      if (focusable.length < 2) return;
      var first = focusable[0], last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }

  /* ── Build modal DOM once ────────────────────────────────────── */
  function buildModal() {
    initialized = true;
    var bd = ce('div');
    bd.id = 'quantHubBackdrop';
    bd.setAttribute('role', 'presentation');
    bd.style.display = 'none';

    var modal = ce('div');
    modal.id = 'quantHubModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '\u91cf\u5316\u4e0e\u5206\u6790\u4e2d\u5fc3');

    /* header / tab nav */
    var head = ce('div', 'qh-head');
    var nav  = ce('div', 'qh-nav');
    nav.setAttribute('role', 'tablist');
    TABS.forEach(function(tab) {
      var btn = ce('button', 'qh-nav-btn');
      btn.id   = 'qhTab-' + tab.id;
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', 'false');
      btn.setAttribute('aria-controls', 'qhPanel-' + tab.id);
      btn.setAttribute('data-tab', tab.id);
      btn.innerHTML = svgI(tab.icon, 14) + '<span>' + esc(tab.label) + '</span>';
      btn.onclick = function () { switchTab(tab.id, {}); };
      nav.appendChild(btn);
    });
    var closeBtn = ce('button', 'qh-close');
    closeBtn.id = 'quantHubClose';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '\u5173\u95ed');
    closeBtn.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9m0-9l-9 9"/></svg>';
    closeBtn.onclick = closeModal;
    head.appendChild(nav);
    head.appendChild(closeBtn);

    /* body with panels */
    var body = ce('div', 'qh-body');
    body.id = 'quantHubBody';
    TABS.forEach(function(tab) {
      var panel = ce('div', 'qh-panel');
      panel.id = 'qhPanel-' + tab.id;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', 'qhTab-' + tab.id);
      panels[tab.id] = panel;
      body.appendChild(panel);
    });

    modal.appendChild(head);
    modal.appendChild(body);
    bd.appendChild(modal);

    /* click backdrop to close */
    bd.addEventListener('pointerdown', function (e) {
      if (e.target === bd) closeModal();
    });

    document.body.appendChild(bd);

    /* build all tab contents eagerly */
    buildBacktest(panels['backtest']);
    buildRadar(panels['radar']);
    buildHeatmap(panels['heatmap']);
    buildRrg(panels['rrg']);
    buildMacro(panels['macro']);
    buildPortfolio(panels['portfolio']);
    buildJournal(panels['journal']);
    buildSystem(panels['system']);
    return bd;
  }

  function switchTab(tabId, opts) {
    currentTab = tabId;
    TABS.forEach(function (tab) {
      var btn   = $('qhTab-'   + tab.id);
      var panel = $('qhPanel-' + tab.id);
      var on = tab.id === tabId;
      if (btn)   { btn.className   = 'qh-nav-btn' + (on ? ' on' : ''); btn.setAttribute('aria-selected', on ? 'true' : 'false'); }
      if (panel) { panel.className = 'qh-panel'   + (on ? ' on' : ''); }
    });
    /* lazy-load data */
    if (tabId === 'radar')     loadRadarHits();
    if (tabId === 'heatmap')   loadHeatmap();
    if (tabId === 'rrg')       loadRrg();
    if (tabId === 'macro')     loadMacro();
    if (tabId === 'portfolio') loadPortfolio();
    if (tabId === 'journal')   loadJournalList();
    if (tabId === 'system')    loadSystemStatus();
    if (opts && opts.symbol)   btState.symbol = opts.symbol;
  }
  /* TAB 1 backtest marker */
  /* ════════════════════════════════════════════════════════════════
     TAB 1 — 策略回测
  ════════════════════════════════════════════════════════════════ */
  var btState = { running: false, result: null, symbol: '' };

  function buildBacktest(panel) {
    panel.innerHTML = '';
    var CS = window.ChartSite;
    var st = CS && CS.getState ? CS.getState() : {};
    btState.symbol = st.symbol || '';
    var curCode = btState.symbol ? btState.symbol.split(':').pop() : '--';

    var ctrl = ce('div', 'qh-controls');
    ctrl.innerHTML =
      '<span class="qh-ctrl-label">\u54c1\u79cd</span>' +
      '<button type="button" id="btSymBtn" class="qh-btn">' + esc(curCode) + '</button>' +
      '<span class="qh-ctrl-label">\u5468\u671f</span>' +
      '<select id="btInterval" class="qh-sel"><option value="1h">1h</option><option value="4h">4h</option><option value="1d" selected>1d</option><option value="1w">1w</option></select>' +
      '<span class="qh-ctrl-label">\u7b56\u7565</span>' +
      '<select id="btStrategy" class="qh-sel">' +
        '<option value="dif_cci_resonance">DIF CCI \u5171\u632f</option>' +
        '<option value="ema_tunnel_breakout">EMA \u9699\u9053\u7a81\u7834</option>' +
        '<option value="rsi_mean_reversion">RSI \u5747\u5024\u56de\u5f52</option>' +
        '<option value="donchian_breakout">\u5510\u5947\u5b89\u7a81\u7834</option>' +
      '</select>' +
      '<span class="qh-ctrl-label">\u65b9\u5411</span>' +
      '<select id="btSide" class="qh-sel"><option value="long_short">\u591a\u7a7a\u53cc\u5411</option><option value="long_only">\u4ec5\u505a\u591a</option></select>' +
      '<span class="qh-ctrl-label">\u8d44\u91d1</span>' +
      '<input id="btCapital" type="number" class="qh-inp" value="100000" min="1000" style="width:88px">' +
      '<span class="qh-ctrl-label">\u6b62\u635f%</span>' +
      '<input id="btSL" type="number" class="qh-inp" value="0" min="0" max="50" style="width:52px">' +
      '<span class="qh-ctrl-label">\u6b62\u76c8%</span>' +
      '<input id="btTP" type="number" class="qh-inp" value="0" min="0" max="200" style="width:52px">' +
      '<span class="qh-ctrl-label">\u8d77\u59cb\u65e5\u671f</span>' +
      '<input id="btStart" type="date" class="qh-inp" value="' + btDefaultStart() + '">' +
      '<button type="button" id="btRunBtn" class="qh-btn primary">\u25b6 \u8fd0\u884c\u56de\u6d4b</button>';

    var kpiGrid = ce('div', 'qh-kpi-grid');
    kpiGrid.id = 'btKpiGrid';
    kpiGrid.style.display = 'none';
    var kpiDefs = [
      {id:'btKpi0', label:'\u603b\u6536\u76ca\u7387 vs \u57fa\u51c6'},
      {id:'btKpi1', label:'\u5e74\u5316 CAGR'},
      {id:'btKpi2', label:'\u80dc\u7387'},
      {id:'btKpi3', label:'\u76c8\u4e8f\u6bd4 PF'},
      {id:'btKpi4', label:'\u6700\u5927\u56de\u64a4'},
      {id:'btKpi5', label:'\u590f\u666e\u6bd4\u7387'},
    ];
    kpiDefs.forEach(function (k) {
      var card = ce('div', 'qh-kpi-card');
      card.innerHTML = '<div class="qh-kpi-label">' + esc(k.label) + '</div>' +
        '<div class="qh-kpi-value" id="' + k.id + '">--</div>' +
        '<div class="qh-kpi-sub" id="' + k.id + 'sub"></div>';
      kpiGrid.appendChild(card);
    });

    var chartWrap = ce('div', 'qh-svg-wrap');
    chartWrap.id = 'btChartWrap';
    chartWrap.style.minHeight = '200px';
    chartWrap.innerHTML = skeletonHtml(5) + '<div class="qh-chart-placeholder" style="display:none">\u8fd0\u884c\u56de\u6d4b\u540e\u67e5\u770b\u51c0\u503c\u66f2\u7ebf</div>';
    var ttEl = ce('div', 'qh-tooltip'); ttEl.id = 'btTooltip';
    chartWrap.appendChild(ttEl);

    var actionBar = ce('div', 'qh-controls');
    actionBar.id = 'btActionBar';
    actionBar.style.display = 'none';
    actionBar.innerHTML = '<button type="button" id="btMarkersBtn" class="qh-btn primary">' + svgI('indicator', 13) + ' \u5728\u4e3b\u56fe\u6807\u6ce8\u4e70\u5356\u70b9</button>';

    var tradeWrap = ce('div', 'qh-table-wrap');
    tradeWrap.id = 'btTradeWrap';
    tradeWrap.style.display = 'none';
    tradeWrap.innerHTML = '<table class="qh-table"><thead><tr><th>\u5f00\u4ed3\u65e5\u671f</th><th>\u5e73\u4ed3\u65e5\u671f</th><th>\u65b9\u5411</th><th>\u5f00/\u5e73\u4ef7\u683c</th><th>\u6301\u4ed3</th><th>\u76c8\u4e8f</th></tr></thead><tbody id="btTradeTbody"></tbody></table>';

    panel.appendChild(ctrl);
    panel.appendChild(kpiGrid);
    panel.appendChild(chartWrap);
    panel.appendChild(actionBar);
    panel.appendChild(tradeWrap);

    setTimeout(function () {
      var runBtn = $('btRunBtn');
      if (runBtn) runBtn.onclick = runBacktest;
      var symBtn = $('btSymBtn');
      if (symBtn) symBtn.onclick = function () {
        var CS2 = window.ChartSite;
        CS2 && CS2.openSymbolSearch && CS2.openSymbolSearch({
          title: '\u9009\u62e9\u56de\u6d4b\u54c1\u79cd', mode: 'choose',
          onSelect: function (item) {
            btState.symbol = item.symbol;
            symBtn.textContent = item.symbol.split(':').pop();
          }
        });
      };
      var markBtn = $('btMarkersBtn');
      if (markBtn) markBtn.onclick = function () {
        var CS2 = window.ChartSite;
        if (btState.result && btState.result.trades) {
          CS2 && CS2.renderBacktestMarkers && CS2.renderBacktestMarkers(btState.result.trades, btState.result.strategy);
          closeModal();
        }
      };
    }, 0);
  }

  function btDefaultStart() {
    var d = new Date(); d.setFullYear(d.getFullYear() - 2);
    return d.toISOString().slice(0, 10);
  }

  function runBacktest() {
    if (btState.running) return;
    var CS = window.ChartSite;
    var sym = btState.symbol || (CS && CS.getState ? CS.getState().symbol : '') || '';
    if (!sym) { alert('\u8bf7\u5148\u9009\u62e9\u54c1\u79cd'); return; }
    btState.running = true;
    var runBtn = $('btRunBtn');
    if (runBtn) { runBtn.disabled = true; runBtn.textContent = '\u8fd0\u884c\u4e2d...'; }
    var payload = {
      symbol: sym,
      interval:        ($('btInterval') || {}).value || '1d',
      strategy:        ($('btStrategy') || {}).value || 'dif_cci_resonance',
      side_mode:       ($('btSide')     || {}).value || 'long_short',
      initial_capital: parseFloat(($('btCapital') || {}).value) || 100000,
      stop_loss_pct:   parseFloat(($('btSL')      || {}).value) || 0,
      take_profit_pct: parseFloat(($('btTP')      || {}).value) || 0,
      start_date:      ($('btStart') || {}).value || '',
    };
    csApi('/api/backtest', { method: 'POST', body: JSON.stringify(payload), headers: {'Content-Type':'application/json'} })
      .then(function (data) { btState.result = data; renderBtResult(data); })
      .catch(function (err) { alert('\u56de\u6d4b\u5931\u8d25: ' + ((err && err.message) || '')); })
      .finally(function () {
        btState.running = false;
        var rb = $('btRunBtn');
        if (rb) { rb.disabled = false; rb.textContent = '\u25b6 \u8fd0\u884c\u56de\u6d4b'; }
      });
  }

  function renderBtResult(data) {
    var kpiGrid = $('btKpiGrid');
    if (kpiGrid) {
      kpiGrid.style.display = '';
      var m = data.metrics || data;
      var totRet = m.totalReturnPct != null ? m.totalReturnPct : m.total_return;
      var bmRet  = m.benchmarkReturnPct != null ? m.benchmarkReturnPct : m.benchmark_return;
      var cagr   = m.cagrPct != null ? m.cagrPct : m.cagr;
      var winR   = m.winRatePct != null ? m.winRatePct : m.win_rate;
      var pf     = m.profitFactor != null ? m.profitFactor : m.profit_factor;
      var maxDD  = m.maxDrawdownPct != null ? m.maxDrawdownPct : m.max_drawdown;
      var fmtRet = m.totalReturnPct != null ? fmtPctVal : fmtPct;
      var fmtCagr = m.cagrPct != null ? fmtPctVal : fmtPct;
      var fmtWin = m.winRatePct != null ? fmtPctVal : fmtPct;
      var fmtDd  = m.maxDrawdownPct != null ? fmtPctVal : fmtPct;
      var kpiVals = [
        { v: fmtRet(totRet), sub: '\u57fa\u51c6: ' + (m.benchmarkReturnPct != null ? fmtPctVal(bmRet) : fmtPct(bmRet)) + ' \u00b7 ' + (m.tradeCount != null ? m.tradeCount : (data.trades || []).length) + '\u7b14', cls: (totRet >= 0) ? 'up' : 'down' },
        { v: fmtCagr(cagr),  sub: '', cls: (cagr >= 0) ? 'up' : 'down' },
        { v: fmtWin(winR),   sub: m.avgHoldBars != null ? ('\u5747\u6301 ' + Number(m.avgHoldBars).toFixed(1) + ' \u6839') : '', cls: '' },
        { v: fmt(pf),        sub: '', cls: ((pf || 0) >= 1) ? 'up' : 'down' },
        { v: fmtDd(maxDD),   sub: '', cls: 'down' },
        { v: fmt(m.sharpe),  sub: '', cls: ((m.sharpe || 0) >= 1) ? 'up' : 'down' },
      ];
      kpiVals.forEach(function (k, i) {
        var el = $('btKpi' + i);
        if (el) { el.textContent = k.v; el.className = 'qh-kpi-value' + (k.cls ? ' ' + k.cls : ''); }
        var sub = $('btKpi' + i + 'sub');
        if (sub) sub.textContent = k.sub || '';
      });
    }
    var wrap = $('btChartWrap');
    if (wrap) {
      Array.from(wrap.childNodes).forEach(function (c) { if (c.id !== 'btTooltip') wrap.removeChild(c); });
      var tt = $('btTooltip') || (function () { var t = ce('div','qh-tooltip'); t.id='btTooltip'; wrap.appendChild(t); return t; }());
      drawEquityCurve(wrap, data, tt);
    }
    var ab = $('btActionBar');  if (ab) ab.style.display = '';
    var tw = $('btTradeWrap');  if (tw) tw.style.display = '';
    var tb = $('btTradeTbody'); if (tb && Array.isArray(data.trades)) {
      tb.innerHTML = '';
      data.trades.slice().reverse().slice(0, 300).forEach(function (t) {
        var isLong = t.side === 'long' || t.type === 'buy' || t.side === 'buy' || t.action === 'buy';
        var pnl = t.pnl != null ? t.pnl : (t.profit || 0);
        var pnlPct = t.pnlPct != null ? (' (' + (t.pnlPct >= 0 ? '+' : '') + Number(t.pnlPct).toFixed(2) + '%)') : '';
        var entryDate = t.entryTs ? new Date(t.entryTs).toLocaleDateString() : (t.date || '--');
        var exitDate = t.exitTs ? new Date(t.exitTs).toLocaleDateString() : '--';
        var priceText = (t.entryPrice != null && t.exitPrice != null)
          ? (fmt(t.entryPrice) + ' \u2192 ' + fmt(t.exitPrice))
          : fmt(t.price);
        var holdText = t.holdBars != null ? (t.holdBars + '\u6839') : fmt(t.qty || t.quantity || 1, 2);
        var tr = ce('tr');
        tr.innerHTML = '<td>' + esc(entryDate) + '</td><td>' + esc(exitDate) + '</td>' +
          '<td class="' + (isLong ? 'qh-up' : 'qh-down') + '">' + (isLong ? '\u505a\u591a' : '\u505a\u7a7a') + '</td>' +
          '<td>' + esc(priceText) + '</td><td>' + esc(holdText) + '</td>' +
          '<td class="' + (pnl >= 0 ? 'qh-up' : 'qh-down') + '">' + (pnl >= 0 ? '+' : '') + fmt(pnl) + esc(pnlPct) + '</td>';
        tb.appendChild(tr);
      });
    }
  }

  function drawEquityCurve(container, data, tooltip) {
    var W = 800, topH = 180, ddH = 48, H = topH + ddH;
    var PL = 50, PR = 10, PT = 10;
    var innerW = W - PL - PR, innerTopH = topH - PT;
    var ns = 'http://www.w3.org/2000/svg';
    var eq = data.equityCurve || data.equity_curve || [];
    if (!eq.length) {
      var p = ce('p'); p.style.cssText = 'text-align:center;color:#bbb;padding:40px';
      p.textContent = '\u6682\u65e0\u51c0\u503c\u6570\u636e'; container.insertBefore(p, tooltip); return;
    }
    var eqV = eq.map(function (d) { return d.equity != null ? d.equity : (d.value || d.v || 0); });
    var bmV = eq.map(function (d) { return d.benchmark != null ? d.benchmark : (d.bm || eqV[0]); });
    var ddV = eq.map(function (d) {
      if (d.drawdownPct != null) return Math.abs(d.drawdownPct);
      return Math.abs((d.drawdown || d.dd || 0) * 100);
    });
    var dates = eq.map(function (d) {
      if (d.date || d.t) return d.date || d.t;
      if (d.ts) return new Date(d.ts).toISOString().slice(0, 10);
      return '';
    });
    var allV = eqV.concat(bmV);
    var minV = Math.min.apply(null, allV), maxV = Math.max.apply(null, allV);
    var rangeV = maxV - minV || 1;
    var maxDD = Math.max.apply(null, ddV) || 0.001;
    var n = eq.length;
    function xOf(i) { return PL + (i / (n - 1 || 1)) * innerW; }
    function yEq(v) { return PT + (1 - (v - minV) / rangeV) * innerTopH; }
    function yDD(v) { return topH + (v / maxDD) * (ddH - 4); }
    var eqPath = eqV.map(function (v, i) { return (i ? 'L' : 'M') + xOf(i).toFixed(1) + ' ' + yEq(v).toFixed(1); }).join('');
    var bmPath = bmV.map(function (v, i) { return (i ? 'L' : 'M') + xOf(i).toFixed(1) + ' ' + yEq(v).toFixed(1); }).join('');
    var ddPath = 'M' + PL + ' ' + topH +
      ddV.map(function (v, i) { return 'L' + xOf(i).toFixed(1) + ' ' + yDD(v).toFixed(1); }).join('') +
      'L' + xOf(n-1).toFixed(1) + ' ' + topH + 'Z';
    var svg = document.createElementNS(ns, 'svg');
    svg.id = 'btChartSvg';
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.style.cssText = 'width:100%;height:100%;display:block;cursor:crosshair';
    function mkEl(tag, attrs) {
      var el = document.createElementNS(ns, tag);
      Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
      return el;
    }
    for (var gi = 0; gi <= 3; gi++) {
      var yg = PT + gi / 3 * innerTopH;
      svg.appendChild(mkEl('line', {x1:PL, y1:yg.toFixed(1), x2:W-PR, y2:yg.toFixed(1), stroke:'#f0ead0', 'stroke-width':'1'}));
      var tg = document.createElementNS(ns, 'text');
      tg.setAttribute('x', PL - 3); tg.setAttribute('y', (yg + 3).toFixed(1));
      tg.setAttribute('text-anchor', 'end'); tg.setAttribute('fill', '#aaa'); tg.setAttribute('font-size', '10');
      tg.textContent = fmtNum(maxV - gi / 3 * rangeV); svg.appendChild(tg);
    }
    svg.appendChild(mkEl('line', {x1:PL, y1:topH, x2:W-PR, y2:topH, stroke:'#e0d9c0', 'stroke-width':'1'}));
    svg.appendChild(mkEl('path', {d:ddPath, fill:'rgba(242,54,69,.12)'}));
    svg.appendChild(mkEl('path', {d:bmPath, fill:'none', stroke:'#b2b5be', 'stroke-width':'1.5', 'stroke-dasharray':'5 4'}));
    svg.appendChild(mkEl('path', {d:eqPath, fill:'none', stroke:'#2962ff', 'stroke-width':'2'}));
    var hLine = mkEl('line', {x1:'0', y1:'0', x2:'0', y2:H, stroke:'#2962ff', 'stroke-width':'1', 'stroke-dasharray':'3 3'});
    hLine.style.display = 'none'; svg.appendChild(hLine);
    var hDot = mkEl('circle', {r:'4', fill:'#2962ff', stroke:'#fff', 'stroke-width':'2'});
    hDot.style.display = 'none'; svg.appendChild(hDot);
    var hitRect = mkEl('rect', {x:PL, y:0, width:innerW, height:H, fill:'transparent'});
    svg.appendChild(hitRect);
    hitRect.addEventListener('mousemove', function (e) {
      var rect = svg.getBoundingClientRect();
      var mx = (e.clientX - rect.left) * W / (rect.width || 1);
      var idx = Math.max(0, Math.min(n - 1, Math.round((mx - PL) / innerW * (n - 1))));
      var x = xOf(idx), y = yEq(eqV[idx]);
      hLine.setAttribute('x1', x.toFixed(1)); hLine.setAttribute('x2', x.toFixed(1)); hLine.style.display = '';
      hDot.setAttribute('cx', x.toFixed(1));  hDot.setAttribute('cy', y.toFixed(1));  hDot.style.display = '';
      if (tooltip) {
        tooltip.innerHTML = '<strong>' + esc(dates[idx]) + '</strong><br>' +
          '\u51c0\u503c: ' + fmtNum(eqV[idx]) + '&nbsp;\u57fa\u51c6: ' + fmtNum(bmV[idx]) +
          '<br>\u56de\u64a4: -' + fmtPctVal(ddV[idx]);
        tooltip.style.display = 'block';
        var cr = container.getBoundingClientRect();
        var tx = e.clientX - cr.left + 12;
        if (tx + 170 > cr.width) tx = e.clientX - cr.left - 180;
        tooltip.style.left = tx + 'px'; tooltip.style.top = (e.clientY - cr.top - 8) + 'px';
      }
    });
    hitRect.addEventListener('mouseleave', function () {
      hLine.style.display = 'none'; hDot.style.display = 'none';
      if (tooltip) tooltip.style.display = 'none';
    });
    container.insertBefore(svg, tooltip);
  }

  /* ════════════════════════════════════════════════════════════════
     TAB 2 — 信号雷达
  ════════════════════════════════════════════════════════════════ */
  var radarState = { scanning: false, hits: [], rules: [] };
  var RADAR_UNIVERSES = [
    { v:'watchlist',     l:'\u89c2\u5bdf\u6e05\u5355' },
    { v:'us_sector_etf', l:'\u7f8e\u80a111\u5927\u884c\u4e1aETF' },
    { v:'spx_top',       l:'SPX500\u7cbe\u9009' },
    { v:'hs300_top',     l:'\u6caa\u6df3300\u7cbe\u9009' },
    { v:'crypto_top',    l:'\u52a0\u5bc6\u4e3b\u6d41' },
  ];
  var RADAR_CONDS = [
    { v:'dif_cci_bull',     l:'DIF CCI\u591a\u5934\u5171\u632f' },
    { v:'dif_cci_bear',     l:'DIF CCI\u7a7a\u5934\u5171\u632f' },
    { v:'ema_tunnel_break', l:'EMA\u9699\u9053\u7a81\u7834' },
    { v:'breakout20_vol',   l:'20\u65e5\u653e\u91cf\u65b0\u9ad8' },
  ];
  var RADAR_CHANNELS = [
    { v:'feishu',   l:'\u98de\u4e66' },
    { v:'dingtalk', l:'\u9489\u9489' },
    { v:'wecom',    l:'\u4f01\u4e1a\u5fae\u4fe1' },
    { v:'telegram', l:'Telegram' },
    { v:'webhook',  l:'\u901a\u7528 Webhook' },
  ];

  function buildRadar(panel) {
    panel.innerHTML = '';
    var univHtml = '<span class="qh-ctrl-label">\u626b\u63cf\u6c60</span><select id="radarUniverse" class="qh-sel">';
    RADAR_UNIVERSES.forEach(function (u) { univHtml += '<option value="' + u.v + '">' + esc(u.l) + '</option>'; });
    univHtml += '</select>';
    var condHtml = '<span class="qh-ctrl-label">\u4fe1\u53f7</span>';
    RADAR_CONDS.forEach(function (c) {
      condHtml += '<label style="display:inline-flex;align-items:center;gap:3px;font-size:11px">' +
        '<input type="checkbox" class="radarCond" value="' + c.v + '" checked> ' + esc(c.l) + '</label>';
    });
    var ivHtml = '<span class="qh-ctrl-label">\u5468\u671f</span>';
    ['1h','4h','1d'].forEach(function (iv) {
      ivHtml += '<label style="display:inline-flex;align-items:center;gap:3px;font-size:11px">' +
        '<input type="checkbox" class="radarIv" value="' + iv + '"' + (iv === '1d' ? ' checked' : '') + '> ' + iv + '</label>';
    });
    var ctrl = ce('div', 'qh-controls');
    ctrl.innerHTML = univHtml + condHtml + ivHtml +
      '<button type="button" id="radarScanBtn" class="qh-btn primary">' + svgI('radar', 13) + ' \u7acb\u5373\u5168\u5e02\u573a\u626b\u63cf</button>';

    var twoCol = ce('div', 'qh-radar-two-col');

    var leftCol = ce('div', 'qh-radar-col');
    var lt = ce('div', 'qh-radar-col-title'); lt.textContent = '\u547d\u4e2d\u4fe1\u53f7\u5217\u8868';
    var hitsWrap = ce('div', 'qh-table-wrap'); hitsWrap.id = 'radarHitsWrap';
    hitsWrap.innerHTML = '<table class="qh-table" id="radarHitsTable"><thead><tr><th>\u54c1\u79cd</th><th>\u5468\u671f</th><th>\u4fe1\u53f7</th><th>\u65f6\u95f4</th></tr></thead><tbody id="radarHitsTbody"><tr><td colspan="4">' + skeletonHtml(3) + '</td></tr></tbody></table>';
    leftCol.appendChild(lt); leftCol.appendChild(hitsWrap);

    var rightCol = ce('div', 'qh-radar-col');
    var rt = ce('div', 'qh-radar-col-title'); rt.textContent = '\u5b9a\u65f6\u5de1\u68c0\u89c4\u5219\u4e0e\u63a8\u9001\u914d\u7f6e';
    var rulesWrap = ce('div', 'qh-table-wrap'); rulesWrap.id = 'radarRulesWrap';
    rulesWrap.innerHTML = '<table class="qh-table"><thead><tr><th>\u626b\u63cf\u6c60</th><th>\u5468\u671f</th><th>\u6e20\u9053</th><th></th></tr></thead><tbody id="radarRulesTbody"><tr><td colspan="4">' + skeletonHtml(2) + '</td></tr></tbody></table>';

    var addForm = ce('div', 'qh-controls');
    addForm.style.cssText = 'margin-top:8px;flex-wrap:wrap;gap:6px';
    var univSel2 = '<select id="ruleUniverse" class="qh-sel"><option value="">\u626b\u63cf\u6c60</option>';
    RADAR_UNIVERSES.forEach(function (u) { univSel2 += '<option value="' + u.v + '">' + esc(u.l) + '</option>'; });
    univSel2 += '</select>';
    var chanSel = '<select id="ruleChannel" class="qh-sel"><option value="">\u6e20\u9053</option>';
    RADAR_CHANNELS.forEach(function (c) { chanSel += '<option value="' + c.v + '">' + esc(c.l) + '</option>'; });
    chanSel += '</select>';
    addForm.innerHTML = '<input id="ruleName" type="text" class="qh-inp" placeholder="\u89c4\u5219\u540d\u79f0" style="width:110px">' +
      univSel2 + chanSel +
      '<input id="ruleWebhookUrl" type="url" class="qh-inp" placeholder="Webhook URL" style="flex:1;min-width:160px">' +
      '<button type="button" id="addRuleBtn" class="qh-btn">+\u6dfb\u52a0\u89c4\u5219</button>' +
      '<button type="button" id="testWebhookBtn" class="qh-btn">\u53d1\u9001\u6d4b\u8bd5\u901a\u77e5</button>';
    rightCol.appendChild(rt); rightCol.appendChild(rulesWrap); rightCol.appendChild(addForm);

    twoCol.appendChild(leftCol); twoCol.appendChild(rightCol);
    panel.appendChild(ctrl); panel.appendChild(twoCol);

    setTimeout(function () {
      var sb = $('radarScanBtn'); if (sb) sb.onclick = runRadarScan;
      var ab = $('addRuleBtn');   if (ab) ab.onclick = addRadarRule;
      var tb = $('testWebhookBtn'); if (tb) tb.onclick = testWebhook;
    }, 0);
  }

  function loadRadarHits() {
    csApi('/api/radar/hits?limit=100').then(function (hits) {
      radarState.hits = Array.isArray(hits) ? hits : [];
      renderRadarHits(radarState.hits);
    }).catch(function () { renderRadarHits([]); });
    csApi('/api/radar/rules').then(function (rules) {
      radarState.rules = Array.isArray(rules) ? rules : [];
      renderRadarRules(radarState.rules);
    }).catch(function () { renderRadarRules([]); });
  }

  function renderRadarHits(hits) {
    var tbody = $('radarHitsTbody'); if (!tbody) return;
    if (!hits.length) { tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:#aaa;padding:14px">\u6682\u65e0\u547d\u4e2d\u4fe1\u53f7</td></tr>'; return; }
    tbody.innerHTML = '';
    var CS = window.ChartSite;
    var condMap = {};
    RADAR_CONDS.forEach(function (c) { condMap[c.v] = c.l; });
    hits.forEach(function (h) {
      var sig = h.signal_type || (Array.isArray(h.conditions) ? h.conditions.join(', ') : (h.condition || '--'));
      var sigLabel = h.message || condMap[sig] || sig;
      var rawTs = h.hit_ts || h.triggered_at;
      var t = rawTs ? new Date(rawTs < 1e12 ? rawTs * 1000 : rawTs).toLocaleString() : '--';
      var tr = ce('tr'); tr.style.cursor = 'pointer';
      tr.innerHTML = '<td><strong>' + esc((h.symbol || '').split(':').pop()) + '</strong>' +
        (h.name ? ' <small style="color:#888">' + esc(h.name) + '</small>' : '') + '</td>' +
        '<td>' + esc(h.interval || '--') + '</td><td title="' + esc(sigLabel) + '">' + esc(condMap[sig] || sigLabel) + '</td>' +
        '<td style="color:#aaa;font-size:11px">' + esc(t) + '</td>';
      tr.onclick = function () {
        CS && CS.chooseSymbol && CS.chooseSymbol(h.symbol);
        if (h.interval) CS && CS.setInterval && CS.setInterval(h.interval);
        closeModal();
      };
      tbody.appendChild(tr);
    });
  }

  function renderRadarRules(rules) {
    var tbody = $('radarRulesTbody'); if (!tbody) return;
    if (!rules.length) { tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:#aaa;padding:10px">\u6682\u65e0\u89c4\u5219</td></tr>'; return; }
    tbody.innerHTML = '';
    rules.forEach(function (r) {
      var cLabel = (RADAR_CHANNELS.find(function (c) { return c.v === r.channel_type; }) || {}).l || r.channel_type || '--';
      var uLabel = (RADAR_UNIVERSES.find(function (u) { return u.v === r.universe; }) || {}).l || r.universe || '--';
      var tr = ce('tr');
      tr.innerHTML = '<td>' + esc(uLabel) + '</td>' +
        '<td>' + esc((r.intervals || []).join(',')) + '</td>' +
        '<td>' + esc(cLabel) + '</td>' +
        '<td><button type="button" class="qh-btn" style="height:22px;padding:0 7px;font-size:11px">\u5220\u9664</button></td>';
      tr.querySelector('button').onclick = function () { deleteRadarRule(r.id); };
      tbody.appendChild(tr);
    });
  }

  function runRadarScan() {
    if (radarState.scanning) return;
    radarState.scanning = true;
    var sb = $('radarScanBtn'); if (sb) { sb.disabled = true; sb.textContent = '\u626b\u63cf\u4e2d...'; }
    var universe = ($('radarUniverse') || {}).value || 'us_sector_etf';
    var ivs  = Array.from(document.querySelectorAll('.radarIv:checked')).map(function (el) { return el.value; });
    var conds = Array.from(document.querySelectorAll('.radarCond:checked')).map(function (el) { return el.value; });
    if (!ivs.length)   ivs   = ['1d'];
    if (!conds.length) conds = ['dif_cci_bull'];
    csApi('/api/radar/scan', { method:'POST', body:JSON.stringify({universe:universe, intervals:ivs, conditions:conds}), headers:{'Content-Type':'application/json'} })
      .then(function (data) {
        var newHits = (data && Array.isArray(data.hits)) ? data.hits : (Array.isArray(data) ? data : []);
        radarState.hits = newHits.concat(radarState.hits).slice(0, 300);
        renderRadarHits(radarState.hits);
      })
      .catch(function (err) { alert('\u626b\u63cf\u5931\u8d25: ' + ((err && err.message) || '')); })
      .finally(function () {
        radarState.scanning = false;
        var sb2 = $('radarScanBtn'); if (sb2) { sb2.disabled = false; sb2.textContent = '\u26a1 \u7acb\u5373\u5168\u5e02\u573a\u626b\u63cf'; }
      });
  }

  function addRadarRule() {
    var univ = ($('ruleUniverse') || {}).value;
    var chan  = ($('ruleChannel')  || {}).value;
    var url   = ($('ruleWebhookUrl') || {}).value || '';
    var name  = (($('ruleName') || {}).value || '').trim();
    if (!univ || !chan) { alert('\u8bf7\u9009\u62e9\u626b\u63cf\u6c60\u548c\u6e20\u9053'); return; }
    if (!name) {
      var uObj = RADAR_UNIVERSES.find(function (u) { return u.v === univ; });
      name = (uObj ? uObj.l : univ) + ' \u00b7 1d';
    }
    csApi('/api/radar/rules', {
      method:'POST',
      body: JSON.stringify({name:name, universe:univ, channel_type:chan, webhook_url:url, intervals:['1d'], conditions:['dif_cci_bull']}),
      headers:{'Content-Type':'application/json'}
    }).then(function (rule) {
      radarState.rules.push(rule); renderRadarRules(radarState.rules);
      var ui = $('ruleWebhookUrl'); if (ui) ui.value = '';
      var ni = $('ruleName'); if (ni) ni.value = '';
    }).catch(function (err) { alert('\u6dfb\u52a0\u5931\u8d25: ' + ((err && err.message) || '')); });
  }

  function deleteRadarRule(ruleId) {
    if (!confirm('\u786e\u8ba4\u5220\u9664\u6b64\u89c4\u5219\uff1f')) return;
    csApi('/api/radar/rules/' + encodeURIComponent(ruleId), {method:'DELETE'})
      .then(function () {
        radarState.rules = radarState.rules.filter(function (r) { return r.id !== ruleId; });
        renderRadarRules(radarState.rules);
      }).catch(function (err) { alert('\u5220\u9664\u5931\u8d25: ' + ((err && err.message) || '')); });
  }

  function testWebhook() {
    var url  = ($('ruleWebhookUrl') || {}).value;
    var chan = ($('ruleChannel')    || {}).value || 'webhook';
    if (!url) { alert('\u8bf7\u5148\u586b\u5199 Webhook URL'); return; }
    var tb = $('testWebhookBtn'); if (tb) { tb.disabled = true; tb.textContent = '\u53d1\u9001\u4e2d...'; }
    csApi('/api/radar/test-webhook', {
      method:'POST', body:JSON.stringify({webhook_url:url, channel_type:chan}), headers:{'Content-Type':'application/json'}
    }).then(function (data) {
      alert(data && data.ok ? '\u6d4b\u8bd5\u901a\u77e5\u53d1\u9001\u6210\u529f\uff01' : ('\u53d1\u9001\u5931\u8d25: ' + (data && data.detail || '')));
    }).catch(function (err) { alert('\u8bf7\u6c42\u5931\u8d25: ' + ((err && err.message) || '')); })
      .finally(function () { var tb2 = $('testWebhookBtn'); if (tb2) { tb2.disabled = false; tb2.textContent = '\u53d1\u9001\u6d4b\u8bd5\u901a\u77e5'; } });
  }

  /* ════════════════════════════════════════════════════════════════
     TAB 3 — 市场热力图 (Squarified Treemap)
  ════════════════════════════════════════════════════════════════ */
  var hmState = { universe: 'us_spx', loading: false };
  var HM_UNIVERSES = [
    { v:'us_spx',     l:'SPX 500' },
    { v:'us_ndx100',  l:'\u7eb3\u6307 100' },
    { v:'us_11_etf',  l:'\u7f8e\u80a111\u5927\u884c\u4e1aETF' },
    { v:'cn_hs300',   l:'\u6caa\u6df3 300' },
    { v:'cn_sectors', l:'A\u80a1\u884c\u4e1a' },
  ];

  function buildHeatmap(panel) {
    panel.innerHTML = '';
    var ctrl = ce('div', 'qh-controls');
    var capsBtns = HM_UNIVERSES.map(function (u) {
      return '<button type="button" class="qh-btn qh-mkt-cap' + (u.v === hmState.universe ? ' on' : '') + '" data-univ="' + u.v + '">' + esc(u.l) + '</button>';
    }).join('');
    var legend = '<span style="display:flex;align-items:center;gap:5px;font-size:11px;color:#aaa;margin-left:10px">' +
      '<span>\u4e0b\u8dcc</span>' +
      '<span style="display:inline-block;width:60px;height:8px;background:linear-gradient(90deg,#f23645,#e2e4ea,#089981);border-radius:3px"></span>' +
      '<span>\u6da8\u5e45</span></span>';
    ctrl.innerHTML = capsBtns + legend;

    var tmWrap = ce('div', 'qh-treemap-wrap'); tmWrap.id = 'hmTreemap';
    var loadDiv = ce('div');
    loadDiv.id = 'hmLoading';
    loadDiv.style.cssText = 'position:absolute;inset:0;padding:16px;overflow:hidden';
    loadDiv.innerHTML = skeletonHtml(6);
    tmWrap.appendChild(loadDiv);

    panel.appendChild(ctrl);
    panel.appendChild(tmWrap);

    ctrl.querySelectorAll('.qh-mkt-cap').forEach(function (btn) {
      btn.onclick = function () {
        ctrl.querySelectorAll('.qh-mkt-cap').forEach(function (b) { b.classList.remove('on'); });
        btn.classList.add('on');
        hmState.universe = btn.dataset.univ;
        loadHeatmap();
      };
    });

    if (!$('hmTooltip')) {
      var tt = ce('div', 'qh-treemap-tooltip'); tt.id = 'hmTooltip';
      document.body.appendChild(tt);
    }
  }

  function loadHeatmap() {
    if (hmState.loading) return;
    hmState.loading = true;
    var ld = $('hmLoading'); if (ld) ld.style.display = 'flex';
    csApi('/api/heatmap?universe=' + encodeURIComponent(hmState.universe))
      .then(function (data) { renderHeatmap(data); })
      .catch(function () {
        var w = $('hmTreemap');
        if (w) w.innerHTML = '<p style="text-align:center;color:#aaa;padding:40px">\u70ed\u529b\u56fe\u6570\u636e\u52a0\u8f7d\u5931\u8d25</p>';
      })
      .finally(function () {
        hmState.loading = false;
        var ld2 = $('hmLoading'); if (ld2) ld2.style.display = 'none';
      });
  }

  function renderHeatmap(data) {
    var wrap = $('hmTreemap'); if (!wrap) return;
    Array.from(wrap.children).forEach(function (c) { if (c.id !== 'hmLoading') wrap.removeChild(c); });
    var items = [];
    if (Array.isArray(data)) {
      items = data;
    } else if (data && Array.isArray(data.sectors)) {
      data.sectors.forEach(function (sec) {
        if (sec && Array.isArray(sec.items)) {
          sec.items.forEach(function (it) { items.push(it); });
        }
      });
    } else if (data && Array.isArray(data.items)) {
      items = data.items;
    }
    if (!items.length) { wrap.innerHTML = '<p style="text-align:center;color:#aaa;padding:40px">\u6682\u65e0\u6570\u636e</p>'; return; }
    items.sort(function (a, b) {
      return (b.marketCap || b.market_cap || b.value || 1e9) - (a.marketCap || a.market_cap || a.value || 1e9);
    });
    var W = wrap.offsetWidth || 800, H = wrap.offsetHeight || 520;
    if (W < 50) W = 800;
    if (H < 50) H = 520;
    var total = items.reduce(function (s, it) { return s + (it.marketCap || it.market_cap || it.value || 1e9); }, 0);
    var scaled = items.map(function (it) {
      return { item: it, area: (it.marketCap || it.market_cap || it.value || 1e9) / total };
    });
    var layout = squarifyLayout(scaled, 0, 0, W, H);
    var CS = window.ChartSite;
    var tt = $('hmTooltip');
    layout.forEach(function (cell) {
      var it = cell.item;
      if (!it) return;
      var chg = it.change != null ? it.change : (it.pct_change != null ? it.pct_change * 100 : (it.chg || 0));
      chg = Number(chg);
      if (!isFinite(chg)) chg = 0;
      var bg = interpolateColor(chg);
      var fg = lumOk(bg);
      var div = ce('div', 'qh-tm-cell');
      div.style.cssText = 'left:' + cell.x.toFixed(1) + 'px;top:' + cell.y.toFixed(1) + 'px;' +
        'width:' + cell.w.toFixed(1) + 'px;height:' + cell.h.toFixed(1) + 'px;background:' + bg + ';border:1px solid rgba(0,0,0,.07)';
      if (cell.w > 30 && cell.h > 20) {
        var code = it.code || (it.symbol || '').split(':').pop();
        var name = it.name || it.short_name || code;
        var chgStr = (chg >= 0 ? '+' : '') + Number(chg).toFixed(2) + '%';
        var showName = cell.w > 115 && cell.h > 46;
        div.innerHTML = '<span class="qh-tm-label" style="color:' + fg + ';max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(showName ? name : code) + '</span>' +
          (cell.h > 28 ? '<span class="qh-tm-chg" style="color:' + fg + '">' + esc(chgStr) + '</span>' : '');
      }
      div.onmouseenter = function (e) {
        if (!tt) return;
        var pe  = it.pe  != null ? Number(it.pe).toFixed(1)         : '--';
        var roe = it.roe != null ? Number(it.roe).toFixed(1) + '%' : '--';
        tt.innerHTML = '<strong>' + esc(it.code || (it.symbol || '').split(':').pop()) + '</strong> ' + esc(it.name || '') +
          (it.sector ? ' <small style="color:#aaa">(' + esc(it.sector) + ')</small>' : '') + '<br>' +
          '\u73b0\u4ef7: ' + fmt(it.close != null ? it.close : it.price) +
          '&nbsp;&nbsp;\u6da8\u8dcc: <span style="color:' + (chg >= 0 ? '#089981' : '#f23645') + '">' +
          (chg >= 0 ? '+' : '') + Number(chg).toFixed(2) + '%</span><br>' +
          '\u5e02\u5024: ' + fmtNum(it.marketCap || it.market_cap) +
          '&nbsp;PE: ' + esc(pe) + '&nbsp;ROE: ' + esc(roe);
        tt.style.display = 'block';
        positionTip(tt, e.clientX, e.clientY);
      };
      div.onmousemove = function (e) { positionTip(tt, e.clientX, e.clientY); };
      div.onmouseleave = function () { if (tt) tt.style.display = 'none'; };
      div.onclick = function () { CS && CS.chooseSymbol && CS.chooseSymbol(it.symbol); closeModal(); };
      wrap.appendChild(div);
    });
  }

  function positionTip(el, x, y) {
    if (!el) return;
    el.style.left = (x + 14) + 'px'; el.style.top = (y - 10) + 'px';
    var r = el.getBoundingClientRect();
    if (r.right  > window.innerWidth  - 8) el.style.left = (x - r.width - 14) + 'px';
    if (r.bottom > window.innerHeight - 8) el.style.top  = (y - r.height + 10) + 'px';
  }

  /* ── Squarify algorithm ──────────────────────────────────────── */
  function squarifyLayout(scaledItems, x, y, w, h) {
    var out = [];
    if (!scaledItems.length || !w || !h) return out;
    var total = scaledItems.reduce(function (s, d) { return s + d.area; }, 0);
    var pixItems = scaledItems.map(function (d) { return { item: d.item, area: d.area / total * w * h }; });
    squarifyR(pixItems, x, y, w, h, out);
    return out;
  }
  function squarifyR(items, x, y, w, h, out) {
    if (!items.length || w <= 0 || h <= 0) return;
    if (items.length === 1) { out.push({ item: items[0].item, x: x, y: y, w: w, h: h }); return; }
    var vertical = w >= h;
    var side = vertical ? h : w;
    var row = [], i = 0;
    while (i < items.length) {
      var newRow = row.concat([items[i]]);
      if (row.length === 0 || squarifyWorst(newRow, side) <= squarifyWorst(row, side)) { row = newRow; i++; }
      else break;
    }
    var rowArea = row.reduce(function (s, d) { return s + d.area; }, 0);
    var rowDim  = side ? (rowArea / side) : 0;
    if (vertical) {
      squarifyLayoutRow(row, out, x, y, rowDim, h, true);
      squarifyR(items.slice(row.length), x + rowDim, y, w - rowDim, h, out);
    } else {
      squarifyLayoutRow(row, out, x, y, w, rowDim, false);
      squarifyR(items.slice(row.length), x, y + rowDim, w, h - rowDim, out);
    }
  }
  function squarifyLayoutRow(row, out, x, y, w, h, vertical) {
    var rowArea = row.reduce(function (s, d) { return s + d.area; }, 0);
    if (!rowArea) return;
    var pos = vertical ? y : x;
    row.forEach(function (d) {
      var size = (d.area / rowArea) * (vertical ? h : w);
      if (vertical) { out.push({ item: d.item, x: x, y: pos, w: w, h: size }); }
      else          { out.push({ item: d.item, x: pos, y: y, w: size, h: h }); }
      pos += size;
    });
  }
  function squarifyWorst(row, side) {
    var sum = row.reduce(function (s, d) { return s + d.area; }, 0);
    if (!sum) return Infinity;
    var max = row.reduce(function (m, d) { return Math.max(m, d.area); }, 0);
    var min = row.reduce(function (m, d) { return Math.min(m, d.area); }, Infinity);
    var l2 = side * side, s2 = sum * sum;
    return Math.max(l2 * max / s2, s2 / (l2 * min));
  }

  /* ════════════════════════════════════════════════════════════════
     TAB 4 — 板块轮动 RRG
  ════════════════════════════════════════════════════════════════ */
  var rrgState = { group: 'us_sectors', weeks: 8, loading: false };
  var RRG_GROUPS = [
    { v:'us_sectors',     l:'\u7f8e\u80a111\u5927\u884c\u4e1aETF' },
    { v:'global_indices', l:'\u5168\u7403\u4e3b\u8981\u6307\u6570' },
    { v:'crypto_majors',  l:'\u52a0\u5bc6\u4e3b\u6d41' },
    { v:'cn_indices',     l:'A\u80a1\u6838\u5fc3\u6307\u6570' },
  ];

  function buildRrg(panel) {
    panel.innerHTML = '';
    var grpHtml = '<span class="qh-ctrl-label">\u5206\u7ec4</span><select id="rrgGroup" class="qh-sel">';
    RRG_GROUPS.forEach(function (g) { grpHtml += '<option value="' + g.v + '">' + esc(g.l) + '</option>'; });
    grpHtml += '</select>';
    var ctrl = ce('div', 'qh-controls');
    ctrl.innerHTML = grpHtml +
      '<span class="qh-ctrl-label">\u5c3e\u8ff9\u5468\u6570</span>' +
      '<input id="rrgWeeks" type="range" min="4" max="12" value="8" style="width:80px;accent-color:#2962ff">' +
      '<span id="rrgWeeksLbl" style="font-size:12px;color:#555;min-width:18px">8</span>';

    var main = ce('div', 'qh-rrg-wrap');
    var chartDiv = ce('div', 'qh-rrg-chart'); chartDiv.id = 'rrgChart';
    chartDiv.innerHTML = skeletonHtml(6);
    var sideDiv = ce('div', 'qh-rrg-side'); sideDiv.id = 'rrgSide';
    sideDiv.innerHTML = skeletonHtml(4);
    main.appendChild(chartDiv); main.appendChild(sideDiv);
    panel.appendChild(ctrl); panel.appendChild(main);

    setTimeout(function () {
      var wi = $('rrgWeeks'); var wl = $('rrgWeeksLbl');
      if (wi) { wi.oninput = function () { rrgState.weeks = parseInt(this.value); if (wl) wl.textContent = this.value; }; wi.onchange = function () { loadRrg(); }; }
      var gs = $('rrgGroup'); if (gs) gs.onchange = function () { rrgState.group = this.value; loadRrg(); };
    }, 0);
  }

  function loadRrg() {
    if (rrgState.loading) return;
    rrgState.loading = true;
    var cd = $('rrgChart'); if (cd) cd.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#aaa">\u52a0\u8f7d\u4e2d...</div>';
    csApi('/api/rrg?group=' + encodeURIComponent(rrgState.group) + '&weeks=' + rrgState.weeks)
      .then(function (data) { renderRrg(data); })
      .catch(function () { var c = $('rrgChart'); if (c) c.innerHTML = '<p style="text-align:center;color:#aaa;padding:40px">RRG \u6570\u636e\u52a0\u8f7d\u5931\u8d25</p>'; })
      .finally(function () { rrgState.loading = false; });
  }

  function renderRrg(data) {
    var chartDiv = $('rrgChart'), sideDiv = $('rrgSide');
    if (!chartDiv) return;
    var items = (data && (data.items || data.trail || data.trails)) || [];
    if (!Array.isArray(items) || !items.length) {
      chartDiv.innerHTML = '<p style="text-align:center;color:#aaa;padding:40px">\u6682\u65e0\u6570\u636e</p>'; return;
    }
    var ns = 'http://www.w3.org/2000/svg', W = 460, H = 460, CX = W/2, CY = H/2, SC = 170;
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.style.cssText = 'width:100%;height:100%;display:block';
    function mk(tag, attrs) {
      var el = document.createElementNS(ns, tag);
      Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
      return el;
    }
    /* quadrant fills */
    var quads = [
      {x:CX, y:0,  w:CX, h:CY, fill:'rgba(8,153,129,.08)',  label:'\u9886\u5148', ax:'end' },
      {x:CX, y:CY, w:CX, h:CY, fill:'rgba(255,160,0,.08)',  label:'\u8d70\u5f31', ax:'end' },
      {x:0,  y:CY, w:CX, h:CY, fill:'rgba(242,54,69,.08)',   label:'\u843d\u540e', ax:'start'},
      {x:0,  y:0,  w:CX, h:CY, fill:'rgba(41,98,255,.08)',  label:'\u6539\u5584', ax:'start'},
    ];
    quads.forEach(function (q) {
      svg.appendChild(mk('rect', {x:q.x, y:q.y, width:q.w, height:q.h, fill:q.fill}));
      var t = document.createElementNS(ns, 'text');
      t.setAttribute('x', q.ax === 'end' ? q.x + q.w - 7 : q.x + 7);
      t.setAttribute('y', q.y + 15);
      t.setAttribute('text-anchor', q.ax); t.setAttribute('fill', '#bbb'); t.setAttribute('font-size', '11');
      t.textContent = q.label; svg.appendChild(t);
    });
    svg.appendChild(mk('line', {x1:0, y1:CY, x2:W, y2:CY, stroke:'#d0c8a0', 'stroke-width':'1'}));
    svg.appendChild(mk('line', {x1:CX, y1:0, x2:CX, y2:H, stroke:'#d0c8a0', 'stroke-width':'1'}));
    var COLS = ['#2962ff','#089981','#f23645','#ff9800','#9c27b0','#00bcd4','#8bc34a','#ff5722','#607d8b','#e91e63'];
    var CS = window.ChartSite;
    function rrgR(pt, fallback) {
      if (pt && pt.rsRatio != null) return pt.rsRatio;
      if (pt && pt.rs_ratio != null) return pt.rs_ratio;
      if (pt && pt.ratio != null) return pt.ratio;
      return fallback != null ? fallback : 100;
    }
    function rrgM(pt, fallback) {
      if (pt && pt.rsMomentum != null) return pt.rsMomentum;
      if (pt && pt.rs_momentum != null) return pt.rs_momentum;
      if (pt && pt.momentum != null) return pt.momentum;
      return fallback != null ? fallback : 100;
    }
    var maxDelta = 12;
    items.forEach(function (item) {
      var tr = item.trail || item.path || [];
      tr.forEach(function (pt) {
        maxDelta = Math.max(maxDelta, Math.abs(rrgR(pt, 100) - 100), Math.abs(rrgM(pt, 100) - 100));
      });
    });
    maxDelta *= 1.18;
    function txOf(ratio)  { return CX + (ratio - 100) / maxDelta * (CX - 34); }
    function tyOf(mom)    { return CY - (mom - 100)   / maxDelta * (CY - 24); }
    items.forEach(function (item, idx) {
      var trail = item.trail || item.path || [];
      if (!trail.length) return;
      var color = item.color || COLS[idx % COLS.length];
      var pts = trail.map(function (pt) {
        return txOf(rrgR(pt, 100)).toFixed(1) + ',' + tyOf(rrgM(pt, 100)).toFixed(1);
      });
      if (pts.length > 1) svg.appendChild(mk('polyline', {points:pts.join(' '), fill:'none', stroke:color, 'stroke-width':'1.5', 'stroke-opacity':'0.6'}));
      trail.forEach(function (pt, ti) {
        var cx = txOf(rrgR(pt, 100)), cy = tyOf(rrgM(pt, 100));
        var r = ti === trail.length - 1 ? 5 : 2.5;
        var c = mk('circle', {cx:cx.toFixed(1), cy:cy.toFixed(1), r:r, fill:color,
          stroke: ti === trail.length-1 ? '#fff' : 'none', 'stroke-width':'1.5'});
        if (ti === trail.length - 1) {
          c.style.cursor = 'pointer';
          c.onclick = function () { CS && CS.chooseSymbol && CS.chooseSymbol(item.symbol); closeModal(); };
        }
        svg.appendChild(c);
      });
      var last = trail[trail.length - 1];
      var lx = txOf(rrgR(last, item.rsRatio));
      var ly = tyOf(rrgM(last, item.rsMomentum));
      var anchorEnd = lx > W - 52;
      var lbl = document.createElementNS(ns, 'text');
      lbl.setAttribute('x', (lx + (anchorEnd ? -7 : 7)).toFixed(1));
      lbl.setAttribute('y', (ly + 4).toFixed(1));
      if (anchorEnd) lbl.setAttribute('text-anchor', 'end');
      lbl.setAttribute('fill', color); lbl.setAttribute('font-size', '10'); lbl.setAttribute('font-weight', '600');
      lbl.textContent = (item.symbol || item.name || '').split(':').pop().slice(0, 6);
      svg.appendChild(lbl);
    });
    chartDiv.innerHTML = ''; chartDiv.appendChild(svg);
    if (sideDiv) {
      var QUAD_CN = { leading:'\u9886\u5148', weakening:'\u8d70\u5f31', lagging:'\u843d\u540e', improving:'\u6539\u5584' };
      function quadOf(r, m) {
        return r >= 100 && m >= 100 ? '\u9886\u5148' : r >= 100 ? '\u8d70\u5f31' : m >= 100 ? '\u6539\u5584' : '\u843d\u540e';
      }
      var tbl = document.createElement('table'); tbl.className = 'qh-table';
      tbl.innerHTML = '<thead><tr><th>\u54c1\u79cd</th><th>RS-Ratio</th><th>RS-Mom</th><th>\u8c61\u9650</th></tr></thead><tbody></tbody>';
      var tb = tbl.querySelector('tbody');
      items.forEach(function (item, idx) {
        var trail = item.trail || item.path || [];
        if (!trail.length) return;
        var last = trail[trail.length - 1];
        var ratio = rrgR(last, item.rsRatio), mom = rrgM(last, item.rsMomentum);
        var color = item.color || COLS[idx % COLS.length];
        var shortSym = (item.symbol || item.name || '').split(':').pop();
        var qLabel = QUAD_CN[item.quadrant] || item.quadrant || quadOf(ratio, mom);
        var tr = ce('tr'); tr.style.cursor = 'pointer';
        tr.innerHTML = '<td><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:' + color + ';margin-right:4px"></span>' +
          esc(item.name || shortSym) + '</td><td>' + ratio.toFixed(2) + '</td><td>' + mom.toFixed(2) + '</td><td>' + esc(qLabel) + '</td>';
        tr.onclick = function () { if (item.symbol) { CS && CS.chooseSymbol && CS.chooseSymbol(item.symbol); closeModal(); } };
        tb.appendChild(tr);
      });
      sideDiv.innerHTML = '';
      sideDiv.appendChild(tbl);
    }
  }

  /* ════════════════════════════════════════════════════════════════
     TAB 5 — 宏观驾驶舱
  ════════════════════════════════════════════════════════════════ */
  var macroState = { loading: false };

  function buildMacro(panel) {
    panel.innerHTML = '';
    var grid = ce('div', 'qh-macro-grid'); grid.id = 'macroGrid';

    var b1 = ce('div', 'qh-macro-block');
    b1.innerHTML = '<div class="qh-macro-block-title">\u7f8e\u8054\u50a8\u51c0\u6d41\u52a8\u6027</div><div id="fedLiqWrap" style="flex:1;min-height:100px">' + skeletonHtml(4) + '</div>';

    var b2 = ce('div', 'qh-macro-block');
    b2.innerHTML = '<div class="qh-macro-block-title">\u7f8e\u503a\u6536\u76ca\u7387\u66f2\u7ebf\u7ed3\u6784</div>' +
      '<div id="yieldLegend" style="display:flex;gap:12px;font-size:11px;margin-bottom:4px">' +
      '<span><span style="color:#2962ff">\u2014</span> \u4eca\u65e5</span>' +
      '<span><span style="color:#ff9800">- -</span> 1\u6708\u524d</span>' +
      '<span style="color:#bbb">\u00b7\u00b7\u00b7 1\u5e74\u524d</span></div>' +
      '<div id="yieldCurveWrap" style="flex:1;min-height:100px">' + skeletonHtml(4) + '</div>';

    var b3 = ce('div', 'qh-macro-block');
    b3.innerHTML = '<div class="qh-macro-block-title">\u8de8\u8d44\u4ea7\u98ce\u9669\u6674\u96e8\u8868</div><div class="qh-risk-grid" id="macroRiskGrid">' + skeletonHtml(3) + '</div>';

    grid.appendChild(b1); grid.appendChild(b2); grid.appendChild(b3);
    panel.appendChild(grid);
  }

  function loadMacro() {
    if (macroState.loading) return;
    macroState.loading = true;
    csApi('/api/macro/dashboard')
      .then(function (data) { renderMacro(data); })
      .catch(function () {
        var g = $('macroGrid');
        if (g) g.innerHTML = '<p style="text-align:center;color:#aaa;padding:40px">\u5b8f\u89c2\u6570\u636e\u52a0\u8f7d\u5931\u8d25</p>';
      })
      .finally(function () { macroState.loading = false; });
  }

  function renderMacro(data) {
    if (!data) return;
    var ns = 'http://www.w3.org/2000/svg';
    /* Fed liquidity */
    var fedWrap = $('fedLiqWrap');
    var liq = data.netLiquidity || data.fed_liquidity;
    if (fedWrap && liq) {
      var series = liq.series || [];
      var lat = liq.latest || {};
      var latBn = lat.netLiquidity != null ? lat.netLiquidity : (liq.latest_bn || liq.value || 0);
      var wChg = lat.change != null ? lat.change : (liq.weekly_change_bn || liq.weekly_change || 0);
      var mChg = series.length >= 5
        ? (latBn - (series[series.length - 5].netLiquidity || 0))
        : (liq.monthly_change_bn || liq.monthly_change || 0);
      fedWrap.innerHTML = '<div style="display:flex;gap:16px;margin-bottom:6px;font-variant-numeric:tabular-nums">' +
        '<div><div style="font-size:10px;color:#888">\u51c0\u6d41\u52a8\u6027(\u5341\u4ebf$)</div><div style="font-size:20px;font-weight:700">' + fmt(latBn, 1) + 'B</div></div>' +
        '<div><div style="font-size:10px;color:#888">\u5468\u53d8\u52a8</div><div style="font-size:13px;font-weight:600;color:' + (wChg>=0?'#089981':'#f23645') + '">' + (wChg>=0?'+':'') + fmt(wChg, 1) + 'B</div></div>' +
        '<div><div style="font-size:10px;color:#888">\u6708\u53d8\u52a8</div><div style="font-size:13px;font-weight:600;color:' + (mChg>=0?'#089981':'#f23645') + '">' + (mChg>=0?'+':'') + fmt(mChg, 1) + 'B</div></div>' +
        '</div>';
      if (series.length > 1) {
        var svgEl = simpleLineSvg(series, '#2962ff', ns);
        fedWrap.appendChild(svgEl);
      }
    }
    /* Yield curve */
    var yieldWrap = $('yieldCurveWrap');
    var ycRaw = data.yieldCurve || data.yield_curve;
    if (yieldWrap && ycRaw) {
      var tenors = [], today = {}, m1ago = {}, y1ago = {};
      if (Array.isArray(ycRaw)) {
        ycRaw.forEach(function (pt) {
          if (!pt || !pt.term) return;
          tenors.push(pt.term);
          if (pt.latest != null)   today[pt.term] = pt.latest;
          if (pt.monthAgo != null) m1ago[pt.term] = pt.monthAgo;
          if (pt.yearAgo != null)  y1ago[pt.term] = pt.yearAgo;
        });
      } else {
        tenors = ['1M','3M','6M','1Y','2Y','5Y','10Y','20Y','30Y'];
        today  = ycRaw.today || {};
        m1ago  = ycRaw['1m_ago'] || ycRaw.month_ago || {};
        y1ago  = ycRaw['1y_ago'] || ycRaw.year_ago  || {};
      }
      yieldWrap.innerHTML = '';
      if (tenors.length) yieldWrap.appendChild(yieldCurveSvg(tenors, today, m1ago, y1ago, ns));
    }
    /* Risk indicators */
    var riskGrid = $('macroRiskGrid');
    var risks = data.riskIndicators || data.risk_gauges;
    if (riskGrid && Array.isArray(risks)) {
      riskGrid.innerHTML = '';
      var CS = window.ChartSite;
      risks.forEach(function (g) {
        var val = g.value;
        var chgPct = g.changePct;
        var col = typeof chgPct === 'number' ? (chgPct > 0 ? '#089981' : chgPct < 0 ? '#f23645' : '#131722') : '#131722';
        var chgStr = chgPct != null ? ('<div style="font-size:11px;color:' + col + ';margin-top:2px">' + (chgPct >= 0 ? '+' : '') + fmtPctVal(chgPct) + '</div>') : '';
        var card = ce('div', 'qh-risk-card');
        card.innerHTML = '<div class="qh-risk-name">' + esc(g.name || g.key || '') + '</div>' +
          '<div class="qh-risk-val">' + (val != null ? fmt(val, 2) + (g.unit || '') : '--') + '</div>' + chgStr;
        var targetSym = g.symbol || (Array.isArray(g.componentSymbols) && g.componentSymbols[0]);
        if (targetSym) { card.onclick = function () { CS && CS.chooseSymbol && CS.chooseSymbol(targetSym); closeModal(); }; }
        riskGrid.appendChild(card);
      });
    }
  }

  function simpleLineSvg(series, color, ns) {
    var W = 300, H = 70;
    var vals = series.map(function (d) {
      if (d.netLiquidity != null) return d.netLiquidity;
      return d.value != null ? d.value : (d.v != null ? d.v : (d[1] || 0));
    });
    var minV = Math.min.apply(null, vals), maxV = Math.max.apply(null, vals), range = maxV - minV || 1;
    var n = vals.length;
    function xOf(i) { return 2 + i / (n-1) * (W-4); }
    function yOf(v) { return 4 + (1 - (v - minV) / range) * (H-8); }
    var d = vals.map(function (v, i) { return (i ? 'L' : 'M') + xOf(i).toFixed(1) + ' ' + yOf(v).toFixed(1); }).join('');
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.style.cssText = 'width:100%;height:' + H + 'px;display:block';
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d); path.setAttribute('fill', 'none');
    path.setAttribute('stroke', color); path.setAttribute('stroke-width', '1.5');
    svg.appendChild(path);
    return svg;
  }

  function yieldCurveSvg(tenors, today, m1ago, y1ago, ns) {
    var W = 300, H = 100, PL = 28, PR = 4, PT = 6, PB = 18;
    var allV = [];
    tenors.forEach(function (t) {
      if (today[t] != null) allV.push(today[t]);
      if (m1ago[t] != null) allV.push(m1ago[t]);
      if (y1ago[t] != null) allV.push(y1ago[t]);
    });
    var minV = allV.length ? Math.min.apply(null, allV) - 0.1 : 0;
    var maxV = allV.length ? Math.max.apply(null, allV) + 0.1 : 6;
    var range = maxV - minV || 1;
    var iW = W - PL - PR, iH = H - PT - PB;
    function xOf(i) { return PL + i / (tenors.length-1) * iW; }
    function yOf(v) { return PT + (1 - (v - minV) / range) * iH; }
    function makePath(ds) {
      return tenors.map(function (t, i) {
        var v = ds[t]; return v != null ? (i === 0 ? 'M' : 'L') + xOf(i).toFixed(1) + ' ' + yOf(v).toFixed(1) : null;
      }).filter(Boolean).join('');
    }
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.style.cssText = 'width:100%;height:' + H + 'px;display:block';
    function mkEl(tag, attrs) {
      var el = document.createElementNS(ns, tag);
      Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
      return el;
    }
    /* grid */
    for (var gi = 0; gi <= 2; gi++) {
      var yg = PT + gi / 2 * iH;
      svg.appendChild(mkEl('line', {x1:PL, y1:yg.toFixed(1), x2:W-PR, y2:yg.toFixed(1), stroke:'#f0ead0', 'stroke-width':'1'}));
      var tg = document.createElementNS(ns, 'text');
      tg.setAttribute('x', PL-2); tg.setAttribute('y', (yg+3).toFixed(1));
      tg.setAttribute('text-anchor','end'); tg.setAttribute('fill','#aaa'); tg.setAttribute('font-size','9');
      tg.textContent = (maxV - gi/2*range).toFixed(1); svg.appendChild(tg);
    }
    tenors.forEach(function (t, i) {
      if (i % 2 !== 0 && i < tenors.length-1) return;
      var t2 = document.createElementNS(ns, 'text');
      t2.setAttribute('x', xOf(i).toFixed(1)); t2.setAttribute('y', H-2);
      t2.setAttribute('text-anchor','middle'); t2.setAttribute('fill','#aaa'); t2.setAttribute('font-size','9');
      t2.textContent = t; svg.appendChild(t2);
    });
    var d3 = makePath(y1ago); if (d3) svg.appendChild(mkEl('path', {d:d3, fill:'none', stroke:'#d0c8a0', 'stroke-width':'1.5', 'stroke-dasharray':'2 3'}));
    var d2 = makePath(m1ago); if (d2) svg.appendChild(mkEl('path', {d:d2, fill:'none', stroke:'#ff9800', 'stroke-width':'1.5', 'stroke-dasharray':'4 3'}));
    var d1 = makePath(today); if (d1) svg.appendChild(mkEl('path', {d:d1, fill:'none', stroke:'#2962ff', 'stroke-width':'2'}));
    return svg;
  }

  /* ════════════════════════════════════════════════════════════════
     TAB 6 — 持仓账本
  ════════════════════════════════════════════════════════════════ */
  var portState = { currency: 'USD', portSym: '' };
  var PORT_OVERLAY_KEY = 'chartsite.showPosOverlay.v1';

  function buildPortfolio(panel) {
    panel.innerHTML = '';
    var CS = window.ChartSite;
    var st = CS && CS.getState ? CS.getState() : {};
    portState.portSym = st.symbol || '';
    var curCode = portState.portSym ? portState.portSym.split(':').pop() : '--';

    /* KPI row */
    var kpiRow = ce('div', 'qh-port-kpi-row');
    kpiRow.innerHTML =
      '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">' +
        '<span class="qh-ctrl-label">\u57fa\u51c6\u5e01\u79cd</span>' +
        '<select id="portCurrency" class="qh-sel"><option value="USD">USD</option><option value="CNY">CNY</option></select>' +
      '</div>' +
      '<div class="qh-port-kpi" id="portKpiVal"><div class="qh-port-kpi-label">\u603b\u5e02\u5024</div><div class="qh-port-kpi-val">--</div></div>' +
      '<div class="qh-port-kpi" id="portKpiCost"><div class="qh-port-kpi-label">\u603b\u6210\u672c</div><div class="qh-port-kpi-val">--</div></div>' +
      '<div class="qh-port-kpi" id="portKpiUnreal"><div class="qh-port-kpi-label">\u672a\u5b9e\u73b0\u76c8\u4e8f</div><div class="qh-port-kpi-val">--</div></div>' +
      '<div class="qh-port-kpi" id="portKpiReal"><div class="qh-port-kpi-label">\u5df2\u5b9e\u73b0\u76c8\u4e8f</div><div class="qh-port-kpi-val">--</div></div>' +
      '<label style="display:flex;align-items:center;gap:5px;font-size:12px;white-space:nowrap;flex-shrink:0">' +
        '<input type="checkbox" id="portCostLineChk" checked> \u4e3b\u56fe\u663e\u793a\u6301\u4ed3\u6210\u672c\u7ebf</label>';

    /* Trade entry form */
    var formBox = ce('div');
    formBox.style.cssText = 'background:#fff;border:1px solid #e0d9c0;border-radius:7px;padding:10px 12px;flex-shrink:0';
    formBox.innerHTML = '<div style="font-size:12px;font-weight:700;color:#333;margin-bottom:7px">\u5feb\u6377\u5f55\u5165\u6210\u4ea4</div>' +
      '<div class="qh-controls">' +
        '<span class="qh-ctrl-label">\u4ee3\u7801</span>' +
        '<button type="button" id="portSymBtn" class="qh-btn" style="min-width:60px">' + esc(curCode) + '</button>' +
        '<span class="qh-ctrl-label">\u65b9\u5411</span>' +
        '<select id="portSide" class="qh-sel"><option value="buy">\u4e70\u5165</option><option value="sell">\u5356\u51fa</option></select>' +
        '<span class="qh-ctrl-label">\u6570\u91cf</span>' +
        '<input id="portQty" type="number" class="qh-inp" placeholder="\u6570\u91cf" style="width:80px" min="0" step="any">' +
        '<span class="qh-ctrl-label">\u6210\u4ea4\u4ef7</span>' +
        '<input id="portPrice" type="number" class="qh-inp" placeholder="\u4ef7\u683c" style="width:88px" step="any">' +
        '<span class="qh-ctrl-label">\u624b\u7eed\u8d39</span>' +
        '<input id="portFee" type="number" class="qh-inp" placeholder="0" style="width:65px" value="0">' +
        '<span class="qh-ctrl-label">\u5e01\u79cd</span>' +
        '<select id="portTradeCurr" class="qh-sel"><option value="USD">USD</option><option value="CNY">CNY</option><option value="HKD">HKD</option><option value="TWD">TWD</option></select>' +
        '<span class="qh-ctrl-label">\u65e5\u671f</span>' +
        '<input id="portTradeDate" type="date" class="qh-inp" value="' + new Date().toISOString().slice(0,10) + '">' +
        '<button type="button" id="portSubmitTrade" class="qh-btn primary">+\u8bb0\u5f55\u6210\u4ea4</button>' +
      '</div>';

    /* Tables */
    var twoCol = ce('div', 'qh-port-two-col');
    var holdCol = ce('div', 'qh-port-col');
    var ht = ce('div', 'qh-port-col-title'); ht.textContent = '\u5f53\u524d\u6301\u4ed3';
    var holdWrap = ce('div', 'qh-table-wrap'); holdWrap.id = 'portHoldWrap';
    holdWrap.innerHTML = '<table class="qh-table"><thead><tr><th>\u54c1\u79cd</th><th>\u5747\u4ef7</th><th>\u6700\u65b0</th><th>\u6d6e\u76c8\u4e8f</th><th>\u6743\u91cd</th></tr></thead><tbody id="portHoldTbody"><tr><td colspan="5">' + skeletonHtml(3) + '</td></tr></tbody></table>';
    holdCol.appendChild(ht); holdCol.appendChild(holdWrap);

    var trdCol = ce('div', 'qh-port-col');
    var tt = ce('div', 'qh-port-col-title'); tt.textContent = '\u5386\u53f2\u6210\u4ea4\u6d41\u6c34';
    var tradeListWrap = ce('div', 'qh-table-wrap'); tradeListWrap.id = 'portTradeListWrap';
    tradeListWrap.innerHTML = '<table class="qh-table"><thead><tr><th>\u65e5\u671f</th><th>\u54c1\u79cd</th><th>\u65b9\u5411</th><th>\u4ef7\u683c</th><th>\u6570\u91cf</th><th></th></tr></thead><tbody id="portTradeTbody"><tr><td colspan="6" style="text-align:center;color:#aaa;padding:14px">\u52a0\u8f7d\u4e2d...</td></tr></tbody></table>';
    trdCol.appendChild(tt); trdCol.appendChild(tradeListWrap);

    twoCol.appendChild(holdCol); twoCol.appendChild(trdCol);
    panel.appendChild(kpiRow); panel.appendChild(formBox); panel.appendChild(twoCol);

    setTimeout(function () {
      var cs = $('portCurrency'); if (cs) cs.onchange = function () { portState.currency = this.value; loadPortfolio(); };
      var sb = $('portSymBtn');
      if (sb) sb.onclick = function () {
        var CS2 = window.ChartSite;
        CS2 && CS2.openSymbolSearch && CS2.openSymbolSearch({
          title:'\u9009\u62e9\u54c1\u79cd', mode:'choose',
          onSelect: function (item) { portState.portSym = item.symbol; sb.textContent = item.symbol.split(':').pop(); }
        });
      };
      var subBtn = $('portSubmitTrade'); if (subBtn) subBtn.onclick = submitPortfolioTrade;
      var chk = $('portCostLineChk');
      if (chk) {
        try { chk.checked = localStorage.getItem(PORT_OVERLAY_KEY) !== 'false'; } catch (_) {}
        chk.onchange = function () {
          try { localStorage.setItem(PORT_OVERLAY_KEY, this.checked); } catch (_) {}
          var CS2 = window.ChartSite;
          CS2 && CS2.refreshPositionOverlay && CS2.refreshPositionOverlay();
        };
      }
    }, 0);
  }

  function loadPortfolio() {
    csApi('/api/portfolio/summary?base_currency=' + (portState.currency || 'USD'))
      .then(function (data) { renderPortfolioSummary(data); })
      .catch(function () {});
    csApi('/api/portfolio/trades')
      .then(function (trades) { renderPortfolioTrades(Array.isArray(trades) ? trades : []); })
      .catch(function () {});
  }

  function renderPortfolioSummary(data) {
    function setKpi(id, val, cls) {
      var el = $(id); if (!el) return;
      var v = el.querySelector('.qh-port-kpi-val');
      if (v) { v.textContent = val != null ? fmtNum(val) : '--'; v.className = 'qh-port-kpi-val' + (cls ? ' ' + cls : ''); }
    }
    var totals = (data && data.totals) || data || {};
    setKpi('portKpiVal',  totals.marketValue != null ? totals.marketValue : (totals.total_value || totals.total_value_usd));
    setKpi('portKpiCost', totals.costBasis != null ? totals.costBasis : (totals.total_cost || totals.total_cost_usd));
    var unr = totals.unrealizedPnl != null ? totals.unrealizedPnl : (totals.unrealized_pnl || totals.unrealized_pnl_usd || 0);
    var rel = totals.realizedPnl != null ? totals.realizedPnl : (totals.realized_pnl || totals.realized_pnl_usd || 0);
    setKpi('portKpiUnreal', unr, unr >= 0 ? 'qh-up' : 'qh-down');
    setKpi('portKpiReal',   rel, rel >= 0 ? 'qh-up' : 'qh-down');
    var tbody = $('portHoldTbody');
    if (tbody && data && Array.isArray(data.positions)) {
      if (!data.positions.length) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#aaa;padding:14px">\u6682\u65e0\u6301\u4ed3</td></tr>';
        return;
      }
      tbody.innerHTML = '';
      var CS = window.ChartSite;
      data.positions.forEach(function (p) {
        var pnl = p.unrealizedPnlBase != null ? p.unrealizedPnlBase : (p.unrealizedPnl != null ? p.unrealizedPnl : (p.unrealized_pnl || 0));
        var pct = p.unrealizedPct != null ? fmtPctVal(p.unrealizedPct) : (p.unrealized_pct != null ? fmtPct(p.unrealized_pct) : '--');
        var wVal = p.weightPct != null ? p.weightPct : (p.weight != null ? p.weight * 100 : 0);
        var w = Math.max(0, Math.min(100, Math.round(wVal)));
        var avg = p.avgCost != null ? p.avgCost : p.avg_price;
        var cur = p.price != null ? p.price : (p.current_price || p.last_price);
        var tr = ce('tr'); tr.style.cursor = 'pointer';
        tr.innerHTML = '<td><strong>' + esc((p.symbol||'').split(':').pop()) + '</strong><br>' +
          '<div class="qh-weight-bar"><div class="qh-weight-fill" style="width:' + w + '%"></div></div></td>' +
          '<td>' + fmt(avg) + '</td>' +
          '<td>' + fmt(cur) + '</td>' +
          '<td class="' + (pnl>=0?'qh-up':'qh-down') + '">' + (pnl>=0?'+':'') + fmtNum(pnl) + '<br><small>' + pct + '</small></td>' +
          '<td>' + Number(wVal).toFixed(1) + '%</td>';
        tr.onclick = function () { CS && CS.chooseSymbol && CS.chooseSymbol(p.symbol); closeModal(); };
        tbody.appendChild(tr);
      });
    }
  }

  function renderPortfolioTrades(trades) {
    var tbody = $('portTradeTbody'); if (!tbody) return;
    if (!trades.length) { tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#aaa;padding:14px">\u6682\u65e0\u6210\u4ea4\u8bb0\u5f55</td></tr>'; return; }
    tbody.innerHTML = '';
    var CS = window.ChartSite;
    trades.slice().reverse().forEach(function (t) {
      var isBuy = t.side === 'buy' || t.type === 'buy' || t.direction === 'buy';
      var date  = t.trade_date || (t.trade_ts ? new Date(t.trade_ts).toLocaleDateString() : '--');
      var tr = ce('tr');
      tr.innerHTML = '<td>' + esc(date) + '</td>' +
        '<td style="cursor:pointer;color:#2962ff" onclick="window.ChartSite&&window.ChartSite.chooseSymbol&&window.ChartSite.chooseSymbol(\'' + (t.symbol||'').replace(/'/g,"\\'") + '\')">' + esc((t.symbol||'').split(':').pop()) + '</td>' +
        '<td class="' + (isBuy?'qh-up':'qh-down') + '">' + (isBuy?'\u4e70\u5165':'\u5356\u51fa') + '</td>' +
        '<td>' + fmt(t.price) + '</td><td>' + fmt(t.qty || t.quantity, 4) + '</td>' +
        '<td><button type="button" class="qh-btn" style="height:22px;padding:0 7px;font-size:11px">\u5220</button></td>';
      tr.querySelector('button').onclick = function () { deletePortfolioTrade(t.id); };
      tbody.appendChild(tr);
    });
  }

  function submitPortfolioTrade() {
    var sym = portState.portSym;
    if (!sym) { alert('\u8bf7\u5148\u9009\u62e9\u54c1\u79cd'); return; }
    var qty   = parseFloat(($('portQty')   || {}).value) || 0;
    var price = parseFloat(($('portPrice') || {}).value) || 0;
    if (!qty || !price) { alert('\u6570\u91cf\u548c\u4ef7\u683c\u4e0d\u80fd\u4e3a\u7a7a'); return; }
    var dateStr = ($('portTradeDate') || {}).value || new Date().toISOString().slice(0,10);
    var parsedTs = Date.parse(dateStr);
    var tradeTs = isFinite(parsedTs) ? parsedTs : Date.now();
    var payload = {
      symbol:   sym,
      side:     ($('portSide')       || {}).value || 'buy',
      qty:      qty,
      price:    price,
      fee:      parseFloat(($('portFee')       || {}).value) || 0,
      currency: ($('portTradeCurr')  || {}).value || 'USD',
      trade_ts: tradeTs,
    };
    var sb = $('portSubmitTrade'); if (sb) { sb.disabled = true; sb.textContent = '\u63d0\u4ea4\u4e2d...'; }
    csApi('/api/portfolio/trades', { method:'POST', body:JSON.stringify(payload), headers:{'Content-Type':'application/json'} })
      .then(function () {
        loadPortfolio();
        var CS2 = window.ChartSite;
        CS2 && CS2.refreshPositionOverlay && CS2.refreshPositionOverlay();
      })
      .catch(function (err) { alert('\u63d0\u4ea4\u5931\u8d25: ' + ((err&&err.message)||'')); })
      .finally(function () { var sb2 = $('portSubmitTrade'); if (sb2) { sb2.disabled = false; sb2.textContent = '+\u8bb0\u5f55\u6210\u4ea4'; } });
  }

  function deletePortfolioTrade(tradeId) {
    if (!confirm('\u786e\u8ba4\u5220\u9664\u6b64\u6210\u4ea4\u8bb0\u5f55\uff1f')) return;
    csApi('/api/portfolio/trades/' + encodeURIComponent(tradeId), {method:'DELETE'})
      .then(function () {
        loadPortfolio();
        var CS2 = window.ChartSite;
        CS2 && CS2.refreshPositionOverlay && CS2.refreshPositionOverlay();
      })
      .catch(function (err) { alert('\u5220\u9664\u5931\u8d25: ' + ((err&&err.message)||'')); });
  }

  /* ════════════════════════════════════════════════════════════════
     TAB 7 — 复盘日记
  ════════════════════════════════════════════════════════════════ */
  var journalState = { entries: [], selected: null, editMode: false };

  function buildJournal(panel) {
    panel.innerHTML = '';
    var CS = window.ChartSite;
    var st = CS && CS.getState ? CS.getState() : {};

    /* Filter bar */
    var filter = ce('div', 'qh-journal-filter');
    filter.innerHTML =
      '<input id="journalSearch" type="search" class="qh-inp" placeholder="\u5173\u952e\u8bcd\u641c\u7d22..." style="flex:1;min-width:120px;max-width:200px">' +
      '<select id="journalOutcome" class="qh-sel">' +
        '<option value="">\u5168\u90e8</option>' +
        '<option value="profit">\u76c8\u5229</option>' +
        '<option value="loss">\u4e8f\u635f</option>' +
        '<option value="breakeven">\u6301\u5e73</option>' +
        '<option value="observation">\u89c2\u5bdf</option>' +
      '</select>' +
      '<label style="display:flex;align-items:center;gap:4px;font-size:11px">' +
        '<input type="checkbox" id="journalCurSymOnly"> \u4ec5\u770b\u5f53\u524d\u54c1\u79cd</label>' +
      '<button type="button" id="journalNewBtn" class="qh-btn primary">+\u65b0\u5efa\u590d\u76d8\u7b14\u8bb0</button>';

    /* Two-col: list | form */
    var twoCol = ce('div', 'qh-journal-two-col');
    var listCol = ce('div', 'qh-journal-list'); listCol.id = 'journalList';
    listCol.innerHTML = '<p style="color:#aaa;text-align:center;padding:16px">\u52a0\u8f7d\u4e2d...</p>';

    var formCol = ce('div', 'qh-journal-form'); formCol.id = 'journalForm';
    formCol.innerHTML = renderJournalFormHtml(null, st);

    twoCol.appendChild(listCol); twoCol.appendChild(formCol);
    panel.appendChild(filter); panel.appendChild(twoCol);

    setTimeout(function () {
      var searchInp  = $('journalSearch');
      var outcomeSel = $('journalOutcome');
      var curChk     = $('journalCurSymOnly');
      var newBtn     = $('journalNewBtn');
      if (searchInp)  searchInp.oninput   = function () { renderJournalList(); };
      if (outcomeSel) outcomeSel.onchange = function () { loadJournalList(); };
      if (curChk)     curChk.onchange     = function () { renderJournalList(); };
      if (newBtn) newBtn.onclick = function () {
        journalState.selected = null; journalState.editMode = true;
        renderJournalFormInto($('journalForm'), null, st);
        $('journalList') && $('journalList').querySelectorAll('.qh-journal-card').forEach(function (c) { c.classList.remove('selected'); });
      };
      wireJournalForm($('journalForm'), st);
    }, 0);
  }

  function renderJournalFormHtml(entry, st) {
    var sym    = (entry && entry.symbol) || (st && st.symbol) || '';
    var iv     = (entry && entry.interval) || (st && st.interval) || '1d';
    var barTs  = (entry && entry.bar_ts) || (st && st.bars && st.bars.length ? st.bars[st.bars.length - 1].timestamp : '') || '';
    var title  = (entry && entry.title)  || '';
    var content = (entry && (entry.content != null ? entry.content : entry.body)) || '';
    var tags   = (entry && Array.isArray(entry.tags) ? entry.tags.join(', ') : (entry && entry.tags)) || '';
    var dir    = (entry && entry.direction) || 'neutral';
    var outcome= (entry && entry.outcome)   || 'observation';
    var snapUrl = (entry && (entry.snapshot_data_url || entry.snapshot_b64)) || '';
    return '<div class="qh-form-row">' +
      '<span class="qh-form-label">\u6807\u9898</span>' +
      '<input id="jTitle" type="text" class="qh-inp" value="' + esc(title) + '" placeholder="\u590d\u76d8\u6807\u9898" style="flex:1"></div>' +
      '<div class="qh-form-row">' +
      '<span class="qh-form-label">\u54c1\u79cd</span>' +
      '<button type="button" id="jSymBtn" class="qh-btn" style="min-width:60px">' + esc(sym ? sym.split(':').pop() : '--') + '</button>' +
      '<span class="qh-form-label">\u5468\u671f</span>' +
      '<input id="jIv" type="text" class="qh-inp" value="' + esc(iv) + '" style="width:52px">' +
      '<span class="qh-form-label">\u65b9\u5411</span>' +
      '<select id="jDir" class="qh-sel"><option value="long"' + (dir==='long'||dir==='bullish'?' selected':'') + '>\u770b\u591a</option><option value="short"' + (dir==='short'||dir==='bearish'?' selected':'') + '>\u770b\u7a7a</option><option value="neutral"' + (dir==='neutral'?' selected':'') + '>\u4e2d\u6027</option></select>' +
      '<span class="qh-form-label">\u7ed3\u679c</span>' +
      '<select id="jOutcome" class="qh-sel">' +
        '<option value="profit"' + (outcome==='profit'?' selected':'') + '>\u76c8\u5229</option>' +
        '<option value="loss"'   + (outcome==='loss'?' selected':'')   + '>\u4e8f\u635f</option>' +
        '<option value="breakeven"' + (outcome==='breakeven'?' selected':'') + '>\u6301\u5e73</option>' +
        '<option value="observation"' + (outcome==='observation'||outcome==='open'?' selected':'') + '>\u89c2\u5bdf</option>' +
      '</select></div>' +
      '<div class="qh-form-row"><span class="qh-form-label">\u6807\u7b7e</span><input id="jTags" type="text" class="qh-inp" value="' + esc(tags) + '" placeholder="\u9017\u53f7\u5206\u9694" style="flex:1"></div>' +
      '<textarea id="jBody" class="qh-textarea" placeholder="\u590d\u76d8\u6b63\u6587...">' + esc(content) + '</textarea>' +
      (snapUrl ? '<img id="jSnapPreview" class="qh-snap-preview" src="' + esc(snapUrl) + '" alt="\u622a\u56fe\u9884\u89c8">' : '<div id="jSnapPreview"></div>') +
      '<div class="qh-controls">' +
        '<button type="button" id="jSnapBtn" class="qh-btn">' + svgI('camera', 13) + ' \u622a\u53d6\u5f53\u524d\u4e3b\u56fe</button>' +
        '<div class="spacer"></div>' +
        (entry ? '<button type="button" id="jDeleteBtn" class="qh-btn" style="color:#f23645">\u5220\u9664</button>' : '') +
        '<button type="button" id="jSaveBtn" class="qh-btn primary">\u4fdd\u5b58</button>' +
      '</div>' +
      '<input type="hidden" id="jEntryId" value="' + esc((entry && entry.id) || '') + '">' +
      '<input type="hidden" id="jBarTs" value="' + esc(barTs) + '">' +
      '<input type="hidden" id="jSnapData" value="' + esc(snapUrl) + '">' +
      '<input type="hidden" id="jSymHidden" value="' + esc(sym) + '">';
  }

  function renderJournalFormInto(container, entry, st) {
    if (!container) return;
    container.innerHTML = renderJournalFormHtml(entry, st);
    wireJournalForm(container, st, entry);
  }

  function wireJournalForm(container, st, entry) {
    if (!container) return;
    var CS = window.ChartSite;
    var symBtn = $('jSymBtn');
    if (symBtn) symBtn.onclick = function () {
      CS && CS.openSymbolSearch && CS.openSymbolSearch({
        title:'\u9009\u62e9\u54c1\u79cd', mode:'choose',
        onSelect: function (item) {
          var h = $('jSymHidden'); if (h) h.value = item.symbol;
          symBtn.textContent = item.symbol.split(':').pop();
        }
      });
    };
    var snapBtn = $('jSnapBtn');
    if (snapBtn) snapBtn.onclick = function () {
      CS && CS.captureChartDataUrl && CS.captureChartDataUrl().then(function (dataUrl) {
        var sd = $('jSnapData'); if (sd) sd.value = dataUrl;
        var prev = $('jSnapPreview');
        if (prev) { prev.tagName === 'IMG' ? (prev.src = dataUrl) : (prev.outerHTML = '<img id="jSnapPreview" class="qh-snap-preview" src="' + dataUrl + '" alt="\u622a\u56fe">'); }
      }).catch(function () { alert('\u622a\u56fe\u4e0d\u53ef\u7528'); });
    };
    var saveBtn = $('jSaveBtn');
    if (saveBtn) saveBtn.onclick = function () { saveJournalEntry(st); };
    var delBtn = $('jDeleteBtn');
    if (delBtn) delBtn.onclick = function () { deleteJournalEntry(); };
  }

  function loadJournalList() {
    var outcome = ($('journalOutcome') || {}).value || '';
    csApi('/api/journal?limit=200' + (outcome ? '&outcome=' + encodeURIComponent(outcome) : ''))
      .then(function (data) {
        journalState.entries = Array.isArray(data) ? data : (Array.isArray(data && data.entries) ? data.entries : []);
        renderJournalList();
      })
      .catch(function () { var l = $('journalList'); if (l) l.innerHTML = '<p style="color:#aaa;text-align:center;padding:16px">\u52a0\u8f7d\u5931\u8d25</p>'; });
  }

  function renderJournalList() {
    var listEl = $('journalList'); if (!listEl) return;
    var q       = (($('journalSearch') || {}).value || '').toLowerCase();
    var curOnly = ($('journalCurSymOnly') || {}).checked;
    var CS = window.ChartSite;
    var curSym = CS && CS.getState ? (CS.getState().symbol || '') : '';
    var entries = journalState.entries.filter(function (e) {
      if (curOnly && e.symbol !== curSym) return false;
      var txt = e.content != null ? e.content : (e.body || '');
      if (q && !(e.title || '').toLowerCase().includes(q) && !txt.toLowerCase().includes(q) && !(e.symbol || '').toLowerCase().includes(q)) return false;
      return true;
    });
    if (!entries.length) { listEl.innerHTML = '<p style="color:#aaa;text-align:center;padding:16px">\u6682\u65e0\u590d\u76d8\u8bb0\u5f55</p>'; return; }
    listEl.innerHTML = '';
    entries.forEach(function (e) {
      var card = ce('div', 'qh-journal-card' + (journalState.selected === e.id ? ' selected' : ''));
      var outcomeLabel = {profit:'\u76c8\u5229',loss:'\u4e8f\u635f',breakeven:'\u6301\u5e73',observation:'\u89c2\u5bdf',open:'\u8fdb\u884c\u4e2d'}[e.outcome] || e.outcome || '';
      var outCls = {profit:'qh-outcome-profit',loss:'qh-outcome-loss',observation:'qh-outcome-obs'}[e.outcome] || '';
      var ts = e.created_at ? (e.created_at < 1e12 ? e.created_at * 1000 : e.created_at) : null;
      var date = ts ? new Date(ts).toLocaleDateString() : (e.date || '--');
      card.innerHTML = '<div class="qh-journal-card-title">' + esc(e.title || '\u65e0\u6807\u9898') + '</div>' +
        '<div class="qh-journal-card-meta">' +
          '<span>' + esc((e.symbol || '').split(':').pop()) + '</span>' +
          '<span class="' + outCls + '">' + esc(outcomeLabel) + '</span>' +
          '<span>' + esc(date) + '</span>' +
        '</div>';
      card.onclick = function () {
        journalState.selected = e.id;
        listEl.querySelectorAll('.qh-journal-card').forEach(function (c) { c.classList.remove('selected'); });
        card.classList.add('selected');
        var CS2 = window.ChartSite;
        var st2 = CS2 && CS2.getState ? CS2.getState() : {};
        renderJournalFormInto($('journalForm'), e, st2);
      };
      listEl.appendChild(card);
    });
  }

  function saveJournalEntry(st) {
    var id     = ($('jEntryId')   || {}).value || '';
    var sym    = ($('jSymHidden') || {}).value || (st && st.symbol) || '';
    var iv     = ($('jIv')        || {}).value || '1d';
    var barTsV = parseInt(($('jBarTs') || {}).value, 10);
    var tagsRaw = ($('jTags') || {}).value || '';
    var tagsArr = tagsRaw.split(/[\uff0c,]/).map(function (t) { return t.trim(); }).filter(Boolean);
    var payload = {
      symbol:            sym,
      interval:          iv,
      bar_ts:            isFinite(barTsV) ? barTsV : Date.now(),
      title:             ($('jTitle')    || {}).value || '',
      content:           ($('jBody')     || {}).value || '',
      tags:              tagsArr,
      direction:         ($('jDir')      || {}).value || 'neutral',
      outcome:           ($('jOutcome')  || {}).value || 'observation',
      snapshot_data_url: ($('jSnapData') || {}).value || '',
    };
    var url = id ? '/api/journal/' + encodeURIComponent(id) : '/api/journal';
    var method = id ? 'PUT' : 'POST';
    csApi(url, {method:method, body:JSON.stringify(payload), headers:{'Content-Type':'application/json'}})
      .then(function () {
        var CS = window.ChartSite;
        CS && CS.refreshJournalMarkers && CS.refreshJournalMarkers();
        loadJournalList();
      })
      .catch(function (err) { alert('\u4fdd\u5b58\u5931\u8d25: ' + ((err&&err.message)||'')); });
  }

  function deleteJournalEntry() {
    var id = ($('jEntryId') || {}).value || '';
    if (!id) return;
    if (!confirm('\u786e\u8ba4\u5220\u9664\u6b64\u590d\u76d8\u7b14\u8bb0\uff1f')) return;
    csApi('/api/journal/' + encodeURIComponent(id), {method:'DELETE'})
      .then(function () {
        journalState.selected = null;
        var CS = window.ChartSite;
        CS && CS.refreshJournalMarkers && CS.refreshJournalMarkers();
        loadJournalList();
        var form = $('journalForm');
        if (form) { var CS2 = window.ChartSite; renderJournalFormInto(form, null, CS2 && CS2.getState ? CS2.getState() : {}); }
      })
      .catch(function (err) { alert('\u5220\u9664\u5931\u8d25: ' + ((err&&err.message)||'')); });
  }

  /* ════════════════════════════════════════════════════════════════
     TAB 8 — 实时与备份
  ════════════════════════════════════════════════════════════════ */
  function buildSystem(panel) {
    panel.innerHTML = '';
    var grid = ce('div', 'qh-system-grid');

    /* Left: WS status + prewarm */
    var wsCard = ce('div', 'qh-sys-card');
    wsCard.innerHTML =
      '<div class="qh-sys-card-title">\u5b9e\u65f6\u884c\u60c5\u4e0e\u9884\u70ed\u72b6\u6001</div>' +
      '<div class="qh-ws-status" id="sysWsStatus">' +
        '<span class="qh-ws-dot" id="sysWsDot"></span>' +
        '<span id="sysWsText">WS \u68c0\u67e5\u4e2d...</span>' +
      '</div>' +
      '<div style="font-size:12px;color:#555;margin-top:4px" id="sysWsSubs"></div>' +
      '<div style="font-size:12px;font-weight:600;margin-top:10px">\u6570\u636e\u9884\u70ed</div>' +
      '<div style="font-size:11px;color:#aaa;margin-top:3px" id="sysPrewarmStatus">\u52a0\u8f7d\u4e2d...</div>' +
      '<div class="qh-prewarm-bar" style="margin-top:5px"><div class="qh-prewarm-fill" id="sysPrewarmFill" style="width:0%"></div></div>' +
      '<div style="font-size:11px;color:#aaa;margin-top:4px" id="sysPrewarmDetail"></div>' +
      '<button type="button" id="sysTriggerPrewarmBtn" class="qh-btn" style="margin-top:8px">\u7acb\u5373\u589e\u91cf\u9884\u70ed</button>';

    /* Right: backup/restore */
    var backupCard = ce('div', 'qh-sys-card');
    backupCard.innerHTML =
      '<div class="qh-sys-card-title">\u5de5\u4f5c\u533a\u5168\u91cf\u5907\u4efd\u4e0e\u6062\u590d</div>' +
      '<p style="font-size:12px;color:#555;line-height:1.6">\u5bfc\u51fa\u5305\u542b\u6570\u636e\u5e93\u5168\u90e8\u5185\u5bb9\u53ca\u6240\u6709 <code>chartsite.*</code> \u672c\u5730\u914d\u7f6e\uff08\u4e3b\u9898\u3001\u6307\u6807\u3001\u7ed8\u56fe\u3001\u5e03\u5c40\u7b49\uff09\u3002</p>' +
      '<button type="button" id="sysExportBtn" class="qh-btn primary">\u2b07 \u5bfc\u51fa\u5b8c\u6574\u5de5\u4f5c\u533a\u5907\u4efd (.json)</button>' +
      '<div style="margin-top:12px;font-size:12px;font-weight:600">\u4ece\u5907\u4efd\u6587\u4ef6\u6062\u590d</div>' +
      '<p style="font-size:11px;color:#aaa">\u9009\u62e9 .json \u5907\u4efd\u6587\u4ef6\uff0c\u9884\u89c8\u6761\u76ee\u6570\u540e\u4e8c\u6b21\u786e\u8ba4\u3002</p>' +
      '<input type="file" id="sysImportFile" accept=".json" style="font-size:12px;margin-top:4px"><br>' +
      '<div id="sysImportPreview" style="font-size:11px;color:#555;margin-top:6px;min-height:16px"></div>' +
      '<button type="button" id="sysImportBtn" class="qh-btn" style="margin-top:7px">\u2191 \u6062\u590d\u5de5\u4f5c\u533a</button>';

    grid.appendChild(wsCard); grid.appendChild(backupCard);
    panel.appendChild(grid);

    setTimeout(function () {
      var prewarmBtn = $('sysTriggerPrewarmBtn');
      if (prewarmBtn) prewarmBtn.onclick = function () {
        prewarmBtn.disabled = true; prewarmBtn.textContent = '\u9884\u70ed\u4e2d...';
        csApi('/api/system/prewarm', {method:'POST'})
          .then(function () { setTimeout(loadSystemStatus, 1000); })
          .catch(function () {})
          .finally(function () { prewarmBtn.disabled = false; prewarmBtn.textContent = '\u7acb\u5373\u589e\u91cf\u9884\u70ed'; });
      };
      var exportBtn = $('sysExportBtn');
      if (exportBtn) exportBtn.onclick = exportWorkspace;
      var importFile = $('sysImportFile');
      if (importFile) importFile.onchange = previewImportFile;
      var importBtn = $('sysImportBtn');
      if (importBtn) importBtn.onclick = doImportWorkspace;
    }, 0);
  }

  function loadSystemStatus() {
    csApi('/api/system/prewarm').then(function (data) { renderSystemStatus(data); }).catch(function () {});
    var CS = window.ChartSite;
    var rt = CS && CS.getRealtimeClientState ? CS.getRealtimeClientState() : null;
    if (rt) {
      var dot  = $('sysWsDot');  if (dot)  { dot.className  = 'qh-ws-dot' + (rt.connected ? ' ok' : ''); }
      var text = $('sysWsText'); if (text) text.textContent = rt.connected ? 'WS \u5df2\u8fde\u63a5' : 'WS \u91cd\u8fde\u4e2d';
      var subs = $('sysWsSubs'); if (subs) subs.textContent = '\u8ba2\u9605\u54c1\u79cd\u6570: ' + (rt.subscribedCount || 0);
    }
  }

  function renderSystemStatus(data) {
    var pw = (data && data.prewarm) || {};
    var statusText = pw.running ? '\u9884\u70ed\u4e2d' : (pw.lastFinishedAt ? '\u5df2\u5b8c\u6210' : '\u7a7a\u95f2');
    var total = Number(pw.total) || 0, done = Number(pw.done) || 0, errs = Number(pw.errors) || 0;
    var pct = total > 0 ? Math.min(1, done / total) : (pw.lastFinishedAt ? 1 : 0);
    var status = $('sysPrewarmStatus'); if (status) status.textContent = statusText;
    var fill   = $('sysPrewarmFill');
    if (fill) fill.style.width = Math.min(100, pct * 100).toFixed(1) + '%';
    var detail = $('sysPrewarmDetail');
    if (detail) {
      detail.textContent = total > 0
        ? ('\u5df2\u5b8c\u6210: ' + done + '/' + total + (errs ? ' (\u5931\u8d25 ' + errs + ')' : ''))
        : (pw.lastFinishedAt ? ('\u4e0a\u6b21\u5b8c\u6210: ' + new Date(pw.lastFinishedAt).toLocaleTimeString()) : '\u7b49\u5f85\u9884\u70ed');
    }
    var rtInfo = data && data.realtime;
    if (rtInfo) {
      var subs = $('sysWsSubs');
      if (subs) subs.textContent = (subs.textContent ? subs.textContent + ' \u00b7 ' : '') +
        'Binance WS: ' + (rtInfo.binanceConnected ? '\u5df2\u8fde\u63a5' : '\u672a\u8fde\u63a5');
    }
  }

  function exportWorkspace() {
    var exportBtn = $('sysExportBtn');
    if (exportBtn) { exportBtn.disabled = true; exportBtn.textContent = '\u5bfc\u51fa\u4e2d...'; }
    csApi('/api/workspace/export').then(function (dbData) {
      /* Merge localStorage chartsite.* keys */
      var localConf = {};
      try {
        for (var i = 0; i < localStorage.length; i++) {
          var key = localStorage.key(i);
          if (key && key.startsWith('chartsite.')) {
            try { localConf[key] = JSON.parse(localStorage.getItem(key)); } catch (_) { localConf[key] = localStorage.getItem(key); }
          }
        }
      } catch (_) {}
      var blob = JSON.stringify({ version: 9, exported_at: new Date().toISOString(), db: dbData, local_config: localConf }, null, 2);
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([blob], {type:'application/json'}));
      a.download = 'chartsite-backup-' + new Date().toISOString().slice(0,10) + '.json';
      a.click();
      URL.revokeObjectURL(a.href);
    }).catch(function (err) { alert('\u5bfc\u51fa\u5931\u8d25: ' + ((err&&err.message)||'')); })
      .finally(function () { var eb = $('sysExportBtn'); if (eb) { eb.disabled = false; eb.textContent = '\u2b07 \u5bfc\u51fa\u5b8c\u6574\u5de5\u4f5c\u533a\u5907\u4efd (.json)'; } });
  }

  var importData = null;

  function previewImportFile() {
    var input = $('sysImportFile');
    var prev  = $('sysImportPreview');
    if (!input || !input.files || !input.files[0]) return;
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        importData = JSON.parse(e.target.result);
        var dbKeys = importData.db ? Object.keys(importData.db).length : 0;
        var lcKeys = importData.local_config ? Object.keys(importData.local_config).length : 0;
        if (prev) prev.textContent = '\u5bfc\u51fa\u65f6\u95f4: ' + (importData.exported_at || '--') + '\uff0c\u6570\u636e\u5e93\u6761\u76ee: ' + dbKeys + '\uff0c\u672c\u5730\u914d\u7f6e\u9879: ' + lcKeys;
      } catch (_) { importData = null; if (prev) prev.textContent = '\u6587\u4ef6\u65e0\u6548'; }
    };
    reader.readAsText(input.files[0]);
  }

  function doImportWorkspace() {
    if (!importData) { alert('\u8bf7\u5148\u9009\u62e9\u5907\u4efd\u6587\u4ef6'); return; }
    var msg = '\u786e\u8ba4\u6062\u590d\u5de5\u4f5c\u533a\uff1f\u5f53\u524d\u914d\u7f6e\u5c06\u88ab\u8986\u76d6\uff0c\u9875\u9762\u5c06\u5237\u65b0\u3002';
    if (!confirm(msg)) return;
    var ib = $('sysImportBtn'); if (ib) { ib.disabled = true; ib.textContent = '\u6062\u590d\u4e2d...'; }
    csApi('/api/workspace/import', {
      method:'POST', body: JSON.stringify(importData.db || {}), headers:{'Content-Type':'application/json'}
    }).then(function () {
      /* Restore localStorage */
      try {
        if (importData.local_config) {
          Object.keys(importData.local_config).forEach(function (k) {
            if (k.startsWith('chartsite.')) {
              try { localStorage.setItem(k, JSON.stringify(importData.local_config[k])); } catch (_) {}
            }
          });
        }
      } catch (_) {}
      alert('\u6062\u590d\u6210\u529f\uff0c\u5373\u5c06\u5237\u65b0\u9875\u9762\u3002');
      location.reload();
    }).catch(function (err) {
      alert('\u6062\u590d\u5931\u8d25: ' + ((err&&err.message)||''));
    }).finally(function () { var ib2 = $('sysImportBtn'); if (ib2) { ib2.disabled = false; ib2.textContent = '\u2191 \u6062\u590d\u5de5\u4f5c\u533a'; } });
  }

  /* ════════════════════════════════════════════════════════════════
     INIT & PUBLIC API
  ════════════════════════════════════════════════════════════════ */
  function init() {
    var CS = window.ChartSite;
    if (!CS) { setTimeout(init, 50); return; }

    /* Override CS.openQuantHub (replaces workspace_pro.js stub) */
    CS.openQuantHub = openModal;

    /* Intercept runTopAction for 'quantHub' */
    var origRTA = CS.runTopAction;
    CS.runTopAction = function (action, data) {
      if (action === 'quantHub') {
        openModal((data && data.section) || 'backtest', (data && data.opts) || {});
        return;
      }
      if (typeof origRTA === 'function') origRTA.call(CS, action, data);
    };

    /* captureChartDataUrl fallback only if chart_extras.js did not set one */
    if (!CS.captureChartDataUrl) {
      CS.captureChartDataUrl = function () {
        var chart = CS.getChart && CS.getChart();
        if (chart && typeof chart.getConvertPictureUrl === 'function') {
          try { return Promise.resolve(chart.getConvertPictureUrl('image/png')); } catch (_) {}
        }
        return Promise.reject(new Error('\u622a\u56fe\u4e0d\u53ef\u7528'));
      };
    }

    /* Bind #quantHubTrigger button */
    var trigger = $('quantHubTrigger');
    if (trigger) trigger.addEventListener('click', function () { openModal('backtest', {}); });

    /* Alt+Q shortcut */
    document.addEventListener('keydown', function (e) {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'q') {
        var tg = e.target;
        var inInput = tg && (['INPUT','SELECT','TEXTAREA'].indexOf(tg.tagName) >= 0 || tg.isContentEditable);
        if (!inInput) { e.preventDefault(); modalOpen ? closeModal() : openModal('backtest', {}); }
      }
    }, true);

    /* Keep symbol in sync */
    if (CS.onEvent) {
      CS.onEvent('symbolChanged', function (d) {
        btState.symbol = (d && d.symbol) || btState.symbol;
        portState.portSym = (d && d.symbol) || portState.portSym;
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 0);
  }

})();
