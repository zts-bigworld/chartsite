/** Equity screener drawer with a compact toolbar and query cache. */
(function () {
  'use strict';

  const HEIGHT_KEY = 'chartsite.screenerHeight.v1';

  /* 4 high-frequency quick-access preset buttons */
  const QUICK_PRESETS = [
    ['turnover', '成交额榜'], ['gainers', '涨幅榜'],
    ['bull_trend', '多头趋势'], ['quality_value', '绩优价值']
  ];

  /* Remaining 11 presets exposed via "更多策略" grouped menu */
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
    ['code', '股票'], ['close', '最新价'], ['change', '涨跌幅'],
    ['perfW', '5日%'], ['perf1M', '20日%'], ['turnover', '成交额'],
    ['marketCap', '市值'], ['signals', '信号']
  ];
  const COLS_TECHNICAL = [
    ['code', '股票'], ['close', '最新价'], ['change', '涨跌幅'],
    ['perfW', '5日%'], ['perf1M', '20日%'], ['turnover', '成交额'],
    ['rvol', '量比'], ['rsi', 'RSI'], ['macd', '均线/MACD'], ['signals', '信号']
  ];
  const COLS_FINANCIAL = [
    ['code', '股票'], ['close', '最新价'], ['change', '涨跌幅'],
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

  let CS, drawer, table, body;
  let _open = false, _items = [], _market = 'cn', _preset = 'turnover';
  let _filters = {}, _sort = '', _direction = 'desc', _request = 0, _timer;
  let _height = 340, _drag = null, _selected = '';
  let _viewMode = 'general';
  let _filterPanelOpen = false;

  /* ── utilities ─────────────────────────────────────────────────────────── */

  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const number = value => typeof value === 'number' && Number.isFinite(value);
  const formats = [0, 1, 2].map(digits => new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits, maximumFractionDigits: digits
  }));
  const fixed = (value, digits) => number(value) ? formats[digits].format(value) : '—';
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

  function presetGroup(title, presets) {
    return '<div><strong>' + title + '</strong>' + presets.map(([id, label]) =>
      '<button type="button" class="sd-preset" data-preset="' + id + '">' + esc(label) + '</button>'
    ).join('') + '</div>';
  }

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
          '<span class="sd-count">命中 — 只</span>' +
          '<div class="sd-actions">' +
            '<button type="button" class="sd-refresh" aria-label="刷新" title="更新于 —">↻</button>' +
            '<button type="button" class="sd-close" aria-label="关闭选股器">×</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="sd-toolbar">' +
        '<div class="sd-presets">' +
        QUICK_PRESETS.map(function (p) {
          return '<button type="button" class="sd-preset' + (p[0] === _preset ? ' on' : '') +
            '" data-preset="' + p[0] + '" aria-pressed="' + (p[0] === _preset) + '">' + esc(p[1]) + '</button>';
        }).join('') +
        '<button type="button" class="sd-preset sd-more" aria-expanded="false" aria-controls="sdMoreMenu">更多 ▾</button></div>' +
        '<select class="sd-sector-sel" data-filter="sector" aria-label="行业筛选"><option value="">全部行业</option></select>' +
        '<input type="search" class="sd-search" data-filter="q" placeholder="代码/名称…" aria-label="搜索代码或名称">' +
        '<button type="button" id="sdFilterToggle" aria-expanded="false" aria-controls="sdFilterPanel">筛选 ▾</button>' +
          '<div class="sd-view-tabs" role="group" aria-label="列表视图">' +
            '<button type="button" class="sd-view-btn on" data-view="general" aria-pressed="true">综合</button>' +
            '<button type="button" class="sd-view-btn" data-view="technical" aria-pressed="false">技术面</button>' +
            '<button type="button" class="sd-view-btn" data-view="financial" aria-pressed="false">财务面</button>' +
          '</div>' +
      '</div>' +
      '<div id="sdMoreMenu" hidden>' +
        presetGroup('技术', MORE_PRESETS_TECH) + presetGroup('财务', MORE_PRESETS_FIN) +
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
        '<div class="sd-actions">' +
          '<button type="button" class="sd-reset">重置全部</button>' +
          '<button type="button" class="sd-done">完成</button>' +
        '</div>' +
      '</div>' +

      /* ── data table */
      '<div class="sd-table-wrap">' +
        '<table class="sd-table"><thead><tr></tr></thead><tbody></tbody></table>' +
      '</div>' +
      '<div class="sd-status" role="status" aria-live="polite"></div>';

    table = drawer.querySelector('.sd-table');
    body = table.querySelector('tbody');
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
    if (open) {
      fetchItems(false);
      const other = _market === 'cn' ? 'us' : 'cn';
      const preload = () => {
        if (_open && _market !== other) prefetch(queryFor(100, other));
      };
      if (window.requestIdleCallback) window.requestIdleCallback(preload);
      else setTimeout(preload, 1500);
    } else {
      showMenu(false);
      cancelRequest();
      setLoading(false);
    }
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
    // Preset buttons
    drawer.querySelectorAll('.sd-preset[data-preset]').forEach(btn => {
      const on = btn.dataset.preset === _preset;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    const more = drawer.querySelector('.sd-more');
    const selected = [...MORE_PRESETS_TECH, ...MORE_PRESETS_FIN].find(([id]) => id === _preset);
    more.textContent = (selected ? selected[1] : '更多') + ' ▾';
    more.classList.toggle('on', !!selected);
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
        '<span class="sd-turnover">成交额\u00a0' + amount(s.totalTurnover) + '</span>';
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
        const opt = sel?.selectedOptions[0];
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
        renderActiveFilters();
        fetchItems(false);
      });
    });

    if (toggle) {
      const count = active.length;
      toggle.innerHTML = '筛选 <b>' + count + '</b>' + (_filterPanelOpen ? ' ▲' : ' ▾');
      toggle.classList.add('on');
      toggle.setAttribute('aria-expanded', String(_filterPanelOpen));
    }
  }

  /* ── table rendering ────────────────────────────────────────────────────── */

  function rowSignals(item) {
    const trends = [];
    if (item.maTrend === 'bull') trends.push('多头排列');
    if (item.maTrend === 'bear') trends.push('空头排列');
    if (item.macdBull) trends.push('MACD多头');
    else if (number(item.macd) && number(item.macdSignal) && item.macd < item.macdSignal && item.macd < 0)
      trends.push('MACD空头');
    const allowed = ['20日突破', '放量', '超卖', '超买', '低估值', '高ROE', '高成长', '高股息'];
    const signals = (item.signals || []).filter(s => allowed.some(a => s.includes(a) || a.includes(s)));
    const labels = _viewMode === 'general' ? [...new Set([...trends, ...signals])] : signals;
    const limit = _viewMode === 'general' ? 3 : labels.length;
    const format = s => badge(s, s.includes('突破') ? 'blue' : s.includes('放量') ? 'amber' :
      /空头|超买/.test(s) ? 'red' : 'green');
    return {
      trends: trends.map(format).join(''),
      title: esc(labels.join(' · ')),
      badges: labels.slice(0, limit).map(format).join('') + (labels.length > limit ? ' +' + (labels.length - limit) : '')
    };
  }

  function renderCell(item, col, info) {
    switch (col) {
      case 'code':
        return '<td class="sd-stock" title="' + esc(item.name + ' · ' + (item.sectorCn || item.sector || '—')) +
          '"><span class="sd-code">' + esc(item.code) + '</span><span class="sd-name">' + esc(item.name) + '</span></td>';
      case 'close':      return '<td>' + fixed(item.close, 2) + '</td>';
      case 'change':     return '<td class="' + tone(item.change) + '">' + percent(item.change) + '</td>';
      case 'perfW':      return '<td class="' + tone(item.perfW) + '">' + percent(item.perfW) + '</td>';
      case 'perf1M':     return '<td class="' + tone(item.perf1M) + '">' + percent(item.perf1M) + '</td>';
      case 'turnover':   return '<td>' + amount(item.turnover) + '</td>';
      case 'marketCap':  return '<td>' + amount(item.marketCap) + '</td>';
      case 'rvol':       return '<td>' + fixed(item.rvol, 2) + '</td>';
      case 'rsi':        return '<td>' + fixed(item.rsi, 1) + '</td>';
      case 'macd':       return '<td>' + (info.trends || '—') + '</td>';
      case 'signals':    return '<td class="sd-signals" title="' + info.title + '">' + (info.badges || '—') + '</td>';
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

  let selectedRow;
  const rowIndices = new Map();

  function renderRows() {
    const cols = getColumns();
    const focused = document.activeElement?.closest('.sd-row')?.dataset.symbol;
    rowIndices.clear();
    selectedRow = null;
    body.innerHTML = _items.map((item, index) => {
      rowIndices.set(item.symbol, index);
      const info = _viewMode === 'financial' ? null : rowSignals(item);
      return '<tr class="sd-row" data-index="' + index + '" data-symbol="' + esc(item.symbol) +
        '" tabindex="0" aria-label="' + esc(item.name) + '">' +
        cols.map(c => renderCell(item, c[0], info)).join('') + '</tr>';
    }).join('');
    highlight();
    if (focused) body.rows[rowIndices.get(focused)]?.focus({preventScroll: true});
  }

  function highlight() {
    _selected = typeof CS.getActiveSymbol === 'function' ? CS.getActiveSymbol() : _selected;
    const next = body.rows[rowIndices.get(_selected)];
    if (selectedRow === next) return;
    selectedRow?.classList.remove('on');
    selectedRow?.removeAttribute('aria-current');
    selectedRow = next;
    next?.classList.add('on');
    next?.setAttribute('aria-current', 'true');
  }

  /* ── symbol selection ───────────────────────────────────────────────────── */

  async function selectItem(index, scroll) {
    const item = _items[index];
    if (!item || !currentKey || table.inert) return;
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

  const cache = new Map();
  const pending = new Map();
  let currentKey = '', totalMatched = Infinity, limit = 100;

  function queryFor(size, defaultMarket) {
    const query = new URLSearchParams({
      market: defaultMarket || _market, preset: defaultMarket ? 'turnover' : _preset, limit: size
    });
    if (defaultMarket) return query.toString();
    Object.keys(_filters).sort().forEach(key => {
      const value = _filters[key];
      if (value !== '' && value != null && value !== false) query.set(key, String(value));
    });
    // The API has no signal-count sort. Rank the turnover sample locally.
    if (_sort) {
      query.set('sort_by', _sort === 'signals' ? 'turnover' : _sort);
      query.set('sort_dir', _sort === 'signals' ? 'desc' : _direction);
    }
    return query.toString();
  }

  function cached(key) {
    const entry = cache.get(key);
    if (!entry) return;
    cache.delete(key);
    if (Date.now() - entry.time >= 60000) return;
    cache.set(key, entry);
    return entry;
  }

  function download(key, force) {
    if (pending.has(key) && !force) return pending.get(key).promise;
    if (force) pending.get(key)?.controller.abort();
    const controller = new AbortController();
    const url = '/api/screener?' + key + (force ? '&force_refresh=true' : '');
    const promise = CS.api(url, {signal: controller.signal}).then(data => {
      if (!data || data.ok === false || !Array.isArray(data.items))
        throw new Error('选股行情返回格式异常');
      if (!controller.signal.aborted) {
        cache.delete(key);
        cache.set(key, {data, time: Date.now()});
        if (cache.size > 40) cache.delete(cache.keys().next().value);
      }
      return data;
    }).finally(() => {
      if (pending.get(key)?.controller === controller) pending.delete(key);
    });
    pending.set(key, {controller, promise});
    return promise;
  }

  function prefetch(key) {
    if (!cached(key)) download(key, false).catch(() => {});
  }

  function cancelRequest(keepKey) {
    clearTimeout(_timer);
    _request++;
    if (currentKey !== keepKey) {
      pending.get(currentKey)?.controller.abort();
      pending.delete(currentKey);
    }
    currentKey = '';
  }

  function setLoading(busy) {
    drawer.setAttribute('aria-busy', String(busy));
    table.classList.toggle('sd-loading', busy);
    table.inert = busy;
  }

  function sortRows() {
    const value = item => _sort === 'signals' ? (item.signals || []).length : item[_sort];
    _items.sort((a, b) => {
      const x = value(a), y = value(b);
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      const diff = _sort === 'code' ? String(x).localeCompare(String(y)) : x - y;
      return (_direction === 'asc' ? diff : -diff) ||
        String(a.code || a.symbol).localeCompare(String(b.code || b.symbol));
    });
  }

  function display(data, resetScroll) {
    totalMatched = data.totalMatched ?? Infinity;
    _items = data.items.slice();
    if (_sort && (_sort === 'signals' || totalMatched <= _items.length)) sortRows();
    renderOverview(data);
    renderRows();
    if (resetScroll) drawer.querySelector('.sd-table-wrap').scrollTop = 0;
    drawer.querySelector('.sd-count').textContent = '命中 ' + (data.totalMatched ?? '—') + ' 只';
    const date = new Date(data.updatedAt);
    drawer.querySelector('.sd-refresh').title = '更新于 ' +
      (data.updatedAt && !isNaN(date.getTime())
        ? [date.getHours(), date.getMinutes(), date.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
        : '—');
    setStatus(_items.length ? '' : '暂无匹配股票，请调整筛选条件', false);
  }

  async function fetchItems(force, size = 100) {
    const key = queryFor(size);
    cancelRequest(force ? null : key);
    currentKey = key;
    const extending = size === 300 && limit === 100 && !force;
    const previousTotal = totalMatched;
    limit = size;
    const request = _request;
    if (force) {
      cache.delete(queryFor(100));
      cache.delete(queryFor(300));
    }
    const hit = !force && cached(key);
    updatePills();
    setLoading(!hit);
    setStatus('', false);
    if (hit) {
      display(hit.data, size === 100);
      if (Date.now() - hit.time <= 20000) return;
    } else {
      totalMatched = Infinity;
    }
    try {
      const data = await download(key, force);
      if (request === _request && currentKey === key) display(data, !hit && size === 100);
    } catch (error) {
      if (request !== _request || error.name === 'AbortError' || hit) return;
      if (extending) {
        limit = 100;
        totalMatched = previousTotal;
        currentKey = queryFor(limit);
        setStatus('加载更多失败，请重新滚动或刷新', true);
        return;
      }
      currentKey = '';
      _items = [];
      renderRows();
      drawer.querySelector('.sd-count').textContent = '命中 — 只';
      drawer.querySelector('.sd-refresh').title = '更新于 —';
      drawer.querySelector('.sd-summary').textContent = '';
      setStatus('选股行情加载失败：' + (error.message || '请稍后重试'), true);
    } finally {
      if (request === _request) setLoading(false);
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

    renderActiveFilters();
    renderTableHeader();
    renderRows();
    fetchItems(false);
  }

  /* ── filter change handler ──────────────────────────────────────────────── */

  function filterChanged(event) {
    const input = event.target;
    if (!input.dataset.filter) return;
    const search = input.type === 'search';
    if (input.type === 'number') {
      if (!['focusout', 'keydown'].includes(event.type) || !input.validity.valid) return;
    } else if (event.type !== (search ? 'input' : 'change')) return;
    const key = input.dataset.filter;
    const value = input.type === 'checkbox' ? input.checked : input.value.trim();
    if ((_filters[key] ?? '') === value) return;
    _filters[key] = value;
    renderActiveFilters();
    if (search) {
      cancelRequest();
      setLoading(true);
      _timer = setTimeout(() => fetchItems(false), 250);
    } else fetchItems(false);
  }

  function showMenu(open) {
    const menu = drawer.querySelector('#sdMoreMenu');
    const button = drawer.querySelector('.sd-more');
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      const left = button.getBoundingClientRect().left - drawer.getBoundingClientRect().left;
      menu.style.left = Math.max(0, Math.min(left, drawer.clientWidth - menu.offsetWidth)) + 'px';
      (menu.querySelector('.on') || menu.querySelector('button')).focus();
    }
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
    bottom?.addEventListener('mouseenter', () => { if (!_open) prefetch(queryFor(100)); });
    const wrap = drawer.querySelector('.sd-table-wrap');
    wrap.addEventListener('scroll', () => {
      if (_open && currentKey && !table.inert && limit === 100 && _items.length < totalMatched &&
          wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight <= 200) fetchItems(false, 300);
    });
    document.addEventListener('click', event => {
      if (!drawer.querySelector('#sdMoreMenu').hidden && !event.target.closest('.sd-more')) showMenu(false);
    });
    drawer.addEventListener('focusout', filterChanged);
    CS.onEvent('newsDrawerState', state => { if (state && state.open) setOpen(false); });
    CS.onEvent('symbolChanged', highlight);

    drawer.addEventListener('input', filterChanged);
    drawer.addEventListener('change', filterChanged);

    drawer.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (button) {
        if (button.classList.contains('sd-close')) { setOpen(false); return; }
        if (button.classList.contains('sd-refresh')) { fetchItems(true, limit); return; }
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
          if (button.closest('#sdMoreMenu')) {
            showMenu(false);
            drawer.querySelector('.sd-more').focus();
          }
          fetchItems(false);
          return;
        }

        if (button.hasAttribute('data-sort')) {
          _direction = _sort === button.dataset.sort && _direction === 'desc' ? 'asc' : 'desc';
          _sort = button.dataset.sort;
          if (totalMatched <= _items.length && currentKey && !table.inert) {
            cancelRequest();
            sortRows();
            renderRows();
            updatePills();
            currentKey = queryFor(limit);
            return;
          }
          fetchItems(false);
          return;
        }

        if (button.hasAttribute('data-view')) {
          if (_viewMode === button.dataset.view) return;
          _viewMode = button.dataset.view;
          renderTableHeader();
          updatePills();
          renderRows();
          return;
        }

        // Filter panel toggle
        if (button.classList.contains('sd-more')) {
          showMenu(drawer.querySelector('#sdMoreMenu').hidden);
          return;
        }
        if (button.id === 'sdFilterToggle' || button.classList.contains('sd-done')) {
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
      if (event.key === 'Enter' && event.target.type === 'number') filterChanged(event);
      if (event.key === 'Escape' && !drawer.querySelector('#sdMoreMenu').hidden) {
        showMenu(false);
        drawer.querySelector('.sd-more').focus();
        event.preventDefault();
      }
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
      if (!currentKey || table.inert || !drawer.querySelector('#sdMoreMenu').hidden || !_items.length || event.target.closest('.sd-handle')) return;
      event.preventDefault();
      event.stopPropagation();
      const active = typeof CS.getActiveSymbol === 'function' ? CS.getActiveSymbol() : _selected;
      const index = rowIndices.get(active) ?? -1;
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
