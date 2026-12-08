/**
 * ChartSite v3 C2 – Collapsible news & economic-calendar bottom drawer.
 * No build step; pure ES2015+ IIFE, loaded after drawing_toolbar.js.
 */
(function () {
  'use strict';

  /* ── constants ────────────────────────────────────────────────────────── */
  var HEIGHT_KEY    = 'chartsite.newsHeight.v1';
  var SOURCES_MIGRATION = 'chartsite.newsSourcesMigrated.v2';
  var NEW_SOURCES = ['reuters', 'wsj', 'google_news'];
  var INTERNATIONAL = ['bloomberg', 'cnbc', 'bbc', 'ft', 'yahoo', 'marketwatch'].concat(NEW_SOURCES);
  var SOURCES_KEY   = 'chartsite.newsEnabledSources.v1';
  var SPLIT_KEY     = 'chartsite.newsSplitRatio.v1';
  var SOURCES       = ['jin10', 'eqn', 'tv', 'bloomberg', 'cnbc', 'bbc', 'ft', 'yahoo', 'marketwatch', 'investing', 'rsshub'].concat(NEW_SOURCES);
  var SOURCE_LABELS = { jin10: '金十数据', eqn: '方程式快讯', tv: 'TradingView', bloomberg: 'Bloomberg', cnbc: 'CNBC', bbc: 'BBC', ft: 'Financial Times', yahoo: 'Yahoo Finance', marketwatch: 'MarketWatch', investing: 'Investing.com', rsshub: 'RSSHub', reuters: 'Reuters 路透', wsj: 'Wall Street Journal', google_news: 'Google News' };
  var _enabledSources = SOURCES.slice();
  var _newsItems = new Map();
  var _batchBusy = false, _batchShown = false, _batchError = false;
  var _splitRatio = 0.62;
  var _newsRequest = 0, _sourceTimer = null;
  var DEFAULT_H     = 300;
  var MIN_H         = 180;
  var MAX_H_RATIO   = 0.60;

  /* ── state ────────────────────────────────────────────────────────────── */
  var _open         = false;
  var _unread       = 0;
  var _view         = 'all';       // all | eqn | jin10 | hot | latest | symbol
  var _category     = 'all';       // all | stock | earnings | economy | crypto
  var _region       = '';
  var _calTab       = 'calendar';  // calendar | earnings
  var _calCountry   = 'US,CN,EU,JP,GB';
  var _calImportant = false;
  // initialise from ChartSite state so we have a symbol before the drawer opens
  var _currentSym   = (
    (window.ChartSite && ChartSite.getActiveSymbol && ChartSite.getActiveSymbol()) ||
    (window.ChartSite && ChartSite.getState && (ChartSite.getState() || {}).symbol) ||
    ''
  );

  var _newsData  = { items: [], hotTickers: [], updatedAt: null, total: 0, counts: {}, sourceCounts: {} };
  var _calData   = { events: [], nextEvent: null, nextHighImpactEvent: null };
  var _earnData  = { earnings: [] };

  var _esSrc         = null;
  var _esRetryMs     = 2000;
  var _pollTimer     = null;
  var _cdTimer       = null;

  /* ── DOM refs (populated after build) ────────────────────────────────── */
  var $drawer, $handle, $close, $bottomBtn, $newsTrigger;
  var $viewPills, $catPills, $regionSel, $sourceBtn, $sourcePopover, $updatedTime;
  var $left, $right, $colResizer, $body;
  var $hotBar, $hotTickers, $newsList, $translateAll;
  var $calTabBtns, $countrySel, $importantChk;
  var $nextText, $highText, $rightBody;
  var $unreadDot;

  /* ════════════════════════════ bootstrap ════════════════════════════════ */

  function init() {
    $drawer       = document.getElementById('newsDrawer');
    $bottomBtn    = document.getElementById('bottomNewsBtn');
    $newsTrigger  = document.getElementById('newsTrigger');
    if (!$drawer) return;

    try {
      var savedSources = JSON.parse(localStorage.getItem(SOURCES_KEY));
      if (!localStorage.getItem(SOURCES_MIGRATION)) {
        if (Array.isArray(savedSources) && SOURCES.every(s => NEW_SOURCES.includes(s) || savedSources.includes(s))) {
          savedSources = SOURCES.slice();
          localStorage.setItem(SOURCES_KEY, JSON.stringify(savedSources));
        }
        localStorage.setItem(SOURCES_MIGRATION, '1');
      }
      if (Array.isArray(savedSources)) _enabledSources = SOURCES.filter(function (s) { return savedSources.indexOf(s) !== -1; });
      var savedSplit = parseFloat(localStorage.getItem(SPLIT_KEY));
      if (isFinite(savedSplit)) _splitRatio = Math.max(0.32, Math.min(0.76, savedSplit));
    } catch (e) {}
    buildDrawer();
    wireEvents();
    restoreHeight();
    // initial data load deferred so the chart can render first
    setTimeout(function () {
      if (_open) refreshAll();
    }, 400);
  }

  /* ════════════════════════════ build HTML ═══════════════════════════════ */

  function buildDrawer() {
    $drawer.innerHTML =
      '<div class="nd-handle" title="拖动调节高度，双击切换高度" aria-hidden="true">' +
        '<span class="nd-handle-grip"></span>' +
      '</div>' +
      '<div class="nd-header">' +
        '<span class="nd-title"><span class="tv-live-dot nd-live-dot"></span>新闻 · 实时</span>' +
        '<span class="nd-subtitle">按市场影响力排序的头条 · 点击代码打开其图表</span>' +
        '<button class="nd-close-btn" aria-label="关闭新闻面板">×</button>' +
      '</div>' +
      '<div class="nd-body">' +
        '<!-- left col -->' +
        '<div class="nd-left">' +
          '<div class="nd-filter-bar">' +
            '<div class="nd-view-pills" role="group" aria-label="视角">' +
              '<button class="nd-pill nd-pill-view on" data-view="all">要闻</button>' +
              '<button class="nd-pill nd-pill-view" data-view="eqn">方程式快讯</button>' +
              '<button class="nd-pill nd-pill-view" data-view="jin10">金十快讯</button>' +
              '<button class="nd-pill nd-pill-view" data-view="latest">最新</button>' +
              '<button class="nd-pill nd-pill-view nd-sym-pill" data-view="symbol">当前品种</button>' +
            '</div>' +
            '<span class="nd-filter-sep"></span>' +
            '<div class="nd-cat-pills" role="group" aria-label="分类">' +
              '<button class="nd-pill nd-pill-cat on" data-cat="all">全部</button>' +
              '<button class="nd-pill nd-pill-cat" data-cat="stock">股票</button>' +
              '<button class="nd-pill nd-pill-cat" data-cat="earnings">财报</button>' +
              '<button class="nd-pill nd-pill-cat" data-cat="economy">经济</button>' +
              '<button class="nd-pill nd-pill-cat" data-cat="crypto">加密货币</button>' +
            '</div>' +
            '<div class="nd-filter-right">' +
              '<button type="button" id="ndTranslateAllBtn" aria-pressed="false">翻译英文</button>' +
              '<button type="button" id="ndSourceBtn" class="nd-source-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="ndSourcePopover">自选源 ▾</button>' +
              '<select class="nd-region-sel" aria-label="地区">' +
                '<option value="">全部</option>' +
                '<option value="US">美国</option>' +
                '<option value="CN">中国</option>' +
                '<option value="global">全球</option>' +
              '</select>' +
              '<span class="nd-updated-time"></span>' +
            '</div>' +
          '</div>' +
          '<div class="nd-hot-bar">' +
            '<span class="nd-hot-label">热门</span>' +
            '<div class="nd-hot-chips"></div>' +
          '</div>' +
          '<div class="nd-news-list" role="list" aria-label="新闻列表"></div>' +
        '</div>' +
        '<!-- right col -->' +
        '<div id="ndColResizer" class="nd-col-resizer" role="separator" aria-label="调整新闻和日历宽度" aria-orientation="vertical" tabindex="0" title="拖动调整宽度，双击恢复默认"></div>' +
        '<div class="nd-right">' +
          '<div class="nd-right-topbar">' +
            '<div class="nd-rtabs" role="tablist">' +
              '<button class="nd-rtab on" data-rtab="calendar" role="tab" aria-selected="true">财经日历</button>' +
              '<button class="nd-rtab" data-rtab="earnings" role="tab" aria-selected="false">财报</button>' +
            '</div>' +
            '<div class="nd-right-ctrl">' +
              '<select class="nd-country-sel" aria-label="国家">' +
                '<option value="US,CN,EU,JP,GB">全部</option>' +
                '<option value="US">美国</option>' +
                '<option value="CN">中国</option>' +
                '<option value="EU">欧元区</option>' +
                '<option value="JP">日本</option>' +
                '<option value="GB">英国</option>' +
              '</select>' +
              '<label class="nd-chk-label"><input type="checkbox" id="ndImportantOnly" class="nd-important-chk"><span>仅重要</span></label>' +
            '</div>' +
          '</div>' +
          '<div class="nd-countdown-bar">' +
            '<span class="nd-cd-label">下一项：</span><span class="nd-cd-next">-</span>' +
            '<span class="nd-cd-sep"> &nbsp;高影响：</span><span class="nd-cd-high">-</span>' +
          '</div>' +
          '<div class="nd-right-body" role="list" aria-label="日历列表"></div>' +
        '</div>' +
      '</div>';

    // grab refs
    $handle       = $drawer.querySelector('.nd-handle');
    $close        = $drawer.querySelector('.nd-close-btn');
    $viewPills    = $drawer.querySelectorAll('.nd-pill-view');
    $catPills     = $drawer.querySelectorAll('.nd-pill-cat');
    $regionSel    = $drawer.querySelector('.nd-region-sel');
    $sourceBtn    = $drawer.querySelector('#ndSourceBtn');
    $left         = $drawer.querySelector('.nd-left');
    $right        = $drawer.querySelector('.nd-right');
    $body         = $drawer.querySelector('.nd-body');
    $colResizer   = $drawer.querySelector('#ndColResizer');
    $updatedTime  = $drawer.querySelector('.nd-updated-time');
    $hotBar       = $drawer.querySelector('.nd-hot-bar');
    $hotTickers   = $drawer.querySelector('.nd-hot-chips');
    $newsList     = $drawer.querySelector('.nd-news-list');
    $calTabBtns   = $drawer.querySelectorAll('.nd-rtab');
    $countrySel   = $drawer.querySelector('.nd-country-sel');
    $importantChk = $drawer.querySelector('.nd-important-chk');
    $rightBody    = $drawer.querySelector('.nd-right-body');
    buildSourcePopover();

    // unread dot on #newsTrigger
    if ($newsTrigger) {
      $unreadDot = document.createElement('span');
      $unreadDot.className = 'nd-unread-dot';
      $unreadDot.hidden = true;
      $newsTrigger.appendChild($unreadDot);
    }
  }

  /* ════════════════════════════ events ═══════════════════════════════════ */

  function sourceParam() {
    return _enabledSources.length === SOURCES.length ? 'all' : (_enabledSources.join(',') || '__none__');
  }

  function buildSourcePopover() {
    $sourcePopover = document.createElement('div');
    $sourcePopover.id = 'ndSourcePopover';
    $sourcePopover.className = 'nd-source-popover';
    $sourcePopover.hidden = true;
    $sourcePopover.setAttribute('role', 'dialog');
    $sourcePopover.setAttribute('aria-label', '自选新闻来源');
    function group(label, keys) {
      return '<div class="nd-source-group"><div class="nd-source-group-title">' + label + '</div>' + keys.map(function (key) {
        return '<label class="nd-source-option"><input type="checkbox" data-source="' + key + '"><span>' + SOURCE_LABELS[key] + '</span><span class="nd-source-count" data-count-source="' + key + '">0</span></label>';
      }).join('') + '</div>';
    }
    $sourcePopover.innerHTML = '<div class="nd-source-actions">' +
      '<button type="button" data-source-action="all">全选</button>' +
      '<button type="button" data-source-action="chinese">仅中文</button>' +
      '<button type="button" data-source-action="international">仅国际</button>' +
      '<button type="button" data-source-action="none">清空</button></div>' +
      '<div class="nd-source-groups">' + group('中文 / 聚合', ['jin10', 'eqn', 'tv', 'investing', 'rsshub']) +
      group('国际', INTERNATIONAL) + '</div>';
    document.body.appendChild($sourcePopover);
    renderSources();
  }

  function renderSources() {
    var n = _enabledSources.length;
    $sourceBtn.textContent = n === SOURCES.length ? '自选源 ▾' : '自选源 ' + n + '/' + SOURCES.length + ' ▾';
    $sourceBtn.classList.toggle('on', n !== SOURCES.length);
    var counts = _newsData.availableSourceCounts || {};
    $sourcePopover.querySelectorAll('input[data-source]').forEach(function (input) {
      input.checked = _enabledSources.indexOf(input.dataset.source) !== -1;
    });
    $sourcePopover.querySelectorAll('[data-count-source]').forEach(function (el) {
      el.textContent = counts[el.dataset.countSource] || 0;
    });
  }

  function positionSourcePopover() {
    if ($sourcePopover.hidden) return;
    var rect = $sourceBtn.getBoundingClientRect();
    var margin = 8;
    $sourcePopover.style.position = 'fixed';
    $sourcePopover.style.maxWidth = Math.max(0, window.innerWidth - margin * 2) + 'px';
    $sourcePopover.style.maxHeight = Math.max(0, window.innerHeight - margin * 2) + 'px';
    $sourcePopover.style.overflowY = 'auto';
    var box = $sourcePopover.getBoundingClientRect();
    var top = rect.bottom + 6;
    if (top + box.height > window.innerHeight - margin) top = rect.top - box.height - 6;
    $sourcePopover.style.left = Math.max(margin, Math.min(rect.right - box.width, window.innerWidth - box.width - margin)) + 'px';
    $sourcePopover.style.top = Math.max(margin, Math.min(top, window.innerHeight - box.height - margin)) + 'px';
  }

  function closeSourcePopover() {
    $sourcePopover.hidden = true;
    $sourceBtn.setAttribute('aria-expanded', 'false');
  }

  function sourcesChanged() {
    try { localStorage.setItem(SOURCES_KEY, JSON.stringify(_enabledSources)); } catch (e) {}
    renderSources();
    // Invalidate in-flight requests immediately, including the debounce window.
    ++_newsRequest;
    clearTimeout(_sourceTimer);
    _sourceTimer = setTimeout(fetchNews, 120);
  }

  function wireSources() {
    $sourceBtn.addEventListener('click', function () {
      if (!$sourcePopover.hidden) { closeSourcePopover(); return; }
      $sourcePopover.hidden = false;
      $sourceBtn.setAttribute('aria-expanded', 'true');
      positionSourcePopover();
      var first = $sourcePopover.querySelector('button');
      if (first) first.focus();
    });
    $sourcePopover.addEventListener('change', function (e) {
      if (!e.target.matches('input[data-source]')) return;
      _enabledSources = SOURCES.filter(function (s) {
        return $sourcePopover.querySelector('input[data-source="' + s + '"]').checked;
      });
      sourcesChanged();
    });
    $sourcePopover.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-source-action]');
      if (!btn) return;
      var action = btn.dataset.sourceAction;
      _enabledSources = action === 'all' ? SOURCES.slice() : action === 'chinese' ? ['jin10', 'eqn', 'tv', 'investing'] :
        action === 'international' ? INTERNATIONAL.concat('investing') : [];
      sourcesChanged();
    });
    document.addEventListener('pointerdown', function (e) {
      if (!$sourcePopover.hidden && !$sourcePopover.contains(e.target) && !$sourceBtn.contains(e.target)) closeSourcePopover();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$sourcePopover.hidden) {
        e.preventDefault();
        closeSourcePopover();
        $sourceBtn.focus();
      }
    });
    window.addEventListener('resize', positionSourcePopover);
    document.addEventListener('scroll', positionSourcePopover, true);
  }

  function splitBounds(width) {
    return { min: Math.max(0.32, 280 / width), max: Math.min(0.76, 1 - 240 / width) };
  }

  function applySplit() {
    var stacked = window.innerWidth <= 720 || $drawer.clientWidth <= 720;
    $body.classList.toggle('nd-stacked', stacked);
    $colResizer.hidden = stacked;
    if (stacked) {
      [$left, $right].forEach(function (col) {
        col.style.removeProperty('flex');
        col.style.removeProperty('flex-basis');
        col.style.removeProperty('min-width');
      });
      return;
    }
    var width = $body.clientWidth - $colResizer.getBoundingClientRect().width;
    if (width <= 0) return;
    var bounds = splitBounds(width);
    var ratio = Math.max(bounds.min, Math.min(bounds.max, _splitRatio));
    $left.style.flex = '0 0 ' + (width * ratio) + 'px';
    $left.style.minWidth = '280px';
    $right.style.flex = '1 1 0';
    $right.style.minWidth = '240px';
    $colResizer.setAttribute('aria-valuemin', String(Math.round(bounds.min * 100)));
    $colResizer.setAttribute('aria-valuemax', String(Math.round(bounds.max * 100)));
    $colResizer.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    $colResizer.setAttribute('aria-valuetext', '新闻栏 ' + Math.round(ratio * 100) + '%');
    positionSourcePopover();
  }

  function saveSplit() {
    try { localStorage.setItem(SPLIT_KEY, String(_splitRatio)); } catch (e) {}
  }

  function stepSplit(delta) {
    var width = $body.clientWidth - $colResizer.getBoundingClientRect().width;
    if (width <= 0) return;
    var bounds = splitBounds(width);
    var current = Math.max(bounds.min, Math.min(bounds.max, _splitRatio));
    _splitRatio = Math.max(bounds.min, Math.min(bounds.max, current + delta));
    applySplit();
  }

  function initColumnResize() {
    var drag = null;
    function moveTo(clientX) {
      var rect = $body.getBoundingClientRect();
      var barWidth = $colResizer.getBoundingClientRect().width;
      var width = $body.clientWidth - barWidth;
      if (width <= 0) return;
      var bounds = splitBounds(width);
      _splitRatio = Math.max(bounds.min, Math.min(bounds.max, (clientX - rect.left - barWidth / 2) / width));
      applySplit();
    }
    $colResizer.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || $colResizer.hidden) return;
      drag = { x: e.clientX, moved: false };
      $colResizer.setPointerCapture(e.pointerId);
      $colResizer.classList.add('dragging');
      $drawer.classList.add('nd-col-dragging');
      e.preventDefault();
    });
    $colResizer.addEventListener('pointermove', function (e) {
      if (!drag) return;
      if (Math.abs(e.clientX - drag.x) > 2) drag.moved = true;
      if (drag.moved) moveTo(e.clientX);
    });
    function finish(e) {
      if (!drag) return;
      var moved = drag.moved;
      drag = null;
      $colResizer.classList.remove('dragging');
      $drawer.classList.remove('nd-col-dragging');
      if (moved) saveSplit();
    }
    $colResizer.addEventListener('pointerup', finish);
    $colResizer.addEventListener('pointercancel', finish);
    $colResizer.addEventListener('lostpointercapture', finish);
    $colResizer.addEventListener('dblclick', function () { _splitRatio = 0.62; applySplit(); saveSplit(); });
    $colResizer.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      stepSplit(e.key === 'ArrowLeft' ? -0.02 : 0.02);
      saveSplit();
    });
    window.addEventListener('resize', applySplit);
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(applySplit).observe($drawer);
    applySplit();
  }


  function selectNewsView(view) {
    _view = view;
    $viewPills.forEach(btn => {
      btn.classList.toggle('on', btn.dataset.view === view);
      if (btn.dataset.view === 'symbol') btn.textContent = view === 'symbol' && _currentSym ? '当前品种 (' + _currentSym + ')' : '当前品种';
    });
  }

  function wireEvents() {
    $translateAll = $drawer.querySelector('#ndTranslateAllBtn');
    $translateAll.addEventListener('click', translateVisibleNews);
    if (window.ChartSite) ChartSite.openNewsForSymbol = symbol => {
      if (symbol) _currentSym = symbol;
      selectNewsView('symbol');
      if (_open) fetchNews();
      else openDrawer(symbol);
    };

    window.ChartSite && window.ChartSite.onEvent && ChartSite.onEvent('screenerState', function (p) {
      if (p && p.open) closeDrawer();
    });
    // close / open triggers
    $close.addEventListener('click', closeDrawer);
    if ($bottomBtn) $bottomBtn.addEventListener('click', toggleDrawer);
    if (window.ChartSite && typeof window.ChartSite.registerTopAction === 'function') {
      window.ChartSite.registerTopAction('news', toggleDrawer);
    } else if ($newsTrigger) {
      $newsTrigger.addEventListener('click', toggleDrawer);
    }

    // Alt+N keyboard shortcut
    document.addEventListener('keydown', function (e) {
      if (e.altKey && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        toggleDrawer();
      }
    });

    // view pills
    $viewPills.forEach(function (btn) {
      btn.addEventListener('click', function () {
        selectNewsView(btn.dataset.view);
        fetchNews();
      });
    });

    // category pills
    $catPills.forEach(function (btn) {
      btn.addEventListener('click', function () {
        _category = btn.dataset.cat;
        $catPills.forEach(function (b) { b.classList.toggle('on', b === btn); });
        fetchNews();
      });
    });

    wireSources();
    initColumnResize();

    // region select
    $regionSel.addEventListener('change', function () {
      _region = $regionSel.value;
      fetchNews();
    });

    // right tabs
    $calTabBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        _calTab = btn.dataset.rtab;
        $calTabBtns.forEach(function (b) {
          b.classList.toggle('on', b === btn);
          b.setAttribute('aria-selected', String(b === btn));
        });
        renderRight();
      });
    });

    // country + important filter
    $countrySel.addEventListener('change', function () {
      _calCountry = $countrySel.value;
      fetchCalendar();
    });
    $importantChk.addEventListener('change', function () {
      _calImportant = $importantChk.checked;
      renderRight();
    });

    // drag handle
    initDrag();

    // page visibility: reconnect SSE when tab becomes visible
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && _open && !_esSrc) {
        connectSSE();
      }
    });

    // ChartSite events
    if (window.ChartSite && typeof window.ChartSite.onEvent === 'function') {
      window.ChartSite.onEvent('symbolChanged', onSymbolChanged);
      window.ChartSite.onEvent('timezoneChanged', onTimezoneChanged);
    }
    ['symbolChanged', 'chartsite:symbolchanged', 'chartsite:symbol-changed'].forEach(function (n) {
      window.addEventListener(n, onSymbolChanged);
      document.addEventListener(n, onSymbolChanged);
    });
    ['timezoneChanged', 'chartsite:timezonechanged', 'chartsite:timezone-changed'].forEach(function (n) {
      window.addEventListener(n, onTimezoneChanged);
      document.addEventListener(n, onTimezoneChanged);
    });
  }

  /* ════════════════════════════ open / close / height ════════════════════ */

  function openDrawer(symbol) {
    if (_open) return;
    _open = true;
    // Refresh symbol in case symbolChanged fired before drawer init
    var latestSym = symbol || (
      (window.ChartSite && ChartSite.getActiveSymbol && ChartSite.getActiveSymbol()) ||
      _currentSym ||
      getCurrentSymbol()
    );
    if (latestSym) _currentSym = latestSym;
    selectNewsView(_view);

    window.ChartSite && window.ChartSite.emitEvent && ChartSite.emitEvent('newsDrawerState', { open: true });
    $drawer.hidden = false;
    applySplit();
    if ($bottomBtn) $bottomBtn.classList.add('on');
    if ($newsTrigger) $newsTrigger.setAttribute('aria-pressed', 'true');
    clearUnread();
    refreshAll();
    connectSSE();
    setTimeout(resizeChart, 50);
  }

  function closeDrawer() {
    if (!_open) return;
    _open = false;
    closeSourcePopover();
    $drawer.hidden = true;
    window.ChartSite && window.ChartSite.emitEvent && ChartSite.emitEvent('newsDrawerState', { open: false });
    if ($bottomBtn) $bottomBtn.classList.remove('on');
    if ($newsTrigger) $newsTrigger.setAttribute('aria-pressed', 'false');
    if (_esSrc) { _esSrc.close(); _esSrc = null; }
    clearInterval(_cdTimer);
    resizeChart();
  }

  function toggleDrawer() {
    if (_open) closeDrawer(); else openDrawer();
  }

  function restoreHeight() {
    var saved = parseInt(localStorage.getItem(HEIGHT_KEY), 10);
    setHeight(isFinite(saved) ? saved : DEFAULT_H);
  }

  function setHeight(h) {
    var maxH = Math.floor(window.innerHeight * MAX_H_RATIO);
    h = Math.max(MIN_H, Math.min(h, maxH));
    $drawer.style.height = h + 'px';
  }

  function initDrag() {
    var startY, startH;

    $handle.addEventListener('pointerdown', function (e) {
      startY = e.clientY;
      startH = $drawer.offsetHeight;
      $handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    $handle.addEventListener('pointermove', function (e) {
      if (startY === undefined) return;
      var delta = startY - e.clientY;
      setHeight(startH + delta);
      resizeChart();
    });

    $handle.addEventListener('pointerup', function () {
      startY = undefined;
      var h = $drawer.offsetHeight;
      localStorage.setItem(HEIGHT_KEY, h);
      resizeChart();
    });

    $handle.addEventListener('dblclick', function () {
      var cur  = $drawer.offsetHeight;
      var tall = Math.min(Math.floor(window.innerHeight * 0.5), 480);
      setHeight(cur <= DEFAULT_H + 20 ? tall : DEFAULT_H);
      localStorage.setItem(HEIGHT_KEY, $drawer.offsetHeight);
      resizeChart();
    });
  }

  /* ════════════════════════════ ChartSite integration ════════════════════ */

  function getChart() {
    try {
      if (window.ChartSite && ChartSite.getChart) return ChartSite.getChart();
    } catch (e) {}
    return null;
  }

  function resizeChart() {
    try {
      var ch = getChart();
      if (ch && typeof ch.resize === 'function') ch.resize();
    } catch (e) {}
  }

  function getTimezone() {
    try {
      if (window.ChartSite && ChartSite.getResolvedTimezone) {
        var tz = ChartSite.getResolvedTimezone();
        if (tz) return tz;
      }
    } catch (e) {}
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  }

  function switchToSymbol(localSym) {
    try {
      if (window.ChartSite && ChartSite.chooseSymbol) ChartSite.chooseSymbol(localSym);
    } catch (e) {}
  }

  function getCurrentSymbol() {
    try {
      if (window.ChartSite && ChartSite.getCurrentSymbol) return ChartSite.getCurrentSymbol() || '';
      var el = document.getElementById('symbolShort');
      return el ? el.textContent.trim() : '';
    } catch (e) { return ''; }
  }

  function onSymbolChanged(e) {
    var sym = e?.detail?.symbol || e?.symbol || window.ChartSite?.getActiveSymbol?.() || getCurrentSymbol();
    if (sym) _currentSym = sym;
    // update "当前品种" pill label
    var symPill = $drawer && $drawer.querySelector('.nd-sym-pill');
    if (symPill) symPill.textContent = _view === 'symbol' ? ('当前品种 (' + _currentSym + ')') : '当前品种';
    if (_open && _view === 'symbol') fetchNews();
  }

  function onTimezoneChanged() {
    if (_open) { renderNewsList(); renderRight(); }
  }

  /* ════════════════════════════ SSE / polling ════════════════════════════ */

  function connectSSE() {
    if (typeof EventSource === 'undefined') return;
    if (_esSrc) { _esSrc.close(); _esSrc = null; }
    if (document.visibilityState === 'hidden') return;

    _esSrc = new EventSource('/api/news/stream');

    _esSrc.onmessage = function (e) {
      try {
        var msg = JSON.parse(e.data);
        if (msg.type === 'heartbeat' || msg.type === 'connected') return;

        var source = msg.sourceKey || 'eqn';
        if (msg.id == null || !_enabledSources.includes(source)) return;
        if (['eqn', 'jin10'].includes(_view) && _view !== source) return;
        if (_category !== 'all' && msg.category !== _category) return;
        if (_view === 'hot' && !msg.isHot) return;
        if (_region && msg.region && msg.region !== _region) return;
        if (_view === 'symbol' && !(msg.relatedSymbols || []).some(rel => rel.localSymbol === _currentSym)) return;
        if (_newsData.items.some(item => String(item.id) === String(msg.id))) return;
        _newsData.items.unshift(rememberNewsItem(msg));
        if (_newsData.items.length > 100) _newsData.items.pop();
        if (_open) {
          renderNewsList();
        } else {
          _unread++;
          showUnreadDot();
        }
      } catch (err) {}
    };

    _esSrc.onerror = function () {
      if (_esSrc) { _esSrc.close(); _esSrc = null; }
      _esRetryMs = Math.min(_esRetryMs * 2, 60000);
      setTimeout(connectSSE, _esRetryMs);
    };

    _esSrc.onopen = function () { _esRetryMs = 2000; };

    // 60-second poll fallback
    clearInterval(_pollTimer);
    _pollTimer = setInterval(function () {
      if (_open) fetchNews();
    }, 60000);
  }

  function showUnreadDot() {
    if ($unreadDot) {
      $unreadDot.hidden = false;
      $unreadDot.textContent = _unread > 9 ? '9+' : String(_unread);
    }
    if ($bottomBtn) $bottomBtn.classList.add('nd-has-unread');
  }

  function clearUnread() {
    _unread = 0;
    if ($unreadDot) { $unreadDot.hidden = true; }
    if ($bottomBtn) $bottomBtn.classList.remove('nd-has-unread');
  }

  /* ════════════════════════════ data fetch ═══════════════════════════════ */

  function refreshAll() {
    fetchNews();
    fetchCalendar();
    fetchEarnings();
  }

  function fetchNews() {
    clearTimeout(_sourceTimer);
    var request = ++_newsRequest;
    // Always read the latest active symbol for the symbol view
    var sym = (_view === 'symbol')
      ? (_currentSym || getCurrentSymbol())
      : '';
    var url = '/api/news?view='     + encodeURIComponent(_view) +
              '&category='          + encodeURIComponent(_category) +
              '&symbol='            + encodeURIComponent(sym) +
              '&region='            + encodeURIComponent(_region) +
              '&source='            + encodeURIComponent(sourceParam()) +
              '&limit=60';
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (request !== _newsRequest) return;
        data.items = (data.items || []).map(rememberNewsItem);
        _newsData = data;
        renderSources();
        if (_open) renderLeft();
      })
      .catch(function (e) { console.debug('[news_drawer] news fetch error', e); });
  }

  function fetchCalendar() {
    var url = '/api/calendar?countries=' + encodeURIComponent(_calCountry) +
              '&important=' + (_calImportant ? 'true' : 'false');
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (data) {
        _calData = data;
        if (_open && _calTab === 'calendar') renderRight();
      })
      .catch(function (e) { console.debug('[news_drawer] calendar fetch error', e); });
  }

  function fetchEarnings() {
    fetch('/api/earnings?limit=40')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        _earnData = data;
        if (_open && _calTab === 'earnings') renderRight();
      })
      .catch(function (e) { console.debug('[news_drawer] earnings fetch error', e); });
  }

  /* ════════════════════════════ render left col ══════════════════════════ */

  function renderLeft() {
    renderSources();
    renderCatCounts();
    renderHotTickers();
    renderUpdatedTime();
    renderNewsList();
  }

  function renderCatCounts() {
    var counts = _newsData.counts || {};
    $catPills.forEach(function (btn) {
      var cat = btn.dataset.cat;
      var n   = counts[cat];
      btn.textContent = catLabel(cat) + (n != null ? ' ' + n : '');
    });
  }

  function catLabel(cat) {
    var map = { all: '全部', stock: '股票', earnings: '财报', economy: '经济', crypto: '加密货币' };
    return map[cat] || cat;
  }

  function renderHotTickers() {
    var tickers = _newsData.hotTickers || [];
    if (!tickers.length) { $hotBar.hidden = true; return; }
    $hotBar.hidden = false;
    $hotTickers.innerHTML = tickers.map(function (t) {
      var up    = t.changePct && t.changePct.startsWith('+');
      var down  = t.changePct && t.changePct.startsWith('-');
      var cls   = 'nd-hot-chip' + (up ? ' nd-up' : down ? ' nd-down' : '');
      return '<button class="' + cls + '" data-local="' + esc(t.localSymbol) + '">' +
        esc(t.code) + (t.changePct ? ' <span>' + esc(t.changePct) + '</span>' : '') +
      '</button>';
    }).join('');
    $hotTickers.querySelectorAll('.nd-hot-chip').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchToSymbol(btn.dataset.local);
      });
    });
  }

  function renderUpdatedTime() {
    if (!_newsData.updatedAt) return;
    var tz  = getTimezone();
    var fmt = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', timeZone: tz, hour12: false });
    $updatedTime.textContent = '更新于 ' + fmt.format(new Date(_newsData.updatedAt));
  }


  function hasChinese(s) { return /[一-鿿]/.test(s || ''); }

  function rememberNewsItem(item) {
    const key = JSON.stringify([item.id, item.title, item.summary]);
    const saved = _newsItems.get(key);
    _newsItems.delete(key);
    _newsItems.set(key, saved ? Object.assign(saved, item) : item);
    if (_newsItems.size > 600) _newsItems.delete(_newsItems.keys().next().value);
    return _newsItems.get(key);
  }

  async function translateTexts(texts, target) {
    const response = await fetch('/api/news/translate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts, target }),
    });
    const data = await response.json();
    if (!response.ok || !data.ok || !Array.isArray(data.translations)
      || data.translations.length !== texts.length || data.translations.some(text => typeof text !== 'string')) {
      throw new Error('Translation unavailable');
    }
    return data;
  }

  const englishTitle = item => item._enTitle || (item.titleEn !== item.title && item.titleEn) || '';
  async function translateItem(item, target) {
    const suffix = target === 'zh' ? 'zh' : 'en';
    const pendingKey = '_' + suffix + 'Pending';
    if (item[pendingKey]) return item[pendingKey];
    const titleKey = '_' + suffix + 'Title';
    const summaryKey = '_' + suffix + 'Summary';
    const existing = target === 'zh' ? item._zhTitle : englishTitle(item);
    if (existing && (!item.summary || item[summaryKey] !== undefined)) return;
    const texts = [item.title || '', item.summary || ''];
    item[pendingKey] = (async () => {
      const { translations, failedIndices } = await translateTexts(texts, target);
      if (!failedIndices?.includes(0)) item[titleKey] = existing || translations[0];
      if (!failedIndices?.includes(1)) item[summaryKey] = translations[1];
      if ((!existing && failedIndices?.includes(0)) || failedIndices?.includes(1)) throw new Error('Incomplete translation');
    })();
    try { await item[pendingKey]; }
    finally { delete item[pendingKey]; }
  }

  async function toggleInlineTranslation(item) {
    if (item._inlineBusy) return;
    item._inlineError = false;
    if (item._showZh) item._showZh = false;
    else {
      item._inlineBusy = true;
      renderNewsList();
      try {
        await translateItem(item, 'zh');
        item._showZh = true;
      } catch (error) {
        item._inlineError = true;
      } finally {
        item._inlineBusy = false;
      }
    }
    renderNewsList();
  }

  async function translateVisibleNews() {
    if (_batchBusy) return;
    const items = (_newsData.items || []).filter(item => !hasChinese(item.title));
    if (!items.length) return;
    if (_batchShown) {
      items.forEach(item => { item._showZh = false; });
      _batchShown = false;
      _batchError = false;
      renderNewsList();
      return;
    }

    _batchBusy = true;
    _batchError = false;
    renderNewsList();
    const pending = items.filter(item => !item._zhTitle);
    for (let i = 0; i < pending.length; i += 20) {
      const chunk = pending.slice(i, i + 20);
      try {
        const { translations, failedIndices } = await translateTexts(chunk.map(item => item.title), 'zh');
        chunk.forEach((item, index) => {
          if (failedIndices?.includes(index)) _batchError = true;
          else if (!item._zhTitle) item._zhTitle = translations[index];
        });
      } catch (error) {
        _batchError = true;
      }
    }
    items.forEach(item => {
      if (item._zhTitle) { item._showZh = true; item._inlineError = false; }
    });
    _batchShown = true;
    _batchBusy = false;
    renderNewsList();
  }

  function renderNewsList() {
    var items = _newsData.items || [];

    const english = items.filter(item => !hasChinese(item.title));
    _batchShown = english.length > 0 && english.every(item => item._showZh);
    $translateAll.disabled = _batchBusy || !english.length;
    $translateAll.textContent = _batchBusy ? '翻译中…' : _batchError && !_batchShown ? '翻译失败 · 重试'
      : _batchShown ? '显示英文' : '翻译英文';
    $translateAll.setAttribute('aria-pressed', String(_batchShown));
    if (!items.length) {
      $newsList.innerHTML = '<p class="nd-empty">暂无新闻数据</p>';
      return;
    }
    $newsList.innerHTML = items.map(function (item) {
      return renderNewsItem(item);
    }).join('');
    // wire up click handlers
    $newsList.querySelectorAll('.nd-item-row').forEach(function (row) {
      row.addEventListener('click', function (e) {

        if (e.target.closest('.nd-sym-chip')) return;
        const item = items.find(x => String(x.id) === row.dataset.id);
        if (!item) return;
        if (e.target.closest('.nd-item-trans-btn')) {
          e.stopPropagation();
          toggleInlineTranslation(item);
        } else showDetail(item);
      });
    });
    $newsList.querySelectorAll('.nd-sym-chip').forEach(function (chip) {
      chip.addEventListener('click', function (e) {
        e.stopPropagation();
        switchToSymbol(chip.dataset.local);
      });
    });
  }

  function renderNewsItem(item) {
    var badge = '';
    if (item.isHot) badge = '<span class="nd-badge nd-badge-hot">热点</span>';
    else if (item.sourceKey === 'eqn') badge = '<span class="nd-badge nd-badge-eqn">方程式</span>';

    var chips = (item.relatedSymbols || []).map(function (rel) {
      if (!rel.localSymbol) return '';
      var up   = rel.changePct && rel.changePct.startsWith('+');
      var down = rel.changePct && rel.changePct.startsWith('-');
      var cls  = 'nd-sym-chip' + (up ? ' nd-up' : down ? ' nd-down' : '');
      return '<button class="' + cls + '" data-local="' + esc(rel.localSymbol) + '">' +
        esc(rel.code) + (rel.changePct ? ' ' + esc(rel.changePct) : '') +
      '</button>';
    }).join('');

    var skKey = esc(item.sourceKey || 'tv');
    var provBadge = '<span class="nd-prov-badge nd-prov-' + skKey + '">' + esc(item.provider || '') + '</span>';

    return '<div class="nd-item-row" role="listitem" data-id="' + esc(item.id) + '" tabindex="0">' +
      '<span class="nd-item-time">' + relTime(item.publishedTs) + '</span>' +
      '<div class="nd-item-body">' +
        '<div class="nd-item-title-row">' + badge +
          '<span class="nd-item-title">' + esc(item._showZh && item._zhTitle ? item._zhTitle : item.title) + '</span>' +
        '</div>' +
        '<div class="nd-item-meta">' +

          provBadge +
          (!hasChinese(item.title) ? '<button type="button" class="nd-item-trans-btn" aria-pressed="' + Boolean(item._showZh) + '"' +
            (item._inlineBusy ? ' disabled' : '') + '>' + (item._inlineBusy ? '翻译中…' : item._showZh ? '原文' : item._inlineError ? '重试翻译' : '译') + '</button>' : '') +
          (chips ? '<div class="nd-item-chips">' + chips + '</div>' : '') +
        '</div>' +
      '</div>' +
    '</div>';
  }

  /* ════════════════════════════ render right col ═════════════════════════ */

  function renderRight() {
    if (_calTab === 'calendar') renderCalendar();
    else renderEarnings();
    renderCountdown();
    startCountdownTimer();
  }

  function renderCountdown() {
    var nd = _calData.nextEvent;
    var nh = _calData.nextHighImpactEvent;
    var nextEl = $drawer.querySelector('.nd-cd-next');
    var highEl = $drawer.querySelector('.nd-cd-high');
    if (nextEl) nextEl.textContent = nd ? (countdown(nd.dateTs) + ' ' + nd.title) : '-';
    if (highEl) highEl.textContent = nh ? (countdown(nh.dateTs) + ' ' + nh.title) : '-';
  }

  function startCountdownTimer() {
    clearInterval(_cdTimer);
    _cdTimer = setInterval(renderCountdown, 60000);
  }

  function renderCalendar() {
    var events = _calData.events || [];
    if (_calImportant) events = events.filter(function (e) { return e.importance === 1; });
    if (!events.length) {
      $rightBody.innerHTML = '<p class="nd-empty">暂无日历数据</p>';
      return;
    }
    var tz   = getTimezone();
    var timeFmt = new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit', minute: '2-digit', timeZone: tz, hour12: false
    });
    var dateFmt = new Intl.DateTimeFormat('zh-CN', {
      month: 'long', day: 'numeric', weekday: 'short', timeZone: tz
    });

    var groups = {};
    var groupOrder = [];
    events.forEach(function (ev) {
      if (!ev.dateTs) return;
      var d = new Date(ev.dateTs);
      var dayKey = new Intl.DateTimeFormat('zh-CN', {
        year: 'numeric', month: '2-digit', day: '2-digit', timeZone: tz
      }).format(d);
      if (!groups[dayKey]) { groups[dayKey] = []; groupOrder.push(dayKey); }
      groups[dayKey].push(ev);
    });

    var now      = Date.now();
    var todayKey = new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit', timeZone: tz
    }).format(new Date(now));
    var tomKey   = new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit', timeZone: tz
    }).format(new Date(now + 86400000));

    var html = groupOrder.map(function (key) {
      var grpItems = groups[key];
      var sample   = new Date(grpItems[0].dateTs);
      var label    = key === todayKey ? '今天 · ' + dateFmt.format(sample)
                   : key === tomKey   ? '明天 · ' + dateFmt.format(sample)
                   : dateFmt.format(sample);
      var rows = grpItems.map(function (ev) {
        var timeStr = ev.dateTs ? timeFmt.format(new Date(ev.dateTs)) : '--:--';
        var actual  = ev.actual  != null ? '<b>' + ev.actual  + '</b>' : '-';
        var fore    = ev.forecast != null ? ev.forecast : '-';
        var prev    = ev.previous != null ? ev.previous : '-';
        return '<div class="nd-cal-row" role="listitem">' +
          '<span class="nd-cal-time">'    + esc(timeStr)         + '</span>' +
          '<span class="nd-cal-country">' + countryFlag(ev.country) + '</span>' +
          '<span class="nd-cal-imp">'     + importanceSvg(ev.importance) + '</span>' +
          '<span class="nd-cal-title">'   + esc(ev.title)        + '</span>' +
          '<span class="nd-cal-val nd-cal-actual">' + actual     + '</span>' +
          '<span class="nd-cal-val">'     + esc(String(fore))    + '</span>' +
          '<span class="nd-cal-val">'     + esc(String(prev))    + '</span>' +
        '</div>';
      }).join('');
      return '<div class="nd-cal-group">' +
        '<div class="nd-cal-group-head">' + esc(label) + '</div>' +
        rows +
      '</div>';
    }).join('');
    $rightBody.innerHTML = html;
  }

  function renderEarnings() {
    var items = _earnData.earnings || [];
    if (!items.length) {
      $rightBody.innerHTML = '<p class="nd-empty">暂无财报数据</p>';
      return;
    }
    var tz      = getTimezone();
    var dateFmt = new Intl.DateTimeFormat('zh-CN', {
      month: 'short', day: 'numeric', timeZone: tz
    });
    var groups = {};
    var order  = [];
    items.forEach(function (it) {
      var key = it.releaseTs ? dateFmt.format(new Date(it.releaseTs)) : '未定';
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(it);
    });
    var html = order.map(function (key) {
      var rows = groups[key].map(function (it) {
        var up   = it.changePct && it.changePct.startsWith('+');
        var down = it.changePct && it.changePct.startsWith('-');
        var cls  = up ? ' nd-up' : down ? ' nd-down' : '';
        var sym  = it.localSymbol || it.symbol;
        return '<div class="nd-earn-row" role="listitem">' +
          '<button class="nd-earn-sym' + cls + '" data-local="' + esc(sym) + '">' + esc(it.symbol.split(':').pop()) + '</button>' +
          '<span class="nd-earn-name">' + esc(it.name) + '</span>' +
          '<span class="nd-earn-eps">预 ' + (it.epsForecast != null ? esc(String(it.epsForecast)) : '-') + '</span>' +
          (it.changePct ? '<span class="nd-earn-chg' + cls + '">' + esc(it.changePct) + '</span>' : '') +
        '</div>';
      }).join('');
      return '<div class="nd-cal-group">' +
        '<div class="nd-cal-group-head">' + esc(key) + '</div>' +
        rows +
      '</div>';
    }).join('');
    $rightBody.innerHTML = html;
    $rightBody.querySelectorAll('.nd-earn-sym').forEach(function (btn) {
      btn.addEventListener('click', function () { switchToSymbol(btn.dataset.local); });
    });
  }

  /* ════════════════════════════ news detail popup ════════════════════════ */

  function showDetail(item) {
    var existingBackdrop = document.querySelector('.nd-detail-backdrop');
    if (existingBackdrop) existingBackdrop.remove();

    var bd = document.createElement('div');
    bd.className = 'nd-detail-backdrop';

    const originalZh = hasChinese(item.title);
    let langZh = originalZh || Boolean(item._zhTitle);
    let translating = false, translationError = false;

    async function switchLanguage(target) {
      if (translating) return;
      translationError = false;
      if ((target === 'zh') !== originalZh) {
        translating = true;
        render();
        try { await translateItem(item, target); }
        catch (error) { translationError = true; }
        finally { translating = false; }
      }
      if (!translationError) langZh = target === 'zh';
      if (bd.isConnected) render();
    }

    function render() {

      const title = langZh === originalZh ? item.title
        : langZh ? item._zhTitle || item.title : englishTitle(item) || item.title;
      const summary = langZh === originalZh ? item.summary
        : langZh ? item._zhSummary ?? item.summary : item._enSummary ?? item.summary;
      const disabled = translating ? ' disabled' : '';
      bd.innerHTML =
        '<div class="nd-detail-panel" role="dialog" aria-modal="true">' +
          '<div class="nd-detail-head">' +
            '<span class="nd-detail-time">' + relTime(item.publishedTs) + '</span>' +
            '<div class="nd-lang-toggle">' +
              '<button class="nd-lang-btn' + (langZh ? ' on' : '') + '" data-l="zh"' + disabled + '>中</button>' +
              '<button class="nd-lang-btn' + (!langZh ? ' on' : '') + '" data-l="en"' + disabled + '>EN</button>' +
            '</div>' +
            '<button class="nd-detail-close" aria-label="关闭">×</button>' +
          '</div>' +
          '<p class="nd-detail-title">' + esc(title) + '</p>' +
          
          (summary ? '<p class="nd-detail-summary">' + esc(summary) + '</p>' : '') +
          '<p class="nd-translation-status" role="status"' + (!translating && !translationError ? ' hidden' : '') + '>' +
            (translating ? '翻译中…' : translationError ? '翻译失败，请再次点击语言按钮重试。' : '') + '</p>' +
          buildDetailChips(item) +
          '<div class="nd-detail-foot">' +
            '<span class="nd-prov-badge nd-prov-' + esc(item.sourceKey || 'tv') + '">' + esc(item.provider || '') + '</span>' +
            (item.url ? '<a href="' + esc(item.url) + '" target="_blank" rel="noopener" class="nd-detail-link">查看原文</a>' : '') +
          '</div>' +
        '</div>';
      // re-wire
      bd.querySelector('.nd-detail-close').addEventListener('click', function () { bd.remove(); });
      bd.querySelectorAll('.nd-lang-btn').forEach(function (b) {
        b.addEventListener('click', function () { switchLanguage(b.dataset.l); });
      });
      bd.querySelectorAll('.nd-sym-chip').forEach(function (chip) {
        chip.addEventListener('click', function () { switchToSymbol(chip.dataset.local); });
      });
    }

    render();
    bd.addEventListener('click', function (e) { if (e.target === bd) bd.remove(); });
    document.body.appendChild(bd);
  }

  function buildDetailChips(item) {
    var rels = item.relatedSymbols || [];
    if (!rels.length) return '';
    var chips = rels.map(function (rel) {
      if (!rel.localSymbol) return '';
      var up   = rel.changePct && rel.changePct.startsWith('+');
      var down = rel.changePct && rel.changePct.startsWith('-');
      var cls  = 'nd-sym-chip' + (up ? ' nd-up' : down ? ' nd-down' : '');
      return '<button class="' + cls + '" data-local="' + esc(rel.localSymbol) + '">' +
        esc(rel.code) + (rel.changePct ? ' ' + esc(rel.changePct) : '') + '</button>';
    }).join('');
    return '<div class="nd-detail-chips">' + chips + '</div>';
  }

  /* ════════════════════════════ utility ══════════════════════════════════ */

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function relTime(tsMs) {
    if (!tsMs) return '';
    var diff = Date.now() - tsMs;
    var mins = Math.floor(diff / 60000);
    if (mins < 1)  return '刚刚';
    if (mins < 60) return mins + '分钟前';
    var hrs = Math.floor(mins / 60);
    if (hrs < 24)  return hrs + '小时前';
    return Math.floor(hrs / 24) + '天前';
  }

  function countdown(tsMs) {
    if (!tsMs) return '-';
    var diff = tsMs - Date.now();
    if (diff <= 0) return '已公布';
    var mins = Math.floor(diff / 60000);
    var hrs  = Math.floor(mins / 60);
    var days = Math.floor(hrs / 24);
    var rh   = hrs % 24;
    var rm   = mins % 60;
    if (days > 0) return days + '天' + rh + '小时后';
    if (hrs  > 0) return hrs + '小时' + rm + '分钟后';
    return mins + '分钟后';
  }

  function importanceSvg(level) {
    var c0 = '#EAE6D7', c1 = '#EAE6D7', c2 = '#EAE6D7';
    if (level >= -1) c0 = '#d4a844';
    if (level >= 0)  c1 = '#d4a844';
    if (level >= 1)  c2 = '#ba263c';
    return '<svg class="nd-imp-svg" width="13" height="11" viewBox="0 0 13 11" aria-hidden="true">' +
      '<rect x="0" y="7" width="3" height="4" rx="1" fill="' + c0 + '"/>' +
      '<rect x="5" y="4" width="3" height="7" rx="1" fill="' + c1 + '"/>' +
      '<rect x="10" y="0" width="3" height="11" rx="1" fill="' + c2 + '"/>' +
    '</svg>';
  }

  var _countryNames = {
    US: '美', CN: '中', EU: '欧', JP: '日', GB: '英',
    DE: '德', FR: '法', CA: '加', AU: '澳', NZ: '纽',
    CH: '瑞士', IN: '印', BR: '巴西', KR: '韩',
  };

  function countryFlag(code) {
    return _countryNames[code] || code || '';
  }

  /* ════════════════════════════ DOMContentLoaded ══════════════════════════ */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
