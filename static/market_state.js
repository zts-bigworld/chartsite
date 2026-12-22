/* One plain-language market state. Alerts, screening and backtests keep using DIF CCI Signal. */
(() => {
  'use strict';
  const FAST = 89, SLOW = 144, ATR = 89, LOOKBACK = 10, CONFIRM = 3;
  const STATES = {
    up: ['上升趋势', '均线多头排列且仍在上行，价格在均线上方'],
    upWeak: ['上升转弱', '大方向仍向上，但价格已跌破均线或均线走平'],
    range: ['震荡', '快慢均线贴近、没有方向，追涨杀跌都容易吃亏'],
    downWeak: ['下跌转强', '大方向仍向下，但价格已站回均线或均线走平'],
    down: ['下跌趋势', '均线空头排列且仍在下行，价格在均线下方'],
  };

  // Distances are measured in ATR, so one threshold works for gold, FX and equities alike.
  function compute(bars) {
    let fast, slow, atr, sumFast = 0, sumSlow = 0, sumRange = 0, state = null, pending = null, streak = 0;
    const fasts = [];
    return bars.map((bar, i) => {
      const previous = i ? bars[i - 1].close : bar.close;
      const range = Math.max(bar.high - bar.low, Math.abs(bar.high - previous), Math.abs(bar.low - previous));
      sumFast += bar.close; sumSlow += bar.close; sumRange += range;
      fast = i < FAST - 1 ? undefined : i === FAST - 1 ? sumFast / FAST : fast + (bar.close - fast) * 2 / (FAST + 1);
      slow = i < SLOW - 1 ? undefined : i === SLOW - 1 ? sumSlow / SLOW : slow + (bar.close - slow) * 2 / (SLOW + 1);
      atr = i < ATR - 1 ? undefined : i === ATR - 1 ? sumRange / ATR : atr + (range - atr) / ATR;
      fasts.push(fast);
      if (slow === undefined || !(atr > 0)) return {};
      const spread = (fast - slow) / atr;
      const slope = (fast - fasts[i - LOOKBACK]) / atr;
      const distance = (bar.close - fast) / atr;
      let next;
      if (Math.abs(spread) < 0.5) next = 'range';
      else if (spread > 0) next = slope > 0 && distance > 0 ? 'up' : 'upWeak';
      else next = slope < 0 && distance < 0 ? 'down' : 'downWeak';
      // A state must hold for a few bars before it replaces the previous one.
      if (state === null || next === state) { state ??= next; streak = 0; pending = null; }
      else {
        streak = next === pending ? streak + 1 : 1;
        pending = next;
        if (streak >= CONFIRM) { state = next; streak = 0; pending = null; }
      }
      return { state, spread, slope, distance };
    });
  }

  window.MarketState = { compute, STATES };
  const CS = window.ChartSite, chip = document.getElementById('marketState');
  if (!CS || !chip) return;
  let frame = 0, hovered = null, cache = {};

  function render() {
    frame = 0;
    const bars = CS.getChart()?.getDataList() || [];
    const last = bars.at(-1);
    const key = [bars.length, bars[0]?.timestamp, last?.timestamp, last?.close, last?.high, last?.low].join();
    if (cache.key !== key || cache.symbol !== CS.getActiveSymbol()) {
      cache = { key, symbol: CS.getActiveSymbol(), points: compute(bars) };
    }
    const index = hovered === null || !(hovered >= 0) ? bars.length - 1 : Math.min(hovered, bars.length - 1);
    const point = cache.points[index];
    chip.hidden = !point?.state;
    if (chip.hidden) return;
    const [label, hint] = STATES[point.state];
    const stretched = Math.abs(point.distance) > 4 ? ' · 离均线偏远' : '';
    chip.dataset.state = point.state;
    chip.textContent = label + stretched;
    chip.title = hint + (stretched ? '；价格离 EMA89 超过 4 倍波幅，小心回撤' : '') +
      `\n当前周期 · EMA89/144 · 连续 ${CONFIRM} 根确认，仅描述状态，不是买卖信号`;
  }
  const queue = () => { if (!frame) frame = requestAnimationFrame(render); };
  CS.onEvent('barsLoading', () => { hovered = null; chip.hidden = true; });
  CS.onEvent('barsLoaded', queue);
  CS.onEvent('customBarsApplied', queue);
  CS.onEvent('chartInited', ({ chart }) => {
    chart.subscribeAction('onDataReady', queue);
    chart.subscribeAction('onCrosshairChange', ({ dataIndex, kLineData } = {}) => {
      const next = kLineData ? dataIndex : null;
      if (next !== hovered) { hovered = next; queue(); }
    });
    queue();
  });
  queue();
})();
