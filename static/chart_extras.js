/* ChartSite C4 — Countdown · Snapshot · Context Menu · Jump Date · Object Tree · Shortcuts */
(() => {
  'use strict';

  const CS = window.ChartSite;
  if (!CS) return;

  const $ = id => document.getElementById(id);

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(m) {
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m];
    });
  }

  function inputFocused() {
    var el = document.activeElement;
    if (!el || el === document.body) return false;
    if (['INPUT','SELECT','TEXTAREA'].indexOf(el.tagName) >= 0) return true;
    if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') return true;
    return false;
  }
  function dialogOpen() {
    var els = document.querySelectorAll('dialog:not([hidden]),[role="dialog"]:not([hidden])');
    for (var i = 0; i < els.length; i++) { if (els[i].getClientRects().length > 0) return true; }
    return false;
  }
  function blockShortcut() { return inputFocused() || dialogOpen(); }

  function svgIcon(body, size) {
    size = size || 14;
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + '</svg>';
  }

  // Dispatch synthetic Alt+Key to let price_axis_menu.js handle it
  function dispatchAlt(key) {
    document.body.dispatchEvent(new KeyboardEvent('keydown', {
      key: key, altKey: true, bubbles: true, cancelable: true, composed: true
    }));
  }

  // ══════════════════════════════════════════════════════════════════
  // 1. CANDLE COUNTDOWN BADGE
  // ══════════════════════════════════════════════════════════════════

  var INTERVAL_MS = {
    m: 60000, h: 3600000, d: 86400000,
    w: 604800000, M: 2592000000, y: 31536000000
  };

  function ivToMs(iv) {
    if (!iv) return 0;
    var m = /^(\d+)([mhdwMy])$/.exec(String(iv).trim());
    if (!m) return 0;
    return Number(m[1]) * (INTERVAL_MS[m[2]] || 0);
  }

  function fmtCountdown(ms) {
    if (ms <= 0) return null;
    var hh, mm, ss, d, h;
    if (ms < 3600000) {
      mm = String(Math.floor(ms / 60000)).padStart(2, '0');
      ss = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
      return mm + ':' + ss;
    }
    if (ms < 86400000) {
      hh = String(Math.floor(ms / 3600000)).padStart(2, '0');
      mm = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
      ss = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
      return hh + ':' + mm + ':' + ss;
    }
    d = Math.floor(ms / 86400000);
    h = Math.floor((ms % 86400000) / 3600000);
    return d + '\u5929' + h + '\u65f6';
  }

  var badge = document.createElement('div');
  badge.id = 'candleCountdownBadge';
  var badgeTimer = null;

  function updateCountdownBadge() {
    var chart = CS.getChart();
    var st = CS.getState();
    var cfg = CS.getChartSettings();
    if (cfg.showCountdown === false || !chart || !st.bars || !st.bars.length || !st.interval) {
      badge.style.display = 'none'; return;
    }
    var replayBtn = $('replayTrigger');
    if ((replayBtn && replayBtn.classList.contains('on')) || st.customBars !== null) {
      badge.style.display = 'none'; return;
    }
    var ivMs = ivToMs(st.interval);
    if (!ivMs) { badge.style.display = 'none'; return; }
    var lastBar = st.bars[st.bars.length - 1];
    if (!lastBar) { badge.style.display = 'none'; return; }
    var now = Date.now();
    var closeTime = lastBar.timestamp + ivMs;
    var remaining = closeTime - now;
    if (remaining < -2 * ivMs) { badge.style.display = 'none'; return; }
    var text = remaining > 0 ? fmtCountdown(remaining) : '00:00';
    if (!text) { badge.style.display = 'none'; return; }
    var isUp = lastBar.close >= lastBar.open;
    var color = isUp ? (cfg.upColor || '#66bb6a') : (cfg.downColor || '#f7525f');
    badge.textContent = text;
    badge.style.background = color;
    positionBadge(chart, lastBar.close);
  }

  function positionBadge(chart, price) {
    var stage = $('chartStage');
    if (!stage) { badge.style.display = 'none'; return; }
    var pt = {};
    try { pt = chart.convertToPixel({ value: price }, { paneId: 'candle_pane', absolute: true }) || {}; } catch(e) {}
    if (typeof pt.y !== 'number' || !isFinite(pt.y)) { badge.style.display = 'none'; return; }
    var chartEl = $('chart');
    if (!chartEl) { badge.style.display = 'none'; return; }
    var chartRect = chartEl.getBoundingClientRect();
    var stageRect = stage.getBoundingClientRect();
    var yAxisDom;
    try { yAxisDom = chart.getDom('candle_pane', 'yAxis'); } catch(e) {}
    if (!yAxisDom) { badge.style.display = 'none'; return; }
    var yAxisRect = yAxisDom.getBoundingClientRect();
    var isRight = (CS.getChartSettings().position || 'right') === 'right';
    var yInStage = (chartRect.top - stageRect.top) + pt.y;
    var badgeTop = yInStage + 22;
    var mainDom;
    try { mainDom = chart.getDom('candle_pane', 'main'); } catch(e) {}
    if (mainDom) {
      var mr = mainDom.getBoundingClientRect();
      var minY = mr.top - stageRect.top + 4;
      var maxY = mr.bottom - stageRect.top - 24;
      badgeTop = Math.min(Math.max(badgeTop, minY), maxY);
    }
    badge.style.top = badgeTop + 'px';
    badge.style.display = '';
    if (isRight) {
      badge.style.left = '';
      badge.style.right = Math.max(0, stageRect.right - yAxisRect.right) + 'px';
      badge.style.width = yAxisRect.width + 'px';
    } else {
      badge.style.right = '';
      badge.style.left = Math.max(0, yAxisRect.left - stageRect.left) + 'px';
      badge.style.width = yAxisRect.width + 'px';
    }
  }

  function startCountdown() {
    if (badgeTimer) clearInterval(badgeTimer);
    updateCountdownBadge();
    badgeTimer = setInterval(updateCountdownBadge, 1000);
  }

  // ══════════════════════════════════════════════════════════════════
  // 2. SNAPSHOT / SCREENSHOT
  // ══════════════════════════════════════════════════════════════════

  var snapMenu = null;

  function hideSnapMenu() {
    if (snapMenu) { snapMenu.remove(); snapMenu = null; }
  }

  function captureChartBlob() {
    return new Promise(function(resolve, reject) {
      var chartEl = $('chart');
      if (!chartEl) { reject(new Error('No chart element')); return; }
      var dpr = Math.max(1, Math.round(window.devicePixelRatio || 1));
      var rect = chartEl.getBoundingClientRect();
      var W = Math.round(rect.width), H = Math.round(rect.height);
      if (!W || !H) { reject(new Error('Zero size')); return; }
      var oc = document.createElement('canvas');
      oc.width = W * dpr; oc.height = H * dpr;
      var ctx = oc.getContext('2d');
      ctx.scale(dpr, dpr);
      var cfg = CS.getChartSettings();
      ctx.fillStyle = cfg.bgCanvas || '#FFFDEA';
      ctx.fillRect(0, 0, W, H);
      var canvases = Array.prototype.slice.call(chartEl.querySelectorAll('canvas'));
      canvases.forEach(function(c) {
        var cr = c.getBoundingClientRect();
        try { ctx.drawImage(c, cr.left - rect.left, cr.top - rect.top, cr.width, cr.height); } catch(e) {}
      });
      // Watermark
      var chart = CS.getChart();
      var mainTop = 0, mainH = H;
      if (chart) {
        try {
          var mainDom = chart.getDom('candle_pane', 'main');
          if (mainDom) { var mr = mainDom.getBoundingClientRect(); mainTop = mr.top - rect.top; mainH = mr.height; }
        } catch(e) {}
      }
      var wmText = cfg.watermarkText || '@Trader-D.Aren';
      var wmAlpha = Math.min(0.80, Math.max(0.05, (Number(cfg.watermarkAlpha) || 26) / 100));
      var wmSize = Number(cfg.watermarkSize) || 28;
      ctx.save();
      ctx.globalAlpha = wmAlpha;
      ctx.font = 'bold ' + wmSize + 'px Arial,"Microsoft YaHei",sans-serif';
      ctx.fillStyle = cfg.watermarkColor || '#364152';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(wmText, W / 2, mainTop + mainH / 2);
      ctx.restore();
      // Bottom stamp
      if (cfg.bottomStamp !== false) {
        var st = CS.getState();
        var symEl = $('stampSymbol');
        var timeEl = $('stampTime');
        var symLabel = (symEl && symEl.textContent.trim()) ||
          (((CS.shortCode && CS.shortCode(CS.getCurrentSymbol && CS.getCurrentSymbol())) || st.symbol || 'SYMBOL') + ' | ' + (st.interval || ''));
        var tz = (CS.getResolvedTimezone && CS.getResolvedTimezone()) || 'Asia/Shanghai';
        var dtStr = (timeEl && timeEl.textContent.trim()) || '';
        if (!dtStr) {
          var now = new Date();
          try {
            dtStr = new Intl.DateTimeFormat('zh-CN', {
              year:'numeric', month:'2-digit', day:'2-digit',
              weekday:'long', hour:'2-digit', minute:'2-digit',
              hour12:false, timeZone:tz
            }).format(now);
          } catch(e) { dtStr = now.toLocaleString('zh-CN'); }
        }
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = 'rgba(45, 55, 72, 0.72)';
        ctx.font = 'bold 13px Arial,"Microsoft YaHei",sans-serif';
        ctx.fillText(symLabel, W / 2, H - 48);
        ctx.font = '12px Arial,"Microsoft YaHei",sans-serif';
        ctx.fillStyle = 'rgba(65, 75, 92, 0.62)';
        ctx.fillText(dtStr, W / 2, H - 32);
        ctx.restore();
      }
      oc.toBlob(function(blob) {
        if (blob) resolve(blob); else reject(new Error('toBlob failed'));
      }, 'image/png');
    });
  }

  function downloadBlob(blob) {
    var st = CS.getState();
    var sym = (((CS.getCurrentSymbol && CS.getCurrentSymbol()) || {}).symbol || st.symbol || 'CHART')
      .replace(/[^A-Za-z0-9]/g, '');
    var iv = (st.interval || '').replace(/[^A-Za-z0-9]/g, '');
    var d = new Date();
    var dateStr = d.getFullYear() + '' +
      String(d.getMonth() + 1).padStart(2, '0') +
      String(d.getDate()).padStart(2, '0');
    var filename = sym + '_' + iv + '_' + dateStr + '.png';
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function() { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1000);
  }

  function copySnapshot() {
    hideSnapMenu();
    captureChartBlob().then(function(blob) {
      if (!navigator.clipboard || !navigator.clipboard.write) { downloadBlob(blob); return; }
      return navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    }).then(function() {
      CS.setStatus && CS.setStatus('\u5df2\u590d\u5236\u56fe\u8868\u622a\u56fe\u5230\u526a\u8d34\u677f');
    }).catch(function() {
      captureChartBlob().then(downloadBlob).catch(function() {
        CS.setStatus && CS.setStatus('\u622a\u56fe\u5931\u8d25', true);
      });
    });
  }

  function downloadSnapshot() {
    hideSnapMenu();
    captureChartBlob().then(downloadBlob).catch(function() {
      CS.setStatus && CS.setStatus('\u622a\u56fe\u4e0b\u8f7d\u5931\u8d25', true);
    });
  }

  function showSnapMenu(trigger) {
    hideSnapMenu();
    var rect = trigger.getBoundingClientRect();
    snapMenu = document.createElement('div');
    snapMenu.className = 'ce-snap-menu';
    function mkItem(iconBody, label, action) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ce-snap-item';
      btn.innerHTML = svgIcon(iconBody, 15) + '<span>' + esc(label) + '</span>';
      btn.onclick = action;
      return btn;
    }
    snapMenu.appendChild(mkItem(
      '<rect x="2" y="4" width="12" height="10" rx="1.5"/><circle cx="8" cy="9" r="2.5"/><path d="M5.5 4V2.5h5V4"/>',
      '\u590d\u5236\u56fe\u8868\u56fe\u50cf', copySnapshot
    ));
    snapMenu.appendChild(mkItem(
      '<path d="M8 2v9M5 8l3 3 3-3"/><path d="M2.5 12.5h11v1.5h-11z"/>',
      '\u4e0b\u8f7d\u56fe\u8868\u56fe\u7247 (.png)', downloadSnapshot
    ));
    snapMenu.style.left = Math.min(rect.left, innerWidth - 220) + 'px';
    snapMenu.style.top = (rect.bottom + 4) + 'px';
    document.body.appendChild(snapMenu);
    setTimeout(function() {
      function close(e) {
        if (!snapMenu || (snapMenu.contains(e.target) || e.target === trigger)) return;
        hideSnapMenu();
        document.removeEventListener('pointerdown', close, true);
      }
      document.addEventListener('pointerdown', close, true);
    }, 0);
  }

  // ══════════════════════════════════════════════════════════════════
  // 3. CANVAS RIGHT-CLICK CONTEXT MENU
  // ══════════════════════════════════════════════════════════════════

  var ctxMenu = null;
  var _ctxPrice = null;

  function hideCtxMenu() {
    if (ctxMenu) { ctxMenu.remove(); ctxMenu = null; }
  }

  function isOnYAxis(ev, chart) {
    if (!chart) return false;
    try {
      var yAxisDom = chart.getDom('candle_pane', 'yAxis');
      if (!yAxisDom) return false;
      var r = yAxisDom.getBoundingClientRect();
      return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
    } catch(e) { return false; }
  }

  function showCtxMenu(x, y, price) {
    hideCtxMenu();
    _ctxPrice = price;
    var cfg = CS.getChartSettings();

    ctxMenu = document.createElement('div');
    ctxMenu.id = 'ce-ctx-menu';
    ctxMenu.setAttribute('role', 'menu');

    function sep() {
      var d = document.createElement('div');
      d.className = 'ce-cm-sep';
      d.setAttribute('role', 'separator');
      return d;
    }

    function row(label, kbd, action, checked) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ce-cm-item' + (checked ? ' check' : '');
      btn.setAttribute('role', 'menuitem');
      var checkSvg = svgIcon('<path d="M3 8l4 4 7-7"/>', 12);
      var kbdHtml = kbd ? '<span class="ce-cm-kbd">' + esc(kbd) + '</span>' : '';
      btn.innerHTML = '<span class="ce-cm-check">' + checkSvg + '</span><span class="ce-cm-label">' + esc(label) + '</span>' + kbdHtml;
      btn.onclick = function() { hideCtxMenu(); action(); };
      return btn;
    }

    ctxMenu.appendChild(row('\u91cd\u7f6e\u56fe\u8868\u89c6\u56fe', 'Alt+0', function() { dispatchAlt('0'); }));
    ctxMenu.appendChild(row('\u8df3\u8f6c\u5230\u65e5\u671f\u2026', 'Alt+G', showJumpModal));
    ctxMenu.appendChild(row('\u6d4b\u91cf\u6da8\u8dcc\u5e45\u4e0e\u65f6\u95f4', 'Shift+\u70b9\u51fb', function() {
      var chart = CS.getChart();
      if (!chart) return;
      var evts = CS.getOverlayEvents ? CS.getOverlayEvents(chart) : {};
      try { chart.createOverlay(Object.assign({ name: 'tvRuler', groupId: 'transient' }, evts)); } catch(e) {}
    }));
    ctxMenu.appendChild(sep());
    ctxMenu.appendChild(row('\u5bf9\u6570\u5750\u6807', 'Alt+L', function() { dispatchAlt('l'); }, cfg.mode === 'log'));
    ctxMenu.appendChild(row('\u767e\u5206\u6bd4\u5750\u6807', 'Alt+P', function() { dispatchAlt('p'); }, cfg.mode === 'percentage'));
    ctxMenu.appendChild(row('\u53cd\u8f6c\u4ef7\u683c\u5750\u6807', 'Alt+I', function() { dispatchAlt('i'); }, !!cfg.reverse));
    ctxMenu.appendChild(sep());
    ctxMenu.appendChild(row('\u5728\u6b64\u4ef7\u4f4d\u521b\u5efa\u8b66\u62a5', '', function() {
      if (typeof _ctxPrice === 'number' && isFinite(_ctxPrice) && CS.openAlertWithPrice) {
        CS.openAlertWithPrice(_ctxPrice);
      }
    }));
    ctxMenu.appendChild(row('\u6dfb\u52a0\u6307\u6807', '', function() {
      var t = $('indicatorsTrigger'); if (t) t.click();
    }));
    ctxMenu.appendChild(row('\u5bf9\u8c61\u6811\u7ba1\u7406', 'Alt+O', toggleObjectTree));
    ctxMenu.appendChild(row('\u5220\u9664\u6240\u6709\u753b\u7ebf', '', function() { CS.clearAllDrawings && CS.clearAllDrawings(); }));
    ctxMenu.appendChild(sep());
    ctxMenu.appendChild(row('\u56fe\u8868\u8bbe\u7f6e\u2026', '', function() { CS.openChartSettings && CS.openChartSettings(); }));
    ctxMenu.appendChild(row('\u952e\u76d8\u5feb\u6377\u952e', '?', showShortcutsModal));
    ctxMenu.appendChild(sep());
    ctxMenu.appendChild(row('\u5728\u6b64 K \u7ebf\u8bb0\u590d\u76d8\u7b14\u8bb0', '', function() {
      var st = CS.getState ? CS.getState() : {};
      CS.openQuantHub && CS.openQuantHub('journal', { prefillPrice: _ctxPrice, symbol: st.symbol, interval: st.interval });
    }));
    ctxMenu.appendChild(row('\u8fd0\u884c\u5f53\u524d\u54c1\u79cd\u7b56\u7565\u56de\u6d4b', '', function() {
      var st = CS.getState ? CS.getState() : {};
      CS.openQuantHub && CS.openQuantHub('backtest', { symbol: st.symbol, interval: st.interval });
    }));
    ctxMenu.appendChild(row('\u5207\u6362\u591a\u56fe\u5206\u5c4f / \u4e13\u6ce8\u770b\u76d8', 'Alt+Z', function() {
      CS.toggleZenMode && CS.toggleZenMode();
    }));
    ctxMenu.appendChild(row('\u6253\u5f00\u5168\u5c40\u547d\u4ee4\u9762\u677f', 'Ctrl+K', function() {
      CS.openCommandPalette && CS.openCommandPalette();
    }));

    // Position: keep within viewport
    var mW = 260, mEst = ctxMenu.children.length * 32 + 16;
    var left = (x + mW > innerWidth - 8) ? Math.max(8, x - mW) : x;
    var top = (y + mEst > innerHeight - 8) ? Math.max(8, y - mEst) : y;
    ctxMenu.style.left = left + 'px';
    ctxMenu.style.top = top + 'px';
    document.body.appendChild(ctxMenu);

    setTimeout(function() {
      function closePtr(e) {
        if (!ctxMenu || ctxMenu.contains(e.target)) return;
        hideCtxMenu();
        document.removeEventListener('pointerdown', closePtr, true);
        document.removeEventListener('keydown', closeKey, true);
      }
      function closeKey(e) {
        if (e.key === 'Escape') {
          hideCtxMenu();
          document.removeEventListener('pointerdown', closePtr, true);
          document.removeEventListener('keydown', closeKey, true);
        }
      }
      document.addEventListener('pointerdown', closePtr, true);
      document.addEventListener('keydown', closeKey, true);
    }, 0);
  }

  // ══════════════════════════════════════════════════════════════════
  // 4. JUMP TO DATE MODAL
  // ══════════════════════════════════════════════════════════════════

  var jumpBackdrop = null;

  function hideJumpModal() {
    if (jumpBackdrop) { jumpBackdrop.remove(); jumpBackdrop = null; }
  }

  // Format a Date in the given timezone as "YYYY-MM-DDTHH:mm" for datetime-local input
  function fmtLocalDT(d, timezone) {
    try {
      var parts = new Intl.DateTimeFormat('en-CA', {
        year:'numeric', month:'2-digit', day:'2-digit',
        hour:'2-digit', minute:'2-digit', hour12:false, timeZone:timezone
      }).formatToParts(d);
      var v = {};
      parts.forEach(function(p) { v[p.type] = p.value; });
      return v.year + '-' + v.month + '-' + v.day + 'T' + v.hour.replace('24','00') + ':' + v.minute;
    } catch(e) {
      return d.toISOString().slice(0, 16);
    }
  }

  // Parse "YYYY-MM-DDTHH:mm" as a UTC timestamp, treating the string as being in `timezone`
  function parseInTZ(str, timezone) {
    var parts = str.split('T');
    var dateParts = (parts[0] || '').split('-').map(Number);
    var timeParts = (parts[1] || '00:00').split(':').map(Number);
    var Y = dateParts[0] || 2024, Mo = dateParts[1] || 1, D = dateParts[2] || 1;
    var H = timeParts[0] || 0, Mn = timeParts[1] || 0;
    // Approximate UTC candidate
    var approx = Date.UTC(Y, Mo - 1, D, H, Mn, 0);
    // Find tz offset by formatting approx in timezone
    try {
      var fp = new Intl.DateTimeFormat('en', {
        hour:'2-digit', minute:'2-digit', hour12:false, timeZone:timezone
      }).formatToParts(new Date(approx));
      var fv = {};
      fp.forEach(function(p) { fv[p.type] = p.value; });
      var tzH = parseInt(fv.hour.replace('24','0'), 10);
      var tzMn = parseInt(fv.minute, 10);
      var offsetMs = (H - tzH) * 3600000 + (Mn - tzMn) * 60000;
      return approx + offsetMs;
    } catch(e) {
      return new Date(str).getTime();
    }
  }

  function showJumpModal() {
    hideJumpModal();
    var tz = (CS.getResolvedTimezone && CS.getResolvedTimezone()) || 'Asia/Shanghai';
    var st = CS.getState();
    var lastTs = (st.bars && st.bars.length) ? st.bars[st.bars.length - 1].timestamp : Date.now();
    var defaultVal = fmtLocalDT(new Date(lastTs), tz);

    jumpBackdrop = document.createElement('div');
    jumpBackdrop.id = 'ce-jump-backdrop';
    jumpBackdrop.setAttribute('role', 'dialog');
    jumpBackdrop.setAttribute('aria-modal', 'true');
    jumpBackdrop.setAttribute('aria-label', '\u8df3\u8f6c\u5230\u65e5\u671f');

    var modal = document.createElement('div');
    modal.id = 'ce-jump-modal';
    modal.innerHTML =
      '<p class="ce-jump-title">\u8df3\u8f6c\u5230\u6307\u5b9a\u65e5\u671f</p>' +
      '<div class="ce-jump-field">' +
        '<label class="ce-jump-label" for="ceJumpInput">\u65e5\u671f\u4e0e\u65f6\u95f4\uff08' + esc(tz) + '\uff09</label>' +
        '<input id="ceJumpInput" class="ce-jump-input" type="datetime-local" value="' + esc(defaultVal) + '" step="60">' +
      '</div>' +
      '<div class="ce-jump-foot">' +
        '<button type="button" class="ce-jump-btn" id="ceJumpCancel">\u53d6\u6d88</button>' +
        '<button type="button" class="ce-jump-btn primary" id="ceJumpGo">\u524d\u5f80</button>' +
      '</div>';

    jumpBackdrop.appendChild(modal);
    document.body.appendChild(jumpBackdrop);

    var input = document.getElementById('ceJumpInput');
    var goBtn = document.getElementById('ceJumpGo');
    var cancelBtn = document.getElementById('ceJumpCancel');

    function doJump() {
      var val = input ? input.value : '';
      if (!val) return;
      hideJumpModal();
      executeJump(val, tz);
    }

    goBtn.onclick = doJump;
    cancelBtn.onclick = hideJumpModal;
    jumpBackdrop.onclick = function(e) { if (e.target === jumpBackdrop) hideJumpModal(); };
    jumpBackdrop.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') { e.preventDefault(); hideJumpModal(); }
      if (e.key === 'Enter') { e.preventDefault(); doJump(); }
    });
    setTimeout(function() { if (input) input.focus(); }, 50);
  }

  function executeJump(datetimeStr, timezone) {
    var chart = CS.getChart();
    var st = CS.getState();
    if (!chart || !st.bars || !st.bars.length) return;
    var ts = parseInTZ(datetimeStr, timezone);
    if (!isFinite(ts)) return;
    var bars = st.bars;
    // Binary search nearest bar
    var lo = 0, hi = bars.length - 1;
    while (lo < hi) {
      var mid = (lo + hi + 1) >> 1;
      if (bars[mid].timestamp <= ts) lo = mid; else hi = mid - 1;
    }
    var idx = lo;
    // Scroll to that index
    try {
      chart.scrollToDataIndex(idx);
    } catch(e) {
      try {
        var barsFromRight = bars.length - 1 - idx;
        var barSpace = (chart.getBarSpace && chart.getBarSpace().bar) || 8;
        chart.setOffsetRightDistance && chart.setOffsetRightDistance(barsFromRight * barSpace);
      } catch(e2) {}
    }
    // Flash vertical guide line at target timestamp
    setTimeout(function() {
      var flashId = null;
      try {
        flashId = chart.createOverlay({
          name: 'verticalStraightLine',
          groupId: 'transient',
          points: [{ timestamp: bars[idx].timestamp }],
          styles: { line: { color: '#2962ff', style: 'solid', size: 2 } },
          lock: true
        });
      } catch(e) {}
      if (flashId) {
        setTimeout(function() {
          try { chart.removeOverlay(flashId); } catch(e) {}
        }, 2500);
      }
    }, 120);
  }

  // ══════════════════════════════════════════════════════════════════
  // 5. OBJECT TREE DRAWER
  // ══════════════════════════════════════════════════════════════════

  var otDrawer = null;
  var otOpen = false;
  var indHiddenSet = {};  // paneId+':'+name -> true when hidden via eye toggle

  function buildObjectTreeDrawer() {
    if ($('objectTreeDrawer')) { otDrawer = $('objectTreeDrawer'); return; }
    var drawer = document.createElement('div');
    drawer.id = 'objectTreeDrawer';
    drawer.setAttribute('aria-label', '\u5bf9\u8c61\u6811\u56fe\u5c42\u7ba1\u7406');
    drawer.setAttribute('role', 'complementary');
    drawer.innerHTML =
      '<div class="ot-header">' +
        '<span class="ot-title">\u5bf9\u8c61\u6811</span>' +
        '<button type="button" class="ot-close" id="otCloseBtn" aria-label="\u5173\u95ed\u5bf9\u8c61\u6811">' +
          svgIcon('<path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/>', 14) +
        '</button>' +
      '</div>' +
      '<div class="ot-body" id="otBody"></div>' +
      '<div class="ot-footer">' +
        '<button type="button" class="ot-foot-btn" id="otHideAll">\u9690\u85cf\u5168\u90e8\u753b\u56fe</button>' +
        '<div class="ot-sep"></div>' +
        '<button type="button" class="ot-foot-btn danger" id="otClearAll">\u6e05\u7a7a\u5168\u90e8\u753b\u56fe</button>' +
      '</div>';
    document.body.appendChild(drawer);
    otDrawer = drawer;

    var closeBtn = $('otCloseBtn');
    if (closeBtn) closeBtn.onclick = closeObjectTree;
    var hideAllBtn = $('otHideAll');
    if (hideAllBtn) hideAllBtn.onclick = function() {
      CS.setAllOverlaysVisible && CS.setAllOverlaysVisible(false);
      setTimeout(renderObjectTree, 80);
    };
    var clearBtn = $('otClearAll');
    if (clearBtn) clearBtn.onclick = function() {
      CS.clearAllDrawings && CS.clearAllDrawings();
      setTimeout(renderObjectTree, 80);
    };
  }

  function openObjectTree() {
    if (otOpen) return;
    buildObjectTreeDrawer();
    otDrawer.classList.add('ot-open');
    otOpen = true;
    renderObjectTree();
    CS.emitEvent && CS.emitEvent('objectTreeState', { open: true });
  }

  function closeObjectTree() {
    if (!otOpen) return;
    if (otDrawer) otDrawer.classList.remove('ot-open');
    otOpen = false;
    CS.emitEvent && CS.emitEvent('objectTreeState', { open: false });
  }

  function toggleObjectTree() {
    if (otOpen) closeObjectTree(); else openObjectTree();
  }

  function getActiveIndicators() {
    var chart = CS.getChart();
    if (!chart) return [];
    try {
      var store = chart.getChartStore && chart.getChartStore();
      var indStore = store && store.getIndicatorStore && store.getIndicatorStore();
      if (!indStore) return [];
      var all = indStore.getInstanceByPaneId && indStore.getInstanceByPaneId();
      if (!all || typeof all.forEach !== 'function') return [];
      var result = [];
      all.forEach(function(nameMap, paneId) {
        if (!nameMap || typeof nameMap.forEach !== 'function') return;
        nameMap.forEach(function(ind, name) {
          if (ind) result.push({ paneId: paneId, name: name, ind: ind });
        });
      });
      return result;
    } catch(e) { return []; }
  }

  function renderObjectTree() {
    var body = $('otBody');
    if (!body) return;
    body.innerHTML = '';
    var chart = CS.getChart();
    var st = CS.getState();
    var D = window.ChartSiteDrawings;

    // ── Indicators section ──
    var indSection = document.createElement('div');
    var indHead = document.createElement('div');
    indHead.className = 'ot-section-head';
    indHead.textContent = '\u6280\u672f\u6307\u6807';
    indSection.appendChild(indHead);

    var inds = getActiveIndicators();
    if (inds.length === 0) {
      var indEmpty = document.createElement('div');
      indEmpty.className = 'ot-empty';
      indEmpty.textContent = '\u6682\u65e0\u6fc0\u6d3b\u7684\u6307\u6807';
      indSection.appendChild(indEmpty);
    } else {
      inds.forEach(function(item) {
        var paneId = item.paneId, name = item.name, ind = item.ind;
        var displayName = ind.shortName || name;
        var params = Array.isArray(ind.calcParams) && ind.calcParams.length ? ind.calcParams.join(', ') : '';
        var hidKey = paneId + ':' + name;
        var isHidden = !!indHiddenSet[hidKey] || ind.visible === false;
        var row = document.createElement('div');
        row.className = 'ot-row';
        row.title = displayName + (paneId === 'candle_pane' ? ' (\u4e3b\u56fe)' : ' (\u526f\u56fe)');
        var eyeSvg = isHidden
          ? svgIcon('<path d="M2 9s3-5 7-5 7 5 7 5-3 5-7 5-7-5-7-5z"/><path d="M3 3l10 10" stroke-width="1.8"/>', 14)
          : svgIcon('<path d="M2 9s3-5 7-5 7 5 7 5-3 5-7 5-7-5-7-5z"/><circle cx="9" cy="9" r="2"/>', 14);
        var gearSvg = svgIcon('<circle cx="8" cy="8" r="2.5"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M11 3.6l-1.4 1.4M4.9 11L3.5 12.4"/>', 14);
        var trashSvg = svgIcon('<path d="M3 4.5h10M5.5 4.5V3h5v1.5M6.5 7v5M9.5 7v5M4 4.5l.7 8h6.6l.7-8"/>', 14);
        row.innerHTML =
          '<span class="ot-row-icon" style="color:#666">' + svgIcon('<path d="M2 12 6 4l4 8M9 10h6"/>', 14) + '</span>' +
          '<span class="ot-row-label">' + esc(displayName) + '</span>' +
          (params ? '<span class="ot-row-hint">' + esc(params) + '</span>' : '') +
          '<div class="ot-row-actions">' +
            '<button type="button" class="ot-action' + (isHidden ? ' hidden' : '') + '" data-ot="eye" title="' + (isHidden ? '\u663e\u793a' : '\u9690\u85cf') + '\u6307\u6807">' + eyeSvg + '</button>' +
            '<button type="button" class="ot-action" data-ot="gear" title="\u6307\u6807\u8bbe\u7f6e">' + gearSvg + '</button>' +
            '<button type="button" class="ot-action danger" data-ot="del" title="\u79fb\u9664\u6307\u6807">' + trashSvg + '</button>' +
          '</div>';

        (function(r, pid, nm, ind2) {
          r.querySelector('[data-ot="eye"]').onclick = function(e) {
            e.stopPropagation();
            var k = pid + ':' + nm;
            var nowHid = !!indHiddenSet[k] || ind2.visible === false;
            if (nowHid) {
              delete indHiddenSet[k];
              try { chart.overrideIndicator({ name: nm, visible: true }, pid); } catch(err) {}
            } else {
              indHiddenSet[k] = true;
              try { chart.overrideIndicator({ name: nm, visible: false }, pid); } catch(err) {}
            }
            renderObjectTree();
          };
          r.querySelector('[data-ot="gear"]').onclick = function(e) {
            e.stopPropagation();
            var t = $('indicatorsTrigger'); if (t) t.click();
          };
          r.querySelector('[data-ot="del"]').onclick = function(e) {
            e.stopPropagation();
            delete indHiddenSet[pid + ':' + nm];
            try { chart.removeIndicator(pid, nm); } catch(err) {}
            setTimeout(renderObjectTree, 100);
          };
        })(row, paneId, name, ind);

        indSection.appendChild(row);
      });
    }
    body.appendChild(indSection);

    // ── Drawings section ──
    var overlays = st.overlays || [];
    var drawSection = document.createElement('div');
    var drawHead = document.createElement('div');
    drawHead.className = 'ot-section-head';
    drawHead.textContent = '\u753b\u56fe\u5bf9\u8c61';
    drawSection.appendChild(drawHead);

    if (!overlays.length) {
      var drawEmpty = document.createElement('div');
      drawEmpty.className = 'ot-empty';
      drawEmpty.textContent = '\u6682\u65e0\u753b\u56fe\u5bf9\u8c61';
      drawSection.appendChild(drawEmpty);
    } else {
      var selectedId = CS.getSelectedOverlayId && CS.getSelectedOverlayId();
      var dec = CS.getPriceDecimals ? CS.getPriceDecimals() : 2;
      overlays.forEach(function(ov) {
        var meta = D && D.TOOLS_META && D.TOOLS_META[ov.name];
        var label = (meta && meta.label) || ov.name;
        var iconHtml = (D && D.iconSvg) ? D.iconSvg(ov.name, 16) : svgIcon('<path d="M2 14 10 2"/>', 16);
        var isSelected = ov.id === selectedId;
        var isHidden = ov.visible === false;
        var isLocked = ov.lock === true;
        var hint = '';
        try {
          var pts = ov.points || [];
          if (pts.length > 0 && typeof pts[0].value === 'number' && isFinite(pts[0].value)) {
            hint = Number(pts[0].value).toFixed(dec);
            var last = pts[pts.length - 1];
            if (pts.length > 1 && last && typeof last.value === 'number' && isFinite(last.value)) {
              hint += '\u2192' + Number(last.value).toFixed(dec);
            }
          }
        } catch(e) {}
        var eyeD = isHidden
          ? svgIcon('<path d="M2 9s3-5 7-5 7 5 7 5-3 5-7 5-7-5-7-5z"/><path d="M3 3l10 10" stroke-width="1.8"/>', 14)
          : svgIcon('<path d="M2 9s3-5 7-5 7 5 7 5-3 5-7 5-7-5-7-5z"/><circle cx="9" cy="9" r="2"/>', 14);
        var lockD = isLocked
          ? svgIcon('<rect x="4" y="8" width="10" height="7" rx="1.5"/><path d="M6 8V6a3 3 0 0 1 6 0v2"/>', 14)
          : svgIcon('<rect x="4" y="8" width="10" height="7" rx="1.5"/><path d="M6 8V6c0-1.5.5-3 3-3"/>', 14);
        var gSvg = svgIcon('<circle cx="8" cy="8" r="2.5"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M11 3.6l-1.4 1.4M4.9 11L3.5 12.4"/>', 14);
        var tSvg = svgIcon('<path d="M3 4.5h10M5.5 4.5V3h5v1.5M6.5 7v5M9.5 7v5M4 4.5l.7 8h6.6l.7-8"/>', 14);
        var row = document.createElement('div');
        row.className = 'ot-row' + (isSelected ? ' ot-selected' : '');
        row.title = label;
        row.innerHTML =
          '<span class="ot-row-icon">' + iconHtml + '</span>' +
          '<span class="ot-row-label">' + esc(label) + '</span>' +
          (hint ? '<span class="ot-row-hint">' + esc(hint) + '</span>' : '') +
          '<div class="ot-row-actions">' +
            '<button type="button" class="ot-action' + (isHidden ? ' hidden' : '') + '" data-ot="eye" title="' + (isHidden ? '\u663e\u793a' : '\u9690\u85cf') + '">' + eyeD + '</button>' +
            '<button type="button" class="ot-action' + (isLocked ? ' on' : '') + '" data-ot="lock" title="' + (isLocked ? '\u89e3\u9501' : '\u9501\u5b9a') + '">' + lockD + '</button>' +
            '<button type="button" class="ot-action" data-ot="gear" title="\u8bbe\u7f6e">' + gSvg + '</button>' +
            '<button type="button" class="ot-action danger" data-ot="del" title="\u5220\u9664">' + tSvg + '</button>' +
          '</div>';

        (function(r, ovObj) {
          r.addEventListener('click', function(e) {
            if (e.target.closest('button')) return;
            try { chart && chart.overrideOverlay && chart.overrideOverlay({ id: ovObj.id, zLevel: 10 }); } catch(err) {}
          });
          r.querySelector('[data-ot="eye"]').onclick = function(e) {
            e.stopPropagation();
            CS.updateOverlay && CS.updateOverlay(ovObj.id, { visible: !isHidden });
            setTimeout(renderObjectTree, 60);
          };
          r.querySelector('[data-ot="lock"]').onclick = function(e) {
            e.stopPropagation();
            CS.updateOverlay && CS.updateOverlay(ovObj.id, { lock: !isLocked });
            setTimeout(renderObjectTree, 60);
          };
          r.querySelector('[data-ot="gear"]').onclick = function(e) {
            e.stopPropagation();
            window.ChartSiteDrawingSettings && window.ChartSiteDrawingSettings.open && window.ChartSiteDrawingSettings.open(ovObj.id);
          };
          r.querySelector('[data-ot="del"]').onclick = function(e) {
            e.stopPropagation();
            CS.removeOverlayById && CS.removeOverlayById(ovObj.id);
            setTimeout(renderObjectTree, 100);
          };
        })(row, ov);

        drawSection.appendChild(row);
      });
    }
    body.appendChild(drawSection);
  }

  // ══════════════════════════════════════════════════════════════════
  // 6. KEYBOARD SHORTCUTS MODAL
  // ══════════════════════════════════════════════════════════════════

  var scBackdrop = null, releaseShortcutsFocus;

  function hideShortcutsModal() {
    if (scBackdrop) {
      scBackdrop.remove();
      scBackdrop = null;
      releaseShortcutsFocus?.();
      releaseShortcutsFocus = null;
    }
  }

  var SHORTCUTS = [
    {
      title: '搜索与全局',
      rows: [
        ['打开品种搜索 / 公式输入', '/'],
        ['检索当前品种的研报', 'Alt+R'],
        ['打开全局命令面板', 'Ctrl+K'],
        ['打开键盘快捷键列表', '?'],
        ['关闭弹窗 / 退出工具 / 退出专注模式', 'Esc'],
      ]
    },
    {
      title: '画线工具',
      rows: [
        ['趋势线', 'Alt+T'],
        ['水平线', 'Alt+H'],
        ['水平射线', 'Alt+J'],
        ['垂直线', 'Alt+V'],
        ['十字线', 'Alt+C'],
        ['斐波那契回撤', 'Alt+F'],
        ['矩形', 'Alt+Shift+R'],
        ['完成多点折线 / 路径绘制', 'Enter / 右键'],
        ['删除选中画线', 'Delete / Backspace'],
        ['撤销 / 重做画线', 'Ctrl+Z / Ctrl+Y 或 Ctrl+Shift+Z'],
        ['从浮动收藏栏移除绘图键', '右键绘图键'],
      ]
    },
    {
      title: '图表导航与价格坐标',
      rows: [
        ['主图上下 / 左右自由拖动', '左键按住拖动'],
        ['向左 / 向右滚动 K 线', '← / →'],
        ['放大 / 缩小时间轴', '+ / - 或 滚轮'],
        ['缩放 / 微调 / 重置价格轴', 'Y轴滚轮 / Shift+滚轮 / 双击'],
        ['跳转到指定日期', 'Alt+G'],
        ['重置图表视图与价格坐标', 'Alt+0'],
        ['对数 / 百分比 / 翻转坐标', 'Alt+L / Alt+P / Alt+I'],
        ['回放单步前进（回放中）', 'Shift+→'],
      ]
    },
    {
      title: '面板与观察清单',
      rows: [
        ['切换清单 / 选股器上下品种', '↑ / ↓'],
        ['开关对象树', 'Alt+O'],
        ['开关新闻抽屉', 'Alt+N'],
        ['开关选股器抽屉', 'Alt+S'],
        ['开关量化与分析中心', 'Alt+Q'],
        ['切换专注看盘模式 (Zen)', 'Alt+Z'],
        ['重命名常见清单分类 / 分组', 'F2 / 双击'],
      ]
    },
  ];

  function showShortcutsModal() {
    hideShortcutsModal();
    scBackdrop = document.createElement('div');
    scBackdrop.id = 'ce-shortcuts-backdrop';

    var modal = document.createElement('div');
    modal.id = 'ce-shortcuts-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '键盘快捷键');

    var head = document.createElement('div');
    head.className = 'ce-sc-title';
    head.innerHTML =
      '<span>\u952e\u76d8\u5feb\u6377\u952e</span>' +
      '<button type="button" class="ce-sc-close" aria-label="\u5173\u95ed">' + svgIcon('<path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/>', 14) + '</button>';
    modal.appendChild(head);
    head.querySelector('.ce-sc-close').onclick = hideShortcutsModal;

    var grid = document.createElement('div');
    grid.className = 'ce-sc-grid';

    SHORTCUTS.forEach(function(section) {
      var sec = document.createElement('div');
      sec.className = 'ce-sc-section';
      var titleDiv = document.createElement('div');
      titleDiv.className = 'ce-sc-section-title';
      titleDiv.textContent = section.title;
      sec.appendChild(titleDiv);
      section.rows.forEach(function(pair) {
        var desc = pair[0], kbd = pair[1];
        var rowEl = document.createElement('div');
        rowEl.className = 'ce-sc-row';
        var kbdParts = kbd.split(/( \/ | 或 )/).map(function(part) {
          if (part === ' / ' || part === ' 或 ') return '<span>' + esc(part.trim()) + '</span>';
          var keys = part === '+' ? [part] : part.split('+');
          return '<span class="ce-sc-chord">' + keys.map(function(key) {
            return '<kbd>' + esc(key) + '</kbd>';
          }).join('<span>+</span>') + '</span>';
        }).join('');
        rowEl.innerHTML =
          '<span class="ce-sc-desc">' + esc(desc) + '</span>' +
          '<span class="ce-sc-key">' + kbdParts + '</span>';
        sec.appendChild(rowEl);
      });
      grid.appendChild(sec);
    });

    modal.appendChild(grid);
    scBackdrop.appendChild(modal);
    document.body.appendChild(scBackdrop);

    scBackdrop.onclick = function(e) { if (e.target === scBackdrop) hideShortcutsModal(); };
    releaseShortcutsFocus = CS.focusModal(scBackdrop, hideShortcutsModal);
  }

  // ══════════════════════════════════════════════════════════════════
  // 7. GLOBAL KEYBOARD SHORTCUTS
  // ══════════════════════════════════════════════════════════════════

  document.addEventListener('keydown', function(e) {
    var target = e.target;
    var inInput = target && (
      ['INPUT','SELECT','TEXTAREA'].indexOf(target.tagName) >= 0 ||
      target.isContentEditable ||
      (typeof target.getAttribute === 'function' && target.getAttribute('contenteditable') === 'true') ||
      (typeof target.closest === 'function' && target.closest('.tv-modal,[role="dialog"],dialog'))
    );

    // Alt+G: jump to date
    if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'g') {
      if (inInput) return;
      e.preventDefault();
      showJumpModal();
      return;
    }
    // Alt+O: toggle object tree
    if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'o') {
      if (inInput) return;
      e.preventDefault();
      toggleObjectTree();
      return;
    }
    // ? (Shift+/): shortcuts modal — no altKey needed
    if (!e.altKey && !e.ctrlKey && !e.metaKey && e.key === '?') {
      if (blockShortcut()) return;
      e.preventDefault();
      showShortcutsModal();
      return;
    }
    // /: open symbol search
    if (!e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.key === '/') {
      if (blockShortcut()) return;
      e.preventDefault();
      e.stopPropagation();
      if (typeof CS.openSymbolSearch === 'function') CS.openSymbolSearch({ mode: 'choose' });
      else $('symbolTrigger')?.click();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || blockShortcut() ||
        !target?.closest?.('#chart') || target.closest('button,a')) return;
    var chart = CS.getChart();
    if (!chart) return;
    if (!e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      chart.scrollByDistance((e.key === 'ArrowLeft' ? -3 : 3) * chart.getBarSpace());
    } else if (e.key === '+' || e.key === '-') {
      e.preventDefault();
      e.stopPropagation();
      chart.zoomAtCoordinate(e.key === '+' ? 1.05 : 0.95);
    }
  }, true);

  // ══════════════════════════════════════════════════════════════════
  // 8. EVENT WIRING & INITIALIZATION
  // ══════════════════════════════════════════════════════════════════

  function init() {
    // Inject countdown badge into chartStage
    var stage = $('chartStage');
    if (stage && !$('candleCountdownBadge')) {
      stage.appendChild(badge);
    }

    // Build object tree drawer (pre-build so it's ready)
    buildObjectTreeDrawer();

    var scTrigger = $('shortcutsTrigger');
    if (scTrigger) scTrigger.onclick = showShortcutsModal;

    // Snapshot trigger
    var snapTrigger = $('snapshotTrigger');
    if (snapTrigger) {
      snapTrigger.onclick = function(e) {
        e.stopPropagation();
        showSnapMenu(snapTrigger);
      };
    }

    // Context menu on chartStage
    var chartStage = $('chartStage');
    if (chartStage) {
      chartStage.addEventListener('contextmenu', function(e) {
        var chart = CS.getChart();
        if (isOnYAxis(e, chart)) return;  // let price_axis_menu handle Y axis
        if (dialogOpen()) return;
        e.preventDefault();
        e.stopPropagation();
        // Get price at right-click position
        var price = null;
        if (chart) {
          try {
            var chartEl = $('chart');
            if (chartEl) {
              var cr = chartEl.getBoundingClientRect();
              var pt = chart.convertFromPixel(
                { x: e.clientX - cr.left, y: e.clientY - cr.top },
                { paneId: 'candle_pane', absolute: true }
              );
              if (pt && typeof pt.value === 'number' && isFinite(pt.value)) price = pt.value;
            }
          } catch(err) {}
        }
        showCtxMenu(e.clientX, e.clientY, price);
      });
    }

    // ChartSite events
    CS.onEvent && CS.onEvent('barsLoaded', function() {
      startCountdown();
      if (otOpen) renderObjectTree();
    });
    CS.onEvent && CS.onEvent('customBarsApplied', updateCountdownBadge);
    CS.onEvent && CS.onEvent('overlayDrawEnd', function() { if (otOpen) setTimeout(renderObjectTree, 60); });
    CS.onEvent && CS.onEvent('overlayChanged', function() { if (otOpen) setTimeout(renderObjectTree, 60); });
    CS.onEvent && CS.onEvent('overlayRemoved', function() { if (otOpen) setTimeout(renderObjectTree, 60); });
    CS.onEvent && CS.onEvent('overlaySelected', function() { if (otOpen) renderObjectTree(); });
    CS.onEvent && CS.onEvent('toggleObjectTree', function(d) {
      if (d && d.open !== undefined) { if (d.open) openObjectTree(); else closeObjectTree(); }
      else { toggleObjectTree(); }
    });

    // Start countdown now (may already have bars loaded)
    startCountdown();

    // Reposition badge on resize
    window.addEventListener('resize', function() {
      if (badge.style.display !== 'none') {
        var chart = CS.getChart();
        var st = CS.getState();
        if (chart && st.bars && st.bars.length) updateCountdownBadge();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  // ══════════════════════════════════════════════════════════════════
  // 9. CAPTURE CHART DATA URL (for journal snapshots)
  // ══════════════════════════════════════════════════════════════════

  function captureChartDataUrl(mimeType) {
    return captureChartBlob().then(function(blob) {
      return new Promise(function(resolve, reject) {
        var reader = new FileReader();
        reader.onload = function() { resolve(reader.result); };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    });
  }

  // Expose on ChartSite
  if (CS.captureChartDataUrl === undefined) {
    CS.captureChartDataUrl = captureChartDataUrl;
  }

  // Public API
  window.ChartSiteExtras = {
    showJumpModal: showJumpModal,
    hideJumpModal: hideJumpModal,
    openObjectTree: openObjectTree,
    closeObjectTree: closeObjectTree,
    toggleObjectTree: toggleObjectTree,
    showShortcutsModal: showShortcutsModal,
    hideShortcutsModal: hideShortcutsModal,
    copySnapshot: copySnapshot,
    downloadSnapshot: downloadSnapshot,
    captureChartBlob: captureChartBlob,
    captureChartDataUrl: captureChartDataUrl,
    renderObjectTree: renderObjectTree
  };

})();
