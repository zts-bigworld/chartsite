/* Personal charting UI — KLineChart v9 (UMD build) */
(() => {
  'use strict';

  const DEFAULT_INTERVALS = ['15m', '30m', '1h', '2h', '4h', '1d', '2d', '3d', '5d', '8d', '13d', '1w', '2w', '1M', '3M', '1y'];
  const COMMON_INTERVALS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M'];
  const CUSTOM_INTERVALS_KEY = 'chartsite.customIntervals.v1';
  const IV_PINNED_KEY = 'chartsite.intervalPopoverPinned.v1';
  const IV_POS_KEY = 'chartsite.intervalPopoverPos.v1';
  const SYMBOL_ALIASES = { 'CMDTY:XAU_SPOT': 'CMDTY:XAUUSD', 'CMDTY:XAG_SPOT': 'CMDTY:XAGUSD' };
  const resolveSymbolAlias = symbol => SYMBOL_ALIASES[symbol] || symbol;
  let intervalPopoverPinned = readStored(IV_PINNED_KEY, false) === true;
  let intervalPopoverPos = readStored(IV_POS_KEY, null);
  let zenIntervalPopoverPos = null;

  const INTERVAL_BOUNDS = {
    m: [1, 1440],
    h: [1, 720],
    d: [1, 365],
    w: [1, 104],
    M: [1, 120],
    y: [1, 20],
  };
  const UNIT_LABEL = { m: '分', h: '时', d: '日', w: '周', M: '月', y: '年' };
  const UNIT_ALIAS = { Y: 'y', H: 'h', D: 'd', W: 'w' };

  function parseInterval(raw) {
    if (typeof raw !== 'string') return null;
    let s = raw.trim();
    if (s.length >= 2 && UNIT_ALIAS[s.slice(-1)]) {
      s = s.slice(0, -1) + UNIT_ALIAS[s.slice(-1)];
    }
    const m = /^([1-9]\d*)([mhdwMy])$/.exec(s);
    if (!m) return null;
    const count = Number(m[1]);
    const unit = m[2];
    const [lo, hi] = INTERVAL_BOUNDS[unit];
    if (count < lo || count > hi) return null;
    return { count, unit, canonical: `${count}${unit}` };
  }

  function formatIntervalLabel(iv) {
    const p = parseInterval(iv);
    if (!p) return iv;
    if (p.canonical === '1d') return '日';
    if (p.canonical === '1w') return '周';
    if (p.canonical === '1M') return '月';
    if (p.canonical === '1y') return '年';
    return `${p.count}${UNIT_LABEL[p.unit] || p.unit}`;
  }

  function loadCustomIntervals() {
    try {
      const arr = JSON.parse(localStorage.getItem(CUSTOM_INTERVALS_KEY) || '[]');
      if (!Array.isArray(arr)) return [];
      const out = [];
      for (const iv of arr) {
        const p = parseInterval(iv);
        if (p && !DEFAULT_INTERVALS.includes(p.canonical) && !out.includes(p.canonical)) {
          out.push(p.canonical);
        }
      }
      return out;
    } catch (e) {
      return [];
    }
  }

  function saveCustomIntervals() {
    try {
      localStorage.setItem(CUSTOM_INTERVALS_KEY, JSON.stringify(state.customIntervals));
    } catch (e) { /* storage unavailable */ }
  }

  const MIN15_MARKETS = new Set([
    'twse', 'tpex', 'fx', 'yield', 'commodity', 'index',
    'us', 'eu', 'hk', 'jp', 'asia', 'americas', 'yf', 'cn_futures',
  ]);

  function isDailyOnlySymbol(sym) {
    return Boolean(sym && (
      sym.source === 'FRED'
      || sym.source === 'EODHD'
      || sym.market === 'macro'
      || (sym.source === 'BaoStock' && !(sym.intervals || []).some((x) => x === '30m' || x === '60m'))
    ));
  }

  function supportsInterval(sym, iv) {
    if (!sym) return false;
    const p = parseInterval(iv);
    if (!p) return false;
    if (isDailyOnlySymbol(sym)) {
      return p.unit !== 'm' && p.unit !== 'h';
    }
    if (MIN15_MARKETS.has(sym.market)) {
      return p.unit !== 'm' || p.count % 15 === 0;
    }
    if (sym.market === 'cn') {
      const hasIntra = (sym.intervals || []).some((x) => x === '30m' || x === '60m');
      if (p.unit === 'm' || p.unit === 'h') {
        if (!hasIntra) return false;
        if (p.unit === 'm' && p.count % 30 !== 0) return false;
      }
      return true;
    }
    return true;
  }

  const DRAWING_MTF_SYNC_KEY = 'chartsite.drawingMtfSync.v1';
  const mappedPointSnapshots = new Map();
  const drawingWrites = new Map();
  const state = {
    symbols: [],
    totalCatalogCount: 0,
    marketCounts: {},
    symbol: null,
    interval: null,
    bars: [],
    overlays: [],
    tool: null,
    chart: null,
    saveTimers: new Map(),
    drawingMtfSync: readStored(DRAWING_MTF_SYNC_KEY, true) !== false,
    request: 0,
    ready: false,
    watermarkObserver: null,
    customIntervals: loadCustomIntervals(),
    pinnedIntervals: readStored('chartsite.pinnedIntervals.v1', ['15m','30m','1h','2h','4h','1d','1w']),
    candleStyle: readStored('chartsite.candleStyle.v1', 'candle_solid'),
    crosshairMode: readStored('chartsite.crosshairMode.v1', 'crosshair'),
    customBars: null, undo: [], redo: [], selectedOverlay: null,
    legendCollapsed: readStored('chartsite.legendCollapsed.v1', false),
  };

  const MARKETS = {
    us: '美股',
    eu: '欧股',
    hk: '港股',
    jp: '日股',
    asia: '亚太股市',
    americas: '美洲股市',
    commodity: '全球商品期货',
    cn_futures: '中国期货',
    index: '全球指数',
    fx: '外汇',
    yield: '债券收益率',
    macro: '宏观流动性',
    crypto: '数字币现货',
    crypto_perp: '数字币永续',
    cn: 'A 股',
    twse: '台股上市',
    tpex: '台股上柜',
    yf: '在线扩展',
    formula: '合成公式',
  };
  /* ---- Timezone Bus (C1) ---- */
  const EXCHANGE_TZ_MAP = {
    us:'America/New_York', americas:'America/New_York', index:'America/New_York',
    yield:'America/New_York', macro:'America/New_York',
    cn:'Asia/Shanghai', cn_futures:'Asia/Shanghai',
    hk:'Asia/Hong_Kong', twse:'Asia/Taipei', tpex:'Asia/Taipei',
    jp:'Asia/Tokyo', eu:'Europe/Berlin', asia:'Asia/Singapore',
    crypto:'UTC', crypto_perp:'UTC', fx:'UTC', commodity:'UTC',
  };
  const TZ_LIST = [
    {label:'世界统一时间',tz:'UTC'},{label:'交易所',tz:'exchange'},
    {label:'檀香山',tz:'Pacific/Honolulu'},{label:'锚地',tz:'America/Anchorage'},
    {label:'朱诺',tz:'America/Juneau'},{label:'洛杉矶',tz:'America/Los_Angeles'},
    {label:'丹佛',tz:'America/Denver'},{label:'菲尼克斯',tz:'America/Phoenix'},
    {label:'温哥华',tz:'America/Vancouver'},{label:'墨西哥城',tz:'America/Mexico_City'},
    {label:'圣萨尔瓦多',tz:'America/El_Salvador'},{label:'芝加哥',tz:'America/Chicago'},
    {label:'波哥大',tz:'America/Bogota'},{label:'多伦多',tz:'America/Toronto'},
    {label:'利马',tz:'America/Lima'},{label:'纽约',tz:'America/New_York'},
    {label:'加拉加斯',tz:'America/Caracas'},{label:'Halifax',tz:'America/Halifax'},
    {label:'布宜诺斯艾利斯',tz:'America/Argentina/Buenos_Aires'},{label:'圣保罗',tz:'America/Sao_Paulo'},
    {label:'伦敦',tz:'Europe/London'},{label:'柏林',tz:'Europe/Berlin'},
    {label:'巴黎',tz:'Europe/Paris'},{label:'苏黎世',tz:'Europe/Zurich'},
    {label:'雅典',tz:'Europe/Athens'},{label:'莫斯科',tz:'Europe/Moscow'},
    {label:'迪拜',tz:'Asia/Dubai'},{label:'加尔各答',tz:'Asia/Kolkata'},
    {label:'曼谷',tz:'Asia/Bangkok'},{label:'新加坡',tz:'Asia/Singapore'},
    {label:'香港',tz:'Asia/Hong_Kong'},{label:'上海',tz:'Asia/Shanghai'},
    {label:'台北',tz:'Asia/Taipei'},{label:'东京',tz:'Asia/Tokyo'},
    {label:'首尔',tz:'Asia/Seoul'},{label:'悉尼',tz:'Australia/Sydney'},
    {label:'奥克兰',tz:'Pacific/Auckland'},
  ];
  function tzUtcOffset(tz) {
    if (!tz || tz === 'exchange') return '';
    if (tz === 'UTC') return '(UTC+0)';
    try {
      const name = new Intl.DateTimeFormat('en', {timeZone:tz, timeZoneName:'shortOffset'})
        .formatToParts(new Date()).find(p=>p.type==='timeZoneName')?.value || '';
      return '(' + name.replace('GMT','UTC') + ')';
    } catch(_) { return ''; }
  }
  let _tz = (() => { try { return localStorage.getItem('chartsite.timezone.v1') || 'Asia/Shanghai'; } catch(_){ return 'Asia/Shanghai'; } })();
  function getTimezone() { return _tz; }
  function getResolvedTimezone() {
    if (_tz !== 'exchange') return _tz || 'Asia/Shanghai';
    const item = currentSymbol ? currentSymbol() : null;
    return EXCHANGE_TZ_MAP[(item||{}).market] || 'UTC';
  }
  function getTimezoneLabel() {
    if (_tz === 'exchange') return '交易所';
    const entry = TZ_LIST.find(e=>e.tz===_tz);
    const label = entry ? entry.label : _tz;
    const off = tzUtcOffset(_tz);
    return off ? off + ' ' + label : label;
  }
  function setTimezone(tz) {
    _tz = tz;
    try { localStorage.setItem('chartsite.timezone.v1', tz); } catch(_){}
    const resolved = getResolvedTimezone();
    if (state.chart) state.chart.setTimezone(resolved);
    updateClock();
    updateBottomStamp();
    emitEvent('timezoneChanged', {timezone:tz, resolvedTimezone:resolved, label:getTimezoneLabel()});
  }
  /* ---- end Timezone Bus ---- */

  const CHART_FONT = 'Arial, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Source Han Sans SC", "Microsoft YaHei", sans-serif';

  const STYLES = {
    grid: {
      show: false,
      horizontal: { show: false },
      vertical: { show: false },
    },
    candle: {
      type: 'candle_solid',
      bar: {
        upColor: '#66bb6a', downColor: '#f7525f', noChangeColor: '#787b86',
        upBorderColor: '#000000', downBorderColor: '#000000', noChangeBorderColor: '#000000',
        upWickColor: '#000000', downWickColor: '#000000', noChangeWickColor: '#000000',
      },
      area: {
        lineSize: 1.5, lineColor: '#2962ff',
        backgroundColor: [{ offset: 0, color: 'rgba(41, 98, 255, 0.01)' }, { offset: 1, color: 'rgba(41, 98, 255, 0.18)' }],
        point: { color: '#2962ff', rippleColor: 'rgba(41, 98, 255, 0.2)' },
      },
      priceMark: {
        high: { show: false }, low: { show: false },
        last: {
          show: true, upColor: '#087963', downColor: '#ba263c', noChangeColor: '#5d606b',
          line: { show: true, style: 'dashed', size: 1, dashedValue: [4, 4] },
          text: { show: true, color: '#ffffff', size: 13, weight: 700, family: CHART_FONT, paddingTop: 6, paddingBottom: 6, borderRadius: 0 },
        },
      },
      tooltip: { showRule: 'none', showType: 'standard', text: { color: '#131722', size: 13, weight: 600, family: CHART_FONT } },
    },
    indicator: {
      tooltip: {
        showRule: 'always',
        showType: 'standard',
        text: { color: '#131722', size: 13, weight: 600, family: CHART_FONT },

      },
      lastValueMark: { show: false },
    },
    xAxis: {
      axisLine: { show: true, color: '#000000' }, tickLine: { show: true, color: '#000000' },
      tickText: { color: '#000000', size: 13, weight: 600, family: CHART_FONT },
    },
    yAxis: {
      axisLine: { show: true, color: '#000000' }, tickLine: { show: true, color: '#000000' },
      tickText: { color: '#000000', size: 13, weight: 600, family: CHART_FONT },
    },
    crosshair: {
      horizontal: { line: { color: '#1848cc', style: 'dashed', dashedValue: [4, 4] }, text: { color: '#ffffff', backgroundColor: '#131722', size: 13, weight: 600, family: CHART_FONT } },
      vertical: { line: { color: '#1848cc', style: 'dashed', dashedValue: [4, 4] }, text: { color: '#ffffff', backgroundColor: '#131722', size: 13, weight: 600, family: CHART_FONT } },
    },
    separator: { color: '#b2b5be', size: 1, fill: true, activeBackgroundColor: 'rgba(41, 98, 255, 0.1)' },
    overlay: {
      text: { color: '#131722', backgroundColor: '#ffffff', borderColor: '#2962ff', family: CHART_FONT },
      rectText: { color: '#131722', backgroundColor: '#ffffff', borderColor: '#2962ff', family: CHART_FONT },
    },
  };

  const TOOLS = [
    { key: 'segment', label: '趋势线' },
    { key: 'horizontalStraightLine', label: '水平线' },
    { key: 'verticalStraightLine', label: '垂直线' },
    { key: 'fibonacciLine', label: '斐波那契' },
    { key: 'rect', label: '矩形' },
  ];

  const $ = (id) => document.getElementById(id);

  /* ---------------- rendering ---------------- */

  function formatChartDate(formatter, timestamp, format, type) {
    const formatted = klinecharts.utils.formatDate(formatter, timestamp, format);
    if (type !== klinecharts.FormatDateType.Crosshair || !Number.isFinite(timestamp)) return formatted;
    const date = klinecharts.utils.formatDate(formatter, timestamp, 'YYYY-MM-DD');
    const weekday = ['日', '一', '二', '三', '四', '五', '六'][new Date(date + 'T00:00:00Z').getUTCDay()];
    const time = klinecharts.utils.formatDate(formatter, timestamp, 'HH:mm').replace(/^24:/, '00:');
    return `周${weekday} ${date}` + (/[mh]$/.test(state.interval || '') ? ' ' + time : '');
  }

  function updateWatermark(chart) {
    const item = currentSymbol();
    const pane = chart.getDom('candle_pane', 'main');
    if (!pane || !item) return;
    const bounds = pane.getBoundingClientRect();
    window.ChartSite?.priceAxis?.layoutHandle();
    window.ChartSite?.clampFavPosition?.();
    $('chartStage').style.setProperty('--chart-axis-width', Math.ceil(chart.getDom('candle_pane', 'yAxis')?.getBoundingClientRect().width || 0) + 'px');
    const container = $('chart').parentElement.getBoundingClientRect();
    Object.assign($('chartWatermark').style, {
      left: `${bounds.left - container.left}px`, top: `${bounds.top - container.top}px`,
      width: `${bounds.width}px`, height: `${bounds.height}px`,
    });
    const wmEl = $('chartWatermark');
    wmEl.style.color = _csSettings.watermarkColor || '#364152';
    wmEl.style.opacity = String((_csSettings.watermarkAlpha ?? 8) / 100);
    wmEl.style.fontSize = (_csSettings.watermarkSize || 28) + 'px';
    const wmTxt = wmEl.querySelector('.watermark-title, #watermarkTitle, .wm-text, [data-wm-text]');
    if (wmTxt) wmTxt.textContent = _csSettings.watermarkText || '@Trader-D.Aren';
    $('watermarkDescription').textContent = '';
    wmEl.hidden = !_csSettings.watermark;
    updateBottomStamp();
  }

  /* ---- Bottom Stamp & Clock (C1) ---- */
  function formatStampInterval(iv) {
    const p = parseInterval(iv);
    if (!p) return iv;
    if (p.canonical === '1d') return 'D';
    if (p.canonical === '1w') return 'W';
    if (p.canonical === '1M') return '1M';
    if (p.unit === 'y') return p.count + 'Y';
    if (p.unit === 'M') return p.count + 'M';
    if (p.unit === 'w') return p.count + 'W';
    if (p.unit === 'd') return p.count + 'D';
    if (p.unit === 'h') return p.count + 'H';
    return p.count + p.unit;
  }

  function updateBottomStamp() {
    const stampEl = $('chartBottomStamp');
    if (!stampEl) return;
    if (window.ChartSite && window.ChartSite.priceAxis?.showBottomStamp?.() === false) {
      stampEl.hidden = true; return;
    }
    const item = currentSymbol();
    if (!item || !state.ready) { stampEl.hidden = true; return; }
    stampEl.hidden = false;
    const symbolEl = $('stampSymbol');
    const timeEl = $('stampTime');
    if (symbolEl) symbolEl.textContent = shortCode(item) + ' | ' + formatStampInterval(state.interval);
    if (timeEl) {
      const tz = getResolvedTimezone();
      const now = new Date();
      try {
        const parts = new Intl.DateTimeFormat('zh-CN', {
          year: 'numeric', month: 'numeric', day: 'numeric',
          weekday: 'long', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz,
        }).formatToParts(now);
        let yr = '', mo = '', dy = '', wd = '', hr = '', mn = '';
        for (const p of parts) {
          if (p.type === 'year') yr = p.value;
          else if (p.type === 'month') mo = p.value.padStart(2, '0');
          else if (p.type === 'day') dy = p.value.padStart(2, '0');
          else if (p.type === 'weekday') wd = p.value;
          else if (p.type === 'hour') hr = p.value;
          else if (p.type === 'minute') mn = p.value;
        }
        timeEl.textContent = yr + '/' + mo + '/' + dy + ' ' + wd + ' ' + hr + ':' + mn;
      } catch(_) {
        timeEl.textContent = now.toLocaleString('zh-CN', {timeZone: tz});
      }
    }
    if (state.chart) {
      const pane = state.chart.getDom('candle_pane', 'main');
      const container = $('chartStage');
      if (pane && container) {
        const paneBounds = pane.getBoundingClientRect();
        const containerBounds = container.getBoundingClientRect();
        stampEl.style.left = (paneBounds.left - containerBounds.left) + 'px';
        stampEl.style.width = paneBounds.width + 'px';
      }
    }
  }

  let _clockInterval = null;
  function updateClock() {
    const btn = $('workspaceClock');
    if (!btn) return;
    const resolved = getResolvedTimezone();
    const time = new Date().toLocaleTimeString('en-GB', {timeZone: resolved, hour12: false});
    const off = tzUtcOffset(resolved);
    btn.textContent = time + (off ? ' ' + off : '');
    btn.title = '时区：' + getTimezoneLabel() + '，点击切换';
    btn.setAttribute('aria-label', btn.title);
  }
  function startClock() {
    updateClock();
    if (_clockInterval) clearInterval(_clockInterval);
    let _tick = 0;
    _clockInterval = setInterval(function() {
      updateClock();
      if (++_tick % 15 === 0) updateBottomStamp();
    }, 1000);
  }
  /* ---- end Bottom Stamp & Clock ---- */

  /* ---- Legend Collapse (C1) ---- */
  function applyLegendCollapse() {
    const collapsed = state.legendCollapsed;
    const ohlcEl = $('ohlc');
    const overlayEl = $('chartHeaderOverlay');
    if (ohlcEl) ohlcEl.classList.toggle('legend-hidden', collapsed);
    if (overlayEl) overlayEl.classList.toggle('legend-collapsed', collapsed);
    // The workspace collapse leaves the indicator legend's own saved state intact.
    $('indicatorLegend')?.classList.toggle('legend-hidden', collapsed);
    document.querySelectorAll('.tv-subpane-legend').forEach(legend => {
      legend.classList.toggle('legend-hidden', collapsed);
    });
    document.body.classList.toggle('legend-collapsed', collapsed);
    if (state.chart) {
      state.chart.setStyles({
        indicator: { tooltip: { showRule: collapsed ? 'none' : 'always' } },
      });
    }
    const btn = $('legendCollapseBtn');
    if (btn) {
      btn.setAttribute('aria-expanded', String(!collapsed));
      btn.title = collapsed ? '展开图例' : '折叠图例';
      btn.setAttribute('aria-label', btn.title);
      const icons = window.ChartSiteIcons;
      if (icons) {
        btn.innerHTML = collapsed ? icons.svg('chevronRight', 12) : icons.svg('chevronDown', 12);
      } else {
        btn.textContent = collapsed ? '▶' : '▼';
      }
    }
    storeSetting('chartsite.legendCollapsed.v1', collapsed);
  }
  /* ---- end Legend Collapse ---- */

  function priceDecimalsFor(item) {    const latest = Math.abs(state.bars.at(-1)?.close || 1);
    if (item?.market === 'fx') return latest < 10 ? 4 : 3;
    if (item?.market === 'yield') return 3;
    return Math.min(10, Math.max(2, 2 - Math.floor(Math.log10(latest))));
  }

  function initChart() {
    const prevBarSpace = state.chart && state.barSpaceSymbol === state.symbol ? state.chart.getBarSpace?.() : null;
    state.watermarkObserver?.disconnect();
    if (state.chart) {
      try { klinecharts.dispose('chart'); } catch (e) { /* container already gone */ }
      state.chart = null;
    }
    const chart = klinecharts.init('chart', { customApi: { formatDate: formatChartDate } });
    const item = currentSymbol();
    const decimals = priceDecimalsFor(item);
    chart.setPriceVolumePrecision(decimals, 0);
    chart.setTimezone(getResolvedTimezone());
    chart.setStyles({
      ...STYLES,
      candle: {
        ...STYLES.candle,
        type: state.candleStyle === 'heikin_ashi' ? 'candle_solid' : state.candleStyle,
        tooltip: { ...STYLES.candle.tooltip, showRule: 'none' },
      },
      crosshair: state.crosshairMode === 'arrow'
        ? { ...STYLES.crosshair, horizontal: { ...STYLES.crosshair.horizontal, show: false }, vertical: { ...STYLES.crosshair.vertical, show: false } }
        : { ...STYLES.crosshair, horizontal: { ...STYLES.crosshair.horizontal, show: true }, vertical: { ...STYLES.crosshair.vertical, show: true } },
    });
    const chartEl = $('chart');
    if (chartEl) {
      chartEl.classList.toggle('cursor-dot', state.crosshairMode === 'dot');
      chartEl.classList.toggle('cursor-arrow', state.crosshairMode === 'arrow');
    }
    const bars = displayBars();
    chart.applyNewData(bars.slice());
    // default bar spacing shows only ~170 bars; 4px gives ~330 and still leaves candles a visible body
    try { chart.setBarSpace(Number.isFinite(prevBarSpace) && prevBarSpace >= 2 && prevBarSpace <= 18 ? prevBarSpace : 4); } catch (e) { /* older build */ }
    state.barSpaceSymbol = state.symbol;
    state.chart = chart;
    window.ChartSite.indicators?.attach(chart, state.interval, decimals);
    window.ChartSite.priceAxis?.attach(chart);
    subscribe(chart);
    restoreOverlays(chart, bars);
    syncOverlayVisibility();
    chart.resize?.();
    chart.adjustPaneViewport?.(true, true, true, true, true);
    chart.scrollToRealTime?.();
    requestAnimationFrame(() => {
      if (state.chart !== chart) return;
      chart.resize?.();
      chart.adjustPaneViewport?.(true, true, true, true, true);
      updateWatermark(chart);
      window.ChartSite.indicators?.refreshMainLegend?.();
    });
    updateWatermark(chart);
    state.watermarkObserver = new ResizeObserver(() => updateWatermark(chart));
    state.watermarkObserver.observe(chart.getDom('candle_pane', 'main'));
    state.watermarkObserver.observe(chart.getDom('candle_pane', 'yAxis'));
    emitEvent('chartInited', {chart});
  }

  function subscribe(chart) {
    chart.subscribeAction('onCrosshairChange', (data) => {
      const k = data && (data.kLineData || data.data);
      if (!k) return;
      const item = currentSymbol();
      if (!state.ready || !item) return;
      updateChartHeader(k);
    });
    state.solidCandles = null;
    const density = () => syncCandleDensity(chart);
    chart.subscribeAction('onZoom', density);
    chart.subscribeAction('onVisibleRangeChange', density);
    density();
  }

  function isTransientOverlay(o) {
    return !o || o.groupId === 'transient' || o.groupId === 'alert_lines' || o.name === 'tvRuler';
  }

  function computeBarStepMs(bars) {
    const steps = [];
    for (let i = Math.max(1, bars.length - 59); i < bars.length; i++) {
      const step = bars[i].timestamp - bars[i - 1].timestamp;
      if (step > 0 && Number.isFinite(step)) steps.push(step);
    }
    steps.sort((a, b) => a - b);
    return steps.length
      ? (steps[Math.floor(steps.length / 2)] + steps[Math.floor((steps.length - 1) / 2)]) / 2
      : 86400000;
  }

  function intervalApproxMs(iv) {
    const match = /^(\d+)([mhdwMy])$/.exec(iv || '');
    return match ? Number(match[1]) * ({ m: 60000, h: 3600000, d: 86400000, w: 604800000, M: 2592000000, y: 31536000000 })[match[2]] : 0;
  }

  function estimateLegacyIndexTimestamp(dataIndex, bars, sourceInterval, overlayId, step, calendarStep, forceAnchor = false) {
    const first = bars[0].timestamp, last = bars.at(-1).timestamp;
    const sourceStep = intervalApproxMs(sourceInterval) || step;
    const legacyLimit = /[mh]$/.test(sourceInterval || '') ? 2000 : 10000;
    const isShortenedLegacy = bars.length < legacyLimit - 50 && dataIndex >= legacyLimit - 50;
    if (forceAnchor || isShortenedLegacy) {
      const createdMs = Number(/^overlay_(\d{13})_/.exec(overlayId || '')?.[1]);
      const anchorTs = Number.isFinite(createdMs) && createdMs >= first - calendarStep * 5 && createdMs <= last + step * 10
        ? createdMs
        : last;
      const deltaBars = dataIndex - (legacyLimit - 1);
      return anchorTs + deltaBars * sourceStep;
    }
    const index = Math.round(dataIndex);
    return index >= bars.length
      ? last + (index - (bars.length - 1)) * step
      : index < 0 ? first + index * step : bars[index].timestamp;
  }

  function mapOverlayPointsForBars(points, bars, sourceInterval, currentInterval = state.interval, overlayId = '') {
    if (!bars?.length) return (points || []).map(p => ({ ...p }));
    const step = computeBarStepMs(bars);
    const first = bars[0].timestamp, last = bars.at(-1).timestamp;
    const sourceStep = intervalApproxMs(sourceInterval);
    const currentStep = intervalApproxMs(currentInterval) || step;
    const isCoarserTarget = sourceStep > 0 && sourceStep < step * 0.9;
    const isFinerTarget = sourceStep > step * 1.1;
    const calendarStep = bars.length >= 20 ? Math.max(step, (last - first) / (bars.length - 1)) : step;
    return (points || []).map(p => {
      let { timestamp, value } = p || {};
      if (!Number.isFinite(timestamp) && Number.isFinite(p?.dataIndex)) {
        const intervalDiffers = Boolean(sourceInterval && currentInterval && sourceInterval !== currentInterval)
          || (sourceStep > 0 && Math.abs(sourceStep - currentStep) / Math.max(sourceStep, currentStep) > 0.15);
        const legacyLimit = /[mh]$/.test(sourceInterval || '') ? 2000 : 10000;
        const isShortenedLegacy = bars.length < legacyLimit - 50 && p.dataIndex >= legacyLimit - 50;
        if (!intervalDiffers && !isShortenedLegacy) return { ...p };
        timestamp = estimateLegacyIndexTimestamp(p.dataIndex, bars, sourceInterval, overlayId, step, calendarStep, intervalDiffers);
      }
      if (!Number.isFinite(timestamp)) return { ...p };
      const futureBoundary = isCoarserTarget ? last + step : last + step / 2;
      if (timestamp < first - step / 2 || timestamp >= futureBoundary) {
        const dt = timestamp < first ? timestamp - first : timestamp - last;
        const effectiveStep = Math.abs(dt) <= step * 4 ? step : calendarStep;
        const offset = timestamp >= futureBoundary && isCoarserTarget
          ? Math.max(1, Math.floor(dt / effectiveStep)) : Math.round(dt / effectiveStep);
        return { dataIndex: Math.max(-50000, Math.min(bars.length + 50000, (timestamp < first ? 0 : bars.length - 1) + offset)), value };
      }
      let lo = 0, hi = bars.length - 1;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (bars[mid].timestamp <= timestamp) lo = mid;
        else hi = mid - 1;
      }
      if (isCoarserTarget && bars[lo].timestamp <= timestamp && timestamp < bars[lo].timestamp + step) {
        return { timestamp: bars[lo].timestamp, value };
      }
      if (isFinerTarget) {
        // Prefer the first available target candle in the source candle's window.
        const candidate = bars[lo].timestamp >= timestamp ? lo : lo + 1;
        if (bars[candidate]?.timestamp < timestamp + sourceStep) return { timestamp: bars[candidate].timestamp, value };
        if (bars[lo].timestamp >= timestamp - step * 0.5 && bars[lo].timestamp < timestamp + sourceStep) return { timestamp: bars[lo].timestamp, value };
      }
      const next = bars[lo + 1];
      const nearest = next && Math.abs(next.timestamp - timestamp) < Math.abs(bars[lo].timestamp - timestamp) ? next : bars[lo];
      return { timestamp: nearest.timestamp, value };
    });
  }

  function copyPoints(points) {
    return (points || []).map(({ timestamp, dataIndex, value }) => ({
      ...(Number.isFinite(timestamp) ? { timestamp } : Number.isFinite(dataIndex) ? { dataIndex } : {}),
      value,
    }));
  }

  function strip(o, fromChart = false) {
    const snap = fromChart === true ? mappedPointSnapshots.get(o.id) : null;
    const bars = snap?.barsRef || (fromChart === true ? displayBars() : []);
    const mappedPoints = copyPoints(o.points);
    // A rendered candle is a display anchor. Keep the saved timestamp until its point moves.
    const points = mappedPoints.map((p, i) => {
      const prev = snap?.mappedPoints[i];
      if (prev && snap.origPoints[i] && prev.timestamp === p.timestamp && prev.dataIndex === p.dataIndex &&
          (prev.value === p.value || Math.abs(prev.value - p.value) <= 1e-9)) return { ...snap.origPoints[i] };
      if (Number.isFinite(p.timestamp) || !Number.isFinite(p.dataIndex) || !bars.length) return p;
      const index = Math.round(p.dataIndex);
      const step = computeBarStepMs(bars);
      const timestamp = index >= bars.length ? bars.at(-1).timestamp + (index - (bars.length - 1)) * step
        : index < 0 ? bars[0].timestamp + index * step : bars[index].timestamp;
      return { timestamp, value: p.value };
    });
    if (fromChart === true) mappedPointSnapshots.set(o.id, { origPoints: points, mappedPoints, barsRef: bars });
    const out = { id: o.id, name: o.name, points };
    if (o.lock) out.lock = true;
    if (o.visible === false) out.visible = false;
    if (o.mode && o.mode !== 'normal') out.mode = o.mode;
    if (Number.isFinite(o.zLevel) && o.zLevel !== 0) out.zLevel = o.zLevel;
    if (o.styles && Object.keys(o.styles).length) out.styles = JSON.parse(JSON.stringify(o.styles));
    if (o.extendData !== undefined) out.extendData = JSON.parse(JSON.stringify(o.extendData));
    return out;
  }

  function clearRemovedOverlayInteraction(chart, overlay) {
    const id = overlay.id;
    const store = chart.getChartStore?.()?.getOverlayStore?.();
    const empty = { paneId: '', instance: null, figureType: 0, figureKey: '', figureIndex: -1, attrsIndex: -1 };
    if (store?._pressedInstanceInfo?.instance?.id === id) store.setPressedInstanceInfo?.(empty);
    if (store?._hoverInstanceInfo?.instance?.id === id) store.setHoverInstanceInfo?.(empty);
    if (store?._clickInstanceInfo?.instance?.id === id) store.setClickInstanceInfo?.(empty);
    if (state.selectedOverlay === id) {
      state.selectedOverlay = null;
      emitEvent('overlayDeselected', { overlay });
    }
  }

  // v9 drawing events belong to each overlay, rather than subscribeAction.
  function overlayEvents(chart) {
    const upsert = ({ overlay }) => {
      if (state.chart !== chart || !state.ready) return;
      if (isTransientOverlay(overlay)) {
        emitEvent('transientDrawEnd', { overlay });
        return;
      }
      const isExisting = state.overlays.some((x) => x.id === overlay.id);
      if (!overlay.extendData?.sourceInterval && state.interval) overlay.extendData = { ...overlay.extendData, sourceInterval: state.interval };
      pushDrawingUndo();
      state.overlays = state.overlays.filter((x) => x.id !== overlay.id);
      state.overlays.push(strip(overlay, true));
      scheduleSave();
      emitEvent(isExisting ? 'overlayChanged' : 'overlayDrawEnd', { overlay });
    };
    return {
      onSelected: ({ overlay, programmatic = false }) => {
        if (isTransientOverlay(overlay)) return;
        state.selectedOverlay = overlay.id;
        emitEvent('overlaySelected', { overlay, programmatic });
      },
      onDeselected: ({ overlay }) => {
        if (!overlay || state.selectedOverlay === overlay.id) state.selectedOverlay = null;
        emitEvent('overlayDeselected', { overlay });
      },
      onDoubleClick: (ev) => {
        if (isTransientOverlay(ev?.overlay)) return;
        emitEvent('overlayDoubleClick', ev);
      },
      onRightClick: ({ overlay }) => Boolean(overlay?.isDrawing?.()),
      onDrawEnd: upsert,
      onPressedMoveEnd: upsert,
      onRemoved: ({ overlay }) => {
        if (state.chart !== chart) return;
        if (!state.ready) {
          clearRemovedOverlayInteraction(chart, overlay);
          return;
        }
        if (isTransientOverlay(overlay)) {
          clearRemovedOverlayInteraction(chart, overlay);
          emitEvent('transientRemoved', { overlay });
          return;
        }
        pushDrawingUndo();
        state.overlays = state.overlays.filter((x) => x.id !== overlay.id);
        mappedPointSnapshots.delete(overlay.id);
        clearRemovedOverlayInteraction(chart, overlay);
        scheduleSave();
        emitEvent('overlayRemoved', { overlay });
      },
    };
  }

  function restoreOverlays(chart, barsRef = displayBars()) {
    mappedPointSnapshots.clear();
    const symSnap = state.symbol, ivSnap = state.interval;
    let healed = false;
    for (const ov of state.overlays) {
      try {
        if (barsRef.length > 0 && (!ov.extendData?.sourceInterval || ov.extendData.sourceInterval === state.interval)
            && ov.points?.some(p => Number.isFinite(p?.dataIndex) && !Number.isFinite(p?.timestamp))) {
          const step = computeBarStepMs(barsRef);
          const first = barsRef[0].timestamp, last = barsRef.at(-1).timestamp;
          const calendarStep = barsRef.length >= 20 ? Math.max(step, (last - first) / (barsRef.length - 1)) : step;
          const srcIv = ov.extendData?.sourceInterval || state.interval;
          let validHeal = true;
          const nextPoints = ov.points.map(p => {
            if (Number.isFinite(p?.timestamp) || !Number.isFinite(p?.dataIndex)) return p;
            const ts = estimateLegacyIndexTimestamp(p.dataIndex, barsRef, srcIv, ov.id, step, calendarStep, false);
            if (!Number.isFinite(ts) || ts < first - step * 30 || ts > last + step * 30) {
              validHeal = false;
            }
            return { timestamp: ts, value: p.value };
          });
          if (validHeal) {
            ov.points = nextPoints;
            healed = true;
          }
        }
        const origPoints = JSON.parse(JSON.stringify(ov.points || []));
        const mappedPoints = mapOverlayPointsForBars(origPoints, barsRef, ov.extendData?.sourceInterval, state.interval, ov.id);
        const spec = {
          id: ov.id,
          groupId: 'tv_drawings',
          name: ov.name,
          points: mappedPoints.map(p => ({ ...p })),
          lock: Boolean(ov.lock),
          visible: ov.visible !== false,
          mode: ov.mode || 'normal',
          ...overlayEvents(chart),
        };
        if (Number.isFinite(ov.zLevel)) spec.zLevel = ov.zLevel;
        if (ov.styles) spec.styles = JSON.parse(JSON.stringify(ov.styles));
        if (ov.extendData !== undefined) spec.extendData = JSON.parse(JSON.stringify(ov.extendData));
        const create = points => {
          const id = chart.createOverlay({ ...spec, points });
          if (typeof id !== 'string' || !id || !chart.getOverlayById(id)) throw new Error('Invalid overlay ID');
          return id;
        };
        let id;
        try {
          id = create(spec.points);
        } catch (error) {
          if (!barsRef.length || !mappedPoints.some(p => Number.isFinite(p.dataIndex))) throw error;
          id = create(mappedPoints.map(p => Number.isFinite(p.dataIndex) ? {
            timestamp: barsRef[Math.max(0, Math.min(barsRef.length - 1, Math.round(p.dataIndex)))].timestamp,
            value: p.value,
          } : { ...p }));
        }
        ov.id = id;
        const inst = chart.getOverlayById(id);
        if (inst && typeof inst.isDrawing === 'function' && inst.isDrawing()) {
          inst.forceComplete?.();
          chart.getChartStore?.().getOverlayStore?.().progressInstanceComplete?.();
        }
        mappedPointSnapshots.set(id, { origPoints, mappedPoints: copyPoints(inst.points), barsRef });
      } catch (e) {
        console.warn('restore overlay failed', ov.name, e);
      }
    }
    if (healed) setTimeout(() => {
      if (state.ready && state.symbol === symSnap && state.interval === ivSnap) scheduleSave();
    }, 0);
  }

  /* ---------------- custom timeframe popover ---------------- */

  function updateIntervalPopoverPin() {
    $('intervalPopover').classList.toggle('is-pinned', intervalPopoverPinned);
    const pin = $('ivPinPanelBtn');
    pin.innerHTML = icon(intervalPopoverPinned ? 'pinOff' : 'pin');
    pin.setAttribute('aria-pressed', String(intervalPopoverPinned));
    pin.title = intervalPopoverPinned ? '取消固定周期面板' : '固定在界面（切换周期不自动收起）';
    pin.setAttribute('aria-label', intervalPopoverPinned ? '取消固定周期面板' : '固定在界面');
  }

  function intervalPopoverAnchor() {
    return document.body.classList.contains('zen-mode')
      ? $('zenIntervalMoreBtn') : $('intervals').querySelector('.iv-add');
  }

  function positionIntervalPopover(pos, anchor = intervalPopoverAnchor()) {
    const pop = $('intervalPopover');
    const zen = document.body.classList.contains('zen-mode');
    pos ??= zen ? zenIntervalPopoverPos : intervalPopoverPos;
    const rect = anchor?.getBoundingClientRect();
    const anchorTop = (rect?.bottom || 0) + 6;
    if (zen) pop.style.setProperty('--zen-interval-popover-top', `${anchorTop}px`);
    const left = Number.isFinite(pos?.left) ? pos.left : rect?.left ?? 8;
    const top = Number.isFinite(pos?.top) ? pos.top : anchorTop;
    pop.style.left = `${Math.max(8, Math.min(left, window.innerWidth - pop.offsetWidth - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min(top, window.innerHeight - pop.offsetHeight - 8))}px`;
  }

  function syncIntervalPopoverToggles() {
    const expanded = !$('intervalPopover').hidden;
    for (const button of [$('intervals').querySelector('.iv-add'), $('zenIntervalMoreBtn')]) {
      if (!button) continue;
      button.classList.toggle('on', expanded);
      button.setAttribute('aria-expanded', String(expanded));
    }
  }

  function openIntervalPopover(anchor = intervalPopoverAnchor(), focusCurrent = true) {
    const pop = $('intervalPopover');
    $('customIvError').hidden = true;
    renderCustomIntervalList();
    renderPresetIntervals();
    updateIntervalPopoverPin();
    pop.hidden = false;
    positionIntervalPopover(undefined, anchor);
    syncIntervalPopoverToggles();
    if (focusCurrent) ($('presetIntervals').querySelector('.iv-preset.on button') || $('customIvCount')).focus({ preventScroll: true });
  }

  function closeIntervalPopover() {
    $('intervalPopover').hidden = true;
    $('customIvError').hidden = true;
    zenIntervalPopoverPos = null;
    syncIntervalPopoverToggles();
  }

  function renderCustomIntervalList() {
    const list = $('customIvList');
    list.replaceChildren();
    for (const iv of state.customIntervals) {
      const chip = document.createElement('span');
      chip.className = 'iv-custom-chip';
      const txt = document.createElement('span');
      txt.textContent = `${formatIntervalLabel(iv)} (${iv})`;
      const del = document.createElement('button');
      del.type = 'button';
      del.innerHTML = icon('close');
      del.title = '移除';
      del.onclick = () => {
        state.customIntervals = state.customIntervals.filter((x) => x !== iv);
        state.pinnedIntervals = state.pinnedIntervals.filter((x) => x !== iv);
        storeSetting('chartsite.pinnedIntervals.v1', state.pinnedIntervals);
        saveCustomIntervals();
        renderCustomIntervalList();
        if (state.interval === iv) {
          state.interval = '1d';
          renderIntervals();
          reload();
        } else {
          renderIntervals();
        }
        renderPresetIntervals();
        positionIntervalPopover();
      };
      chip.append(txt, del);
      list.append(chip);
    }
  }

  function toggleIntervalPopover(anchor) {
    const pop = $('intervalPopover');
    if (!pop.hidden) {
      closeIntervalPopover();
      return;
    }
    openIntervalPopover(anchor);
  }

  function initIntervalPopoverBindings() {
    updateIntervalPopoverPin();
    $('ivPinPanelBtn').onclick = () => {
      intervalPopoverPinned = !intervalPopoverPinned;
      storeSetting(IV_PINNED_KEY, intervalPopoverPinned);
      updateIntervalPopoverPin();
      positionIntervalPopover();
    };
    $('ivClosePanelBtn').innerHTML = icon('close');
    $('ivClosePanelBtn').onclick = () => {
      intervalPopoverPinned = false;
      storeSetting(IV_PINNED_KEY, false);
      updateIntervalPopoverPin();
      closeIntervalPopover();
    };

    const head = $('ivPopHead');
    let drag = null;
    head.addEventListener('pointerdown', ev => {
      if (ev.button !== 0 || ev.target.closest('button')) return;
      const rect = $('intervalPopover').getBoundingClientRect();
      drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, left: rect.left, top: rect.top };
      head.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });
    head.addEventListener('pointermove', ev => {
      if (!drag || ev.pointerId !== drag.id) return;
      positionIntervalPopover({ left: drag.left + ev.clientX - drag.x, top: drag.top + ev.clientY - drag.y });
    });
    const endDrag = ev => {
      if (!drag || ev.pointerId !== drag.id) return;
      const pop = $('intervalPopover');
      const pos = { left: parseFloat(pop.style.left), top: parseFloat(pop.style.top) };
      if (document.body.classList.contains('zen-mode')) {
        zenIntervalPopoverPos = pos;
      } else {
        intervalPopoverPos = pos;
        storeSetting(IV_POS_KEY, pos);
      }
      drag = null;
      if (head.hasPointerCapture(ev.pointerId)) head.releasePointerCapture(ev.pointerId);
    };
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', () => {
      if (!$('intervalPopover').hidden) positionIntervalPopover();
    });

    $('customIvForm').onsubmit = (ev) => {
      ev.preventDefault();
      const errEl = $('customIvError');
      errEl.hidden = true;
      const raw = `${($('customIvCount').value || '').trim()}${$('customIvUnit').value}`;
      const p = parseInterval(raw);
      if (!p) {
        errEl.textContent = '请输入有效范围的整数周期（分钟 1–1440，小时 1–720，天 1–365，周 1–104，月 1–120，年 1–20）';
        errEl.hidden = false;
        return;
      }
      const sym = currentSymbol();
      if (!supportsInterval(sym, p.canonical)) {
        errEl.textContent = isDailyOnlySymbol(sym) && (p.unit === 'm' || p.unit === 'h')
          ? '该品种仅支持日线及以上周期'
          : sym?.market === 'cn' && p.unit === 'm'
            ? 'A 股分钟周期仅支持 30 的倍数'
            : MIN15_MARKETS.has(sym?.market) && p.unit === 'm'
              ? '该品种分钟周期仅支持 15 的倍数'
              : '当前品种不支持该时间周期';
        errEl.hidden = false;
        return;
      }
      if (!DEFAULT_INTERVALS.includes(p.canonical) && !state.customIntervals.includes(p.canonical)) {
        state.customIntervals.push(p.canonical);
        saveCustomIntervals();
      }
      if (!intervalPopoverPinned) closeIntervalPopover();
      renderCustomIntervalList();
      setIntervalValue(p.canonical);
    };

    $('customIvReset').onclick = () => {
      state.customIntervals = [];
      state.pinnedIntervals = state.pinnedIntervals.filter(iv => DEFAULT_INTERVALS.includes(iv));
      storeSetting('chartsite.pinnedIntervals.v1', state.pinnedIntervals);
      saveCustomIntervals();
      if (!DEFAULT_INTERVALS.includes(state.interval)) {
        state.interval = '1d';
        if (!intervalPopoverPinned) closeIntervalPopover();
        renderIntervals();
        reload();
      } else {
        renderCustomIntervalList();
        renderIntervals();
      }
      if (!$('intervalPopover').hidden) {
        renderCustomIntervalList();
        renderPresetIntervals();
        positionIntervalPopover();
      }
    };

    document.addEventListener('click', (ev) => {
      const pop = $('intervalPopover');
      if (pop.hidden || intervalPopoverPinned) return;
      // Starring redraws the list, so the clicked button may already be detached here.
      if (ev.composedPath().includes(pop) || ev.target.closest('.iv-add, #zenIntervalMoreBtn')) return;
      closeIntervalPopover();
    });

    document.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      if (!ev.defaultPrevented && !intervalPopoverPinned && !$('intervalPopover').hidden) closeIntervalPopover();
    });
  }

  /* ---------------- data ---------------- */

  async function api(path, opts) {
    const requestOptions = {...opts};
    if (typeof requestOptions.body === 'string') {
      const headers = new Headers(requestOptions.headers || {});
      if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
      requestOptions.headers = headers;
    }
    const r = await fetch(path, requestOptions);
    if (r.status === 503) throw new Error('行情源暂不可用，稍后重试');
    if (!r.ok) {
      let msg = `${path} -> ${r.status}`;
      try {
        const body = await r.json();
        if (body?.detail) msg = body.detail;
      } catch (e) { /* ignore non-json */ }
      throw new Error(msg);
    }
    return r.json();
  }

  function readBootstrapSeedSymbols(urlSymbol) {
    const extra = new Set();
    if (urlSymbol) extra.add(urlSymbol);
    try {
      const comps = JSON.parse(localStorage.getItem('chartsite.comparisons.v1') || '[]');
      if (Array.isArray(comps)) comps.forEach((s) => typeof s === 'string' && extra.add(s));
    } catch (_) {}
    return [...extra].slice(0, 60);
  }

  function prepareSymbol(s) {
    if (!s || !s.symbol) return null;
    if (s.search && !s.remote) return s;
    const { remote: _remote, ...rest } = s;
    return {
      ...rest,
      search: normalize([rest.symbol, rest.code, rest.name, rest.label].join(' ')),
    };
  }

  function renderMarketOptions() {
    const market = $('market');
    if (!market) return;
    const prev = market.value;
    const total = state.totalCatalogCount || state.symbols.length;
    const counts = state.marketCounts || {};
    market.replaceChildren();
    market.add(new Option('全部市场 (' + total.toLocaleString() + ')', ''));
    market.add(new Option('原有自选 (' + state.watchlist.size + ')', 'watchlist'));
    for (const [key, label] of Object.entries(MARKETS)) {
      if (counts[key]) market.add(new Option(label + ' (' + counts[key].toLocaleString() + ')', key));
    }
    if ([...market.options].some((o) => o.value === prev)) market.value = prev;
    const countEl = $('catalogCount');
    if (countEl) countEl.textContent = total.toLocaleString() + ' 个本地品种';
  }

  function registerSymbolsBatch(items) {
    const indices = new Map(state.symbols.map((item, index) => [item.symbol, index]));
    const registered = [];
    let updateCounts = false;
    for (const raw of items) {
      const clean = prepareSymbol(raw);
      if (!clean) continue;
      const index = indices.get(clean.symbol);
      if (index !== undefined) state.symbols[index] = { ...state.symbols[index], ...clean };
      else {
        indices.set(clean.symbol, state.symbols.length);
        state.symbols.push(clean);
        if (clean.symbol.startsWith('YF:')) {
          state.marketCounts[clean.market] = (state.marketCounts[clean.market] || 0) + 1;
          state.totalCatalogCount = Math.max(state.totalCatalogCount + 1, state.symbols.length);
          updateCounts = true;
        }
      }
      registered.push(clean);
    }
    if (updateCounts) renderMarketOptions();
    if (registered.length) renderSymbols();
    return registered;
  }

  function registerSymbol(item) {
    return registerSymbolsBatch([item])[0] || null;
  }

  async function ensureSymbols(symbolsList) {
    const missing = [...new Set((symbolsList || []).filter(Boolean).map(resolveSymbolAlias))]
      .filter((sym) => !state.symbols.some((x) => x.symbol === sym));
    if (!missing.length) return [];
    const added = [];
    for (let i = 0; i < missing.length; i += 80) {
      const chunk = missing.slice(i, i + 80);
      try {
        const boot = await api('/api/bootstrap?symbols=' + encodeURIComponent(chunk.join(',')));
        if (Array.isArray(boot?.items)) {
          for (const raw of boot.items) {
            if (!state.symbols.some((x) => x.symbol === raw.symbol)) {
              const clean = prepareSymbol(raw);
              if (clean) {
                state.symbols.push(clean);
                added.push(clean);
              }
            }
          }
        }
      } catch (_) {
        /* ignore optional missing symbol lookup failure */
      }
    }
    if (added.length) {
      renderSymbols();
      emitEvent('symbolsRegistered', { items: added });
    }
    return added;
  }

  let selectSearchSeq = 0;
  let selectSearchTimer = null;
  function scheduleSelectSearch() {
    renderSymbols();
    const marketVal = $('market')?.value || '';
    const queryVal = $('symbolSearch')?.value?.trim() || '';
    if (!queryVal && (!marketVal || marketVal === 'watchlist')) return;
    clearTimeout(selectSearchTimer);
    selectSearchTimer = setTimeout(async () => {
      const seq = ++selectSearchSeq;
      try {
        const res = await api('/api/search?q=' + encodeURIComponent(queryVal)
          + '&market=' + encodeURIComponent(marketVal === 'watchlist' ? '' : marketVal)
          + '&limit=80&remote=0');
        if (seq !== selectSearchSeq || !Array.isArray(res?.items)) return;
        let changed = false;
        for (const raw of res.items) {
          if (!state.symbols.some((x) => x.symbol === raw.symbol)) {
            const clean = prepareSymbol(raw);
            if (clean) { state.symbols.push(clean); changed = true; }
          }
        }
        if (changed) renderSymbols();
      } catch (_) {}
    }, 120);
  }

  async function loadSymbols() {
    const q = new URLSearchParams(location.search);
    const seedExtra = readBootstrapSeedSymbols(q.get('symbol'));
    const bootUrl = '/api/bootstrap' + (seedExtra.length ? '?symbols=' + encodeURIComponent(seedExtra.join(',')) : '');
    const catalog = await api(bootUrl);
    state.watchlist = new Set((catalog.watchlist || []).map(resolveSymbolAlias));
    const counts = { ...(catalog.counts || {}) };
    state.symbols = (catalog.items || []).map((s) => {
      if (!catalog.counts) counts[s.market] = (counts[s.market] || 0) + 1;
      return prepareSymbol(s);
    }).filter(Boolean).sort((a, b) => Number(state.watchlist.has(b.symbol)) - Number(state.watchlist.has(a.symbol))
      || a.symbol.localeCompare(b.symbol));
    state.marketCounts = counts;
    state.totalCatalogCount = Number(catalog.total) || state.symbols.length;

    const wantedParam = resolveSymbolAlias(q.get('symbol')?.trim());
    if (wantedParam && !state.symbols.some(s => s.symbol === wantedParam)) {
      await ensureSymbols([wantedParam]);
    }
    const wanted = state.symbols.find((s) => s.symbol === wantedParam)
      || state.symbols.find((s) => s.symbol === 'CMDTY:XAUUSD')
      || state.symbols.find((s) => s.symbol === catalog.watchlist?.[0]) || state.symbols[0];
    state.symbol = wanted.symbol;
    updateResearchLink(wanted);

    const rawIv = q.get('interval') || '1d';
    const parsedIv = parseInterval(rawIv);
    const candidateIv = parsedIv ? parsedIv.canonical : '1d';
    if (supportsInterval(wanted, candidateIv)) {
      state.interval = candidateIv;
      if (!DEFAULT_INTERVALS.includes(candidateIv) && !state.customIntervals.includes(candidateIv)) {
        state.customIntervals.push(candidateIv);
        saveCustomIntervals();
      }
    } else {
      state.interval = '1d';
    }

    renderMarketOptions();
    $('market').onchange = scheduleSelectSearch;
    $('symbolSearch').oninput = scheduleSelectSearch;
    $('symbolSearch').onkeydown = (ev) => {
      if (ev.key !== 'Enter') return;
      const first = $('symbol').querySelector('option[data-match]');
      if (first) chooseSymbol(first.value);
    };
    renderSymbols();
    emitEvent('catalogLoaded', {symbols: state.symbols});
  }

  function normalize(text) {
    return String(text || '').toLowerCase().replace(/[/.-]/g, '');
  }

  function renderSymbols() {
    const market = $('market').value;
    const tokens = normalize($('symbolSearch').value.trim()).split(/\s+/).filter(Boolean);
    const matches = state.symbols.filter((s) => (!market || market === s.market
      || (market === 'watchlist' && state.watchlist.has(s.symbol)))
      && tokens.every((word) => s.search.includes(word)));
    if (tokens.length === 1) {
      const rank = (s) => normalize(s.code) === tokens[0] ? 0 : normalize(s.code).startsWith(tokens[0]) ? 1 : 2;
      matches.sort((a, b) => rank(a) - rank(b));
    }
    const select = $('symbol');
    const active = currentSymbol();
    select.replaceChildren();
    if (active && (!matches.includes(active) || matches.indexOf(active) >= 80)) {
      select.add(new Option(active.label + '（当前）', active.symbol));
    }
    for (const s of matches.slice(0, 80)) {
      const option = new Option(s.label, s.symbol);
      option.dataset.match = '';
      select.add(option);
    }
    if (!matches.length || matches.length > 80) {
      const hint = new Option(matches.length ? '继续输入以缩小范围（共 ' + matches.length + ' 项）' : '无匹配品种');
      hint.disabled = true;
      select.add(hint);
    }
    select.value = state.symbol;
  }

  let symbolChoiceRequest = 0, intervalChoiceRequest = 0;
  async function chooseSymbol(symbol) {
    symbol = resolveSymbolAlias(symbol);
    if (!symbol || symbol === state.symbol) return;
    const choice = ++symbolChoiceRequest;
    if (!state.symbols.some((s) => s.symbol === symbol)) {
      await ensureSymbols([symbol]);
    }
    if (symbol === state.symbol || !state.symbols.some((s) => s.symbol === symbol)) return;
    if (choice !== symbolChoiceRequest) return;
    if (!await flushPendingDrawingSave() || choice !== symbolChoiceRequest) return;
    intervalChoiceRequest++;
    state.ready = false;
    state.bars = [];
    state.symbol = symbol;
    const item = currentSymbol();
    updateResearchLink(item);
    if (!supportsInterval(item, state.interval)) {
      state.interval = '1d';
    }
    state.customBars = null;
    renderSymbols();
    renderIntervals();
    updateChartHeader();
    emitEvent('symbolChanged', {symbol});
    return reload();
  }

  function syncUrl() {
    const q = new URLSearchParams({ symbol: state.symbol, interval: state.interval });
    history.replaceState(null, '', '?' + q.toString());
  }

  function currentSymbol() {
    return state.symbols.find((s) => s.symbol === state.symbol);
  }

  function getPinnedIntervals() {
    return Array.isArray(state.pinnedIntervals) ? state.pinnedIntervals.filter(iv => parseInterval(iv)) : [];
  }

  function getSupportedIntervals(intervals = [...DEFAULT_INTERVALS, ...COMMON_INTERVALS, ...getPinnedIntervals(), ...state.customIntervals, state.interval]) {
    const sym = currentSymbol();
    return [...new Set(intervals)].filter(iv => supportsInterval(sym, iv))
      .sort((a, b) => intervalApproxMs(a) - intervalApproxMs(b));
  }

  function stepInterval(direction) {
    const current = intervalApproxMs(state.interval);
    const intervals = getSupportedIntervals([...COMMON_INTERVALS, ...getPinnedIntervals()]);
    if (direction < 0) intervals.reverse();
    const next = intervals.find(iv => direction * (intervalApproxMs(iv) - current) > 0);
    if (next) return setIntervalValue(next);
  }

  function updateResearchLink(item) {
    const link = $('researchLink');
    link.href = item ? '/research/?stock=' + encodeURIComponent(item.symbol) : '/research/?tab=stocks';
    document.querySelector('[data-research-link]').href = link.href;
    link.title = item ? `研报台（Alt+R 查看 ${shortCode(item)} 的研报）` : '研报台';
  }

  async function setIntervalValue(iv) {
    const parsed = parseInterval(iv);
    if (!parsed || !supportsInterval(currentSymbol(), parsed.canonical)) {
      setStatus('当前品种不支持该时间周期', true); return Promise.resolve();
    }
    if (state.interval === parsed.canonical) return Promise.resolve();
    const choice = ++intervalChoiceRequest;
    if (!await flushPendingDrawingSave() || choice !== intervalChoiceRequest) return;
    state.interval = parsed.canonical;
    state.customBars = null;
    renderIntervals();
    return reload();
  }

  function renderIntervals() {
    const box = $('intervals');
    box.replaceChildren();
    const sym = currentSymbol();
    if (!sym) return;
    const visible = getPinnedIntervals();
    if (!visible.includes(state.interval)) visible.push(state.interval);
    const strip = document.createElement('div');
    strip.className = 'iv-pin-strip';
    for (const iv of visible) {
      const b = document.createElement('button');
      b.textContent = formatIntervalLabel(iv); b.title = iv;
      b.className = iv === state.interval ? 'on' : '';
      b.setAttribute('aria-pressed', String(iv === state.interval));
      b.disabled = !supportsInterval(sym, iv);
      b.onclick = () => setIntervalValue(iv); strip.append(b);
    }
    const add = document.createElement('button');
    add.className = 'iv-add'; add.title = '全部周期与自定义（支持固定面板）';
    add.innerHTML = icon('chevron'); add.setAttribute('aria-label', add.title);
    add.onclick = e => { e.stopPropagation(); toggleIntervalPopover(add); };
    box.append(strip, add);
    syncIntervalPopoverToggles();
    emitEvent('intervalsChanged');
    if (!$('intervalPopover').hidden) {
      renderPresetIntervals();
      positionIntervalPopover();
    }
  }

  function renderPresetIntervals() {
    const box = $('presetIntervals'); box.replaceChildren();
    for (const [name, units] of [['分时',['m','h']],['日周',['d','w']],['月年',['M','y']]]) {
      const group = document.createElement('div'); group.className = 'iv-group';
      const title = document.createElement('div'); title.className = 'iv-group-title'; title.textContent = name;
      const options = document.createElement('div'); options.className = 'iv-options'; group.append(title, options);
      for (const iv of [...DEFAULT_INTERVALS, ...state.customIntervals].filter(x => units.includes(parseInterval(x)?.unit))) {
        const row = document.createElement('div'); row.className = 'iv-preset' + (iv === state.interval ? ' on' : '');
        const choose = document.createElement('button'); choose.textContent = formatIntervalLabel(iv); choose.title = iv;
        choose.className = iv === state.interval ? 'on' : ''; choose.disabled = !supportsInterval(currentSymbol(),iv);
        choose.onclick = () => {
          if (!intervalPopoverPinned) closeIntervalPopover();
          setIntervalValue(iv);
        };
        const pin = document.createElement('button'); pin.className = 'iv-pin' + (state.pinnedIntervals.includes(iv) ? ' on' : '');
        pin.innerHTML = icon('star'); pin.title = '固定 / 取消固定到顶栏'; pin.setAttribute('aria-label', pin.title);
        pin.onclick = () => {
          state.pinnedIntervals = state.pinnedIntervals.includes(iv) ? state.pinnedIntervals.filter(x => x !== iv) : [...state.pinnedIntervals,iv];
          storeSetting('chartsite.pinnedIntervals.v1',state.pinnedIntervals); renderIntervals();
        }; row.append(choose,pin); options.append(row);
      } box.append(group);
    }
  }

  function renderChips() {
    document.querySelectorAll('.indicator-control').forEach((el) => { el.hidden = false; });
    if (window.ChartSite?._drawingToolbarActive) return;

    const tools = $('tools');
    tools.innerHTML = '';
    for (const t of TOOLS) {
      const b = document.createElement('button');
      b.innerHTML = icon(t.key); b.title = t.label; b.setAttribute('aria-label', t.label);
      b.className = state.tool === t.key ? 'tool on' : 'tool';
      b.onclick = () => drawTool(t.key);
      tools.appendChild(b);
    }
    const clr = document.createElement('button');
    clr.innerHTML = icon('trash'); clr.title = '清空画线'; clr.setAttribute('aria-label', clr.title);
    clr.className = 'tool';
    clr.onclick = clearDrawings;
    tools.appendChild(clr);
  }

  function drawTool(name) {
    if (!state.ready || !state.chart) return;
    state.tool = name;
    renderChips();
    state.chart.createOverlay({ name, groupId: 'tv_drawings', ...overlayEvents(state.chart) });
    setTimeout(() => { state.tool = null; renderChips(); }, 400);
  }

  async function clearDrawings() {
    if (!state.ready) return;
    pushDrawingUndo();
    state.overlays = [];
    initChart();
    emitEvent('overlayRemoved', { overlay: null });
    await scheduleSave(true);
  }

  async function reload() {
    const sym = currentSymbol();
    if (!sym) return;
    const interval = state.interval;
    const request = ++state.request;
    state.ready = false;
    state.customBars = null;
    liveQuote = null;
    pendingReconciliation = null;
    emitEvent('barsLoading', {symbol: sym.symbol, interval});
    updateKlineFreshness();
    updateChartHeader();
    state.watermarkObserver?.disconnect();
    $('chartStage').classList.add('is-loading');
    $('chartWatermark').hidden = true;
    $('meta').textContent = sym.source;
    $('ohlc').title = $('ohlc').textContent = '';
    syncUrl();
    setStatus('加载中，首次可能需要回填…');
    try {
      const isIntraday = /[mh]$/.test(interval);
      const limit = isIntraday ? 2000 : 10000;
      const query = 'symbol=' + encodeURIComponent(sym.symbol) + '&interval=' + encodeURIComponent(interval);
      const [data, dw] = await Promise.all([
        api('/api/klines?' + query + '&limit=' + limit),
        api('/api/drawings?' + query + (state.drawingMtfSync ? '&sync=1' : '')),
      ]);
      if (request !== state.request) return;
      state.bars = data.bars;
      state.overlays = dw.overlays || [];
      state.selectedOverlay = null;
      emitEvent('overlayDeselected', { overlay: null });
      state.undo = []; state.redo = []; updateUndoButtons();
      renderChips();
      initChart();
      state.ready = true;
      updateChartHeader();
      updateKlineFreshness();
      emitEvent('barsLoaded', {symbol: state.symbol, interval: state.interval, bars: state.bars});
      const last = state.bars.at(-1);
      const unit = sym.unit || '';
      const count = last ? state.bars.length + ' 根' : '无数据';
      setStatus(data.stale ? count + ' · 数据源暂不可用' : count, data.stale);
      if (last) {
        const first = state.bars[0];
        const dtf = new Intl.DateTimeFormat('zh-CN',
          !isIntraday
            ? { dateStyle: 'short', timeZone: getResolvedTimezone() }
            : { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23', timeZone: getResolvedTimezone() });
        const rangeText = first && first.timestamp !== last.timestamp
          ? `${dtf.format(first.timestamp)} ~ ${dtf.format(last.timestamp)}`
          : dtf.format(last.timestamp);
        $('meta').textContent = sym.source + ' · ' + (unit ? '单位 ' + unit + ' · ' : '')
          + rangeText + ' ' + (tzUtcOffset(getResolvedTimezone()) || getTimezoneLabel());
      }
    } catch (e) {
      if (request === state.request) setStatus('加载失败：' + e.message, true);
    } finally {
      if (request === state.request) $('chartStage').classList.remove('is-loading');
    }
  }

  const mobileMedia = window.matchMedia ? window.matchMedia('(max-width: 760px)') : null;
  function isMobileViewport() {
    return Boolean(mobileMedia ? mobileMedia.matches : window.innerWidth <= 760);
  }
  function setMobileDrawOpen(open) {
    const next = Boolean(open) && isMobileViewport();
    document.body.classList.toggle('mobile-draw-open', next);
    $('mobileDrawToggle')?.setAttribute('aria-expanded', String(next));
    if (next) setWatchlistCollapsed(true, { persist: false });
    requestAnimationFrame(() => state.chart?.resize());
  }
  function setWatchlistCollapsed(collapsed, opts = {}) {
    const off = Boolean(collapsed);
    document.body.classList.toggle('watchlist-collapsed', off);
    $('watchlistToggle')?.setAttribute('aria-expanded', String(!off));
    const backdrop = $('mobileDrawerBackdrop');
    if (backdrop) backdrop.hidden = !isMobileViewport() || off;
    if (!off && isMobileViewport()) {
      document.body.classList.remove('mobile-draw-open');
      $('mobileDrawToggle')?.setAttribute('aria-expanded', 'false');
    }
    if (opts.persist !== false && !isMobileViewport()) {
      storeSetting('chartsite.watchlistCollapsed.v1', off);
    }
    requestAnimationFrame(() => state.chart?.resize());
  }

  function setStatus(text, isErr) {
    const el = $('status');
    el.title = text;
    el.textContent = isErr ? text.replace(/^(?:[\d,]+\s*根(?:K线)?|无数据)\s*·\s*/, '') : text;
    el.className = isErr ? 'status err' : 'status';
    // The bar count stays in the tooltip. Other messages show briefly, then leave the toolbar clean.
    clearTimeout(setStatus.timer);
    if (!isErr && !/^[\d,]+\s*根/.test(text)) {
      el.classList.add('is-fresh');
      if (!text.startsWith('加载中')) setStatus.timer = setTimeout(() => el.classList.remove('is-fresh'), 4000);
    }
  }

  async function flushPendingDrawingSave() {
    if (!state.ready && !state.saveTimers.size) return true;
    do {
      if (await scheduleSave(true) === false) return false;
    } while (state.ready && state.saveTimers.size);
    return true;
  }

  function scheduleSave(immediate) {
    const { symbol, interval, drawingMtfSync: sync } = state;
    const key = symbol + '/' + (sync ? '__all__' : interval);
    clearTimeout(state.saveTimers.get(key));
    const payload = { symbol, interval: sync ? '__all__' : interval, sync, overlays: state.overlays.map(strip) };
    const isCurrent = () => state.symbol === symbol && state.interval === interval && state.drawingMtfSync === sync;
    const run = () => {
      state.saveTimers.delete(key);
      const write = (drawingWrites.get(key) || Promise.resolve()).then(async () => {
        try {
          await api('/api/drawings', { method: 'POST', body: JSON.stringify(payload) });
          if (isCurrent()) setStatus('已保存 ' + payload.overlays.length + ' 条画线');
          return true;
        } catch (e) {
          if (isCurrent()) setStatus('画线保存失败', true);
          return false;
        }
      });
      drawingWrites.set(key, write);
      return write.finally(() => { if (drawingWrites.get(key) === write) drawingWrites.delete(key); });
    };
    if (immediate) return state.ready || state.saveTimers.has(key) ? run() : drawingWrites.get(key);
    state.saveTimers.set(key, setTimeout(run, 700));
  }

  let drawingSyncRequest = 0;
  function getDrawingMtfSync() { return state.drawingMtfSync; }

  async function setDrawingMtfSync(enabled, opts = {}) {
    enabled = Boolean(enabled);
    const request = ++drawingSyncRequest;
    if (enabled === state.drawingMtfSync) return;
    if (!await flushPendingDrawingSave() || request !== drawingSyncRequest) return;
    const { symbol, interval } = state;
    if (!symbol) {
      state.drawingMtfSync = enabled;
      storeSetting(DRAWING_MTF_SYNC_KEY, enabled);
      if (!opts?.fromPrefsSync) window.ChartSiteDrawingSettings?.updateMtfSyncPref?.(enabled);
      emitEvent('drawingMtfSyncChanged', { enabled });
      return;
    }
    const chartRequest = state.request;
    const query = new URLSearchParams({ symbol, interval });
    if (enabled) query.set('sync', '1');
    try {
      const data = await api('/api/drawings?' + query);
      if (request !== drawingSyncRequest) return;
      if (state.saveTimers.size && !await flushPendingDrawingSave()) return;
      if (request !== drawingSyncRequest) return;
      if (chartRequest !== state.request) return setDrawingMtfSync(enabled, opts);
      state.drawingMtfSync = enabled;
      storeSetting(DRAWING_MTF_SYNC_KEY, enabled);
      if (!opts?.fromPrefsSync) window.ChartSiteDrawingSettings?.updateMtfSyncPref?.(enabled);
      if (state.ready && state.chart) {
        state.ready = false;
        try {
          state.chart.removeOverlay({ groupId: 'tv_drawings' });
          state.overlays = data.overlays || [];
          state.selectedOverlay = null;
          state.undo = []; state.redo = []; updateUndoButtons();
          restoreOverlays(state.chart);
        } finally { state.ready = true; }
        syncOverlayVisibility();
        emitEvent('overlayDeselected', { overlay: null });
      } else if (symbol) {
        reload();
      }
      emitEvent('drawingMtfSyncChanged', { enabled });
      setStatus(enabled ? '已开启多周期同步画图' : '已切换为单周期独立画图');
    } catch (e) {
      if (request === drawingSyncRequest) setStatus('切换画线同步失败：' + e.message, true);
    }
  }

  /* Workspace controls and the stable extension contract. */
  function readStored(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch (_) { return fallback; }
  }
  function storeSetting(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* private browsing */ }
  }
  const ICON_PATHS = {
    search: '<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/>',
    close: '<path d="m4 4 8 8M12 4l-8 8"/>',
    chevron: '<path d="m4 6 4 4 4-4"/>',
    plusCircle: '<circle cx="8" cy="8" r="6"/><path d="M8 5v6M5 8h6"/>',
    star: '<path d="m8 1.5 2 4.2 4.5.6-3.3 3.2.8 4.5L8 11.8 4 14l.8-4.5L1.5 6.3l4.5-.6Z"/>',
    candles: '<path d="M4 1v4m0 6v4M12 1v2m0 6v6"/><path d="M2 5h4v6H2zM10 3h4v6h-4z"/>',
    indicator: '<path d="M2 13V3m0 10h12M4 10l3-5 3 3 4-6"/>',
    alert: '<path d="M5 12h6M6 14h4M3 11c2-2 1-5 2-6a3 3 0 0 1 6 0c1 1 0 4 2 6ZM8 1V0"/>',
    replay: '<path d="M4 4a6 6 0 1 1-1 7M1 4h4V0"/><path d="m7 5 4 3-4 3Z"/>',
    undo: '<path d="M5 3 1 7l4 4M2 7h7a5 5 0 0 1 5 5"/>',
    redo: '<path d="m11 3 4 4-4 4M14 7H7a5 5 0 0 0-5 5"/>',
    external: '<path d="M9 2h5v5m0-5-7 7M6 3H2v11h11v-4"/>',
    sidebar: '<rect x="1.5" y="2" width="13" height="12" rx="1"/><path d="M10 2v12m2-9h1m-1 3h1m-1 3h1"/>',
    segment: '<path d="m3 13 10-10"/><circle cx="3" cy="13" r="1.5"/><circle cx="13" cy="3" r="1.5"/>',
    horizontalStraightLine: '<path d="M1 8h14"/><circle cx="8" cy="8" r="1.5"/>',
    verticalStraightLine: '<path d="M8 1v14"/><circle cx="8" cy="8" r="1.5"/>',
    fibonacciLine: '<path d="M2 2h12M2 6h12M2 9h12M2 12h12M2 14h12"/>',
    rect: '<rect x="2.5" y="3" width="11" height="10"/><path d="M1 1h3v3H1zM12 12h3v3h-3z"/>',
    trash: '<path d="M2 4h12M6 4V2h4v2M4 4l1 10h6l1-10M7 6v6m2-6v6"/>',
    crosshair: '<circle cx="8" cy="8" r="4"/><path d="M8 0v5m0 6v5M0 8h5m6 0h5"/>',
    eye: '<path d="M1 8c4-7 10-7 14 0-4 7-10 7-14 0Z"/><circle cx="8" cy="8" r="2"/>',
    eyeOff: '<path d="m2 2 12 12M6 3c4-1 7 2 9 5l-2 3M10 13c-4 1-7-2-9-5l2-3"/>',
    settings: '<path d="m6 2 .5-1h3L10 2l2 1 1 .5 1 2-1 1v3l1 1-1 2-1 .5-2 1-.5 1h-3L6 14l-2-1-1-.5-1-2 1-1v-3l-1-1 1-2L4 3Z"/><circle cx="8" cy="8" r="2.5"/>'
  };
  function icon(name, size) {
    if (window.ChartSiteIcons) return window.ChartSiteIcons.svg(name, size || 16);
    return '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICON_PATHS[name] || ICON_PATHS.candles) + '</svg>';
  }
  const eventHandlers = new Map();
  const topActions = new Map();
  function emitEvent(name, payload) {
    for (const fn of eventHandlers.get(name) || []) {
      try { fn(payload); } catch (err) { setStatus('扩展操作失败：' + err.message, true); }
    }
  }
  function runTopAction(name) {
    const fn = topActions.get(name);
    if (fn) return fn(window.ChartSite.getState());
    setStatus('该功能将在下一阶段开启');
  }
  function pushDrawingUndo() {
    if (!state.ready) return;
    const snapshot = JSON.stringify(state.overlays.map(strip));
    if (state.undo.at(-1) !== snapshot) state.undo.push(snapshot);
    if (state.undo.length > 50) state.undo.shift();
    state.redo = []; updateUndoButtons();
  }
  function updateUndoButtons() {
    if ($('undoDrawing')) $('undoDrawing').disabled = !state.undo.length;
    if ($('redoDrawing')) $('redoDrawing').disabled = !state.redo.length;
  }
  async function undoDrawing(redo = false) {
    if (!state.ready) return;
    const from = redo ? state.redo : state.undo, to = redo ? state.undo : state.redo;
    if (!from.length) return;
    to.push(JSON.stringify(state.overlays.map(strip)));
    state.overlays = JSON.parse(from.pop());
    state.selectedOverlay = null;
    initChart(); updateUndoButtons(); emitEvent('overlayDeselected', { overlay: null }); emitEvent('overlayChanged', {}); await scheduleSave(true);
  }
  function setCrosshairMode(mode) {
    const next = ['crosshair', 'dot', 'arrow'].includes(mode) ? mode : 'crosshair';
    state.crosshairMode = next;
    storeSetting('chartsite.crosshairMode.v1', next);
    const chartEl = $('chart');
    if (chartEl) {
      chartEl.classList.toggle('cursor-dot', next === 'dot');
      chartEl.classList.toggle('cursor-arrow', next === 'arrow');
    }
    if (state.chart) {
      state.chart.setStyles({
        crosshair: next === 'arrow'
          ? { ...STYLES.crosshair, horizontal: { ...STYLES.crosshair.horizontal, show: false }, vertical: { ...STYLES.crosshair.vertical, show: false } }
          : { ...STYLES.crosshair, horizontal: { ...STYLES.crosshair.horizontal, show: true }, vertical: { ...STYLES.crosshair.vertical, show: true } },
      });
      window.ChartSite.priceAxis?.applyCrosshair(state.chart);
    }
  }
  function displayBars() {
    const bars = state.customBars || state.bars;
    if (state.candleStyle !== 'heikin_ashi') return bars;
    let previous;
    return bars.map(bar => (previous = heikinAshiBar(bar, previous)));
  }

  function heikinAshiBar(bar, previous) {
    const close = (bar.open + bar.high + bar.low + bar.close) / 4;
    const open = previous ? (previous.open + previous.close) / 2 : (bar.open + bar.close) / 2;
    return {...bar, open, close, high: Math.max(bar.high, open, close), low: Math.min(bar.low, open, close)};
  }

  const DAY_MS = 86400000;
  const INTERVAL_MS = {m: 60000, h: 3600000, d: DAY_MS, w: 7 * DAY_MS};
  const continuousMarkets = new Set(['crypto', 'crypto_perp']);
  const equitySessions = {
    cn: [[570, 690], [780, 900]], hk: [[570, 720], [780, 960]],
    us: [[570, 960]], twse: [[540, 810]], tpex: [[540, 810]],
    jp: [[540, 690], [750, 930]], eu: [[540, 1050]],
  };
  const exchangeClocks = new Map();
  let liveQuote = null;
  let pendingReconciliation = null;

  function exchangeTime(timestamp, market) {
    const zone = EXCHANGE_TZ_MAP[market] || 'UTC';
    if (!exchangeClocks.has(zone)) {
      exchangeClocks.set(zone, new Intl.DateTimeFormat('en-GB', {
        timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric',
        hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
      }));
    }
    const parts = Object.fromEntries(exchangeClocks.get(zone).formatToParts(timestamp).map(p => [p.type, Number(p.value)]));
    const day = Date.UTC(parts.year, parts.month - 1, parts.day);
    const minute = parts.hour * 60 + parts.minute;
    return {day, minute, weekday: new Date(day).getUTCDay(), localMidnight: Math.floor(timestamp / 1000) * 1000 - minute * 60000 - parts.second * 1000};
  }

  function periodKey(timestamp, market, period) {
    const {count, unit} = period;
    if (unit === 'm' || unit === 'h') {
      const step = count * INTERVAL_MS[unit];
      // Yahoo's native US hourly candles start at 09:30 exchange time.
      const anchor = market === 'us' && period.canonical === '1h' ? 30 * 60000 : 0;
      return Math.floor((timestamp - anchor) / step) * step + anchor;
    }
    const {day} = exchangeTime(timestamp, market);
    const anchor = unit === 'w' ? 4 * DAY_MS : 0; // Monday, 1970-01-05.
    const step = count * INTERVAL_MS[unit];
    return Math.floor((day - anchor) / step) * step + anchor;
  }

  function quoteBar(quote, last, market, period) {
    const {timestamp, price} = quote;
    if (timestamp < last.timestamp || !INTERVAL_MS[period.unit]) {
      return timestamp >= last.timestamp && !last.closed
        ? {...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price)} : null;
    }
    const bucket = periodKey(timestamp, market, period);
    const lastBucket = periodKey(last.timestamp, market, period);
    if (bucket < lastBucket) return null;
    if (bucket === lastBucket) {
      return last.closed ? null : {...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price)};
    }
    const intraday = period.unit === 'm' || period.unit === 'h';
    const continuous = continuousMarkets.has(market);
    const local = exchangeTime(timestamp, market);
    if (!continuous && (local.weekday === 0 || local.weekday === 6)) return null;
    const sessions = equitySessions[market];
    if (sessions && !sessions.some(([start, end]) => local.minute >= start && local.minute < end)) return null;
    // Unknown session calendars require a provider timestamp before starting a candle.
    if (!continuous && !sessions && !quote.providerTime) return null;
    const dayStart = continuous ? bucket : local.localMidnight;
    return {timestamp: intraday ? bucket : dayStart, open: price, high: price, low: price, close: price, volume: 0, quoteOnly: true};
  }

  function canUpdateKlines() {
    return state.ready && !state.customBars && state.chart && state.symbol;
  }

  function applyLiveQuote(q) {
    const last = state.bars.at(-1);
    if (!canUpdateKlines() || !last || q?.stale || !Number.isFinite(q?.price)) return;
    const rawTs = q.updated || q.updatedAt;
    const providerTime = Number(rawTs) || Date.parse(rawTs);
    const timestamp = Number.isFinite(providerTime) && providerTime > 0
      ? (providerTime < 1e10 ? providerTime * 1000 : providerTime) : Date.now();
    if (liveQuote && (timestamp < liveQuote.timestamp ||
        (timestamp === liveQuote.timestamp && q.price === liveQuote.price))) return;
    const quote = {timestamp, price: q.price, providerTime: Boolean(providerTime)};
    const bar = quoteBar(quote, last, currentSymbol().market, parseInterval(state.interval));
    if (bar) {
      liveQuote = quote;
      mergeKlines([bar]);
    }
  }

  function validLiveBar(bar) {
    return bar && bar.timestamp > 0 && ['timestamp', 'open', 'high', 'low', 'close'].every(key => Number.isFinite(bar[key]));
  }

  function acceptKline({symbol, interval, bar}) {
    if (!canUpdateKlines() || symbol !== state.symbol || interval !== state.interval || !validLiveBar(bar)) return;
    pendingReconciliation?.streamed.add(bar.timestamp);
    mergeKlines([bar], true);
  }

  const barFields = ['open', 'high', 'low', 'close', 'volume', 'turnover', 'closed', 'quoteOnly'];
  const equalBar = (a, b) => a && barFields.every(key => a[key] === b[key]);

  function updateChartTail(bar) {
    const chart = state.chart;
    const displayed = chart.getDataList();
    const previous = displayed.at(displayed.at(-1)?.timestamp === bar.timestamp ? -2 : -1);
    chart.updateData(state.candleStyle === 'heikin_ashi' ? heikinAshiBar(bar, previous) : bar);
  }

  function refreshKlineDisplay() {
    updateChartHeader();
    updateKlineFreshness();
  }

  function mergeKlines(incoming, authoritative = false) {
    if (!incoming.length) return;
    const chart = state.chart;
    const oldBars = state.bars;
    const tail = oldBars.at(-1)?.timestamp ?? -Infinity;
    if (incoming.length === 1 && incoming[0].timestamp >= tail &&
        (!authoritative || !oldBars.at(-1)?.quoteOnly || incoming[0].timestamp === tail)) {
      const bar = incoming[0];
      if (bar.timestamp > tail) oldBars.push(bar);
      else if (!equalBar(oldBars.at(-1), bar)) oldBars[oldBars.length - 1] = bar;
      else return;
      updateChartTail(bar);
      refreshKlineDisplay();
      return;
    }
    const merged = new Map(oldBars.map(bar => [bar.timestamp, bar]));
    let historicalChange = false;
    if (authoritative && oldBars.some(bar => bar.quoteOnly)) {
      const period = parseInterval(state.interval);
      const market = currentSymbol().market;
      const buckets = new Set(incoming.map(bar => periodKey(bar.timestamp, market, period)));
      for (const bar of oldBars) {
        if (bar.quoteOnly && !incoming.some(row => row.timestamp === bar.timestamp) &&
            buckets.has(periodKey(bar.timestamp, market, period))) {
          merged.delete(bar.timestamp);
          historicalChange = true;
        }
      }
    }
    const changed = [];
    for (const bar of incoming) {
      const old = merged.get(bar.timestamp);
      if (equalBar(old, bar)) continue;
      merged.set(bar.timestamp, bar);
      changed.push(bar);
      historicalChange ||= bar.timestamp < tail;
    }
    if (!historicalChange && !changed.length) return;
    state.bars = [...merged.values()].sort((a, b) => a.timestamp - b.timestamp);
    if (historicalChange) {
      // KLineCharts v9 only replaces or appends the tail with updateData.
      const range = chart.getVisibleRange();
      const anchor = oldBars.slice(range.from, range.to).reverse().find(bar => merged.has(bar.timestamp));
      const pixel = anchor && chart.convertToPixel({timestamp: anchor.timestamp}, {paneId: 'candle_pane'}).x;
      chart.applyNewData(displayBars().slice());
      if (Number.isFinite(pixel)) {
        const nextPixel = chart.convertToPixel({timestamp: anchor.timestamp}, {paneId: 'candle_pane'}).x;
        if (Number.isFinite(nextPixel)) chart.scrollByDistance(pixel - nextPixel);
      }
    } else {
      for (const bar of changed.sort((a, b) => a.timestamp - b.timestamp)) updateChartTail(bar);
    }
    refreshKlineDisplay();
  }

  async function reconcileKlines() {
    if (document.hidden || !canUpdateKlines() || !state.bars.length || pendingReconciliation) return;
    const request = state.request;
    const sync = {streamed: new Set(), started: Date.now()};
    pendingReconciliation = sync;
    const official = state.bars.filter(bar => !bar.quoteOnly);
    const since = (official.at(-2) || official.at(-1) || state.bars.at(-1)).timestamp;
    const params = new URLSearchParams({symbol: state.symbol, interval: state.interval,
      limit: /[mh]$/.test(state.interval) ? 2000 : 10000, since});
    try {
      const data = await api('/api/klines?' + params);
      if (state.request !== request || !canUpdateKlines() || data.stale) return;
      const bars = (data.bars || []).filter(bar => validLiveBar(bar) && !sync.streamed.has(bar.timestamp));
      const last = bars.at(-1);
      if (last && liveQuote?.timestamp >= sync.started && last.timestamp >= state.bars.at(-1).timestamp) {
        const updated = quoteBar(liveQuote, last, currentSymbol().market, parseInterval(state.interval));
        if (updated?.timestamp === last.timestamp) bars[bars.length - 1] = updated;
      }
      mergeKlines(bars, true);
    } catch (_) {
      // Keep live data when a reconciliation request fails.
    } finally {
      if (pendingReconciliation === sync) pendingReconciliation = null;
    }
  }

  function updateKlineFreshness() {
    const badge = $('klineFreshness');
    const last = canUpdateKlines() && state.bars.at(-1);
    badge.hidden = !last;
    if (!last) return;
    const age = Math.max(0, Math.floor((Date.now() - last.timestamp) / 1000));
    const lag = age < 60 ? age + 's' : age < 3600 ? Math.floor(age / 60) + 'm' : Math.floor(age / 3600) + 'h';
    const period = parseInterval(state.interval);
    const step = period.count * (INTERVAL_MS[period.unit] || (period.unit === 'M' ? 31 : 366) * DAY_MS);
    const time = new Date(last.timestamp).toLocaleTimeString('zh-CN', {
      timeZone: getResolvedTimezone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    badge.textContent = `最后一根 K 线 ${time} · 滞后 ${lag}`;
    badge.dataset.stale = String(age > step / 1000 + 60);
  }
  function shortCode(item) {
    const sym = item?.symbol || '';
    // Formula symbols: strip FORMULA: prefix and all MARKET: exchange prefixes around operators
    // e.g. FORMULA:INDEX:NDX/CMDTY:XAUUSD → NDX/XAUUSD
    if (sym.startsWith('FORMULA:')) {
      return sym.slice('FORMULA:'.length).replace(/[A-Z][A-Z0-9_]*:/g, '') || sym.slice('FORMULA:'.length);
    }
    if (item?.code && ['us', 'eu', 'hk', 'jp', 'asia', 'americas', 'yf'].includes(item.market)) {
      return item.code;
    }
    return sym.includes(':') ? sym.split(':').at(-1).replace('/', '') : sym.replace(/^(sh|sz)\./, '');
  }
  function updateChartHeader(bar) {
    const item = currentSymbol(); if (!item) return;
    const code = shortCode(item); $('symbolShort').textContent = code;
    const badge = $('chartBadge');
    if (badge.dataset.symbol !== item.symbol) {
      const mark = window.SymbolIcons.icon(item.symbol);
      badge.dataset.symbol = item.symbol;
      badge.classList.toggle('has-icon', Boolean(mark));
      if (mark) badge.innerHTML = mark; else badge.textContent = window.SymbolIcons.letters(code);
    }
    $('chartTitle').textContent = code + ' · ' + formatIntervalLabel(state.interval) + ' · ' + item.source;
    if (!bar) updateBottomStamp();
    const k = bar || (state.ready ? (state.customBars || state.bars).at(-1) : null);
    if (!k) { $('ohlc').title = $('ohlc').textContent = ''; return; }
    const idx = state.bars.findIndex(b => b.timestamp === k.timestamp);
    const prev = idx > 0 ? state.bars[idx - 1].close : k.open;
    const change = k.close - prev, pct = prev ? change / prev * 100 : 0;
    const fmt = v => Number(v).toLocaleString('en-US', {maximumFractionDigits: priceDecimalsFor(item)});
    const vol = k.volume;
    let volStr = '';
    if (Number.isFinite(vol) && vol > 0) {
      const a = Math.abs(vol);
      volStr = '  量 ' + (a >= 1e9 ? (vol/1e9).toFixed(2)+'B' : a >= 1e6 ? (vol/1e6).toFixed(2)+'M' : a >= 1e3 ? (vol/1e3).toFixed(2)+'K' : vol.toFixed(0));
    }
    $('ohlc').title = $('ohlc').textContent = `开 ${fmt(k.open)} 高 ${fmt(k.high)} 低 ${fmt(k.low)} 收 ${fmt(k.close)}  ${change >= 0 ? '+' : ''}${fmt(change)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)${volStr}`;
    $('ohlc').style.color = change >= 0 ? '#087963' : '#ba263c';
  }
  function positionMenu(id, anchor) {
    const el = $(id), wasHidden = el.hidden;
    if (id === 'candleStyleMenu') window.ChartSite.indicators?.closeManager();
    $(id).hidden = true;
    if (!wasHidden) return;
    el.hidden = false; const r = anchor.getBoundingClientRect();
    el.style.left = Math.max(4,Math.min(r.left,innerWidth-el.offsetWidth-8)) + 'px';
    el.style.top = (r.bottom + 4) + 'px';
  }
  async function applyRange(days, label) {
    if (!state.ready || !state.bars.length) return;
    if (days <= 5 && !/[mh]$/.test(state.interval)) await setIntervalValue(supportsInterval(currentSymbol(),'15m') ? '15m' : '1h');
    else if (days >= 365 && /[mh]$/.test(state.interval)) await setIntervalValue('1d');
    if (!state.ready) return;
    let bars = state.customBars || state.bars;
    const countInRange = () => {
      const end = bars.at(-1).timestamp;
      const start = label === 'YTD' ? Date.UTC(new Date(end).getUTCFullYear(),0,1) : end - days*86400000;
      return days === Infinity ? bars.length : Math.max(4, bars.filter(b => b.timestamp >= start).length);
    };
    let width = state.chart.getDom('candle_pane','main').clientWidth, count = countInRange();
    // KLineChart cannot fit thousands of daily bars at its minimum bar spacing.
    // Use a coarser candle period so the requested span remains visible.
    if (!state.customBars && days >= 365) {
      for (const iv of ['1w','1M','1y']) {
        if (count + 6 <= width) break;
        await setIntervalValue(iv);
        if (!state.ready || !state.bars.length) return;
        bars = state.bars; count = countInRange();
        width = state.chart.getDom('candle_pane','main').clientWidth;
      }
    }
    state.chart.setBarSpace(Math.max(1, Math.min(50,width/(count+6))));
    state.chart.setOffsetRightDistance(8); state.chart.scrollToRealTime();
    document.querySelectorAll('#rangeButtons button').forEach(b => b.classList.toggle('on',b.textContent === label));
  }
  function initWorkspace() {
    if (!['candle_solid','candle_stroke','candle_up_stroke','ohlc','heikin_ashi'].includes(state.candleStyle)) state.candleStyle = 'candle_solid';
    document.querySelectorAll('[data-icon]').forEach(el => el.innerHTML = icon(el.dataset.icon));
    $('symbolTrigger').onclick = () => window.ChartSite.openSymbolSearch({mode:'choose'});
    $('compareTrigger').onclick = () => window.ChartSite.openSymbolSearch({mode:'compare',title:'对比或叠加商品'});
    $('alertTrigger').onclick = () => runTopAction('alert'); $('replayTrigger').onclick = () => runTopAction('replay');
    $('undoDrawing').onclick = () => undoDrawing(); $('redoDrawing').onclick = () => undoDrawing(true);
    window.ChartSite.onEvent('quotesUpdated', data => {
      state.latestQuotes = {...state.latestQuotes, ...data.quotes};
      applyLiveQuote((data.updatedQuotes || data.quotes)[state.symbol]);
    });
    window.ChartSite.onEvent('realtimeQuotes', items => applyLiveQuote(items.find(q => q?.symbol === state.symbol)));
    window.ChartSite.onEvent('customBarsApplied', updateKlineFreshness);
    window.ChartSite.onEvent('timezoneChanged', updateKlineFreshness);
    setInterval(reconcileKlines, 60000);
    setInterval(() => { if (!document.hidden) updateKlineFreshness(); }, 1000);
    $('chart').addEventListener('mouseleave', () => updateChartHeader());
    document.addEventListener('keydown', (ev) => {
      if (ev.defaultPrevented || ev.repeat || ev.isComposing || !ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey
          || (ev.code !== 'KeyR' && ev.key.toLowerCase() !== 'r')
          || ev.target?.closest?.('input,textarea,select') || ev.target?.isContentEditable) return;
      ev.preventDefault();
      location.assign($('researchLink').href);
    });
    const initialCollapsed = isMobileViewport() ? true : readStored('chartsite.watchlistCollapsed.v1',false);
    setWatchlistCollapsed(initialCollapsed, { persist: false });
    setMobileDrawOpen(false);
    $('watchlistToggle').onclick = () => setWatchlistCollapsed(!document.body.classList.contains('watchlist-collapsed'));
    if ($('mobileDrawToggle')) $('mobileDrawToggle').onclick = () => setMobileDrawOpen(!document.body.classList.contains('mobile-draw-open'));
    if ($('mobileDrawerBackdrop')) $('mobileDrawerBackdrop').onclick = () => setWatchlistCollapsed(true, { persist: false });
    mobileMedia?.addEventListener?.('change', (ev) => {
      setMobileDrawOpen(false);
      setWatchlistCollapsed(ev.matches ? true : readStored('chartsite.watchlistCollapsed.v1',false), { persist: false });
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || ev.defaultPrevented || !isMobileViewport()) return;
      if (document.querySelector('dialog[open]') || !$('symbolSearchBackdrop')?.hidden || !$('intervalPopover')?.hidden) return;
      if (!document.body.classList.contains('watchlist-collapsed')) setWatchlistCollapsed(true, { persist: false });
      else if (document.body.classList.contains('mobile-draw-open')) setMobileDrawOpen(false);
    });
    new ResizeObserver(() => state.chart?.resize()).observe($('chartStage'));
    // Legend collapse (C1)
    applyLegendCollapse();
    const lcBtn = $('legendCollapseBtn');
    if (lcBtn) {
      lcBtn.onclick = () => { state.legendCollapsed = !state.legendCollapsed; applyLegendCollapse(); };
    }
    // New topbar entry buttons (C1)
    if ($('screenerTrigger')) $('screenerTrigger').onclick = () => runTopAction('screener');
    if ($('newsTrigger')) $('newsTrigger').onclick = () => runTopAction('news');
    if ($('chartSettingsTrigger')) $('chartSettingsTrigger').onclick = () => runTopAction('chartSettings');
    if ($('snapshotTrigger')) $('snapshotTrigger').onclick = () => runTopAction('snapshot');
    // Timezone clock & popover (C1)
    if ($('workspaceClock')) {
      $('workspaceClock').onclick = (ev) => { ev.stopPropagation(); toggleTimezonePopover(); };
    }
    document.addEventListener('click', (ev) => {
      const pop = $('timezonePopover');
      if (pop && !pop.hidden && !pop.contains(ev.target) && ev.target !== $('workspaceClock')) {
        pop.hidden = true;
        const cb = $('workspaceClock'); if (cb) cb.setAttribute('aria-expanded', 'false');
      }
    });
    const clock = () => { /* replaced by startClock */ };
    clock(); startClock();
    for (const [label,days] of [['1天',1],['5天',5],['1个月',30],['3个月',90],['6个月',180],['YTD',365],['1年',365],['5年',1825],['全部',Infinity]]) {
      const b = document.createElement('button'); b.textContent = label; b.onclick = () => applyRange(days,label); $('rangeButtons').append(b);
    }
    const menu = $('candleStyleMenu');
    for (const [key,label] of [['candle_solid','实心K线'],['candle_stroke','空心K线'],['candle_up_stroke','涨空跌实'],['ohlc','美国线'],['heikin_ashi','平均K线']]) {
      const b = document.createElement('button'); b.textContent = label; b.dataset.style = key;
      b.onclick = () => {
        state.candleStyle = key; storeSetting('chartsite.candleStyle.v1',key); menu.hidden = true;
        if (state.ready) { initChart(); emitEvent('barsLoaded',{bars:state.bars,symbol:state.symbol,interval:state.interval}); }
      }; menu.append(b);
    }
    $('candleStyleTrigger').onclick = e => {
      e.stopPropagation(); menu.querySelectorAll('button').forEach(b => b.classList.toggle('on',b.dataset.style===state.candleStyle));
      positionMenu('candleStyleMenu',e.currentTarget);
    };
    document.addEventListener('click', e => {
      if (!menu.contains(e.target)) menu.hidden = true;
    });
    const moreMenu = $('topMoreMenu'), moreTrigger = $('topMoreTrigger');
    const closeMore = () => { moreMenu.hidden = true; moreTrigger.setAttribute('aria-expanded', 'false'); };
    moreTrigger.onclick = () => {
      positionMenu('topMoreMenu', moreTrigger);
      moreTrigger.setAttribute('aria-expanded', String(!moreMenu.hidden));
    };
    // Capture phase: some item handlers stop propagation. Closing is deferred so they can still measure their button.
    moreMenu.addEventListener('click', e => { if (e.target.closest('button,a')) setTimeout(closeMore); }, true);
    document.addEventListener('click', e => {
      if (!moreMenu.contains(e.target) && !moreTrigger.contains(e.target)) closeMore();
    }, true);
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || moreMenu.hidden) return;
      closeMore(); moreTrigger.focus();
    });
    document.addEventListener('keydown',e => {
      if (e.key === 'Escape') menu.hidden = true;
      if (e.target?.closest?.('input,select,textarea,[contenteditable="true"]') || document.querySelector('dialog[open]') || document.querySelector('[role="dialog"]:not([hidden])')?.offsetParent) return;
      if ((e.ctrlKey||e.metaKey) && ['z','y'].includes(e.key.toLowerCase())) {
        e.preventDefault(); undoDrawing(e.key.toLowerCase()==='y'||e.shiftKey);
      }
    });
  }
  function focusModal(backdrop, close, trigger = document.activeElement) {
    const dialog = backdrop.querySelector('[role="dialog"]');
    const focusable = () => [...dialog.querySelectorAll(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]'
    )].filter(el => el.tabIndex >= 0 && el.getClientRects().length);
    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === 'Tab') {
        const controls = focusable();
        const first = controls[0], last = controls.at(-1);
        if (!first || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }
    }
    backdrop.addEventListener('keydown', onKey);
    (focusable()[0] || dialog).focus();
    return () => {
      backdrop.removeEventListener('keydown', onKey);
      if (trigger?.getClientRects().length) trigger.focus({ preventScroll: true });
    };
  }

  /* ---- Timezone Popover (C1) ---- */
  function toggleTimezonePopover() {
    const pop = $('timezonePopover');
    const btn = $('workspaceClock');
    if (!pop) return;
    if (!pop.hidden) {
      pop.hidden = true;
      if (btn) btn.setAttribute('aria-expanded', 'false');
      return;
    }
    renderTimezonePopover(pop);
    pop.hidden = false;
    if (btn) btn.setAttribute('aria-expanded', 'true');
    // Position above the clock button
    if (btn) {
      const r = btn.getBoundingClientRect();
      pop.style.position = 'fixed';
      const popH = pop.offsetHeight || 300;
      const popW = pop.offsetWidth || 220;
      let top = r.top - popH - 6;
      if (top < 6) top = r.bottom + 4;
      let left = r.right - popW;
      if (left < 6) left = 6;
      pop.style.top = top + 'px';
      pop.style.left = left + 'px';
    }
    const searchEl = $('tzSearch');
    if (searchEl) { searchEl.value = ''; searchEl.focus(); }
  }
  function renderTimezonePopover(pop) {
    const listEl = $('tzList');
    const searchEl = $('tzSearch');
    if (!listEl) return;
    const q = (searchEl ? searchEl.value.trim().toLowerCase() : '');
    listEl.replaceChildren();
    const curTz = getTimezone();
    const resolved = getResolvedTimezone();
    for (const entry of TZ_LIST) {
      if (q && !entry.label.toLowerCase().includes(q) && !entry.tz.toLowerCase().includes(q)) continue;
      const off = entry.tz === 'exchange' ? '' : entry.tz === 'UTC' ? '' : tzUtcOffset(entry.tz);
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = 'tv-tz-option' + (curTz === entry.tz ? ' active' : '');
      opt.setAttribute('role', 'option');
      opt.setAttribute('aria-selected', String(curTz === entry.tz));
      opt.dataset.tz = entry.tz;
      const lbl = document.createElement('span');
      lbl.className = 'tv-tz-lbl';
      lbl.textContent = (off ? off + ' ' : '') + entry.label;
      opt.append(lbl);
      if (curTz === entry.tz && window.ChartSiteIcons) {
        const chk = document.createElement('span');
        chk.innerHTML = window.ChartSiteIcons.svg('check', 14);
        opt.append(chk);
      }
      opt.onclick = () => {
        setTimezone(entry.tz);
        const popEl = $('timezonePopover');
        if (popEl) popEl.hidden = true;
        const cb = $('workspaceClock'); if (cb) cb.setAttribute('aria-expanded', 'false');
      };
      listEl.append(opt);
    }
    if (searchEl) {
      searchEl.oninput = () => renderTimezonePopover(pop);
    }
  }
  /* ---- end Timezone Popover ---- */

  /* ---- C3a: Period Visibility Engine ---- */
  function syncOverlayVisibility() {
    if (!state.chart) return;
    const iv = state.interval || '1d';
    const unit = /[My]$/.test(iv) ? 'M' : iv.replace(/^\d+/, '');
    for (const ov of state.overlays) {
      const vis = ov.extendData?.visibility;
      if (!vis || typeof vis !== 'object' || Array.isArray(vis)) continue;
      const periodEnabled = vis[unit] !== false;
      const userVisible   = ov.visible !== false;
      const effective     = periodEnabled && userVisible;
      try { state.chart.overrideOverlay({ id: ov.id, visible: effective }); } catch (_) {}
    }
  }

  /* ---- C3a: Chart Settings ---- */
  const CS_SETTINGS_KEY = 'chartsite.chartSettings.v1';
  const CS_SETTINGS_DEFAULTS = {
    // Tab 1: 商品/K线
    upColor: '#66bb6a', downColor: '#f7525f',
    upBorderColor: '#000000', downBorderColor: '#000000',
    upWickColor: '#000000', downWickColor: '#000000',
    lastLineColor: '#ba263c', lastLineShow: true, showCountdown: true,
    // Tab 2: 状态行
    showTitle: true, showOHLC: true, showVolume: true, showIndicatorValue: true, legendCollapsed: false,
    // Tab 3: 坐标与线条
    auto: true, lock: false, priceOnly: false, reverse: false, mode: 'normal', position: 'right',
    lastLabel: true, highLow: false, indicatorLabel: false, crosshairLabel: true,
    lastLine: true, grid: false, crosshairLine: true, plus: true,
    top: 10, bottom: 8, rightBars: 10, textSize: 13,
    // Tab 4: 画布与水印
    bgCanvas: '#FFFEEA', watermark: true, watermarkText: '@Trader-D.Aren',
    watermarkSize: 28, watermarkAlpha: 8, watermarkColor: '#364152', bottomStamp: true,
  };
  let _csSettings = { ...CS_SETTINGS_DEFAULTS };
  try {
    const saved = JSON.parse(localStorage.getItem(CS_SETTINGS_KEY) || '{}');
    // Migrate from old price-axis key
    const oldSaved = JSON.parse(localStorage.getItem('chartsite.priceAxisSettings.v1') || '{}');
    if (Object.keys(oldSaved).length && !Object.keys(saved).length) {
      if (oldSaved.watermark !== undefined) saved.watermark = oldSaved.watermark;
      if (oldSaved.bottomStamp !== undefined) saved.bottomStamp = oldSaved.bottomStamp;
    }
    // The former default canvas; colours the user picked are left alone.
    if (/^#fffdea$/i.test(saved.bgCanvas)) {
      saved.bgCanvas = CS_SETTINGS_DEFAULTS.bgCanvas;
      localStorage.setItem(CS_SETTINGS_KEY, JSON.stringify(saved));
    }
    _csSettings = { ...CS_SETTINGS_DEFAULTS, ...saved };
  } catch (_) {}

  // Below this bar width the fill turns into noise between the borders, so candles go solid.
  const SOLID_BAR_SPACE = 5;
  function candleBarStyles(cfg, chart) {
    const solid = chart.getBarSpace() < SOLID_BAR_SPACE;
    return {
      upColor: solid ? cfg.upBorderColor : cfg.upColor, downColor: solid ? cfg.downBorderColor : cfg.downColor,
      noChangeColor: solid ? cfg.upBorderColor : STYLES.candle.bar.noChangeColor,
      upBorderColor: cfg.upBorderColor, downBorderColor: cfg.downBorderColor,
      upWickColor: cfg.upWickColor, downWickColor: cfg.downWickColor,
    };
  }
  function syncCandleDensity(chart) {
    const solid = chart.getBarSpace() < SOLID_BAR_SPACE;
    if (state.chart !== chart || state.solidCandles === solid) return;
    state.solidCandles = solid;
    chart.setStyles({ candle: { bar: candleBarStyles(window.ChartSite.getChartSettings(), chart) } });
  }

  function saveCSSettings() { try { localStorage.setItem(CS_SETTINGS_KEY, JSON.stringify(_csSettings)); } catch (_) {} }

  function applyChartSettings(cfg) {
    if (cfg && typeof cfg === 'object') Object.assign(_csSettings, cfg);
    const bg = _csSettings.bgCanvas || '#FFFEEA';
    document.documentElement.style.setProperty('--bg-canvas', bg);
    const stageEl = document.getElementById('chartStage');
    if (stageEl) stageEl.style.background = bg;
    if (state.chart) {
      state.chart.setStyles({
        candle: {
          bar: candleBarStyles(_csSettings, state.chart),
          priceMark: { last: { line: { show: Boolean(_csSettings.lastLineShow) } } },
        },
      });
    }
    const wmEl = document.getElementById('chartWatermark');
    if (wmEl) {
      wmEl.hidden = !_csSettings.watermark;
      wmEl.style.color = _csSettings.watermarkColor || '#364152';
      wmEl.style.opacity = String((_csSettings.watermarkAlpha ?? 8) / 100);
      wmEl.style.fontSize = (_csSettings.watermarkSize || 28) + 'px';
      const wmTxt = wmEl.querySelector('.watermark-title, #watermarkTitle, .wm-text, [data-wm-text]');
      if (wmTxt) wmTxt.textContent = _csSettings.watermarkText || '@Trader-D.Aren';
    }
    const ohlcEl = document.getElementById('ohlc');
    if (ohlcEl) ohlcEl.hidden = !_csSettings.showOHLC;
    if (_csSettings.legendCollapsed !== undefined && _csSettings.legendCollapsed !== state.legendCollapsed) {
      state.legendCollapsed = Boolean(_csSettings.legendCollapsed);
      applyLegendCollapse();
    }
    window.ChartSite.indicators?.refreshMainLegend();
    saveCSSettings();
  }
  /* ---- end C3a Chart Settings ---- */

  window.ChartSite = {
    getState: () => ({...state, symbols:state.symbols.slice(), bars:state.bars.slice(), overlays:state.overlays.map(strip)}),
    getChart: () => state.chart,
    getContainerIds: () => ({chart:'chart',chartWorkspace:'chartWorkspace',leftDrawingBar:'leftDrawingBar',topToolbar:'topToolbar',chartHeaderOverlay:'chartHeaderOverlay',chartBottomBar:'chartBottomBar',watchlistPanel:'watchlistPanel',compareLegend:'compareLegend'}),
    getSelectedOverlayId: () => state.selectedOverlay,
    getCurrentSymbol: currentSymbol,
    getActiveSymbol: () => state.symbol,
    getKlineTarget: () => ({symbol: state.symbol, interval: state.interval, market: currentSymbol()?.market}),
    getExchangeTimezone: () => EXCHANGE_TZ_MAP[currentSymbol()?.market] || 'Asia/Shanghai',
    acceptKline,
    resolveSymbolAlias,
    getPriceDecimals: () => priceDecimalsFor(currentSymbol()),
    getDisplayBars: displayBars,
    getDrawingMtfSync, setDrawingMtfSync, mapOverlayPointsForBars,
    getOverlays: () => state.overlays.map(strip),
    getCrosshairMode: () => state.crosshairMode,
    setCrosshairMode,
    clearAllDrawings: clearDrawings,
    addOverlayProgrammatic: (spec) => {
      if (!state.ready || !state.chart || !spec?.name) return null;
      const chart = state.chart;
      if (!spec.extendData?.sourceInterval && state.interval) spec = { ...spec, extendData: { ...spec.extendData, sourceInterval: state.interval } };
      const id = chart.createOverlay({ groupId: 'tv_drawings', ...spec, ...overlayEvents(chart) });
      const inst = id ? chart.getOverlayById(id) : null;
      if (inst && !isTransientOverlay(inst)) {
        pushDrawingUndo();
        state.overlays = state.overlays.filter((x) => x.id !== id);
        state.overlays.push(strip(inst, true));
        scheduleSave();
        emitEvent('overlayDrawEnd', { overlay: inst });
      }
      return id;
    },
    updateOverlay: (id, patch) => {
      if (!state.ready || !state.chart || !id) return false;
      const prev = state.chart.getOverlayById(id);
      if (!prev || isTransientOverlay(prev)) return false;
      const saved = state.overlays.find(ov => ov.id === id);
      pushDrawingUndo();
      state.chart.overrideOverlay({ id, ...patch });
      const next = state.chart.getOverlayById(id);
      if (next) {
        state.overlays = state.overlays.filter((x) => x.id !== id);
        const updated = strip(next, true);
        if (saved && patch.visible === undefined) {
          if (saved.visible === false) updated.visible = false;
          else delete updated.visible;
        }
        state.overlays.push(updated);
        syncOverlayVisibility();
        scheduleSave();
        emitEvent('overlayChanged', { overlay: next });
      }
      return true;
    },
    selectOverlay: (id) => {
      const chart = state.chart, inst = chart?.getOverlayById(id);
      if (!inst || isTransientOverlay(inst)) return false;
      const store = chart.getChartStore?.()?.getOverlayStore?.();
      const wasSelected = state.selectedOverlay === id;
      store?.setClickInstanceInfo?.({
        paneId: inst.paneId || 'candle_pane', instance: inst,
        figureType: 2, figureKey: '', figureIndex: -1, attrsIndex: -1,
      }, { programmatic: true });
      // The store calls onSelected when changing the clicked instance.
      if (wasSelected || state.selectedOverlay !== id) {
        state.selectedOverlay = id;
        emitEvent('overlaySelected', { overlay: inst, programmatic: true });
      }
      return true;
    },
    bringToFront: (id) => {
      const maxZ = Math.max(0, ...state.overlays.map(x => Number(x.zLevel) || 0));
      return window.ChartSite.updateOverlay(id, { zLevel: maxZ + 1 });
    },
    sendToBack: (id) => {
      const minZ = Math.min(0, ...state.overlays.map(x => Number(x.zLevel) || 0));
      return window.ChartSite.updateOverlay(id, { zLevel: minZ - 1 });
    },
    cloneOverlay: (id) => {
      const inst = state.chart?.getOverlayById(id);
      if (!inst || isTransientOverlay(inst)) return null;
      const { name, points, styles, extendData, mode } = strip(inst);
      return window.ChartSite.addOverlayProgrammatic({ name, points, styles, extendData, mode });
    },
    removeOverlayById: (id) => {
      if (!state.ready || !state.chart || !id) return false;
      const chart = state.chart, prev = chart.getOverlayById(id);
      if (!prev || isTransientOverlay(prev)) return false;
      chart.removeOverlay(id);
      clearRemovedOverlayInteraction(chart, prev);
      return true;
    },
    setAllOverlaysLock: (locked) => {
      if (!state.ready || !state.chart || !state.overlays.length) return;
      pushDrawingUndo();
      state.overlays = state.overlays.map((ov) => ({ ...ov, lock: Boolean(locked) }));
      state.chart.overrideOverlay({ groupId: 'tv_drawings', lock: Boolean(locked) });
      scheduleSave();
      emitEvent('overlayChanged', {});
    },
    setAllOverlaysVisible: (visible) => {
      if (!state.ready || !state.chart || !state.overlays.length) return;
      pushDrawingUndo();
      state.overlays = state.overlays.map((ov) => ({ ...ov, visible: Boolean(visible) }));
      state.chart.overrideOverlay({ groupId: 'tv_drawings', visible: Boolean(visible) });
      syncOverlayVisibility();
      scheduleSave();
      emitEvent('overlayChanged', {});
    },
    isMobileViewport, setWatchlistCollapsed, setMobileDrawOpen,
    chooseSymbol, registerSymbol, registerSymbolsBatch, ensureSymbols,
    focusModal, updateBottomStamp, updateChartLayout: () => { if (state.chart) updateWatermark(state.chart); },
    getMarketLabel: m => MARKETS[m] || m,
    getTotalCatalogCount: () => state.totalCatalogCount || state.symbols.length,
    setInterval:setIntervalValue, reload, api, pushDrawingUndo, restoreOverlays,
    getPinnedIntervals, getSupportedIntervals, formatIntervalLabel, stepInterval,
    toggleIntervalPopover, closeIntervalPopover,
    getOverlayEvents:overlayEvents,
    setOverlays: arr => { state.overlays = (arr || []).map(strip); },
    scheduleSave, setStatus,
    openSymbolSearch: () => setStatus('搜索模块正在加载'),
    registerTopAction: (name,fn) => { topActions.set(name,fn); return () => topActions.delete(name); },
    runTopAction,
    onEvent: (name,fn) => { if(!eventHandlers.has(name)) eventHandlers.set(name,new Set()); eventHandlers.get(name).add(fn); return () => eventHandlers.get(name)?.delete(fn); },
    emitEvent, icon, shortCode, supportsInterval,
    // Timezone Bus (C1)
    getTimezone, getResolvedTimezone, getTimezoneLabel, setTimezone,
    // Legend Collapse (C1)
    getLegendCollapsed: () => state.legendCollapsed,
    setLegendCollapsed: (v) => { state.legendCollapsed = Boolean(v); applyLegendCollapse(); },
    applyCustomBars: barsOrNull => {
      state.customBars = barsOrNull === null ? null : barsOrNull.slice();
      if (state.chart) { state.chart.applyNewData(displayBars().slice()); updateChartHeader(); emitEvent('customBarsApplied',{bars:state.customBars}); }
    },
    appendCustomBar: bar => {
      if (!state.chart || !bar) return;
      if (!Array.isArray(state.customBars)) state.customBars = state.bars.slice();
      state.customBars.push(bar);
      updateChartTail(bar);
      updateChartHeader();
      emitEvent('customBarsApplied', { bars: state.customBars, incremental: true });
    },
    // C3a: Period visibility engine & chart settings
    syncOverlayVisibility,
    applyChartSettings, candleBarStyles,
    getChartSettings: () => ({ ..._csSettings }),
    openChartSettings: (tab) => runTopAction('chartSettings', tab),
  };

  /* ---------------- boot ---------------- */

  async function boot() {
    initWorkspace();
    window.ChartSite.applyChartSettings();
    initIntervalPopoverBindings();
    renderChips();
    try {
      await loadSymbols();
    } catch (e) {
      setStatus('标的列表加载失败', true);
      return;
    }
    renderIntervals();
    $('symbol').onchange = (ev) => chooseSymbol(ev.target.value);
    await reload();
    if (intervalPopoverPinned) openIntervalPopover(undefined, false);
    window.addEventListener('resize', () => state.chart && state.chart.resize());
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
