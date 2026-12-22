/* Global symbol picker + compare overlay v6; no build step. */
(() => {
  'use strict';
  const CS = window.ChartSite;

  /* ---- Market labels ---- */
  const markets = {
    all: '全部', watchlist: '观察清单',
    us: '美股', eu: '欧股', hk: '港股', jp: '日股',
    asia: '亚太股市', americas: '美洲股市',
    commodity: '全球商品', cn_futures: '中国期货',
    index: '全球指数', fx: '外汇', macro: '宏观流动性',
    crypto: '数字币现货', crypto_perp: '数字币永续',
    cn: 'A股', twse: '台股上市', tpex: '台股上柜', yield: '债券收益率',
  };

  /* ---- Compare colors (6 slots, TradingView palette) ---- */
  const COMPARE_COLORS = ['#2962FF', '#E91E63', '#089981', '#FF9800', '#7E57C2', '#00ACC1'];
  const MAX_COMPARE = 6;

  /* ---- Persistent state helpers ---- */
  const rdLS = (k, fb) => { try { const v = JSON.parse(localStorage.getItem(k)); return v !== null ? v : fb; } catch (_) { return fb; } };
  const wrLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };

  let scaleMode   = rdLS('chartsite.compareScaleMode.v1', 'independent'); // 'independent'|'percent'
  let corrWindow  = rdLS('chartsite.corrWindow.v1', 60);                  // 20|60|120|0
  let corrBasis   = rdLS('chartsite.corrBasis.v1', 'returns');            // 'returns'|'price'
  let showCorrPane= rdLS('chartsite.corrPane.v1', false);
  let showMatrix  = rdLS('chartsite.corrMatrix.v1', false);

  /* ---- Dialog state ---- */
  let dialog, input, results, tabs, title, clearBtn, caption;
  let matches = [], selected = 0, filter = 'all', options = {}, returnFocus;
  let formulaBarVisible = false;
  let searchSeq = 0, searchTimer = null;

  /* ---- Comparison state ---- */
  const MAIN_COMPARE_LINE_COLOR = '#131722';
  let comparisons = [], generation = 0;
  let _visStats = null, _lastVisRange = null, _rafPending = false;
  let _offsetChart = null, _offsetDistance = null;
  const _rangeSubscriptions = new WeakSet();

  try {
    const stored = JSON.parse(localStorage.getItem('chartsite.comparisons.v1') || '[]');
    if (Array.isArray(stored)) {
      comparisons = [...new Set(stored.filter(x => typeof x === 'string'))].slice(0, MAX_COMPARE)
        .map((symbol, i) => ({ symbol, color: COMPARE_COLORS[i % COMPARE_COLORS.length], bars: [] }));
    }
  } catch (_) {}

  const normalize = t => String(t || '').toLowerCase().replace(/[\s/.:_=-]+/g, '');
  const remember = () => wrLS('chartsite.comparisons.v1', comparisons.map(x => x.symbol));

  function close() {
    clearTimeout(searchTimer); searchSeq++;
    if (dialog) dialog.hidden = true;
    returnFocus?.focus();
  }

  function makeBtn(label, cls, fn) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = cls; b.textContent = label; b.onclick = fn; return b;
  }

  /* ---- Formula detection ---- */
  const formulaOperator = /[+\-*/()]/;
  const formulaDelimiter = /[+\-*/()\s]/;
  const numericLeft = /^\s*(?:\d+(?:\.\d+)?|\.\d+)\s*[-/]/;
  const explicitArithmetic = /[+*()]|\s[-/]|[-/]\s/;

  function looksLikeFormula(raw) {
    if (!raw) return false;
    if (explicitArithmetic.test(raw) || numericLeft.test(raw)) return true;
    if (!/[/-]/.test(raw)) return false;
    // A single catalog symbol can contain a dash or a slash.
    if (/^[\w.:#]+(?:[-/][\w.:#]+)*[-/]?$/.test(raw)) {
      const query = normalize(raw);
      if (CS.getState().symbols.some(s => s.market !== 'formula' && [s.symbol, s.code, CS.shortCode(s)]
        .some(code => code && normalize(code) === query))) return false;
    }
    return raw.includes('/') || /^[\w.:#]+(?:-[\w.:#]+)+$/.test(raw);
  }

  function isFormulaQuery(raw) {
    return (formulaBarVisible && formulaOperator.test(raw)) || looksLikeFormula(raw.trim());
  }

  function getFormulaOperand(raw, caretPos = raw.length) {
    if (!isFormulaQuery(raw)) return null;
    let start = caretPos, end = caretPos;
    while (start > 0 && !formulaDelimiter.test(raw[start - 1])) start--;
    while (end < raw.length && !formulaDelimiter.test(raw[end])) end++;
    const token = raw.slice(start, end);
    return token && !/^\d+(?:\.\d+)?$/.test(token) ? { token, start, end } : null;
  }

  function syncClearBtn() {
    clearBtn.hidden = !input.value;
  }

  /* ---- Dialog construction ---- */
  function buildDialog() {
    dialog = document.createElement('div');
    dialog.id = 'symbolSearchBackdrop';
    dialog.className = 'symbol-search-backdrop';
    dialog.hidden = true;
    dialog.innerHTML = `
<section class="symbol-search-dialog" role="dialog" aria-modal="true" aria-labelledby="symbolSearchTitle">
  <header><h2 id="symbolSearchTitle"></h2><button class="search-close" aria-label="关闭">${CS.icon('close')}</button></header>
  <div class="search-field">
    ${CS.icon('search')}
    <input id="globalSymbolQuery" placeholder="搜索代码、名称，或输入公式（如 NDX/XAUUSD）" autocomplete="off" aria-label="搜索" role="combobox" aria-autocomplete="list" aria-controls="symbolSearchResults" aria-expanded="true">
    <button type="button" class="search-clear-btn" aria-label="清空搜索" title="清空" hidden>${CS.icon('close')}</button>
    <button type="button" class="search-formula-btn" title="公式计算器" aria-label="公式计算器" aria-expanded="false"><svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="2"/><path d="M4 4h3M4 8h8M4 12h8M11 4h1"/></svg></button>
  </div>
  <div class="search-formula-bar" hidden>
    <div class="search-formula-ops">
      <button type="button" class="search-formula-op" data-op="/">÷</button>
      <button type="button" class="search-formula-op" data-op="*">×</button>
      <button type="button" class="search-formula-op" data-op="+">+</button>
      <button type="button" class="search-formula-op" data-op="-">−</button>
      <button type="button" class="search-formula-op" data-op="(">(</button>
      <button type="button" class="search-formula-op" data-op=")">)</button>
    </div>
    <div class="search-formula-chips">
      <button type="button" class="search-formula-chip" data-expr="NDX/XAUUSD">NDX/XAU</button>
      <button type="button" class="search-formula-chip" data-expr="SPX/XAUUSD">SPX/XAU</button>
      <button type="button" class="search-formula-chip" data-expr="XAUUSD/XAGUSD">金银比</button>
      <button type="button" class="search-formula-chip" data-expr="BTCUSDT/ETHUSDT">BTC/ETH</button>
    </div>
  </div>
  <nav class="search-market-tabs" aria-label="市场筛选"></nav>
  <div class="search-results-caption"><span class="search-results-count">商品</span><span>数据源 / 市场</span></div>
  <div id="symbolSearchResults" class="search-results" role="listbox"></div>
  <footer><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 确认</span><span><kbd>Esc</kbd> 关闭</span></footer>
</section>`;
    document.body.append(dialog);
    input   = dialog.querySelector('#globalSymbolQuery');
    results = dialog.querySelector('.search-results');
    tabs    = dialog.querySelector('nav');
    title   = dialog.querySelector('h2');
    clearBtn = dialog.querySelector('.search-clear-btn');
    caption = dialog.querySelector('.search-results-count');
    clearBtn.onclick = () => {
      input.value = ''; syncClearBtn(); selected = 0;
      input.focus(); renderResults(true);
    };

    const formulaBar = dialog.querySelector('.search-formula-bar');
    const formulaBtn = dialog.querySelector('.search-formula-btn');

    dialog.querySelector('.search-close').onclick = close;
    dialog.onclick = e => { if (e.target === dialog) close(); };

    formulaBtn.onclick = () => {
      formulaBarVisible = !formulaBarVisible;
      formulaBar.hidden = !formulaBarVisible;
      formulaBtn.setAttribute('aria-expanded', String(formulaBarVisible));
      if (formulaBarVisible) input.focus();
      selected = 0; renderResults(true);
    };

    dialog.querySelectorAll('.search-formula-op').forEach(btn => {
      btn.onclick = () => {
        const op = btn.dataset.op;
        const s = input.selectionStart, e2 = input.selectionEnd;
        input.value = input.value.slice(0, s) + op + input.value.slice(e2);
        syncClearBtn();
        input.setSelectionRange(s + op.length, s + op.length);
        input.focus(); selected = 0; renderResults(false);
      };
    });

    dialog.querySelectorAll('.search-formula-chip').forEach(btn => {
      btn.onclick = () => {
        input.value = btn.dataset.expr;
        syncClearBtn();
        input.focus(); selected = 0; renderResults(true);
      };
    });

    input.oninput = () => {
      syncClearBtn();
      const raw = input.value.trim();
      if ((explicitArithmetic.test(raw) || numericLeft.test(raw)) && !formulaBarVisible) {
        formulaBarVisible = true;
        formulaBar.hidden = false;
        formulaBtn.setAttribute('aria-expanded', 'true');
      }
      selected = 0; renderResults(false);
    };
    const refreshOperand = () => {
      if (isFormulaQuery(input.value)) { selected = 0; renderResults(false); }
    };
    input.addEventListener('click', refreshOperand);
    input.addEventListener('keyup', e => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) refreshOperand();
    });

    dialog.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation();
        selected = Math.max(0, Math.min(matches.length - 1, selected + (e.key === 'ArrowDown' ? 1 : -1)));
        highlight(); return;
      }
      if (e.key === 'Enter' && e.target === input) { e.preventDefault(); pick(matches[selected]); return; }
      if (e.key === 'Tab') {
        const focusable = [...dialog.querySelectorAll('button,input')].filter(x => !x.disabled && !x.hidden && x.offsetParent !== null);
        const first = focusable[0], last = focusable.at(-1);
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });

    for (const [key, label] of Object.entries(markets)) {
      const btn = makeBtn(label, 'search-market-pill', () => { filter = key; selected = 0; renderResults(true); });
      btn.dataset.market = key; tabs.append(btn);
    }
  }

  function highlight() {
    results.querySelectorAll('.search-result').forEach((el, i) => {
      el.classList.toggle('selected', i === selected);
      el.setAttribute('aria-selected', String(i === selected));
    });
    const row = results.children[selected];
    if (row) { input.setAttribute('aria-activedescendant', row.id); row.scrollIntoView({ block: 'nearest' }); }
    else input.removeAttribute('aria-activedescendant');
  }

  function drawRows(items, emptyText) {
    matches = (items || []).filter(s => s && s.chart !== 'line');
    caption.textContent = matches.length ? '商品 · ' + matches.length + ' 项' : '商品';
    if (selected >= matches.length) selected = Math.max(0, matches.length - 1);
    tabs.querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', b.dataset.market === filter);
      b.setAttribute('aria-pressed', String(b.dataset.market === filter));
    });
    // Remove any stale formula error
    dialog.querySelector('.search-formula-error')?.remove();
    results.replaceChildren();

    matches.forEach((s, i) => {
      const isFormula = Boolean(s._isFormula);
      const row = makeBtn('', 'search-result' + (isFormula ? ' is-formula' : ''), () => pick(s));
      row.id = 'symbol-result-' + i; row.setAttribute('role', 'option');
      const codeStr = CS.shortCode(s);
      const badge = document.createElement('span');
      badge.className = 'search-badge market-' + (isFormula ? 'formula' : s.market);
      badge.textContent = isFormula ? 'fx' : codeStr.slice(0, 2);
      const text  = document.createElement('span'); text.className = 'search-result-text';
      const code  = document.createElement('b'); code.textContent = codeStr;
      if (s.remote && !isFormula) {
        const tag = document.createElement('span'); tag.className = 'search-remote-tag'; tag.textContent = '在线扩展'; code.append(tag);
      }
      if (s._insertIntoFormula) {
        const tag = document.createElement('span'); tag.className = 'search-remote-tag'; tag.textContent = '填入公式'; code.append(tag);
      }
      if (isFormula) {
        const fxTag = document.createElement('span'); fxTag.className = 'search-remote-tag search-fx-tag'; fxTag.textContent = '合成公式'; code.prepend(fxTag);
      }
      const name = document.createElement('small');
      name.textContent = isFormula
        ? (s.displayExpr || s.name || s.label || codeStr) + ' · 运算公式'
        : (s.name || s.label);
      text.append(code, name);
      const source = document.createElement('span'); source.className = 'search-result-source';
      source.textContent = isFormula ? '' : (s.source || '');
      const market = document.createElement('small'); market.className = 'search-market-tag';
      market.textContent = isFormula ? '合成公式' : (CS.getMarketLabel?.(s.market) || markets[s.market] || s.market || '');
      source.append(market);
      row.append(badge, text, source);
      row.onmouseenter = () => { selected = i; highlight(); };
      results.append(row);
    });

    if (!matches.length) {
      const empty = document.createElement('p');
      empty.textContent = emptyText || '没有匹配品种，请调整关键词或市场';
      results.append(empty);
    }
    highlight();
  }

  function filterLocal(queryOverride) {
    const raw = input.value;
    const query = queryOverride ?? getFormulaOperand(raw, input.selectionStart)?.token ?? raw;
    const tokens = query.trim().split(/\s+/).map(normalize).filter(Boolean);
    const watched = CS.getWatchlistSymbols?.() || CS.getState().watchlist || new Set();
    const rank = s => {
      const code = normalize(CS.shortCode(s)), native = normalize(s.code), q = tokens.join('');
      return q && (code === q || native === q) ? 0 : q && (code.startsWith(q) || native.startsWith(q)) ? 1 : 2;
    };
    return CS.getState().symbols
      .filter(s => s.chart !== 'line' &&
        (filter === 'all' || s.market === filter || (filter === 'watchlist' && watched.has(s.symbol))) &&
        tokens.every(t => normalize([s.symbol, s.code, s.name, s.label].join(' ')).includes(t)))
      .sort((a, b) => rank(a) - rank(b) || Number(watched.has(b.symbol)) - Number(watched.has(a.symbol)) || a.symbol.localeCompare(b.symbol))
      .slice(0, 80);
  }

  function renderResults(immediate = false) {
    clearTimeout(searchTimer);
    const seq = ++searchSeq;
    const raw = input.value, q = raw.trim();
    const isFormula = isFormulaQuery(raw);
    const opCtx = getFormulaOperand(raw, input.selectionStart);
    const query = opCtx?.token ?? q;
    const tagOperands = items => opCtx
      ? items.filter(s => s.market !== 'formula').map(s => ({ ...s, _insertIntoFormula: opCtx }))
      : items;
    const localItems = isFormula && !opCtx ? [] : tagOperands(filterLocal(query));
    drawRows(localItems, filter === 'watchlist'
      ? '观察清单暂无匹配品种'
      : (q ? '正在全球市场目录检索...' : '正在加载市场列表...'));
    const preview = isFormula && !/[+\-*/(\s]$/.test(raw);
    if (filter === 'watchlist' && !preview) return;
    const marketParam = filter === 'all' ? '' : filter;

    const runFetch = async () => {
      const [searchRes, formulaRes] = await Promise.all([
        filter !== 'watchlist' && (!isFormula || opCtx)
          ? CS.api('/api/search?q=' + encodeURIComponent(query) + '&market=' + encodeURIComponent(marketParam) + '&limit=80&remote=1').catch(() => null)
          : null,
        preview
          ? CS.api('/api/formula/preview?expr=' + encodeURIComponent(q)).catch(err => ({ ok: false, error: err.message }))
          : null,
      ]);
      if (seq !== searchSeq || !dialog || dialog.hidden) return;
      const remoteItems = Array.isArray(searchRes?.items) ? tagOperands(searchRes.items.filter(s => s && s.chart !== 'line')) : [];
      const allItems = [...remoteItems];
      if (opCtx || remoteItems.length === 0) {
        const seen = new Set(remoteItems.map(s => s.symbol));
        allItems.push(...localItems.filter(s => !seen.has(s.symbol)));
      }
      if (formulaRes?.ok && formulaRes.item) {
        const fi = { market: 'formula', ...formulaRes.item, _isFormula: true };
        const duplicate = allItems.findIndex(s => s.symbol === fi.symbol);
        if (duplicate !== -1) allItems.splice(duplicate, 1);
        allItems.unshift(fi);
        selected = 0;
      }
      drawRows(allItems);
      if (formulaRes && !formulaRes.ok && allItems.length === 0) {
        const errDiv = document.createElement('div');
        errDiv.className = 'search-formula-error';
        errDiv.textContent = '公式解析失败：' + (formulaRes.error || '操作数未能识别，请检查符号是否正确');
        results.before(errDiv);
      }
    };
    searchTimer = setTimeout(runFetch, immediate ? 0 : 120);
  }

  async function pick(item) {
    if (!item) return;
    const opCtx = !item._isFormula && item._insertIntoFormula;
    const raw = input.value, seq = searchSeq;
    let resolved = item;
    if (resolved.remote && !resolved._isFormula) {
      try {
        resolved = await CS.api('/api/custom-symbols', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol: resolved.symbol, name: resolved.name || resolved.label || resolved.symbol, code: resolved.code || '' }),
        });
      } catch (e) { CS.setStatus('保存扩展品种失败: ' + e.message, true); return; }
    }
    resolved = CS.registerSymbol?.(resolved) || resolved;
    if (opCtx) {
      if (seq !== searchSeq || dialog.hidden || input.value !== raw) return;
      const { start, end } = opCtx;
      const inserted = resolved.code || CS.shortCode(resolved) || resolved.symbol;
      input.value = raw.slice(0, start) + inserted + raw.slice(end);
      input.focus();
      input.setSelectionRange(start + inserted.length, start + inserted.length);
      syncClearBtn();
      selected = 0;
      renderResults(true);
      return;
    }
    if (options.mode === 'compare') {
      if (resolved.symbol === CS.getState().symbol) { CS.setStatus('请选择其他品种进行对比'); return; }
      if (comparisons.some(x => x.symbol === resolved.symbol)) { CS.setStatus('该品种已在对比中'); return; }
      if (comparisons.length >= MAX_COMPARE) { CS.setStatus('最多可叠加 ' + MAX_COMPARE + ' 个对比品种'); return; }
      const color = COMPARE_COLORS.find(c => !comparisons.some(x => x.color === c)) || COMPARE_COLORS[comparisons.length % COMPARE_COLORS.length];
      comparisons.push({ symbol: resolved.symbol, color, bars: [] });
      remember(); close(); await loadComparisons();
    } else if (options.onSelect) {
      options.onSelect(resolved); close();
    } else {
      close(); CS.chooseSymbol(resolved.symbol);
    }
  }

  CS.openSymbolSearch = opts => {
    if (!dialog) buildDialog();
    options = opts || {}; returnFocus = document.activeElement;
    title.textContent = options.title || (options.mode === 'compare' ? '对比或叠加商品' : options.mode === 'watchlist' ? '添加到观察清单' : '搜索商品');
    filter = 'all'; input.value = ''; syncClearBtn(); selected = 0;
    // Reset formula bar
    formulaBarVisible = false;
    const fb = dialog.querySelector('.search-formula-bar'), fbtn = dialog.querySelector('.search-formula-btn');
    if (fb) fb.hidden = true;
    if (fbtn) fbtn.setAttribute('aria-expanded', 'false');
    dialog.hidden = false; renderResults(true); input.focus();
  };

  /* ---- Period key ---- */
  function periodKey(ts, item, iv) {
    const count = Number(iv.slice(0, -1)), unit = iv.slice(-1);
    if (unit === 'm' || unit === 'h') return Math.floor(ts / (count * (unit === 'm' ? 60000 : 3600000)));
    const off = ['cn','twse','tpex','hk','cn_futures'].includes(item?.market) ? 28800000 : item?.market === 'jp' ? 32400000 : 0;
    const date = new Date(ts + off), day = Math.floor((ts + off) / 86400000);
    if (unit === 'w') return Math.floor((day - 4) / (7 * count));
    if (unit === 'M') return Math.floor((date.getUTCFullYear() * 12 + date.getUTCMonth()) / count);
    if (unit === 'y') return Math.floor(date.getUTCFullYear() / count);
    return Math.floor(day / count);
  }

  function comparisonMap(c) {
    const state = CS.getState(), item = state.symbols.find(s => s.symbol === c.symbol);
    return new Map((c.interval === state.interval ? c.bars : []).map(b => [periodKey(b.timestamp, item, state.interval), b.close]));
  }

  /* ---- Visible range stats for independent axis ---- */
  function getVisibleRange() {
    const chart = CS.getChart();
    if (!chart) return null;
    try { return chart.getVisibleRange(); } catch (_) { return null; }
  }

  function computeVisStats() {
    const state = CS.getState();
    const mainBars = state.customBars || state.bars;
    if (!mainBars || !mainBars.length) return null;
    const vr = getVisibleRange();
    const from = vr ? Math.max(0, Math.min(vr.from, mainBars.length - 1)) : 0;
    const to   = vr ? Math.max(from, Math.min(vr.to,   mainBars.length - 1)) : mainBars.length - 1;
    const slice = mainBars.slice(from, to + 1);
    if (!slice.length) return null;
    let mainMin = Infinity, mainMax = -Infinity;
    for (const b of slice) {
      if (comparisons.length && Number.isFinite(b.close)) {
        mainMin = Math.min(mainMin, b.close);
        mainMax = Math.max(mainMax, b.close);
        continue;
      }
      if (Number.isFinite(b.low))  mainMin = Math.min(mainMin, b.low);
      if (Number.isFinite(b.high)) mainMax = Math.max(mainMax, b.high);
      if ((!Number.isFinite(b.low) || !Number.isFinite(b.high)) && Number.isFinite(b.close)) {
        mainMin = Math.min(mainMin, b.close); mainMax = Math.max(mainMax, b.close);
      }
    }
    if (!Number.isFinite(mainMin) || !Number.isFinite(mainMax)) return null;
    const mainItem = state.symbols.find(s => s.symbol === state.symbol);
    const compStats = comparisons.map(c => {
      const map = comparisonMap(c);
      const closes = slice.map(b => map.get(periodKey(b.timestamp, mainItem, state.interval))).filter(Number.isFinite);
      if (!closes.length) return { cMin: 0, cMax: 1 };
      let cMin = Math.min(...closes), cMax = Math.max(...closes);
      if (cMin === cMax) { const pad = Math.abs(cMin) * 0.05 || 0.5; cMin -= pad; cMax += pad; }
      return { cMin, cMax };
    });
    return { mainMin, mainMax, mainSpan: Math.max(1e-9, mainMax - mainMin), compStats, from, to };
  }

  /* ---- seriesFor: maps comparison closes into main price space ---- */
  function seriesFor(mainBars) {
    const state = CS.getState(), mainItem = state.symbols.find(s => s.symbol === state.symbol);
    const maps = comparisons.map(comparisonMap);

    if (scaleMode === 'independent') {
      const vs = _visStats;
      if (vs) {
        return mainBars.map(b => {
          const result = {};
          comparisons.forEach((_, j) => {
            const v = maps[j].get(periodKey(b.timestamp, mainItem, state.interval));
            const { cMin, cMax } = vs.compStats[j] || { cMin: 0, cMax: 1 };
            if (Number.isFinite(v)) result['c' + j] = vs.mainMin + ((v - cMin) / Math.max(1e-9, cMax - cMin)) * vs.mainSpan;
          });
          return result;
        });
      }
    }

    // percent mode (0% baseline at first common candle)
    const refs = maps.map(map => {
      const b = mainBars.find(b => map.has(periodKey(b.timestamp, mainItem, state.interval)));
      return b ? { main: b.close, other: map.get(periodKey(b.timestamp, mainItem, state.interval)) } : null;
    });
    return mainBars.map(b => {
      const result = {};
      comparisons.forEach((_, j) => {
        const v = maps[j].get(periodKey(b.timestamp, mainItem, state.interval)), ref = refs[j];
        if (Number.isFinite(v) && ref?.other) result['c' + j] = ref.main * v / ref.other;
      });
      return result;
    });
  }

  /* ---- Register COMPARE_OVERLAY indicator ---- */
  klinecharts.registerIndicator({
    name: 'COMPARE_OVERLAY', shortName: '对比', series: 'price', shouldOhlc: false, figures: [],
    calc: data => seriesFor(data),
    // The DOM comparison legend owns this row; v9 ignores per-instance tooltip.showRule.
    createTooltipDataSource: () => ({ name: '', calcParamsText: '', values: [], icons: [] }),
  });

  /* ---- Pearson correlation utilities ---- */
  function pearsonCorrelation(xs, ys) {
    const n = xs.length;
    if (n < 5) return null;
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
    mx /= n; my /= n;
    let num = 0, dx2 = 0, dy2 = 0;
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - mx, dy = ys[i] - my;
      num += dx * dy; dx2 += dx * dx; dy2 += dy * dy;
    }
    const denom = Math.sqrt(dx2 * dy2);
    return denom < 1e-10 ? null : num / denom;
  }

  function computePairCorrelation(barsA, itemA, barsB, itemB, iv, windowLen, basis) {
    const mapB = new Map((barsB || []).map(b => [periodKey(b.timestamp, itemB, iv), b.close]));
    const pairs = [];
    for (const b of (barsA || [])) {
      const cb = mapB.get(periodKey(b.timestamp, itemA, iv));
      if (Number.isFinite(b.close) && Number.isFinite(cb)) pairs.push([b.close, cb]);
    }
    if (pairs.length < 6) return null;
    const usePairs = windowLen > 0 ? pairs.slice(-windowLen) : pairs;
    if (usePairs.length < 5) return null;
    if (basis === 'returns') {
      const xs = [], ys = [];
      for (let i = 1; i < usePairs.length; i++) {
        const ra = (usePairs[i][0] - usePairs[i - 1][0]) / usePairs[i - 1][0];
        const rb = (usePairs[i][1] - usePairs[i - 1][1]) / usePairs[i - 1][1];
        if (Number.isFinite(ra) && Number.isFinite(rb)) { xs.push(ra); ys.push(rb); }
      }
      return xs.length >= 5 ? pearsonCorrelation(xs, ys) : null;
    }
    return pearsonCorrelation(usePairs.map(p => p[0]), usePairs.map(p => p[1]));
  }

  /* ---- Register COMPARE_CORR rolling correlation sub-pane indicator ---- */
  klinecharts.registerIndicator({
    name: 'COMPARE_CORR', shortName: '相关性',
    series: 'normal', shouldOhlc: false,
    minValue: -1, maxValue: 1,
    figures: [], precision: 2,
    calc(mainBars) {
      const state = CS.getState();
      const mainItem = state.symbols.find(s => s.symbol === state.symbol);
      const iv = state.interval;
      const win = corrWindow || 20;
      // Pre-build aligned arrays for each comparison (once per full recalc)
      const compMaps = comparisons.map(c => {
        const item = state.symbols.find(s => s.symbol === c.symbol);
        return new Map((c.bars || []).map(b => [periodKey(b.timestamp, item, iv), b.close]));
      });
      const compAligned = comparisons.map((_, j) =>
        mainBars.map(b => compMaps[j].get(periodKey(b.timestamp, mainItem, iv)))
      );
      const mainCloses = mainBars.map(b => b.close);
      return mainBars.map((_, idx) => {
        const start = Math.max(0, idx - win + 1);
        const result = {};
        comparisons.forEach((_, j) => {
          const xs = [], ys = [];
          for (let i = start; i <= idx; i++) {
            const a = mainCloses[i], b = compAligned[j][i];
            if (Number.isFinite(a) && Number.isFinite(b)) { xs.push(a); ys.push(b); }
          }
          if (corrBasis === 'returns') {
            const rxs = [], rys = [];
            for (let i = 1; i < xs.length; i++) {
              const ra = (xs[i] - xs[i - 1]) / xs[i - 1];
              const rb = (ys[i] - ys[i - 1]) / ys[i - 1];
              if (Number.isFinite(ra) && Number.isFinite(rb)) { rxs.push(ra); rys.push(rb); }
            }
            const r = rxs.length >= 5 ? pearsonCorrelation(rxs, rys) : null;
            if (r !== null) result['r' + j] = r;
          } else {
            const r = xs.length >= 5 ? pearsonCorrelation(xs, ys) : null;
            if (r !== null) result['r' + j] = r;
          }
        });
        return result;
      });
    },
  });

  /* ---- Apply comparisons to chart ---- */
  function syncComparisonOffset(chart) {
    if (!chart) return;
    const independent = scaleMode === 'independent' && comparisons.length > 0;
    const distance = independent
      ? Math.max(50, comparisons.length * 48 + 26) : 50;
    if (_offsetChart === chart && _offsetDistance === distance) {
      if (!independent) return;
      // This is the configured spacing; the live offset changes while panning.
      const configured = chart.getChartStore().getTimeScaleStore().getInitialOffsetRightDistance();
      if (configured === distance) return;
    }
    // Record before setting: changing the offset can emit visible-range actions.
    _offsetChart = chart; _offsetDistance = distance;
    chart.setOffsetRightDistance(distance);
  }

  function syncMainSeriesStyle(chart) {
    if (!chart) return;
    if (comparisons.length) {
      chart.setStyles({
        candle: {
          type: 'area',
          area: {
            lineSize: 1.8,
            lineColor: MAIN_COMPARE_LINE_COLOR,
            value: 'close',
            smooth: false,
            backgroundColor: [
              { offset: 0, color: 'rgba(19, 23, 34, 0)' },
              { offset: 1, color: 'rgba(19, 23, 34, 0)' },
            ],
            point: { show: false },
          },
        },
      });
      CS._compareLineMode = true;
    } else {
      const { candleStyle } = CS.getState();
      const type = candleStyle === 'heikin_ashi' ? 'candle_solid' : (candleStyle || 'candle_solid');
      chart.setStyles({ candle: { type } });
      CS._compareLineMode = false;
    }
  }

  function applyComparisons() {
    const chart = CS.getChart(); if (!chart) return;
    syncMainSeriesStyle(chart);
    syncComparisonOffset(chart);
    chart.removeIndicator('candle_pane', 'COMPARE_OVERLAY');
    if (comparisons.length && comparisons.some(c => c.bars.length)) {
      _visStats = computeVisStats();
      chart.createIndicator({
        name: 'COMPARE_OVERLAY',
        figures: comparisons.map((c, i) => ({ key: 'c' + i, title: '', type: 'line' })),
        styles: {
          lines: comparisons.map(c => ({ style: 'solid', smooth: false, size: 1.4, dashedValue: [2, 2], color: c.color })),
          tooltip: { showRule: 'none' },
        },
      }, true, { id: 'candle_pane' });
    }
    renderLegend();
    renderMultiAxes();
    applyCorrPane();
  }

  /* ---- Visual-only update on zoom/scroll (no legend re-render) ---- */
  function updateVisualOnly() {
    if (!comparisons.length) return;
    _visStats = computeVisStats();
    const chart = CS.getChart(); if (!chart) return;
    chart.removeIndicator('candle_pane', 'COMPARE_OVERLAY');
    if (comparisons.some(c => c.bars.length)) {
      chart.createIndicator({
        name: 'COMPARE_OVERLAY',
        figures: comparisons.map((c, i) => ({ key: 'c' + i, title: '', type: 'line' })),
        styles: {
          lines: comparisons.map(c => ({ style: 'solid', smooth: false, size: 1.4, dashedValue: [2, 2], color: c.color })),
          tooltip: { showRule: 'none' },
        },
      }, true, { id: 'candle_pane' });
    }
    renderMultiAxes();
  }

  /* ---- Compute live correlations for legend badges ---- */
  function getLiveCorrelations() {
    const state = CS.getState();
    const mainItem = state.symbols.find(s => s.symbol === state.symbol);
    const iv = state.interval;
    const mainBars = state.customBars || state.bars;
    return comparisons.map(c => {
      const item = state.symbols.find(s => s.symbol === c.symbol);
      return computePairCorrelation(mainBars, mainItem, c.bars, item, iv, corrWindow, corrBasis);
    });
  }

  /* ---- Legend rendering ---- */
  function renderLegend() {
    const legend = document.getElementById('compareLegend'); if (!legend) return;
    legend.replaceChildren();
    if (!comparisons.length) return;
    // Remove existing corr matrix (will re-add if still open)
    document.getElementById('tvCorrMatrix')?.remove();

    const corrs = getLiveCorrelations();
    const state = CS.getState(), mainBars = state.customBars || state.bars;
    const mainItem = state.symbols.find(s => s.symbol === state.symbol);
    const mainChip = document.createElement('span'); mainChip.className = 'compare-chip';
    const mainDot = document.createElement('i'); mainDot.style.backgroundColor = MAIN_COMPARE_LINE_COLOR;
    const mainLabel = document.createElement('span');
    mainLabel.textContent = (mainItem ? CS.shortCode(mainItem) : state.symbol) + ' (主线)';
    mainChip.append(mainDot, mainLabel);
    legend.append(mainChip);

    for (let idx = 0; idx < comparisons.length; idx++) {
      const c = comparisons[idx];
      const item = state.symbols.find(x => x.symbol === c.symbol);
      const row = document.createElement('span'); row.className = 'compare-chip';
      const dot = document.createElement('i'); dot.style.backgroundColor = c.color;
      const textSpan = document.createElement('span');
      const map = comparisonMap(c);
      const common = mainBars.map(b => map.get(periodKey(b.timestamp, mainItem, state.interval))).filter(Number.isFinite);
      const pct = common.length > 1 ? (common.at(-1) / common[0] - 1) * 100 : null;
      textSpan.textContent = (item ? CS.shortCode(item) : c.symbol) +
        (c.error ? ' · 暂不可用' : pct !== null ? ' ' + (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%' : c.interval === state.interval ? ' · 无共同交易时段' : ' · 加载中');
      row.title = scaleMode === 'independent' ? '独立纵轴对比' : '以与主图第一根共同K线为 0% 基准';
      row.append(dot, textSpan);

      // Correlation badge
      const r = corrs[idx];
      if (r !== null && r !== undefined) {
        const rPill = document.createElement('span'); rPill.className = 'compare-corr-pill';
        rPill.textContent = 'r=' + (r >= 0 ? '+' : '') + r.toFixed(2);
        rPill.style.color = r >= 0.5 ? '#089981' : r <= -0.5 ? '#F23645' : '#787b86';
        row.append(rPill);
      }

      const removeBtn = makeBtn('', 'compare-remove', () => {
        comparisons = comparisons.filter(x => x !== c); remember(); applyComparisons();
      });
      removeBtn.innerHTML = CS.icon('close'); removeBtn.title = '移除对比';
      removeBtn.setAttribute('aria-label', '移除 ' + c.symbol);
      row.append(removeBtn); legend.append(row);
    }

    // Control pills
    const ctrlWrap = document.createElement('span'); ctrlWrap.className = 'tv-compare-ctrl-wrap';

    // 1. Scale mode toggle
    const scaleBtn = makeBtn(scaleMode === 'independent' ? '独立纵轴' : '0%基准', 'tv-compare-ctrl-btn', () => {
      scaleMode = scaleMode === 'independent' ? 'percent' : 'independent';
      wrLS('chartsite.compareScaleMode.v1', scaleMode);
      scaleBtn.textContent = scaleMode === 'independent' ? '独立纵轴' : '0%基准';
      _visStats = scaleMode === 'independent' ? computeVisStats() : null;
      applyComparisons();
    });

    // 2. Correlation matrix toggle
    const matrixBtn = makeBtn('相关性矩阵', 'tv-compare-ctrl-btn tv-corr-btn' + (showMatrix ? ' on' : ''), () => {
      showMatrix = !showMatrix; wrLS('chartsite.corrMatrix.v1', showMatrix);
      matrixBtn.classList.toggle('on', showMatrix); renderCorrMatrix();
    });

    // 3. Rolling correlation pane toggle
    const corrPaneBtn = makeBtn('滚动相关图', 'tv-compare-ctrl-btn tv-corr-btn' + (showCorrPane ? ' on' : ''), () => {
      showCorrPane = !showCorrPane; wrLS('chartsite.corrPane.v1', showCorrPane);
      corrPaneBtn.classList.toggle('on', showCorrPane); applyCorrPane();
    });

    ctrlWrap.append(scaleBtn, matrixBtn, corrPaneBtn);
    legend.append(ctrlWrap);

    if (showMatrix) renderCorrMatrix();
  }

  /* ---- Correlation matrix popover ---- */
  function renderCorrMatrix() {
    document.getElementById('tvCorrMatrix')?.remove();
    if (!showMatrix || !comparisons.length) return;
    const state = CS.getState();
    const mainItem = state.symbols.find(s => s.symbol === state.symbol);
    const iv = state.interval;
    const mainBars = state.customBars || state.bars;
    const all = [
      { symbol: state.symbol, bars: mainBars, item: mainItem },
      ...comparisons.map(c => ({ symbol: c.symbol, bars: c.bars, item: state.symbols.find(s => s.symbol === c.symbol), color: c.color })),
    ];
    const n = all.length;
    const matrix = Array.from({ length: n }, () => Array(n).fill(null));
    for (let i = 0; i < n; i++) {
      for (let j = i; j < n; j++) {
        if (i === j) { matrix[i][j] = 1; continue; }
        const r = computePairCorrelation(all[i].bars, all[i].item, all[j].bars, all[j].item, iv, corrWindow, corrBasis);
        matrix[i][j] = matrix[j][i] = r;
      }
    }
    const labels = all.map(a => CS.shortCode(a.item || { symbol: a.symbol, code: a.symbol }));

    const wrap = document.createElement('div'); wrap.id = 'tvCorrMatrix'; wrap.className = 'tv-corr-matrix';

    // Header
    const head = document.createElement('div'); head.className = 'tv-corr-matrix-head';
    const headTitle = document.createElement('span'); headTitle.className = 'tv-corr-matrix-title'; headTitle.textContent = '相关性矩阵';

    const winSel = document.createElement('select'); winSel.className = 'tv-corr-matrix-sel';
    winSel.setAttribute('aria-label', '相关窗口');
    for (const [val, lbl] of [[20, '20'], [60, '60'], [120, '120'], [0, '全部']]) {
      const o = new Option(lbl, String(val)); o.selected = corrWindow === val; winSel.append(o);
    }
    winSel.onchange = () => { corrWindow = Number(winSel.value); wrLS('chartsite.corrWindow.v1', corrWindow); renderCorrMatrix(); if (showCorrPane) applyCorrPane(); };

    const basisSel = document.createElement('select'); basisSel.className = 'tv-corr-matrix-sel';
    basisSel.setAttribute('aria-label', '相关基准');
    for (const [val, lbl] of [['returns', '收益率'], ['price', '价格']]) {
      const o = new Option(lbl, val); o.selected = corrBasis === val; basisSel.append(o);
    }
    basisSel.onchange = () => { corrBasis = basisSel.value; wrLS('chartsite.corrBasis.v1', corrBasis); renderCorrMatrix(); if (showCorrPane) applyCorrPane(); };

    const closeBtn = makeBtn('', 'tv-corr-matrix-close', () => {
      showMatrix = false; wrLS('chartsite.corrMatrix.v1', false); wrap.remove();
      document.querySelector('.tv-corr-btn.on')?.classList.remove('on');
    });
    closeBtn.innerHTML = CS.icon('close'); closeBtn.setAttribute('aria-label', '关闭相关性矩阵');
    head.append(headTitle, winSel, basisSel, closeBtn);

    // Grid
    const grid = document.createElement('div'); grid.className = 'tv-corr-grid';
    grid.style.setProperty('--corr-n', String(n));

    const mkCell = (extra, txt) => {
      const c = document.createElement('div'); c.className = 'tv-corr-cell' + (extra ? ' ' + extra : '');
      if (txt !== undefined) c.textContent = txt; return c;
    };

    // header row
    grid.append(mkCell('tv-corr-corner'));
    for (const lbl of labels) grid.append(mkCell('tv-corr-col-head', lbl));

    // data rows
    for (let i = 0; i < n; i++) {
      grid.append(mkCell('tv-corr-row-head', labels[i]));
      for (let j = 0; j < n; j++) {
        const cell = mkCell('tv-corr-val'); const r = matrix[i][j];
        if (i === j) {
          cell.textContent = '1.00'; cell.classList.add('tv-corr-diag');
        } else if (r === null || r === undefined) {
          cell.textContent = '—'; cell.classList.add('tv-corr-na');
        } else {
          cell.textContent = (r >= 0 ? '+' : '') + r.toFixed(2);
          if (r >= 0.5)      { cell.style.background = `rgba(8,153,129,${Math.min(0.28, (r - 0.5) * 0.56)})`; cell.style.color = '#087963'; }
          else if (r <= -0.5){ cell.style.background = `rgba(242,54,69,${Math.min(0.28, (-r - 0.5) * 0.56)})`; cell.style.color = '#ba263c'; }
        }
        grid.append(cell);
      }
    }

    wrap.append(head, grid);
    const legend = document.getElementById('compareLegend');
    if (legend) legend.append(wrap);
  }

  /* ---- Rolling correlation sub-pane ---- */
  function applyCorrPane() {
    const chart = CS.getChart(); if (!chart) return;
    try { chart.removeIndicator('compare_corr_pane', 'COMPARE_CORR'); } catch (_) {}
    if (!showCorrPane || !comparisons.length) return;
    try {
      chart.createIndicator({
        name: 'COMPARE_CORR',
        figures: comparisons.map((c, i) => ({
          key: 'r' + i,
          title: CS.shortCode(CS.getState().symbols.find(s => s.symbol === c.symbol) || { symbol: c.symbol, code: c.symbol }),
          type: 'line',
        })),
        styles: {
          lines: comparisons.map(c => ({ style: 'solid', smooth: true, size: 1.2, dashedValue: [2, 2], color: c.color })),
          tooltip: { showRule: 'always' },
        },
      }, false, { id: 'compare_corr_pane', height: 110 });
    } catch (_) {}
  }

  /* ---- Independent multi-axis DOM overlay ---- */
  function renderMultiAxes() {
    document.getElementById('tvMultiAxes')?.remove();
    syncComparisonOffset(CS.getChart());
    if (scaleMode !== 'independent' || !comparisons.length) return;
    const vs = _visStats;
    if (!vs) return;
    const chart = CS.getChart(), stage = document.getElementById('chartStage');
    if (!chart || !stage) return;
    const yAxisEl = chart.getDom('candle_pane', 'yAxis'), mainEl = chart.getDom('candle_pane', 'main');
    if (!yAxisEl || !mainEl) return;
    const yAxisRect = yAxisEl.getBoundingClientRect(), mainRect = mainEl.getBoundingClientRect(), stageRect = stage.getBoundingClientRect();
    const paneTop = mainRect.top - stageRect.top, paneH = mainRect.height;
    if (paneH <= 0) return;

    const wrap = document.createElement('div'); wrap.id = 'tvMultiAxes'; wrap.className = 'tv-multi-axes';
    wrap.style.top    = paneTop + 'px';
    wrap.style.height = paneH + 'px';
    wrap.style.right  = (stageRect.right - yAxisRect.left) + 'px';

    const state = CS.getState(), mainItem = state.symbols.find(s => s.symbol === state.symbol);

    comparisons.forEach((c, j) => {
      const { cMin, cMax } = vs.compStats[j] || { cMin: 0, cMax: 1 };
      const cSpan = Math.max(1e-9, cMax - cMin);
      const absMax = Math.max(Math.abs(cMin), Math.abs(cMax));
      const decimals = absMax < 1 ? 4 : absMax < 10 ? 3 : absMax < 1000 ? 2 : 0;

      const map = comparisonMap(c);
      const closes = (state.customBars || state.bars).map(b => map.get(periodKey(b.timestamp, mainItem, state.interval))).filter(Number.isFinite);
      const lastVal = closes.at(-1);

      const col = document.createElement('div'); col.className = 'tv-multi-axis-col'; col.style.color = c.color;

      // 5 evenly-spaced tick labels (top → bottom: cMax → cMin)
      for (let t = 0; t <= 4; t++) {
        const frac = t / 4;                           // 0 = top (cMax), 1 = bottom (cMin)
        const price = cMax - frac * cSpan;
        const lbl = document.createElement('div'); lbl.className = 'tv-multi-axis-tick';
        lbl.style.top = (frac * 100) + '%';
        lbl.textContent = price.toFixed(decimals);
        col.append(lbl);
      }

      // Last-price pill aligned to actual value position
      if (Number.isFinite(lastVal)) {
        const frac = Math.max(0, Math.min(1, (cMax - lastVal) / cSpan)); // 0=top, 1=bottom
        const pill = document.createElement('div'); pill.className = 'tv-multi-axis-pill';
        pill.style.top = (frac * 100) + '%';
        pill.style.borderColor = c.color; pill.style.color = c.color;
        pill.textContent = lastVal.toFixed(decimals);
        col.append(pill);
      }

      wrap.append(col);
    });

    stage.append(wrap);
  }

  /* ---- Subscribe to chart pan/zoom for independent axis updates ---- */
  function subscribeVisibleRange(chart) {
    if (!chart || _rangeSubscriptions.has(chart)) return;
    _rangeSubscriptions.add(chart);
    const handler = () => {
      if (_rafPending || scaleMode !== 'independent' || !comparisons.length) return;
      _rafPending = true;
      requestAnimationFrame(() => {
        if (chart !== CS.getChart() || scaleMode !== 'independent' || !comparisons.length) {
          _rafPending = false;
          return;
        }
        // Keep actions emitted by offset restoration inside this pending frame.
        syncComparisonOffset(chart);
        _rafPending = false;
        const vr = getVisibleRange();
        if (!vr) return;
        const changed = !_lastVisRange || vr.from !== _lastVisRange.from || vr.to !== _lastVisRange.to;
        if (changed) { _lastVisRange = { from: vr.from, to: vr.to }; updateVisualOnly(); }
      });
    };
    try { chart.subscribeAction('onScroll', handler); } catch (_) {}
    try { chart.subscribeAction('onZoom',   handler); } catch (_) {}
    try { chart.subscribeAction('onVisibleRangeChange', handler); } catch (_) {}
  }

  /* ---- Load comparison data from API ---- */
  async function loadComparisons() {
    const run = ++generation;
    await CS.ensureSymbols?.(comparisons.map(c => c.symbol));
    if (run !== generation) return;
    const state = CS.getState();
    comparisons = comparisons.filter(c => c.symbol !== state.symbol && state.symbols.some(s => s.symbol === c.symbol));
    if (Boolean(comparisons.length) !== Boolean(CS._compareLineMode)) syncMainSeriesStyle(CS.getChart());
    remember(); renderLegend();
    await Promise.all(comparisons.map(async c => {
      const item = state.symbols.find(x => x.symbol === c.symbol);
      if (!CS.supportsInterval(item, state.interval)) { c.bars = []; c.error = true; return; }
      try {
        const data = await CS.api('/api/klines?symbol=' + encodeURIComponent(c.symbol) + '&interval=' + encodeURIComponent(state.interval) + '&limit=' + (/[mh]$/.test(state.interval) ? 2000 : 10000));
        if (run === generation) { c.bars = data.bars; c.interval = state.interval; c.error = !data.bars.length; }
      } catch (_) { if (run === generation) { c.bars = []; c.error = true; } }
    }));
    if (run === generation) applyComparisons();
  }

  /* ---- Event wiring ---- */
  CS.onEvent('barsLoaded', loadComparisons);
  CS.onEvent('chartInited', ev => {
    _lastVisRange = null; _visStats = null;
    applyComparisons();
    subscribeVisibleRange(ev?.chart || CS.getChart());
  });
  CS.onEvent('customBarsApplied', applyComparisons);
  CS.onEvent('symbolChanged', () => { generation++; comparisons.forEach(c => c.bars = []); _visStats = null; renderLegend(); });
})();
