/** Equity screener drawer – ChartSite v8 改造3: 2-row compact header, no horizontal scrollbars. */
(function () {
  'use strict';

  const HEIGHT_KEY = 'chartsite.screenerHeight.v1';

  /* 4 high-frequency quick-access preset buttons */
  const QUICK_PRESETS = [
    ['turnover', '成交额榜'], ['gainers', '涨幅榜'],
    ['bull_trend', '多头趋势'], ['quality_value', '绩优价值']
  ];

  /* Remaining 11 presets exposed via "更多策略" grouped select */
  const MORE_PRESETS_TECH = [
    ['losers', '跌幅榜'], ['vol_surge', '放量异动'], ['breakout20', '20日突破'],
    ['rsi_oversold', '超卖 RSI<30'], ['rsi_overbought', '超买 RSI>70'],
    ['macd_bull', 'MACD多头'], ['all', '全部股票']
  ];
  const MORE_PRESETS_FIN = [
    ['low_pe', '低估值 PE<20'], ['high_roe', '高ROE >15%'],
    ['high_growth', '高成长'], ['high_div', '高股息 >3%']
  ];

  const COLS_GENERAL = [
    ['code', '股票 / 代码 / 行业'], ['close', '最新价'], ['change', '涨跌幅'],
    ['perfW', '5日%'], ['perf1M', '20日%'], ['turnover', '成交额'],
    ['marketCap', '市值'], ['rvol', '量比'], ['rsi', 'RSI'],
    ['macd', '均线/MACD'], ['signals', '信号']
  ];
  const COLS_TECHNICAL = [
    ['code', '股票 / 代码 / 行业'], ['close', '最新价'], ['change', '涨跌幅'],
    ['perfW', '5日%'], ['perf1M', '20日%'], ['turnover', '成交额'],
    ['rvol', '量比'], ['rsi', 'RSI'], ['macd', '均线/MACD'], ['signals', '信号']
  ];
  const COLS_FINANCIAL = [
    ['code', '股票 / 代码 / 行业'], ['close', '最新价'], ['change', '涨跌幅'],
    ['marketCap', '市值'], ['pe', 'PE(TTM)'], ['pb', 'PB'],
    ['roe', 'ROE%'], ['revGrowth', '营收同比'], ['epsGrowth', '盈利同比'],
    ['netMargin', '净利率'], ['divYield', '股息率']
  ];

  /* Label map used for active-filter chips */
  const FILTER_LABELS = {
    rsi_min: 'RSI≥', rsi_max: 'RSI≤', rvol_min: '量比', ma_trend: '均线',
    macd_filter: 'MACD', chg_min: '涨跌幅≥', chg_max: '涨跌幅≤', min_mcap: '市值',
    breakout20: '20日突破', pe_min: 'PE≥', pe_max: 'PE≤', pb_max: 'PB',
    roe_min: 'ROE', rev_growth_min: '营收增速', eps_growth_min: '盈利增速',
    net_margin_min: '净利率', div_yield_min: '股息率', sector: '行业', q: '搜索'
  };

  let CS, drawer, body;
  let _open = false, _items = [], _market = 'cn', _preset = 'turnover';
  let _filters = {}, _sort = '', _direction = 'desc', _request = 0, _timer;
  let _height = 340, _drag = null, _selected = '';
  let _viewMode = 'general';
  let _filterPanelOpen = false;

  /* ── utilities ─────────────────────────────────────────────────────────── */

  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const number = value => typeof value === 'number' && Number.isFinite(value);
  const fixed = (value, digits) => number(value) ? value.toLocaleString('en-US', {
    minimumFractionDigits: digits, maximumFractionDigits: digits
  }) : '—';
  const percent = value => number(value) ? (value > 0 ? '+' : '') + fixed(value, 2) + '%' : '—';
  const tone = value => number(value) ? (value > 0 ? 'sd-up' : value < 0 ? 'sd-down' : 'sd-flat') : 'sd-flat';
  const badge = (label, color) => '<span class="sd-badge sd-sig-badge ' + color + '">' + esc(label) + '</span>';
  const fmtInt = v => number(v) ? Math.round(v).toLocaleString('en-US') : '—';

  function amount(value) {
    if (!number(value)) return '—';
    if (_market === 'us') {
      if (Math.abs(value) >= 1e9) return '$' + fixed(value / 1e9, 2) + 'B';
      if (Math.abs(value) >= 1e6) return '$' + fixed(value / 1e6, 2) + 'M';
      return '$' + fixed(value, 0);
    }
    if (Math.abs(value) >= 1e8) return fixed(value / 1e8, 2) + '亿';
    if (Math.abs(value) >= 1e4) return fixed(value / 1e4, 2) + '万';
    return fixed(value, 0);
  }

  function options(items) {
    return items.map(item => '<option value="' + esc(item[0]) + '">' + esc(item[1]) + '</option>').join('');
  }

  function selField(label, key, items) {
    return '<label class="sd-field">' + label + '<select class="sd-select" data-filter="' + key + '">' +
      options([['', '不限']].concat(items)) + '</select></label>';
  }

  function numPair(key1, key2) {
    return '<input type="number" class="sd-num" data-filter="' + key1 + '" aria-label="最小" placeholder="最小" step="any">' +
      '<span>–</span>' +
      '<input type="number" class="sd-num" data-filter="' + key2 + '" aria-label="最大" placeholder="最大" step="any">';
  }

  function getColumns() {
    if (_viewMode === 'financial') return COLS_FINANCIAL;
    if (_viewMode === 'technical') return COLS_TECHNICAL;
    return COLS_GENERAL;
  }

  /* ── build HTML ─────────────────────────────────────────────────────────── */

  function build() {
    drawer.hidden = true;
    drawer.setAttribute('aria-label', '选股器');
    drawer.innerHTML =
      /* drag handle */
      '<div class="sd-handle" role="separator" tabindex="0" aria-orientation="horizontal"' +
        ' aria-label="调整选股器高度" title="拖动调整高度，双击切换高度"></div>' +

      /* ── Row 1: compact header (title + market + summary + right controls) */
      '<div class="sd-header">' +
        '<strong class="sd-title">选股器</strong>' +
        '<div class="sd-market-pills sd-markets" role="group" aria-label="市场">' +
          '<button type="button" class="sd-market on" data-market="cn" aria-pressed="true">A股</button>' +
          '<button type="button" class="sd-market" data-market="us" aria-pressed="false">美股</button>' +
        '</div>' +
        '<div class="sd-summary" aria-label="市场概览"></div>' +
        '<div class="sd-header-right">' +
          '<div class="sd-view-tabs" role="group" aria-label="列表视图">' +
            '<button type="button" class="sd-view-btn on" data-view="general" aria-pressed="true">综合</button>' +
            '<button type="button" class="sd-view-btn" data-view="technical" aria-pressed="false">技术面</button>' +
            '<button type="button" class="sd-view-btn" data-view="financial" aria-pressed="false">财务面</button>' +
          '</div>' +
          '<div class="sd-meta">' +
            '<span class="sd-count">命中 — 只</span>' +
            '<span class="sd-updated">更新于 —</span>' +
          '</div>' +
          '<div class="sd-actions">' +
            '<button type="button" class="sd-refresh">刷新</button>' +
            '<button type="button" class="sd-reset">重置</button>' +
            '<button type="button" class="sd-close" aria-label="关闭选股器">×</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      /* ── Row 2: toolbar (sector select + 4 quick presets + more-presets + search + filter toggle) */
      '<div class="sd-toolbar">' +
        '<select class="sd-sector-sel" aria-label="行业筛选"><option value="">全部行业</option></select>' +
        QUICK_PRESETS.map(function (p) {
          return '<button type="button" class="sd-preset' + (p[0] === _preset ? ' on' : '') +
            '" data-preset="' + p[0] + '" aria-pressed="' + (p[0] === _preset) + '">' + esc(p[1]) + '</button>';
        }).join('') +
        '<select class="sd-preset-sel" aria-label="更多策略">' +
          '<option value="">更多策略 ▾</option>' +
          '<optgroup label="技术策略">' +
          MORE_PRESETS_TECH.map(function (p) {
            return '<option value="' + esc(p[0]) + '">' + esc(p[1]) + '</option>';
          }).join('') +
          '</optgroup>' +
          '<optgroup label="财务策略">' +
          MORE_PRESETS_FIN.map(function (p) {
            return '<option value="' + esc(p[0]) + '">' + esc(p[1]) + '</option>';
          }).join('') +
          '</optgroup>' +
        '</select>' +
        '<input type="search" class="sd-search" data-filter="q" placeholder="代码/名称…" aria-label="搜索代码或名称">' +
        '<button type="button" id="sdFilterToggle" aria-expanded="false" aria-controls="sdFilterPanel">筛选 ▾</button>' +
      '</div>' +

      /* ── Active filter chips (shown only when filters are active) */
      '<div class="sd-active-chips" hidden></div>' +

      /* ── Collapsible filter panel: tech row + financial row */
      '<div class="sd-filter-panel" id="sdFilterPanel" hidden>' +
        '<div class="sd-filter-row">' +
          '<span class="sd-filter-title">技术面</span>' +
          '<label class="sd-field">RSI ' + numPair('rsi_min', 'rsi_max') + '</label>' +
          selField('量比', 'rvol_min', [[1.5, '≥1.5'], [2, '≥2'], [3, '≥3'], [5, '≥5']]) +
          selField('均线', 'ma_trend', [['bull', '多头排列'], ['bear', '空头排列'],
            ['above_ema20', '站上EMA20'], ['above_ema50', '站上EMA50'], ['above_ema200', '站上EMA200']]) +
          selField('MACD', 'macd_filter', [['bull', '多头'], ['bear', '空头']]) +
          '<label class="sd-field">涨跌幅% ' + numPair('chg_min', 'chg_max') + '</label>' +
          selField('市值', 'min_mcap', []) +
          '<label class="sd-check"><input type="checkbox" data-filter="breakout20">20日突破</label>' +
        '</div>' +
        '<div class="sd-filter-row">' +
          '<span class="sd-filter-title">财务面</span>' +
          '<label class="sd-field">PE(TTM) ' + numPair('pe_min', 'pe_max') + '</label>' +
          selField('PB ≤', 'pb_max', [[1, '≤1'], [2, '≤2'], [3, '≤3'], [5, '≤5']]) +
          selField('ROE ≥', 'roe_min', [[10, '≥10%'], [15, '≥15%'], [20, '≥20%'], [25, '≥25%']]) +
          selField('营收同比 ≥', 'rev_growth_min', [[10, '≥10%'], [20, '≥20%'], [30, '≥30%'], [50, '≥50%']]) +
          selField('盈利同比 ≥', 'eps_growth_min', [[10, '≥10%'], [20, '≥20%'], [30, '≥30%'], [50, '≥50%']]) +
          selField('净利率 ≥', 'net_margin_min', [[10, '≥10%'], [20, '≥20%']]) +
          selField('股息率 ≥', 'div_yield_min', [[2, '≥2%'], [3, '≥3%'], [5, '≥5%']]) +
        '</div>' +
      '</div>' +

      /* ── data table */
      '<div class="sd-table-wrap">' +
        '<table class="sd-table"><thead><tr></tr></thead><tbody></tbody></table>' +
      '</div>' +
      '<div class="sd-status" role="status" aria-live="polite"></div>';

    body = drawer.querySelector('tbody');
    renderTableHeader();
    marketCapOptions();
  }

  function renderTableHeader() {
    const tr = drawer.querySelector('.sd-table thead tr');
    if (!tr) return;
    const cols = getColumns();
    tr.innerHTML = cols.map(c =>
      '<th scope="col"' + (c[0] ? ' data-column="' + c[0] + '" aria-sort="none"' : '') + '>' +
      (c[0] ? '<button type="button" class="sd-sort" data-sort="' + c[0] + '">' +
        esc(c[1]) + '<span class="sd-sort-arrow"></span></button>' : esc(c[1])) +
      '</th>').join('');
  }

  function marketCapOptions() {
    const values = _market === 'cn'
      ? [[1e10, '≥100亿'], [5e10, '≥500亿'], [1e11, '≥1000亿']]
      : [[2e9, '≥$2B'], [1e10, '≥$10B'], [1e11, '≥$100B']];
    const sel = drawer.querySelector('[data-filter="min_mcap"]');
    if (sel) sel.innerHTML = options([['', '不限']].concat(values));
  }

  /* ── layout helpers ─────────────────────────────────────────────────────── */

  function resizeChart() {
    if (typeof CS.updateChartLayout === 'function') CS.updateChartLayout();
    const chart = typeof CS.getChart === 'function' ? CS.getChart() : null;
    if (chart && typeof chart.resize === 'function') chart.resize();
  }

  function setHeight(height, persist) {
    const max = Math.floor(window.innerHeight * 0.64);
    _height = Math.min(max, Math.max(240, height));
    drawer.style.height = _height + 'px';
    const handle = drawer.querySelector('.sd-handle');
    handle.setAttribute('aria-valuemin', Math.min(240, max));
    handle.setAttribute('aria-valuemax', max);
    handle.setAttribute('aria-valuenow', _height);
    if (persist) {
      try { localStorage.setItem(HEIGHT_KEY, String(_height)); } catch (e) { /* Storage may be disabled. */ }
    }
    if (_open) resizeChart();
  }

  /* ── open / close ───────────────────────────────────────────────────────── */

  function setOpen(open) {
    if (_open === open) return;
    _open = open;
    drawer.hidden = !open;
    drawer.classList.toggle('open', open);
    ['bottomScreenerBtn', 'screenerTrigger'].forEach(id => {
      const btn = document.getElementById(id);
      if (btn) { btn.classList.toggle('on', open); btn.setAttribute('aria-pressed', String(open)); }
    });
    CS.emitEvent('screenerState', {open: open});
    resizeChart();
    if (open) fetchItems(false);
    else { clearTimeout(_timer); _request++; drawer.setAttribute('aria-busy', 'false'); }
  }

  function setStatus(message, error) {
    const status = drawer.querySelector('.sd-status');
    status.textContent = message;
    status.classList.toggle('error', !!error);
    status.hidden = !message;
  }

  /* ── pill / tab sync ────────────────────────────────────────────────────── */

  function updatePills() {
    drawer.querySelectorAll('[data-market]').forEach(btn => {
      const on = btn.dataset.market === _market;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    // Quick preset buttons
    drawer.querySelectorAll('.sd-preset[data-preset]').forEach(btn => {
      const on = btn.dataset.preset === _preset;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    // Sync more-presets select
    const presetSel = drawer.querySelector('.sd-preset-sel');
    if (presetSel) {
      const isQuick = QUICK_PRESETS.some(function (p) { return p[0] === _preset; });
      presetSel.value = isQuick ? '' : _preset;
      presetSel.classList.toggle('on', !isQuick && presetSel.value !== '');
    }
    // Sort-column arrows
    drawer.querySelectorAll('th[data-column]').forEach(th => {
      const active = th.dataset.column === _sort;
      th.setAttribute('aria-sort', active ? (_direction === 'asc' ? 'ascending' : 'descending') : 'none');
      const arrow = th.querySelector('.sd-sort-arrow');
      if (arrow) arrow.textContent = active ? (_direction === 'asc' ? ' ↑' : ' ↓') : '';
    });
    // View tabs
    drawer.querySelectorAll('.sd-view-btn[data-view]').forEach(btn => {
      const on = btn.dataset.view === _viewMode;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    });
  }

  /* ── render overview (compact summary + sector dropdown) ────────────────── */

  function renderOverview(data) {
    const s = data.summary || {};
    const up = number(s.upCount) ? s.upCount : 0;
    const down = number(s.downCount) ? s.downCount : 0;
    const moving = up + down;

    // Compact inline summary in the header – NO counter capsules
    const sumEl = drawer.querySelector('.sd-summary');
    if (sumEl) {
      sumEl.innerHTML =
        '<span class="sd-total"><b>' + esc(s.totalCount != null ? fmtInt(s.totalCount) : '—') + '</b>\u00a0只</span>' +
        '<span class="sd-sep-v">·</span>' +
        '<span class="sd-breadth">' +
          '<span class="sd-up">涨\u00a0' + esc(s.upCount == null ? '—' : s.upCount) + '</span>' +
          '<span class="sd-sep-v">\u00a0/\u00a0</span>' +
          '<span class="sd-down">跌\u00a0' + esc(s.downCount == null ? '—' : s.downCount) + '</span>' +
          '<span class="sd-breadth-bar" aria-hidden="true" style="margin-left:4px">' +
            '<span class="sd-breadth-up" style="width:' + (moving ? up / moving * 100 : 0) + '%"></span>' +
            '<span class="sd-breadth-down" style="width:' + (moving ? down / moving * 100 : 0) + '%"></span>' +
          '</span>' +
        '</span>' +
        '<span class="sd-sep-v">·</span>' +
        '<span class="sd-turnover">成交\u00a0' + amount(s.totalTurnover) + '</span>';
    }

    // Populate sector dropdown (sorted by avgChange, as returned by API)
    const sectorSel = drawer.querySelector('.sd-sector-sel');
    if (sectorSel) {
      const current = _filters.sector || '';
      sectorSel.innerHTML = '<option value="">全部行业</option>' +
        (data.sectors || []).filter(function (sec) { return sec && sec.id; }).map(function (sec) {
          return '<option value="' + esc(sec.id) + '"' + (current === sec.id ? ' selected' : '') + '>' +
            esc(sec.label || '未分类') +
            (number(sec.avgChange) ? '\u00a0' + percent(sec.avgChange) : '') +
          '</option>';
        }).join('');
      sectorSel.value = current;
    }
  }

  /* ── active filter chips ────────────────────────────────────────────────── */

  function renderActiveFilters() {
    const toggle = document.getElementById('sdFilterToggle');
    const chipsEl = drawer.querySelector('.sd-active-chips');
    if (!chipsEl) return;

    // Collect non-empty / non-false filters
    const active = [];
    Object.keys(_filters).forEach(function (key) {
      const val = _filters[key];
      if (val === '' || val === null || val === undefined || val === false) return;
      const baseLabel = FILTER_LABELS[key] || key;
      let display;
      if (key === 'breakout20') {
        display = baseLabel;
      } else if (key === 'sector') {
        const sel = drawer.querySelector('.sd-sector-sel');
        const opt = sel ? sel.querySelector('option[value="' + val + '"]') : null;
        // Strip the percentage from option text to get a tidy chip label
        const rawText = opt ? opt.textContent : String(val);
        display = '行业: ' + rawText.replace(/\s*[+\-]\d.*$/, '').trim();
      } else {
        const selEl = drawer.querySelector('[data-filter="' + key + '"]');
        if (selEl && selEl.tagName === 'SELECT') {
          const optEl = selEl.querySelector('option[value="' + val + '"]');
          display = baseLabel + (optEl ? ' ' + optEl.textContent : ' ' + val);
        } else {
          display = baseLabel + val;
        }
      }
      active.push({key: key, display: display});
    });

    if (!active.length) {
      chipsEl.hidden = true;
      if (toggle) {
        toggle.textContent = _filterPanelOpen ? '筛选 ▲' : '筛选 ▾';
        toggle.classList.remove('on');
        toggle.setAttribute('aria-expanded', String(_filterPanelOpen));
      }
      return;
    }

    chipsEl.hidden = false;
    chipsEl.innerHTML = active.map(function (item) {
      return '<button type="button" class="sd-chip" data-clear="' + esc(item.key) + '">' +
        esc(item.display) + ' ×</button>';
    }).join('');

    // Wire chip remove buttons
    chipsEl.querySelectorAll('.sd-chip[data-clear]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const key = btn.dataset.clear;
        delete _filters[key];
        // Clear the matching UI element
        const filterEl = drawer.querySelector('[data-filter="' + key + '"]');
        if (filterEl) {
          if (filterEl.type === 'checkbox') filterEl.checked = false;
          else filterEl.value = '';
        }
        if (key === 'sector') {
          const sel = drawer.querySelector('.sd-sector-sel');
          if (sel) sel.value = '';
        }
        renderActiveFilters();
        clearTimeout(_timer);
        _request++;
        body.innerHTML = '';
        setStatus('正在加载选股行情…', false);
        _timer = setTimeout(function () { fetchItems(false); }, 0);
      });
    });

    if (toggle) {
      const count = active.length;
      toggle.textContent = _filterPanelOpen
        ? '筛选 (' + count + ') ▲'
        : '筛选 (' + count + ') ▾';
      toggle.classList.add('on');
      toggle.setAttribute('aria-expanded', String(_filterPanelOpen));
    }
  }

  /* ── table rendering ────────────────────────────────────────────────────── */

  function renderCell(item, col) {
    const trends = [];
    if (item.maTrend === 'bull') trends.push(badge('多头排列', 'green'));
    if (item.maTrend === 'bear') trends.push(badge('空头排列', 'red'));
    if (item.macdBull) trends.push(badge('MACD多头', 'green'));
    else if (number(item.macd) && number(item.macdSignal) && item.macd < item.macdSignal && item.macd < 0)
      trends.push(badge('MACD空头', 'red'));
    const allowed = ['20日突破', '放量', '超卖', '超买', '低估值', '高ROE', '高成长', '高股息'];
    const signals = (item.signals || [])
      .filter(s => allowed.some(a => s.indexOf(a) !== -1 || a.indexOf(s) !== -1))
      .map(signal => badge(signal,
        signal.indexOf('突破') !== -1 ? 'blue' : signal.indexOf('放量') !== -1 ? 'amber' :
        /空头|超买/.test(signal) ? 'red' : 'green'))
      .join('');
    switch (col) {
      case 'code':
        return '<td class="sd-stock"><span class="sd-code">' + esc(item.code) + '</span>' +
          '<span class="sd-name">' + esc(item.name) + '</span>' +
          '<span class="sd-sector-name">' + esc(item.sectorCn || item.sector || '—') + '</span></td>';
      case 'close':      return '<td>' + fixed(item.close, 2) + '</td>';
      case 'change':     return '<td class="' + tone(item.change) + '">' + percent(item.change) + '</td>';
      case 'perfW':      return '<td class="' + tone(item.perfW) + '">' + percent(item.perfW) + '</td>';
      case 'perf1M':     return '<td class="' + tone(item.perf1M) + '">' + percent(item.perf1M) + '</td>';
      case 'turnover':   return '<td>' + amount(item.turnover) + '</td>';
      case 'marketCap':  return '<td>' + amount(item.marketCap) + '</td>';
      case 'rvol':       return '<td>' + fixed(item.rvol, 2) + '</td>';
      case 'rsi':        return '<td>' + fixed(item.rsi, 1) + '</td>';
      case 'macd':       return '<td>' + (trends.join('') || '—') + '</td>';
      case 'signals':    return '<td class="sd-signals">' + (signals || '—') + '</td>';
      case 'pe':         return '<td>' + (number(item.pe) ? fixed(item.pe, 1) : '—') + '</td>';
      case 'pb':         return '<td>' + (number(item.pb) ? fixed(item.pb, 2) : '—') + '</td>';
      case 'roe':        return '<td class="' + tone(item.roe) + '">' + (number(item.roe) ? fixed(item.roe, 1) + '%' : '—') + '</td>';
      case 'revGrowth':  return '<td class="' + tone(item.revGrowth) + '">' + (number(item.revGrowth) ? (item.revGrowth > 0 ? '+' : '') + fixed(item.revGrowth, 1) + '%' : '—') + '</td>';
      case 'epsGrowth':  return '<td class="' + tone(item.epsGrowth) + '">' + (number(item.epsGrowth) ? (item.epsGrowth > 0 ? '+' : '') + fixed(item.epsGrowth, 1) + '%' : '—') + '</td>';
      case 'netMargin':  return '<td class="' + tone(item.netMargin) + '">' + (number(item.netMargin) ? fixed(item.netMargin, 1) + '%' : '—') + '</td>';
      case 'divYield':   return '<td>' + (number(item.divYield) ? fixed(item.divYield, 2) + '%' : '—') + '</td>';
      default:           return '<td>—</td>';
    }
  }

  function renderRows() {
    const cols = getColumns();
    body.innerHTML = _items.map((item, index) =>
      '<tr class="sd-row" data-index="' + index + '" data-symbol="' + esc(item.symbol) +
      '" tabindex="0" aria-label="' + esc(item.name) + '">' +
      cols.map(c => renderCell(item, c[0])).join('') +
      '</tr>').join('');
    highlight();
  }

  function highlight() {
    _selected = typeof CS.getActiveSymbol === 'function' ? CS.getActiveSymbol() : _selected;
    body.querySelectorAll('.sd-row').forEach(row => {
      const on = row.dataset.symbol === _selected;
      row.classList.toggle('on', on);
      row.setAttribute('aria-current', String(on));
    });
  }

  /* ── symbol selection ───────────────────────────────────────────────────── */

  async function selectItem(index, scroll) {
    const item = _items[index];
    if (!item) return;
    const metadata = {};
    ['symbol', 'code', 'name', 'label', 'market', 'exchange', 'source', 'intervals']
      .forEach(key => { metadata[key] = item[key]; });
    try {
      CS.registerSymbolsBatch([metadata]);
      const load = CS.loadSymbol || CS.chooseSymbol;
      if (typeof load !== 'function') throw new Error('图表切换功能尚未就绪');
      const pending = load.call(CS, item.symbol);
      _selected = item.symbol;
      highlight();
      if (scroll) {
        const row = body.querySelector('[data-index="' + index + '"]');
        if (row) row.scrollIntoView({block: 'nearest'});
      }
      await pending;
      highlight();
    } catch (error) {
      setStatus('切换股票失败：' + (error.message || '请稍后重试'), true);
    }
  }

  /* ── data fetch ─────────────────────────────────────────────────────────── */

  async function fetchItems(force) {
    clearTimeout(_timer);
    const request = ++_request;
    const query = new URLSearchParams({market: _market, preset: _preset, limit: '400'});
    Object.keys(_filters).forEach(key => {
      const value = _filters[key];
      if (value !== '' && value != null && value !== false) query.set(key, String(value));
    });
    if (_sort) {
      query.set('sort_by', _sort === 'signals' ? 'turnover' : _sort);
      query.set('sort_dir', _sort === 'signals' ? 'desc' : _direction);
    }
    if (force) query.set('force_refresh', 'true');
    _items = [];
    body.innerHTML = '';
    drawer.querySelector('.sd-count').textContent = '命中 — 只';
    drawer.setAttribute('aria-busy', 'true');
    setStatus('正在加载选股行情…', false);
    updatePills();
    try {
      const data = await CS.api('/api/screener?' + query.toString());
      if (request !== _request) return;
      if (!data || data.ok === false || !Array.isArray(data.items))
        throw new Error('选股行情返回格式异常');
      _items = data.items;
      if (_sort === 'signals') {
        _items.sort((a, b) => {
          const count = (a.signals || []).length - (b.signals || []).length;
          return (count && (_direction === 'asc' ? count : -count)) ||
            String(a.code || a.symbol).localeCompare(String(b.code || b.symbol));
        });
      }
      renderOverview(data);
      renderRows();
      drawer.querySelector('.sd-count').textContent = '命中 ' + data.totalMatched + ' 只';
      const date = new Date(data.updatedAt);
      drawer.querySelector('.sd-updated').textContent = '更新于 ' +
        (data.updatedAt && !isNaN(date.getTime())
          ? [date.getHours(), date.getMinutes(), date.getSeconds()]
              .map(n => String(n).padStart(2, '0')).join(':')
          : '—');
      setStatus(_items.length ? '' : '暂无匹配股票，请调整筛选条件', false);
    } catch (error) {
      if (request !== _request) return;
      const sumEl = drawer.querySelector('.sd-summary');
      if (sumEl) sumEl.innerHTML = '';
      drawer.querySelector('.sd-updated').textContent = '更新于 —';
      setStatus('选股行情加载失败：' + (error.message || '请稍后重试'), true);
    } finally {
      if (request === _request) drawer.setAttribute('aria-busy', 'false');
    }
  }

  /* ── reset ──────────────────────────────────────────────────────────────── */

  function reset() {
    _filters = {};
    _preset = 'turnover';
    _sort = '';
    _direction = 'desc';
    _viewMode = 'general';
    _filterPanelOpen = false;

    // Collapse filter panel
    const panel = document.getElementById('sdFilterPanel');
    if (panel) panel.hidden = true;

    // Clear all data-filter inputs
    drawer.querySelectorAll('[data-filter]').forEach(input => {
      if (input.type === 'checkbox') input.checked = false;
      else input.value = '';
    });

    // Reset sector dropdown
    const sectorSel = drawer.querySelector('.sd-sector-sel');
    if (sectorSel) sectorSel.value = '';

    // Reset more-presets dropdown
    const presetSel = drawer.querySelector('.sd-preset-sel');
    if (presetSel) { presetSel.value = ''; presetSel.classList.remove('on'); }

    renderActiveFilters();
    updatePills();
    renderTableHeader();
    fetchItems(false);
  }

  /* ── filter change handler ──────────────────────────────────────────────── */

  function filterChanged(event) {
    const input = event.target;

    // Sector select
    if (input.classList.contains('sd-sector-sel') && event.type === 'change') {
      _filters.sector = input.value;
      renderActiveFilters();
      clearTimeout(_timer);
      _request++;
      _items = [];
      body.innerHTML = '';
      setStatus('正在加载选股行情…', false);
      _timer = setTimeout(function () { fetchItems(false); }, 0);
      return;
    }

    // More-presets select
    if (input.classList.contains('sd-preset-sel') && event.type === 'change' && input.value) {
      _preset = input.value;
      _sort = '';
      updatePills();
      fetchItems(false);
      return;
    }

    // Generic data-filter inputs
    const filterInput = input.closest('[data-filter]');
    if (!filterInput) return;
    if ((filterInput.tagName === 'SELECT' || filterInput.type === 'checkbox')
        !== (event.type === 'change')) return;
    if (filterInput.type === 'number' && filterInput.value !== '' && !filterInput.validity.valid) return;
    _filters[filterInput.dataset.filter] = filterInput.type === 'checkbox'
      ? filterInput.checked : filterInput.value.trim();
    renderActiveFilters();
    clearTimeout(_timer);
    _request++;
    _items = [];
    body.innerHTML = '';
    setStatus('正在加载选股行情…', false);
    _timer = setTimeout(function () { fetchItems(false); },
      filterInput.type === 'search' || filterInput.type === 'number' ? 220 : 0);
  }

  function editable(target) {
    return target && (['INPUT', 'SELECT', 'TEXTAREA'].indexOf(target.tagName) !== -1
      || target.isContentEditable);
  }

  /* ── wire events ────────────────────────────────────────────────────────── */

  function wire() {
    CS.registerTopAction('screener', () => setOpen(!_open));
    const bottom = document.getElementById('bottomScreenerBtn');
    if (bottom) bottom.addEventListener('click', () => setOpen(!_open));
    CS.onEvent('newsDrawerState', state => { if (state && state.open) setOpen(false); });
    CS.onEvent('symbolChanged', highlight);

    drawer.addEventListener('input', filterChanged);
    drawer.addEventListener('change', filterChanged);

    drawer.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (button) {
        if (button.classList.contains('sd-close')) { setOpen(false); return; }
        if (button.classList.contains('sd-refresh')) { fetchItems(true); return; }
        if (button.classList.contains('sd-reset')) { reset(); return; }

        if (button.hasAttribute('data-market')) {
          if (_market === button.dataset.market) return;
          _market = button.dataset.market;
          marketCapOptions();
          reset();
          return;
        }

        if (button.hasAttribute('data-preset')) {
          _preset = button.dataset.preset;
          _sort = '';
          // Clear the more-presets select when a quick button is clicked
          const presetSel = drawer.querySelector('.sd-preset-sel');
          if (presetSel) { presetSel.value = ''; presetSel.classList.remove('on'); }
          fetchItems(false);
          return;
        }

        if (button.hasAttribute('data-sort')) {
          _direction = _sort === button.dataset.sort && _direction === 'desc' ? 'asc' : 'desc';
          _sort = button.dataset.sort;
          fetchItems(false);
          return;
        }

        if (button.hasAttribute('data-view')) {
          if (_viewMode === button.dataset.view) return;
          _viewMode = button.dataset.view;
          updatePills();
          renderTableHeader();
          renderRows();
          return;
        }

        // Filter panel toggle
        if (button.id === 'sdFilterToggle') {
          _filterPanelOpen = !_filterPanelOpen;
          const panel = document.getElementById('sdFilterPanel');
          if (panel) panel.hidden = !_filterPanelOpen;
          renderActiveFilters();
          return;
        }
      }

      const row = event.target.closest('.sd-row');
      if (row) selectItem(Number(row.dataset.index), false);
    });

    // Enter / Space on table rows
    drawer.addEventListener('keydown', event => {
      const row = event.target.closest('.sd-row');
      if (row && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        selectItem(Number(row.dataset.index), false);
      }
    });

    // Global keyboard: Alt+S open/close, ↑/↓ navigate rows
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || editable(document.activeElement)) return;
      if (event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        setOpen(!_open);
        return;
      }
      if (!_open || event.altKey || event.ctrlKey || event.metaKey ||
          document.querySelector('.tv-modal-backdrop, .tv-ds-dialog[open], dialog[open]') ||
          Array.from(document.querySelectorAll(
            '.symbol-search-modal,[role="dialog"],#intervalPopover,.workspace-popover,.wl-popup'))
            .some(el => el.getClientRects().length)) return;
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      if (!_items.length || event.target.closest('.sd-handle')) return;
      event.preventDefault();
      event.stopPropagation();
      const active = typeof CS.getActiveSymbol === 'function' ? CS.getActiveSymbol() : _selected;
      const index = _items.findIndex(item => item.symbol === active);
      const next = index < 0
        ? (event.key === 'ArrowDown' ? 0 : _items.length - 1)
        : Math.max(0, Math.min(_items.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      selectItem(next, true);
    }, true);

    // Height drag handle
    const handle = drawer.querySelector('.sd-handle');
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      _drag = {y: event.clientY, height: _height};
      handle.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    handle.addEventListener('pointermove', event => {
      if (_drag) setHeight(_drag.height + _drag.y - event.clientY, false);
    });
    const endDrag = () => { if (_drag) { _drag = null; setHeight(_height, true); } };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
    handle.addEventListener('lostpointercapture', endDrag);
    handle.addEventListener('dblclick', () => {
      const tall = Math.floor(window.innerHeight * 0.64);
      const compact = Math.min(240, tall);
      setHeight(_height > (compact + tall) / 2 ? compact : tall, true);
    });
    handle.addEventListener('keydown', event => {
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        setHeight(_height + (event.key === 'ArrowUp' ? 24 : -24), true);
      }
    });
    window.addEventListener('resize', () => setHeight(_height, false));
  }

  /* ── init ───────────────────────────────────────────────────────────────── */

  function init() {
    CS = window.ChartSite;
    if (!CS) return;
    drawer = document.getElementById('screenerDrawer');
    if (!drawer) return;
    build();
    let saved;
    try { saved = Number(localStorage.getItem(HEIGHT_KEY)); } catch (e) { /* Use the default. */ }
    setHeight(Number.isFinite(saved) && saved > 0 ? saved : 340, false);
    wire();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
