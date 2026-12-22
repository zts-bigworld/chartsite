(() => {
  'use strict';

  const CS = window.ChartSite;
  const stage = document.getElementById('chartStage');
  const toggle = document.getElementById('researchMarkersToggle');
  const layer = document.createElement('div');
  layer.id = 'researchMarkerLayer';
  const popover = document.createElement('section');
  popover.id = 'researchMarkerPopover';
  popover.setAttribute('aria-label', '研报标注');
  popover.hidden = true;
  stage.append(layer, popover);

  const preference = 'chartsite.researchMarkers.v1';
  let dateFormat;
  let enabled = true;
  try { enabled = localStorage.getItem(preference) !== 'false'; } catch (_) {}
  toggle.setAttribute('aria-pressed', String(enabled));
  let events = [];
  let request;
  let frame = 0;
  let selected;

  function closePopover(restoreFocus = false) {
    if (selected) {
      selected.setAttribute('aria-expanded', 'false');
      if (restoreFocus) selected.focus();
    }
    selected = null;
    popover.hidden = true;
    popover.replaceChildren();
  }

  function openPopover(marker, groups) {
    const wasOpen = selected === marker;
    closePopover(wasOpen);
    if (wasOpen) return;
    selected = marker;
    marker.setAttribute('aria-expanded', 'true');
    for (const group of groups) {
      const heading = document.createElement('h3');
      heading.textContent = group.date;
      popover.append(heading);
      for (const report of group.reports) {
        const item = document.createElement('div');
        const link = document.createElement('a');
        link.href = '/research/?doc=' + encodeURIComponent(report.id);
        link.textContent = report.title;
        const details = document.createElement('small');
        details.textContent = [report.org_name, report.rating_raw].filter(Boolean).join(' · ');
        item.append(link, details);
        popover.append(item);
      }
    }
    popover.style.left = Math.max(4, Math.min(marker.offsetLeft, stage.clientWidth - 336)) + 'px';
    popover.style.bottom = (stage.clientHeight - marker.offsetTop + 6) + 'px';
    popover.hidden = false;
    popover.querySelector('a')?.focus();
  }

  function render() {
    frame = 0;
    const chart = CS.getChart();
    const existing = new Map([...layer.children].map(button => [button.dataset.dates, button]));
    if (events.length && chart && !layer.hidden) {
      const pane = chart.getDom('candle_pane', 'main');
      const bars = chart.getDataList();
      const {from, to} = chart.getVisibleRange();
      if (pane && bars.length) {
        const byDate = new Map(events.map(group => [group.date, group]));
        const stageRect = stage.getBoundingClientRect();
        const paneRect = pane.getBoundingClientRect();
        const clusters = [];
        // Only mark a date at its first candle, even when the view starts mid-session.
        let previousDay = from > 0 ? dateFormat.format(bars[from - 1].timestamp) : '';
        for (let i = from; i < to && i < bars.length; i++) {
          const day = dateFormat.format(bars[i].timestamp);
          const group = day === previousDay ? null : byDate.get(day);
          previousDay = day;
          if (!group) continue;
          const {x} = chart.convertToPixel({dataIndex: i}, {paneId: 'candle_pane'});
          if (!Number.isFinite(x) || x < 10 || x > paneRect.width - 10) continue;
          const last = clusters.at(-1);
          if (last && x - last.x < 26) last.groups.push(group);
          else clusters.push({x, groups: [group]});
        }
        let previousMarker = null;
        for (const {x, groups} of clusters) {
          const key = groups.map(group => group.date).join(',');
          let marker = existing.get(key);
          if (marker) existing.delete(key);
          else {
            marker = document.createElement('button');
            marker.type = 'button';
            marker.dataset.dates = key;
            const dot = document.createElement('i');
            const count = groups.reduce((sum, group) => sum + group.reports.length, 0);
            dot.style.setProperty('--dot', Math.min(14, 5 + Math.sqrt(count) * 2).toFixed(1) + 'px');
            marker.append(dot);
            marker.title = groups.map(group => group.date).join('、') + ' · ' +
              count + ' 篇研报';
            marker.setAttribute('aria-label', marker.title);
            marker.setAttribute('aria-expanded', 'false');
            marker.setAttribute('aria-controls', popover.id);
            marker.onclick = () => openPopover(marker, groups);
          }
          const next = previousMarker ? previousMarker.nextSibling : layer.firstChild;
          if (next !== marker) layer.insertBefore(marker, next);
          previousMarker = marker;
          marker.style.left = (paneRect.left - stageRect.left + x) + 'px';
          marker.style.top = (paneRect.bottom - stageRect.top - 28) + 'px';
          if (selected === marker) {
            popover.style.left = Math.max(4, Math.min(marker.offsetLeft, stage.clientWidth - 336)) + 'px';
            popover.style.bottom = (stage.clientHeight - marker.offsetTop + 6) + 'px';
          }
        }
      }
    }
    for (const marker of existing.values()) {
      if (selected === marker) closePopover();
      marker.remove();
    }
  }

  function scheduleRender() {
    if (!frame) frame = requestAnimationFrame(render);
  }

  function clear() {
    request?.abort();
    request = null;
    events = [];
    closePopover();
    layer.replaceChildren();
  }

  async function load({symbol}) {
    clear();
    if (!enabled || !symbol) return;
    dateFormat = new Intl.DateTimeFormat('sv-SE', {
      timeZone: CS.getExchangeTimezone(), year: 'numeric', month: '2-digit', day: '2-digit',
    });
    const controller = new AbortController();
    request = controller;
    try {
      const response = await fetch('/research/api/stocks/events?symbol=' + encodeURIComponent(symbol) + '&days=180',
        {signal: controller.signal});
      if (!response.ok) return;
      const data = await response.json();
      if (request !== controller || !Array.isArray(data.events)) return;
      events = data.events.filter(group => /^\d{4}-\d{2}-\d{2}$/.test(group?.date) && group?.reports?.length);
      scheduleRender();
    } catch (_) {
      // Research coverage and availability vary by symbol.
    }
  }

  toggle.onclick = () => {
    enabled = !enabled;
    toggle.setAttribute('aria-pressed', String(enabled));
    try { localStorage.setItem(preference, String(enabled)); } catch (_) {}
    const {symbol, ready} = CS.getState();
    if (enabled && ready) load({symbol});
    else clear();
  };
  document.addEventListener('pointerdown', event => {
    if (selected && !popover.contains(event.target) && !layer.contains(event.target)) closePopover();
  });
  document.addEventListener('keydown', event => {
    if (selected && event.key === 'Escape') {
      event.preventDefault();
      closePopover(true);
    }
  });
  CS.onEvent('barsLoading', () => { layer.hidden = false; clear(); });
  CS.onEvent('barsLoaded', load);
  CS.onEvent('customBarsApplied', ({bars}) => {
    layer.hidden = Boolean(bars);
    if (bars) closePopover();
    scheduleRender();
  });
  CS.onEvent('chartInited', ({chart}) => {
    for (const action of ['onDataReady', 'onVisibleRangeChange', 'onPaneDrag']) chart.subscribeAction(action, scheduleRender);
    scheduleRender();
  });
  new ResizeObserver(scheduleRender).observe(stage);
})();
