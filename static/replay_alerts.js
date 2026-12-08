/* Bar Replay (回放) & Alerts Manager (警报 + 图表参考线 + 通知) */
(() => {
  'use strict';

  const CS = window.ChartSite;
  if (!CS) return;

  const CONDITIONS = [
    { key: 'price_above', label: '价格上穿 (>=)', isPrice: true },
    { key: 'price_below', label: '价格下穿 (<=)', isPrice: true },
    { key: 'dif_cci_long_confirm', label: 'DIF CCI 多头完全共振', isPrice: false },
    { key: 'dif_cci_short_confirm', label: 'DIF CCI 空头完全共振', isPrice: false },
    { key: 'dif_cci_long_prepare', label: 'DIF CCI 多头预备', isPrice: false },
    { key: 'dif_cci_short_prepare', label: 'DIF CCI 空头预备', isPrice: false },
  ];
  const COND_LABEL = Object.fromEntries(CONDITIONS.map((c) => [c.key, c.label]));
  const REPLAY_INTERVALS = ['15m', '30m', '1h', '2h', '4h', '1d', '1w', '1M'];

  const SVGS = {
    scissors: '<circle cx="4.5" cy="4.5" r="2"/><circle cx="4.5" cy="11.5" r="2"/><path d="M6.2 5.6 14 12M6.2 10.4 14 4"/>',
    play: '<path d="m5 3 9 5-9 5Z" fill="currentColor" stroke="none"/>',
    pause: '<rect x="4" y="3" width="3" height="10" fill="currentColor" stroke="none"/><rect x="9.5" y="3" width="3" height="10" fill="currentColor" stroke="none"/>',
    step: '<path d="m4 3 7 5-7 5Z" fill="currentColor" stroke="none"/><path d="M12.5 3v10" stroke-width="1.8"/>',
    close: '<path d="m4 4 8 8M12 4l-8 8"/>',
    trash: '<path d="M2.5 4h11M6 4V2.5h4V4M4.5 4l.7 9.5h5.6l.7-9.5"/>',
    search: '<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/>',
  };

  function iconSvg(name, size = 14) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVGS[name] || ''}</svg>`;
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  function fmtTs(ts, intraday) {
    if (!Number.isFinite(Number(ts))) return '-';
    try {
      return new Intl.DateTimeFormat('zh-CN', intraday
        ? { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: CS.getResolvedTimezone?.() || 'Asia/Shanghai' }
        : { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: CS.getResolvedTimezone?.() || 'Asia/Shanghai' }).format(Number(ts));
    } catch (_) {
      return String(ts);
    }
  }

  function fmtPrice(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '-';
    const dec = Math.max(0, Math.min(8, CS.getPriceDecimals?.() ?? 2));
    return n.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }

  function chime() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1174, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.26);
      setTimeout(() => ctx.close().catch(() => {}), 400);
    } catch (_) { /* audio optional */ }
  }

  /* ======================= BAR REPLAY (回放) ======================= */

  const replay = {
    mode: 'idle', // 'idle' | 'selecting' | 'active'
    playing: false,
    speed: 1,
    index: 0,
    timer: null,
    symbol: null,
    interval: null,
    cutLayer: null,
    barEl: null,
  };

  function getTriggerBtn() {
    return document.getElementById('replayTrigger');
  }

  function stopReplayTimer() {
    if (replay.timer) {
      clearInterval(replay.timer);
      replay.timer = null;
    }
    replay.playing = false;
  }

  function removeCutLayer() {
    if (replay.cutLayer) {
      replay.cutLayer.remove();
      replay.cutLayer = null;
    }
  }

  function updateReplayBar() {
    if (!replay.barEl) return;
    if (replay.mode !== 'active') {
      replay.barEl.hidden = true;
      return;
    }
    replay.barEl.hidden = false;
    const st = CS.getState();
    const bars = st.bars || [];
    const cur = bars[replay.index];
    const isIntra = /[mh]$/.test(st.interval || '');
    const playBtn = replay.barEl.querySelector('[data-rp="play"]');
    const stepBtn = replay.barEl.querySelector('[data-rp="step"]');
    const infoEl = replay.barEl.querySelector('[data-rp="info"]');
    if (playBtn) {
      playBtn.innerHTML = `${iconSvg(replay.playing ? 'pause' : 'play', 14)}<span>${replay.playing ? '暂停' : '播放'}</span>`;
      playBtn.classList.toggle('on', replay.playing);
      playBtn.disabled = replay.index >= bars.length - 1;
    }
    if (stepBtn) {
      stepBtn.disabled = replay.index >= bars.length - 1;
    }
    if (infoEl) {
      infoEl.textContent = `${cur ? fmtTs(cur.timestamp, isIntra) : '-'} · ${replay.index + 1} / ${bars.length}`;
    }
  }

  function exitReplay(skipRestoreBars = false) {
    stopReplayTimer();
    removeCutLayer();
    const wasActive = replay.mode === 'active';
    replay.mode = 'idle';
    replay.symbol = null;
    replay.interval = null;
    getTriggerBtn()?.classList.remove('on');
    updateReplayBar();
    if (!skipRestoreBars && wasActive) {
      CS.applyCustomBars(null);
      const chart = CS.getChart();
      setTimeout(() => chart?.scrollToRealTime?.(), 30);
    }
  }

  function stepReplayForward() {
    if (replay.mode !== 'active') return false;
    const st = CS.getState();
    const bars = st.bars || [];
    if (replay.index >= bars.length - 1) {
      stopReplayTimer();
      updateReplayBar();
      CS.setStatus('回放已到达最新 K 线');
      return false;
    }
    replay.index += 1;
    CS.appendCustomBar(bars[replay.index]);
    updateReplayBar();
    if (replay.index >= bars.length - 1) {
      stopReplayTimer();
      updateReplayBar();
      CS.setStatus('回放已到达最新 K 线');
    }
    return true;
  }

  function startReplayPlay() {
    if (replay.mode !== 'active') return;
    stopReplayTimer();
    const st = CS.getState();
    if (replay.index >= (st.bars?.length || 0) - 1) return;
    replay.playing = true;
    const periodMs = Math.max(80, Math.round(1000 / Math.max(0.5, replay.speed)));
    replay.timer = setInterval(() => {
      if (!stepReplayForward()) stopReplayTimer();
    }, periodMs);
    updateReplayBar();
  }

  function startCutSelection() {
    const st = CS.getState();
    const chart = CS.getChart();
    const stage = document.getElementById('chartStage');
    const pane = chart?.getDom('candle_pane', 'main');
    if (!st.ready || !chart || !stage || !pane || (st.bars?.length || 0) < 3) {
      CS.setStatus('当前 K 线数量不足，无法回放', true);
      return;
    }
    stopReplayTimer();
    removeCutLayer();
    replay.mode = 'selecting';
    getTriggerBtn()?.classList.add('on');

    const stageRect = stage.getBoundingClientRect();
    const paneRect = pane.getBoundingClientRect();
    const layer = document.createElement('div');
    layer.className = 'tv-replay-cut-layer';
    layer.style.left = `${paneRect.left - stageRect.left}px`;
    layer.style.top = `${paneRect.top - stageRect.top}px`;
    layer.style.width = `${paneRect.width}px`;
    layer.style.height = `${paneRect.height}px`;

    const guide = document.createElement('div');
    guide.className = 'tv-replay-cut-line';
    const pill = document.createElement('div');
    pill.className = 'tv-replay-cut-hint';
    pill.textContent = '点击任意 K 线从此处开始回放 · 按 Esc 取消';
    layer.append(guide, pill);

    layer.addEventListener('pointermove', (ev) => {
      const r = layer.getBoundingClientRect();
      const x = Math.max(0, Math.min(r.width, ev.clientX - r.left));
      guide.style.left = `${x}px`;
    });

    layer.addEventListener('click', (ev) => {
      const r = layer.getBoundingClientRect();
      const x = Math.max(0, Math.min(r.width, ev.clientX - r.left));
      const conv = chart.convertFromPixel({ x }, { paneId: 'candle_pane' }) || {};
      const bars = st.bars || [];
      let rawIdx = Number.isFinite(conv.dataIndex) ? Math.round(conv.dataIndex) : Math.floor(bars.length * 0.7);
      const minCut = Math.min(10, bars.length - 2);
      const cutIdx = Math.max(minCut, Math.min(bars.length - 2, rawIdx));
      removeCutLayer();
      replay.mode = 'active';
      replay.index = cutIdx;
      replay.symbol = st.symbol;
      replay.interval = st.interval;
      CS.applyCustomBars(bars.slice(0, cutIdx + 1));
      updateReplayBar();
      setTimeout(() => CS.getChart()?.scrollToRealTime?.(), 40);
    });

    replay.cutLayer = layer;
    stage.append(layer);
  }

  function buildReplayBar() {
    const stage = document.getElementById('chartStage');
    if (!stage || replay.barEl) return;
    const bar = document.createElement('div');
    bar.id = 'replayBar';
    bar.className = 'tv-replay-bar';
    bar.hidden = true;
    bar.innerHTML =
      `<button type="button" class="tv-rp-btn" data-rp="cut">${iconSvg('scissors', 14)}<span>选择位置</span></button>`
      + '<span class="tv-rp-div"></span>'
      + `<button type="button" class="tv-rp-btn primary" data-rp="play">${iconSvg('play', 14)}<span>播放</span></button>`
      + `<button type="button" class="tv-rp-btn" data-rp="step" title="前进 1 根 (Shift+右方向键)">${iconSvg('step', 14)}<span>单步</span></button>`
      + '<select class="tv-rp-speed" data-rp="speed" aria-label="回放倍速">'
      + '<option value="0.5">0.5x</option><option value="1" selected>1x</option><option value="2">2x</option><option value="5">5x</option><option value="10">10x</option>'
      + '</select>'
      + '<span class="tv-rp-info" data-rp="info">-</span>'
      + '<span class="tv-rp-div"></span>'
      + `<button type="button" class="tv-rp-btn danger" data-rp="exit">${iconSvg('close', 13)}<span>退出回放</span></button>`;

    bar.querySelector('[data-rp="cut"]').onclick = startCutSelection;
    bar.querySelector('[data-rp="play"]').onclick = () => {
      if (replay.playing) {
        stopReplayTimer();
        updateReplayBar();
      } else {
        startReplayPlay();
      }
    };
    bar.querySelector('[data-rp="step"]').onclick = () => {
      stopReplayTimer();
      stepReplayForward();
    };
    bar.querySelector('[data-rp="speed"]').onchange = (ev) => {
      replay.speed = Number(ev.target.value) || 1;
      if (replay.playing) startReplayPlay();
    };
    bar.querySelector('[data-rp="exit"]').onclick = () => exitReplay(false);

    replay.barEl = bar;
    stage.append(bar);
  }

  CS.registerTopAction('replay', () => {
    if (replay.mode === 'idle') startCutSelection();
    else exitReplay(false);
  });

  /* ======================= ALERTS (警报) ======================= */

  const alertState = {
    alerts: [],
    logs: [],
    unread: 0,
    knownLogIds: new Set(),
    logsInitialized: false,
    lineIds: [],
    tab: 'list', // 'list' | 'logs'
    formSymbol: '',
    formTarget: null,
    formCondition: null,
    restoreFocus: null,
    modal: null,
    toastStack: null,
  };

  function clearAlertLines(chart) {
    const c = chart || CS.getChart();
    if (!c) {
      alertState.lineIds = [];
      return;
    }
    for (const id of alertState.lineIds) {
      try { c.removeOverlay(id); } catch (_) { /* ignore */ }
    }
    alertState.lineIds = [];
  }

  function syncChartAlertLines() {
    const chart = CS.getChart();
    const st = CS.getState();
    clearAlertLines(chart);
    if (!chart || !st.ready || !st.symbol) return;
    const bars = CS.getDisplayBars();
    const lastTs = bars.at(-1)?.timestamp;
    if (!lastTs) return;

    const matching = alertState.alerts.filter(
      (a) => a.enabled && a.symbol === st.symbol
        && (a.condition_type === 'price_above' || a.condition_type === 'price_below')
        && Number.isFinite(Number(a.target_value))
    );

    for (const a of matching) {
      const sign = a.condition_type === 'price_above' ? '≥' : '≤';
      const label = `警报 ${sign} ${fmtPrice(a.target_value)}`;
      try {
        const id = chart.createOverlay({
          groupId: 'alert_lines',
          name: 'simpleTag',
          lock: true,
          points: [{ timestamp: lastTs, value: Number(a.target_value) }],
          extendData: label,
          styles: {
            line: { style: 'dashed', size: 1.2, color: '#e67e22', dashedValue: [5, 4] },
            rectText: {
              color: '#ffffff',
              backgroundColor: '#e67e22',
              borderColor: '#e67e22',
              borderSize: 1,
              borderRadius: 3,
              size: 11,
            },
          },
          onRightClick: () => true,
        });
        if (id) alertState.lineIds.push(id);
      } catch (_) { /* ignore */ }
    }
  }

  function updateUnreadBadge() {
    const trig = document.getElementById('alertTrigger');
    if (!trig) return;
    let badge = document.getElementById('alertUnreadBadge');
    if (!badge) {
      badge = document.createElement('span');
      badge.id = 'alertUnreadBadge';
      badge.className = 'tv-alert-badge';
      trig.append(badge);
    }
    badge.textContent = alertState.unread > 99 ? '99+' : String(alertState.unread);
    badge.hidden = alertState.unread <= 0;
  }

  function showToast(title, body) {
    if (!alertState.toastStack) {
      const stack = document.createElement('div');
      stack.id = 'tvToastStack';
      stack.className = 'tv-toast-stack';
      document.body.append(stack);
      alertState.toastStack = stack;
    }
    const toast = document.createElement('div');
    toast.className = 'tv-toast';
    toast.innerHTML =
      `<div class="tv-toast-head"><strong>${esc(title)}</strong><button type="button" aria-label="关闭">${iconSvg('close', 12)}</button></div>`
      + `<div class="tv-toast-body">${esc(body)}</div>`;
    toast.querySelector('button').onclick = () => toast.remove();
    alertState.toastStack.append(toast);
    setTimeout(() => toast.remove(), 8000);
  }

  async function refreshAlerts() {
    try {
      const data = await CS.api('/api/alerts');
      alertState.alerts = Array.isArray(data?.alerts) ? data.alerts : [];
      syncChartAlertLines();
      if (alertState.modal && !alertState.modal.hidden && alertState.tab === 'list') {
        renderAlertItemsOnly(alertState.modal.querySelector('[data-alt-list]'));
      }
    } catch (_) { /* non-fatal */ }
  }

  async function pollAlertLogs() {
    try {
      const data = await CS.api('/api/alerts/logs?limit=100');
      const logs = Array.isArray(data?.logs) ? data.logs : [];
      const unread = Number(data?.unread) || 0;
      const newOnes = [];
      for (const lg of logs) {
        if (!alertState.knownLogIds.has(lg.id)) {
          alertState.knownLogIds.add(lg.id);
          if (alertState.logsInitialized && !lg.read) newOnes.push(lg);
        }
      }
      alertState.logsInitialized = true;
      alertState.logs = logs;
      alertState.unread = unread;
      updateUnreadBadge();

      if (newOnes.length) {
        chime();
        newOnes.slice(0, 3).forEach((lg) => showToast('警报触发', lg.message));
        await refreshAlerts();
      }
      if (alertState.modal && !alertState.modal.hidden && alertState.tab === 'logs') {
        renderAlertLogs();
      }
    } catch (_) { /* ignore transient poll failure */ }
  }

  function buildAlertModal() {
    if (alertState.modal) return alertState.modal;
    const wrap = document.createElement('div');
    wrap.id = 'alertModalBackdrop';
    wrap.className = 'modal-backdrop';
    wrap.hidden = true;
    wrap.innerHTML =
      '<div class="tv-modal tv-alert-modal" role="dialog" aria-modal="true" aria-labelledby="alertModalTitle">'
      + '<div class="tv-modal-head"><h2 id="alertModalTitle" class="tv-modal-title">警报管理</h2>'
      + `<button type="button" class="tv-modal-close" data-alt-close aria-label="关闭">${iconSvg('close', 15)}</button></div>`
      + '<div class="tv-modal-tabs" role="tablist">'
      + '<button type="button" class="tv-tab on" role="tab" data-alt-tab="list">创建与管理</button>'
      + '<button type="button" class="tv-tab" role="tab" data-alt-tab="logs">触发日志</button>'
      + '</div>'
      + '<div class="tv-modal-body tv-alert-body" data-alt-body></div>'
      + '<div class="tv-modal-err" data-alt-err hidden></div>'
      + '</div>';
    document.body.append(wrap);

    wrap.querySelector('[data-alt-close]').onclick = closeAlertModal;
    wrap.onclick = (ev) => { if (ev.target === wrap) closeAlertModal(); };
    wrap.querySelectorAll('[data-alt-tab]').forEach((btn) => {
      btn.onclick = () => {
        alertState.tab = btn.dataset.altTab;
        renderAlertModal();
      };
    });

    alertState.modal = wrap;
    return wrap;
  }

  function closeAlertModal() {
    if (!alertState.modal || alertState.modal.hidden) return;
    alertState.modal.hidden = true;
    alertState.restoreFocus?.();
    alertState.restoreFocus = null;
  }

  function renderAlertList() {
    const body = alertState.modal?.querySelector('[data-alt-body]');
    if (!body) return;
    const st = CS.getState();
    const curItem = st.symbols.find((s) => s.symbol === (alertState.formSymbol || st.symbol));
    const lastPrice = st.latestQuotes?.[curItem?.symbol]?.price ?? st.bars.at(-1)?.close ?? '';
    const formSymCode = curItem ? CS.shortCode(curItem) : (alertState.formSymbol || st.symbol || '');

    const ivSet = [...new Set([...REPLAY_INTERVALS, st.interval].filter(Boolean))];
    const ivOptions = ivSet
      .filter((iv) => !curItem || CS.supportsInterval(curItem, iv))
      .map((iv) => `<option value="${esc(iv)}"${iv === st.interval ? ' selected' : ''}>${esc(iv)}</option>`)
      .join('');

    const condOptions = CONDITIONS.map((c) => `<option value="${esc(c.key)}">${esc(c.label)}</option>`).join('');

    body.innerHTML =
      '<form class="tv-alert-form" data-alt-form>'
      + '<div class="tv-alert-grid">'
      + `<label><span>标的</span><div class="tv-alt-sym-row"><input type="text" readonly value="${esc(formSymCode)} (${esc(curItem?.symbol || '')})"><button type="button" class="tv-btn sm" data-alt-pick>${iconSvg('search', 13)}</button></div></label>`
      + `<label><span>周期</span><select name="interval">${ivOptions}</select></label>`
      + `<label><span>触发条件</span><select name="condition">${condOptions}</select></label>`
      + `<label data-alt-price-wrap><span>目标价格</span><input type="number" step="any" name="target" value="${esc(alertState.formTarget ?? (lastPrice !== '' && Number.isFinite(Number(lastPrice)) ? String(lastPrice) : ''))}" placeholder="输入目标价"></label>`
      + '<label class="full"><span>备注（可选）</span><input type="text" name="note" maxlength="200" placeholder="例如：黄金周线突破 / DIF共振"></label>'
      + '<label class="full"><span>Webhook 推送 URL（可选）</span><input type="url" name="webhook" maxlength="500" placeholder="https://example.com/webhook"></label>'
      + '</div>'
      + '<div class="tv-alert-submit-row"><button type="submit" class="tv-btn primary sm">创建警报</button></div>'
      + '</form>'
      + '<div class="tv-alert-sep"></div>'
      + '<div class="tv-alert-list-wrap" data-alt-list></div>';

    const form = body.querySelector('[data-alt-form]');
    const condSel = form.querySelector('[name="condition"]');
    const priceWrap = form.querySelector('[data-alt-price-wrap]');
    const errEl = alertState.modal.querySelector('[data-alt-err]');
    errEl.hidden = true;

    const syncCondUi = () => {
      const cfg = CONDITIONS.find((c) => c.key === condSel.value);
      priceWrap.hidden = !cfg?.isPrice;
    };
    if (alertState.formCondition) condSel.value = alertState.formCondition;
    condSel.onchange = () => {
      alertState.formCondition = condSel.value;
      syncCondUi();
    };
    form.elements.target.oninput = () => { alertState.formTarget = form.elements.target.value; };
    syncCondUi();

    form.querySelector('[data-alt-pick]').onclick = () => {
      CS.openSymbolSearch({
        title: '选择警报标的',
        mode: 'watchlist',
        onSelect: (picked) => {
          alertState.formSymbol = picked.symbol;
          alertState.formTarget = null;
          renderAlertList();
        },
      });
    };

    form.onsubmit = async (ev) => {
      ev.preventDefault();
      errEl.hidden = true;
      const cond = condSel.value;
      const isPrice = CONDITIONS.find((c) => c.key === cond)?.isPrice;
      const targetRaw = form.querySelector('[name="target"]').value.trim();
      const targetVal = isPrice ? Number(targetRaw) : null;
      if (isPrice && (!targetRaw || !Number.isFinite(targetVal))) {
        errEl.textContent = '请输入有效的目标价格';
        errEl.hidden = false;
        return;
      }
      try {
        await CS.api('/api/alerts', {
          method: 'POST',
          body: JSON.stringify({
            symbol: curItem?.symbol || st.symbol,
            interval: form.querySelector('[name="interval"]').value,
            condition_type: cond,
            target_value: targetVal,
            note: form.querySelector('[name="note"]').value.trim(),
            webhook_url: form.querySelector('[name="webhook"]').value.trim(),
          }),
        });
        await refreshAlerts();
        CS.setStatus('警报已创建');
      } catch (e) {
        errEl.textContent = e.message || '创建警报失败';
        errEl.hidden = false;
      }
    };

    renderAlertItemsOnly(body.querySelector('[data-alt-list]'));
  }

  function renderAlertItemsOnly(container) {
    if (!container) return;
    if (!alertState.alerts.length) {
      container.innerHTML = '<div class="tv-alert-empty">暂无警报，可在上方创建价格或 DIF CCI 共振警报。</div>';
      return;
    }
    container.replaceChildren();
    for (const a of alertState.alerts) {
      const itemEl = document.createElement('div');
      itemEl.className = 'tv-alert-item';
      const statusCls = a.enabled ? 'active' : (a.triggered_at ? 'triggered' : 'paused');
      const statusText = a.enabled ? '运行中' : (a.triggered_at ? '已触发' : '已暂停');
      const targetStr = a.target_value != null ? ` ${a.target_value}` : '';
      itemEl.innerHTML =
        '<div class="tv-alert-item-main">'
        + `<div class="tv-alert-item-top"><strong>${esc(a.symbol)}</strong><span class="tv-alert-iv">${esc(a.interval)}</span><span class="tv-alert-badge-st ${statusCls}">${statusText}</span></div>`
        + `<div class="tv-alert-item-cond">${esc(COND_LABEL[a.condition_type] || a.condition_type)}${esc(targetStr)}</div>`
        + (a.note ? `<div class="tv-alert-item-note">${esc(a.note)}</div>` : '')
        + (a.triggered_at ? `<div class="tv-alert-item-note">触发于 ${esc(fmtTs(a.triggered_at, true))}${a.trigger_price != null ? ` · 价格 ${esc(a.trigger_price)}` : ''}</div>` : '')
        + '</div>'
        + '<div class="tv-alert-item-actions">'
        + `<button type="button" class="tv-btn sm" data-toggle>${a.enabled ? '暂停' : (a.triggered_at ? '重设' : '启用')}</button>`
        + `<button type="button" class="tv-alert-del" data-del title="删除警报" aria-label="删除">${iconSvg('trash', 14)}</button>`
        + '</div>';

      itemEl.querySelector('[data-toggle]').onclick = async () => {
        await CS.api('/api/alerts/' + encodeURIComponent(a.id), {
          method: 'PATCH',
          body: JSON.stringify({ enabled: !a.enabled }),
        });
        await refreshAlerts();
      };
      itemEl.querySelector('[data-del]').onclick = async () => {
        await CS.api('/api/alerts/' + encodeURIComponent(a.id), { method: 'DELETE' });
        await refreshAlerts();
      };
      container.append(itemEl);
    }
  }

  function renderAlertLogs() {
    const body = alertState.modal?.querySelector('[data-alt-body]');
    if (!body) return;
    alertState.modal.querySelector('[data-alt-err]').hidden = true;
    const head = '<div class="tv-alert-logs-bar"><span>最近触发记录</span><button type="button" class="tv-btn sm" data-alt-read>全部标为已读</button></div>';
    if (!alertState.logs.length) {
      body.innerHTML = head + '<div class="tv-alert-empty">尚无触发记录。</div>';
    } else {
      const items = alertState.logs.map((lg) =>
        `<div class="tv-alert-log-row${lg.read ? '' : ' unread'}">`
        + `<div class="tv-alert-log-msg">${esc(lg.message)}</div>`
        + `<div class="tv-alert-log-time">${esc(fmtTs(lg.triggered_at, true))}</div>`
        + '</div>'
      ).join('');
      body.innerHTML = head + `<div class="tv-alert-logs-list">${items}</div>`;
    }
    body.querySelector('[data-alt-read]').onclick = async () => {
      await CS.api('/api/alerts/logs/read', { method: 'POST' });
      alertState.unread = 0;
      alertState.logs = alertState.logs.map((l) => ({ ...l, read: true }));
      updateUnreadBadge();
      renderAlertLogs();
    };
  }

  function renderAlertModal() {
    const wrap = buildAlertModal();
    wrap.querySelectorAll('[data-alt-tab]').forEach((btn) => {
      const selected = btn.dataset.altTab === alertState.tab;
      btn.classList.toggle('on', selected);
      btn.setAttribute('aria-selected', String(selected));
    });
    if (alertState.tab === 'list') renderAlertList();
    else renderAlertLogs();
  }

  function openAlertModal(price, trigger) {
    const st = CS.getState();
    alertState.formSymbol = st.symbol || '';
    alertState.formTarget = Number.isFinite(price) ? String(price) : null;
    const lastPrice = st.latestQuotes?.[st.symbol]?.price ?? st.bars.at(-1)?.close;
    alertState.formCondition = Number.isFinite(price) && Number.isFinite(lastPrice) && price < lastPrice
      ? 'price_below' : 'price_above';
    alertState.tab = 'list';
    const wrap = buildAlertModal();
    if (wrap.hidden) {
      wrap.hidden = false;
      renderAlertModal();
      alertState.restoreFocus = CS.focusModal(wrap, closeAlertModal, trigger);
    } else renderAlertModal();
    if (Number.isFinite(price)) wrap.querySelector('[name="target"]')?.focus();
    return Promise.all([refreshAlerts(), pollAlertLogs()]);
  }

  CS.openAlertWithPrice = (price, trigger) => {
    if (Number.isFinite(price)) return openAlertModal(price, trigger);
  };
  CS.registerTopAction('alert', () => openAlertModal(undefined, document.getElementById('alertTrigger')));

  /* ---------------- global wiring ---------------- */

  function bind() {
    buildReplayBar();

    CS.onEvent('symbolChanged', () => {
      if (replay.mode !== 'idle') exitReplay(true);
    });
    CS.onEvent('barsLoaded', ({ symbol, interval }) => {
      if (replay.mode !== 'idle' && (replay.symbol !== symbol || replay.interval !== interval)) {
        exitReplay(true);
      }
      syncChartAlertLines();
    });
    CS.onEvent('chartInited', () => {
      syncChartAlertLines();
    });

    document.addEventListener('keydown', (ev) => {
      if (ev.target?.closest?.('input,select,textarea,[contenteditable="true"]')) return;
      if (ev.key === 'Escape') {
        if (alertState.modal && !alertState.modal.hidden) {
          closeAlertModal();
          return;
        }
        if (replay.mode === 'selecting') {
          ev.preventDefault();
          removeCutLayer();
          replay.mode = replay.index > 0 && replay.symbol ? 'active' : 'idle';
          if (replay.mode === 'idle') getTriggerBtn()?.classList.remove('on');
          updateReplayBar();
          return;
        }
      }
      if (ev.shiftKey && ev.key === 'ArrowRight' && replay.mode === 'active') {
        ev.preventDefault();
        stopReplayTimer();
        stepReplayForward();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) pollAlertLogs();
    });

    refreshAlerts();
    pollAlertLogs();
    setInterval(() => {
      if (!document.hidden) pollAlertLogs();
    }, 15000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind, { once: true });
  } else {
    bind();
  }
})();
