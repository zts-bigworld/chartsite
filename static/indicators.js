/* Indicator definitions, rendering and settings for KLineChart 9.8. */
(() => {
  'use strict';
  const CS = window.ChartSite;
  const $ = id => document.getElementById(id);
  const clone = value => JSON.parse(JSON.stringify(value));
  const read = key => {
    try { return JSON.parse(localStorage.getItem(key)); } catch (_) { return null; }
  };
  const write = (key, value) => {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* storage unavailable */ }
  };

  const SETTINGS = 'chartsite.indicatorSettings.v2';
  const VISIBLE = 'chartsite.indicatorVisible.v2';
  const DEFAULT_VISIBLE = { ema: true, difCci: true };
  const SOURCE = { close: '收盘价', open: '开盘价', high: '最高价', low: '最低价', hl2: 'HL2', hlc3: 'HLC3', ohlc4: 'OHLC4' };
  const LINE_STYLE = { solid: '实线', dashed: '虚线', dotted: '点线' };
  const MA_TYPE = { EMA: 'EMA', SMA: 'SMA', WMA: 'WMA' };
  const LEVELS = { m: '分钟', h: '小时', d: '日线', w: '周线', M: '月 / 年' };
  const COLORS = ['#2962ff', '#e06c18', '#9c27b0', '#008c80', '#e23c51', '#525866'];
  const POSITIVE = '#008f79';
  const NEGATIVE = '#dc3548';

  const numeric = (key, label, value, min = 1, max = 500, step = 1) => ({ key, label, value, min, max, step, type: 'number' });
  const select = (key, label, value, options) => ({ key, label, value, options, type: 'select' });
  const source = () => select('source', '数据源', 'close', SOURCE);
  const line = (key, label, color, period, enabled = true, extra = {}) =>
    ({ key, label, color, period, enabled, size: 1.5, style: 'solid', ...extra });
  const ref = (key, label, value) => ({ key, label, value, enabled: true, color: '#626876', size: 1, style: 'dashed' });
  const fill = (color, opacity) => ({ enabled: true, color, opacity });
  const paint = (key, label, color, opacity = 100) => ({ key, label, color, opacity });
  const rows = (prefix, labels, periods = []) => labels.map((label, i) => line(prefix + (i + 1), label, COLORS[i], periods[i]));
  const periods = c => c.lines.filter(l => l.enabled && l.period).map(l => l.period);

  const defs = {
    ema: {
      title: 'EMA 多均线组', main: true, inputs: [source(), numeric('offset', '偏移 Offset', 0, -500, 500)],
      lines: [8, 13, 144, 169, 21, 55, 100, 200].map((p, i) =>
        line('ma' + (i + 1), 'MA' + (i + 1), ['#9c27b0', '#26a69a', '#8a408f', '#26a69a', ...COLORS][i], p, i < 4, { maType: 'EMA', size: i < 2 ? 1.1 : 1.8 })),
      calc: averages, parameterText: periods,
    },
    ma: {
      title: 'MA 移动平均线', main: true,
      lines: rows('ma', ['MA1', 'MA2', 'MA3', 'MA4'], [5, 10, 20, 60]).map(l => ({ ...l, source: 'close' })),
      calc: averages, parameterText: periods,
    },
    boll: {
      title: '布林带 BOLL', main: true, inputs: [numeric('period', '周期', 20), numeric('multiplier', '标准差倍数', 2, 0.1, 20, 0.1), source()],
      lines: [line('upper', '上轨', '#8a63d2'), line('middle', '中轨', '#2962ff'), line('lower', '下轨', '#8a63d2')],
      fill: fill('#8a63d2', 12), fillLabel: '布林带背景', calc: boll,
    },
    sar: {
      title: '抛物线转向 SAR', main: true,
      inputs: [numeric('initial', '初始步长', 0.02, 0.001, 1, 0.001), numeric('step', '递增步长', 0.02, 0.001, 1, 0.001), numeric('maximum', '最大步长', 0.2, 0.001, 1, 0.001)],
      lines: [line('sar', 'SAR', POSITIVE, undefined, true, { shape: 'circle', altColor: NEGATIVE, size: 2.5 })], calc: sar,
    },
    vwap: {
      title: '成交量加权均价 VWAP', main: true, inputs: [numeric('period', '滚动周期（0 为累计）', 20, 0, 500)],
      lines: [line('vwap', 'VWAP', '#8d3fb0')], calc: vwap,
    },
    supertrend: {
      title: '超级趋势 SuperTrend', main: true, inputs: [numeric('period', 'ATR 周期', 10), numeric('multiplier', '倍数', 3, 0.1, 30, 0.1)],
      lines: [line('trend', 'SuperTrend', POSITIVE, undefined, true, { altColor: NEGATIVE, size: 2 })], calc: supertrend,
    },
    difCci: {
      title: 'DIF CCI Signal',
      inputs: [numeric('fastEMA', '快线 EMA', 89), numeric('slowEMA', '慢线 EMA', 144), numeric('cciFast', '快线 CCI', 13), numeric('cciSlow', '慢线 CCI', 89), numeric('threshold', 'CCI 阈值', 100, 1, 2000, 0.01)],
      bars: { key: 'bigDIF', label: 'Big DIF', colors: [
        paint('neutral', '中性', '#787b86'), paint('longConfirm', '多头共振', '#4caf50'),
        paint('shortConfirm', '空头共振', '#ff5252'), paint('longPrepare', '多头预备', '#4caf50', 45),
        paint('shortPrepare', '空头预备', '#ff5252', 45),
      ] },
      refs: [{ ...ref('zero', '零轴', 0), color: '#787b86' }], precision: 4, calc: difCci,
    },
    vol: {
      title: '成交量 VOL', bigNumber: true, lines: rows('ma', ['MA1', 'MA2', 'MA3'], [5, 10, 20]),
      bars: { key: 'volume', label: '成交量', colors: [paint('up', '阳线', POSITIVE, 60), paint('down', '阴线', NEGATIVE, 60)] },
      calc: volume, parameterText: periods,
    },
    macd: {
      title: 'MACD', inputs: [numeric('fast', '快线', 12), numeric('slow', '慢线', 26), numeric('signal', '信号线', 9), source()],
      lines: [line('dif', 'DIF', COLORS[0]), line('dea', 'DEA', COLORS[1])],
      bars: { key: 'hist', label: 'MACD 柱体', colors: [
        paint('upGrow', '多头放量', '#26a69a'), paint('upFade', '多头缩量', '#26a69a', 42),
        paint('downGrow', '空头放量', '#ef5350'), paint('downFade', '空头缩量', '#ef5350', 42),
      ] },
      refs: [ref('zero', '零轴', 0)], calc: macd,
    },
    rsi: {
      title: '相对强弱指标 RSI', inputs: [numeric('upper', '超买线', 70, 0, 100), numeric('lower', '超卖线', 30, 0, 100)],
      lines: rows('rsi', ['RSI1', 'RSI2', 'RSI3'], [6, 12, 24]), refs: [ref('upper', '超买线', 70), ref('lower', '超卖线', 30)],
      fill: fill('#9c77da', 13), fillLabel: '超买与超卖区间背景', calc: rsi, parameterText: periods,
    },
    kdj: {
      title: '随机指标 KDJ', inputs: [numeric('period', '周期 N', 9), numeric('m1', 'M1', 3), numeric('m2', 'M2', 3)],
      lines: [line('k', 'K', COLORS[0]), line('d', 'D', COLORS[1]), line('j', 'J', COLORS[2])],
      refs: [ref('upper', '80 参考线', 80), ref('lower', '20 参考线', 20)], calc: kdj,
    },
    atr: {
      title: '平均真实波幅 ATR', inputs: [numeric('period', '周期', 14), select('smoothing', '平滑方式', 'RMA', { RMA: 'RMA', EMA: 'EMA', SMA: 'SMA' })],
      lines: [line('atr', 'ATR', '#9c27b0')], calc: (bars, c) => asResult('atr', average(trueRange(bars), c.values.period, c.values.smoothing)),
    },
    cci: {
      title: '顺势指标 CCI', inputs: [numeric('period', '周期', 20), numeric('upper', '上轨', 100, -2000, 2000), numeric('lower', '下轨', -100, -2000, 2000)],
      lines: [line('cci', 'CCI', COLORS[0])], refs: [ref('upper', '上轨', 100), ref('lower', '下轨', -100)],
      calc: (bars, c) => { const values = bars.map(k => valueOf(k, 'hlc3')); return values.map((_, i) => ({ cci: calcCci(values, i, c.values.period) })); },
    },
    wr: {
      title: '威廉指标 WR', lines: rows('wr', ['WR1', 'WR2'], [6, 14]), refs: [ref('upper', '-20 参考线', -20), ref('lower', '-80 参考线', -80)],
      calc: williams, parameterText: periods,
    },
    obv: {
      title: '能量潮 OBV', bigNumber: true, lines: [line('obv', 'OBV', COLORS[0]), line('maobv', 'MAOBV', COLORS[1], 20)], calc: obv,
      parameterText: periods,
    },
    dmi: {
      title: '趋向指标 DMI / ADX', inputs: [numeric('di', 'DI 周期', 14), numeric('adx', 'ADX 周期', 14)],
      lines: [line('plus', '+DI', POSITIVE), line('minus', '-DI', NEGATIVE), line('adx', 'ADX', COLORS[0])],
      refs: [ref('level', '25 参考线', 25)], calc: dmi,
    },
  };

  for (const [key, def] of Object.entries(defs)) {
    def.name = 'CS_' + key.toUpperCase();
    def.pane = def.main ? 'candle_pane' : 'sub_' + key;
  }

  function valueOf(k, name) {
    switch (name) {
      case 'hl2': return (k.high + k.low) / 2;
      case 'hlc3': return (k.high + k.low + k.close) / 3;
      case 'ohlc4': return (k.open + k.high + k.low + k.close) / 4;
      default: return k[name || 'close'];
    }
  }

  function average(values, period, type) {
    const result = new Array(values.length);
    const factor = type === 'RMA' ? 1 / period : 2 / (period + 1);
    const denominator = period * (period + 1) / 2;
    let count = 0, sum = 0, weighted = 0, previous;
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (!Number.isFinite(value)) {
        count = 0; sum = 0; weighted = 0; previous = undefined;
        continue;
      }
      count++;
      if (type === 'EMA' || type === 'RMA') {
        if (count <= period) {
          sum += value;
          if (count === period) previous = sum / period;
        } else previous += factor * (value - previous);
        result[i] = previous;
      } else {
        if (count <= period) {
          weighted += value * count;
          sum += value;
        } else {
          weighted += period * value - sum;
          sum += value - values[i - period];
        }
        if (count >= period) result[i] = type === 'WMA' ? weighted / denominator : sum / period;
      }
    }
    return result;
  }

  const asResult = (key, values) => Array.from(values, value => ({ [key]: value }));
  const empty = length => Array.from({ length }, () => ({}));
  const volumeOf = k => Number.isFinite(k.volume) ? k.volume : 0;

  function averages(bars, config) {
    const offset = config.values.offset || 0;
    const out = empty(bars.length + Math.max(0, offset));
    const sources = new Map();
    for (const l of config.lines.filter(l => l.enabled)) {
      const name = l.source || config.values.source || 'close';
      if (!sources.has(name)) sources.set(name, bars.map(k => valueOf(k, name)));
      average(sources.get(name), l.period, l.maType || 'SMA').forEach((value, i) => {
        if (out[i + offset]) out[i + offset][l.key] = value;
      });
    }
    return out;
  }

  function boll(bars, c) {
    const { period, source: name, multiplier } = c.values;
    const values = bars.map(k => valueOf(k, name));
    const center = average(values, period, 'SMA');
    return Array.from(center, (middle, i) => {
      if (!Number.isFinite(middle)) return {};
      let variance = 0;
      for (let j = i - period + 1; j <= i; j++) variance += (values[j] - middle) ** 2;
      const deviation = Math.sqrt(variance / period) * multiplier;
      return { middle, upper: middle + deviation, lower: middle - deviation };
    });
  }

  function sar(bars, c) {
    const { initial, step, maximum } = c.values;
    if (bars.length < 2) return empty(bars.length);
    let rising = bars[1].close >= bars[0].close;
    let point = rising ? bars[0].low : bars[0].high;
    let extreme = rising ? bars[0].high : bars[0].low;
    let acceleration = Math.min(initial, maximum);
    return bars.map((k, i) => {
      if (!i) return {};
      const prev = bars[i - 1], earlier = bars[i - 2] || prev;
      point += acceleration * (extreme - point);
      point = rising ? Math.min(point, prev.low, earlier.low) : Math.max(point, prev.high, earlier.high);
      if (rising ? point > k.low : point < k.high) {
        point = rising ? Math.max(extreme, k.high) : Math.min(extreme, k.low);
        rising = !rising;
        extreme = rising ? k.high : k.low;
        acceleration = Math.min(initial, maximum);
      } else if (rising ? k.high > extreme : k.low < extreme) {
        extreme = rising ? k.high : k.low;
        acceleration = Math.min(maximum, acceleration + step);
      }
      return { sar: point, rising };
    });
  }

  function vwap(bars, { values: { period } }) {
    let volume = 0, turnover = 0;
    return bars.map((k, i) => {
      const v = volumeOf(k);
      volume += v;
      turnover += v * valueOf(k, 'hlc3');
      if (period && i >= period) {
        const old = bars[i - period], oldVolume = volumeOf(old);
        volume -= oldVolume;
        turnover -= oldVolume * valueOf(old, 'hlc3');
      }
      return { vwap: volume > 0 ? turnover / volume : undefined };
    });
  }

  function trueRange(bars) {
    return bars.map((k, i) => i
      ? Math.max(k.high - k.low, Math.abs(k.high - bars[i - 1].close), Math.abs(k.low - bars[i - 1].close))
      : k.high - k.low);
  }

  function supertrend(bars, { values: { period, multiplier } }) {
    const atr = average(trueRange(bars), period, 'RMA');
    let upper, lower, rising = false;
    return bars.map((k, i) => {
      if (!Number.isFinite(atr[i])) return {};
      const middle = valueOf(k, 'hl2');
      const top = middle + atr[i] * multiplier, bottom = middle - atr[i] * multiplier;
      const prior = bars[i - 1]?.close;
      upper = upper === undefined || top < upper || prior > upper ? top : upper;
      lower = lower === undefined || bottom > lower || prior < lower ? bottom : lower;
      rising = rising ? k.close >= lower : k.close > upper;
      return { trend: rising ? lower : upper, rising };
    });
  }

  function volume(bars, c) {
    const values = bars.map(volumeOf);
    const result = bars.map((k, i) => ({ volume: values[i], paint: k.close >= k.open ? 'up' : 'down' }));
    for (const l of c.lines.filter(l => l.enabled)) {
      average(values, l.period, 'SMA').forEach((v, i) => { result[i][l.key] = v; });
    }
    return result;
  }

  function macd(bars, { values: { fast, slow, signal, source: name } }) {
    const values = bars.map(k => valueOf(k, name));
    const fastEma = average(values, fast, 'EMA'), slowEma = average(values, slow, 'EMA');
    const dif = values.map((_, i) => Number.isFinite(fastEma[i]) && Number.isFinite(slowEma[i]) ? fastEma[i] - slowEma[i] : undefined);
    const dea = average(dif, signal, 'EMA');
    let prev = 0;
    return values.map((_, i) => {
      if (!Number.isFinite(dea[i])) return { dif: dif[i] };
      const hist = dif[i] - dea[i];
      const paint = hist >= 0 ? (hist >= prev ? 'upGrow' : 'upFade') : (hist <= prev ? 'downGrow' : 'downFade');
      prev = hist;
      return { dif: dif[i], dea: dea[i], hist, paint };
    });
  }

  function rsi(bars, c) {
    const changes = bars.map((k, i) => i ? k.close - bars[i - 1].close : undefined);
    const up = changes.map(d => Math.max(d, 0)), down = changes.map(d => Math.max(-d, 0));
    const out = empty(bars.length);
    for (const l of c.lines.filter(l => l.enabled)) {
      const gains = average(up, l.period, 'RMA'), losses = average(down, l.period, 'RMA');
      gains.forEach((gain, i) => {
        if (gain !== undefined) out[i][l.key] = losses[i] ? 100 - 100 / (1 + gain / losses[i]) : gain ? 100 : 50;
      });
    }
    return out;
  }

  function extremes(bars, index, period) {
    let high = -Infinity, low = Infinity;
    for (let i = index - period + 1; i <= index; i++) {
      high = Math.max(high, bars[i].high);
      low = Math.min(low, bars[i].low);
    }
    return [high, low];
  }

  function kdj(bars, { values: { period, m1, m2 } }) {
    let k = 50, d = 50;
    return bars.map((bar, i) => {
      if (i < period - 1) return {};
      const [high, low] = extremes(bars, i, period);
      const rsv = high === low ? 50 : 100 * (bar.close - low) / (high - low);
      k += (rsv - k) / m1;
      d += (k - d) / m2;
      return { k, d, j: 3 * k - 2 * d };
    });
  }

  function williams(bars, c) {
    const active = c.lines.filter(l => l.enabled);
    return bars.map((bar, i) => {
      const out = {};
      for (const l of active) {
        if (i < l.period - 1) continue;
        const [high, low] = extremes(bars, i, l.period);
        out[l.key] = high === low ? -50 : -100 * (high - bar.close) / (high - low);
      }
      return out;
    });
  }

  function obv(bars, c) {
    let value = 0;
    const values = bars.map((k, i) => {
      if (i) value += Math.sign(k.close - bars[i - 1].close) * volumeOf(k);
      return value;
    });
    const ma = average(values, c.lines[1].period, 'SMA');
    return values.map((value, i) => ({ obv: value, maobv: ma[i] }));
  }

  function dmi(bars, { values: { di, adx } }) {
    const moves = bars.map((k, i) => {
      if (!i) return [];
      const up = k.high - bars[i - 1].high, down = bars[i - 1].low - k.low;
      return [up > down && up > 0 ? up : 0, down > up && down > 0 ? down : 0];
    });
    const tr = trueRange(bars);
    tr[0] = undefined;
    const atr = average(tr, di, 'RMA');
    const plus = average(moves.map(m => m[0]), di, 'RMA');
    const minus = average(moves.map(m => m[1]), di, 'RMA');
    const dx = new Array(bars.length);
    const out = bars.map((_, i) => {
      if (!Number.isFinite(atr[i])) return {};
      const p = atr[i] ? 100 * plus[i] / atr[i] : 0;
      const m = atr[i] ? 100 * minus[i] / atr[i] : 0;
      dx[i] = p + m ? 100 * Math.abs(p - m) / (p + m) : 0;
      return { plus: p, minus: m };
    });
    average(dx, adx, 'RMA').forEach((v, i) => { out[i].adx = v; });
    return out;
  }


  function normalizeHex(val, fallback) {
    if (typeof val !== 'string') return fallback;
    const s = val.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    }
    return fallback;
  }

  function clampNum(val, min, max, fallback, isInt) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    const clamped = Math.min(max, Math.max(min, n));
    return isInt ? Math.round(clamped) : clamped;
  }

  function hexToRgba(hex, alphaPct) {
    const clean = normalizeHex(hex, '#787b86').slice(1);
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const a = Math.round(clampNum(alphaPct, 0, 100, 100, false)) / 100;
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  function readableOnCream(hex) {
    const clean = normalizeHex(hex, '#434651').slice(1);
    let r = parseInt(clean.slice(0, 2), 16);
    let g = parseInt(clean.slice(2, 4), 16);
    let b = parseInt(clean.slice(4, 6), 16);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum > 130) {
      const k = 130 / lum;
      r = Math.round(r * k);
      g = Math.round(g * k);
      b = Math.round(b * k);
    }
    return `rgb(${r}, ${g}, ${b})`;
  }

  const contrastColors = new Map();
  function contrastText(hex) {
    if (contrastColors.has(hex)) return contrastColors.get(hex);
    const rgb = normalizeHex(hex, '#434651').slice(1).match(/../g).map(part => parseInt(part, 16));
    const linear = channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    const luminance = ([r, g, b]) => 0.2126 * linear(r / 255) + 0.7152 * linear(g / 255) + 0.0722 * linear(b / 255);
    const background = luminance([255, 253, 234]);
    let channels = rgb;
    while ((background + 0.05) / (luminance(channels) + 0.05) < 4.5) {
      channels = channels.map(n => Math.floor(n * 0.9));
    }
    const result = 'rgb(' + channels.join(', ') + ')';
    contrastColors.set(hex, result);
    return result;
  }

  function calcCci(hlc3, idx, len) {
    if (idx < len - 1) return undefined;
    let sum = 0;
    for (let j = idx - len + 1; j <= idx; j++) sum += hlc3[j];
    const ma = sum / len;
    let devSum = 0;
    for (let j = idx - len + 1; j <= idx; j++) devSum += Math.abs(hlc3[j] - ma);
    const meanDev = devSum / len;
    return meanDev !== 0 ? (hlc3[idx] - ma) / (0.015 * meanDev) : 0;
  }

  function difCci(kLineDataList, config) {
      const { fastEMA: fastLen, slowEMA: slowLen, cciFast: cciFastLen, cciSlow: cciSlowLen, threshold } = config.values;
      const cfg = {};
      for (const entry of config.bars.colors) {
        cfg[entry.key + 'Color'] = entry.color;
        cfg[entry.key + 'Alpha'] = entry.opacity;
      }
      const longConfirmText = readableOnCream(cfg.longConfirmColor);
      const shortConfirmText = readableOnCream(cfg.shortConfirmColor);
      const longPrepareBar = hexToRgba(cfg.longPrepareColor, cfg.longPrepareAlpha);
      const longPrepareText = readableOnCream(cfg.longPrepareColor);
      const shortPrepareBar = hexToRgba(cfg.shortPrepareColor, cfg.shortPrepareAlpha);
      const shortPrepareText = readableOnCream(cfg.shortPrepareColor);
      const neutralText = readableOnCream(cfg.neutralColor);

      let sumFast = 0;
      let sumSlow = 0;
      let emaFast;
      let emaSlow;
      const hlc3 = new Array(kLineDataList.length);

      return kLineDataList.map((k, i) => {
        const close = k.close;
        hlc3[i] = (k.high + k.low + close) / 3;

        sumFast += close;
        if (i === fastLen - 1) {
          emaFast = sumFast / fastLen;
        } else if (i > fastLen - 1) {
          emaFast = (2 * close + (fastLen - 1) * emaFast) / (fastLen + 1);
        }

        sumSlow += close;
        if (i === slowLen - 1) {
          emaSlow = sumSlow / slowLen;
        } else if (i > slowLen - 1) {
          emaSlow = (2 * close + (slowLen - 1) * emaSlow) / (slowLen + 1);
        }

        const bigDIF = (emaFast !== undefined && emaSlow !== undefined) ? emaFast - emaSlow : undefined;
        const cci13 = calcCci(hlc3, i, cciFastLen);
        const cci89 = calcCci(hlc3, i, cciSlowLen);

        const cci13Long = cci13 !== undefined && cci13 > threshold;
        const cci89Long = cci89 !== undefined && cci89 > threshold;
        const cci13Short = cci13 !== undefined && cci13 < -threshold;
        const cci89Short = cci89 !== undefined && cci89 < -threshold;

        const longConfirm = cci13Long && cci89Long;
        const shortConfirm = cci13Short && cci89Short;
        const longPrepare = cci13Long || cci89Long;
        const shortPrepare = cci13Short || cci89Short;

        let color = cfg.neutralColor;
        let textColor = neutralText;
        let signal = '';
        let paint = 'neutral';
        if (longConfirm) {
          color = cfg.longConfirmColor;
          paint = 'longConfirm';
          textColor = longConfirmText;
          signal = '多头共振';
        } else if (shortConfirm) {
          color = cfg.shortConfirmColor;
          paint = 'shortConfirm';
          textColor = shortConfirmText;
          signal = '空头共振';
        } else if (longPrepare) {
          color = longPrepareBar;
          paint = 'longPrepare';
          textColor = longPrepareText;
          signal = '多头预备';
        } else if (shortPrepare) {
          color = shortPrepareBar;
          paint = 'shortPrepare';
          textColor = shortPrepareText;
          signal = '空头预备';
        }

        return { bigDIF, cci13, cci89, color, textColor, signal, paint };
      });
  }

  function defaultConfig(def) {
    return {
      values: Object.fromEntries((def.inputs || []).map(f => [f.key, f.value])),
      lines: clone(def.lines || []),
      refs: clone(def.refs || []),
      bars: def.bars ? { enabled: true, colors: clone(def.bars.colors) } : null,
      fill: def.fill ? clone(def.fill) : null,
      output: { precision: 'auto', axisLabel: null, statusValues: true },
      levels: Object.fromEntries(Object.keys(LEVELS).map(key => [key, true])),
    };
  }

  function migrateLegacy() {
    const old = read('chartsite.indicatorSettings.v1');
    const data = {};
    if (old?.ema) data.ema = { lines: old.ema.lines };
    if (old?.difCci) {
      const dif = old.difCci;
      data.difCci = {
        values: dif,
        bars: { colors: defs.difCci.bars.colors.map(c => ({ color: dif[c.key + 'Color'], opacity: dif[c.key + 'Alpha'] })) },
        refs: [{ color: dif.zeroColor, enabled: dif.zeroShow, size: dif.zeroSize, style: dif.zeroStyle }],
      };
    }
    return data;
  }

  const enumValue = (key, options, fallback) => Object.hasOwn(options, key) ? key : fallback;
  const bool = (value, fallback) => typeof value === 'boolean' ? value : fallback;
  function normalizeConfig(def, raw = {}) {
    const c = defaultConfig(def);
    for (const f of def.inputs || []) {
      const value = raw.values?.[f.key];
      c.values[f.key] = f.type === 'select' ? enumValue(value, f.options, f.value)
        : clampNum(value, f.min, f.max, f.value, f.step === 1);
    }
    for (const [i, l] of c.lines.entries()) {
      const next = raw.lines?.[i] || {};
      l.enabled = bool(next.enabled, l.enabled);
      l.color = normalizeHex(next.color, l.color);
      l.size = clampNum(next.size, 0.5, l.shape === 'circle' ? 10 : 6, l.size, false);
      l.style = enumValue(next.style, LINE_STYLE, l.style);
      if (l.period) l.period = clampNum(next.period, 1, 500, l.period, true);
      if (l.maType) l.maType = enumValue(next.maType, MA_TYPE, l.maType);
      if (l.source) l.source = enumValue(next.source, SOURCE, l.source);
      if (l.altColor) l.altColor = normalizeHex(next.altColor, l.altColor);
    }
    for (const [i, r] of c.refs.entries()) {
      const next = raw.refs?.[i] || {};
      r.enabled = bool(next.enabled, r.enabled);
      r.color = normalizeHex(next.color, r.color);
      r.size = clampNum(next.size, 0.5, 6, r.size, false);
      r.style = enumValue(next.style, LINE_STYLE, r.style);
      r.value = clampNum(next.value, -100000, 100000, r.value, false);
    }
    if (c.bars) {
      c.bars.enabled = bool(raw.bars?.enabled, true);
      c.bars.colors.forEach((entry, i) => {
        entry.color = normalizeHex(raw.bars?.colors?.[i]?.color, entry.color);
        entry.opacity = clampNum(raw.bars?.colors?.[i]?.opacity, 0, 100, entry.opacity, true);
      });
    }
    if (c.fill) {
      c.fill.enabled = bool(raw.fill?.enabled, true);
      c.fill.color = normalizeHex(raw.fill?.color, c.fill.color);
      c.fill.opacity = clampNum(raw.fill?.opacity, 0, 100, c.fill.opacity, true);
    }
    const precision = raw.output?.precision;
    if (/^[0-8]$/.test(precision)) c.output.precision = String(precision);
    c.output.axisLabel = bool(raw.output?.axisLabel, null);
    c.output.statusValues = bool(raw.output?.statusValues, true);
    for (const level of Object.keys(LEVELS)) c.levels[level] = bool(raw.levels?.[level], true);
    return c;
  }

  const defaultSettings = () => Object.fromEntries(Object.entries(defs).map(([key, def]) => [key, defaultConfig(def)]));
  const stored = read(SETTINGS);
  const storedVisible = read(VISIBLE);
  const imported = stored || migrateLegacy();
  let settings = Object.fromEntries(Object.entries(defs).map(([key, def]) => [key, normalizeConfig(def, imported[key] || {})]));
  let visibility = { ...DEFAULT_VISIBLE, ...(storedVisible || read('chartsite.indicatorVisible.v1')) };

  function persist() {
    write(SETTINGS, settings);
    write(VISIBLE, visibility);
  }
  if (!stored || !storedVisible) persist();

  const dash = { solid: [], dashed: [4, 3], dotted: [1, 3] };
  const styleOf = l => ({
    style: l.style === 'solid' ? 'solid' : 'dashed', smooth: false,
    size: l.size, dashedValue: l.style === 'solid' ? [4, 3] : dash[l.style], color: l.color,
  });
  const referenceValue = (config, ref) => config.values[ref.key] ?? ref.value;
  const valuesFor = (def, config) => def.parameterText?.(config) || (def.inputs || []).filter(f => f.key !== 'source').map(f => config.values[f.key]);
  const summary = (def, config) => valuesFor(def, config).join(', ');
  const activeLines = config => config.lines.filter(l => l.enabled);
  const tooltipColor = (l, data) => data.rising === false && l.altColor ? l.altColor : l.color;

  function figures(def, c) {
    const list = [];
    // Range-only keys precede typed figures so the v9 figure iterator skips them.
    for (const r of c.refs.filter(r => r.enabled)) list.push({ key: 'ref_' + r.key });
    if (def.bars && c.bars.enabled) {
      list.push({
        key: def.bars.key, title: def.bars.label + ': ', type: 'bar', baseValue: 0,
        styles: ({ current }) => {
          const palette = c.bars.colors.find(p => p.key === current.indicatorData?.paint) || c.bars.colors[0];
          const color = hexToRgba(palette.color, palette.opacity);
          return { style: 'fill', color, borderColor: color };
        },
      });
    }
    for (const l of activeLines(c)) {
      const figure = { key: l.key, title: l.label + ': ', type: l.shape === 'circle' ? 'circle' : 'line' };
      if (l.shape === 'circle') {
        figure.attrs = ({ coordinate }) => ({ x: coordinate.current.x, y: coordinate.current[l.key], r: l.size });
        figure.styles = ({ current }) => ({ style: 'fill', color: tooltipColor(l, current.indicatorData || {}) });
      } else if (l.altColor) {
        figure.styles = ({ current }) => ({ color: tooltipColor(l, current.indicatorData || {}) });
      }
      list.push(figure);
    }
    if (c.bars?.enabled) list.unshift({ key: 'barOrigin' });
    return list;
  }

  function calculate(def, bars, indicator) {
    const c = indicator.extendData;
    const data = def.calc(bars, c);
    for (const r of c.refs.filter(r => r.enabled)) {
      const value = referenceValue(c, r);
      for (const point of data) point['ref_' + r.key] = value;
    }
    if (c.bars?.enabled) for (const point of data) point.barOrigin = 0;
    if (def.main) queueMainLegendValues();
    return data;
  }

  function drawIndicator(def, args) {
    const { ctx, bounding, indicator, xAxis, yAxis, visibleRange: range } = args;
    if (!indicator.visible) return true;
    const c = indicator.extendData;
    const visibleStart = Math.max(0, (range.realFrom ?? range.from) - 1);
    const visibleEnd = Math.min(indicator.result.length, (range.realTo ?? range.to) + 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, bounding.width, bounding.height);
    ctx.clip();
    if (c.fill?.enabled) {
      ctx.fillStyle = hexToRgba(c.fill.color, c.fill.opacity);
      if (def === defs.boll) {
        const top = [], bottom = [];
        for (let i = visibleStart; i < visibleEnd; i++) {
          const data = indicator.result[i];
          if (!Number.isFinite(data?.upper) || !Number.isFinite(data.lower)) continue;
          const x = xAxis.convertToPixel(i);
          const yTop = yAxis.convertToPixel(data.upper), yBottom = yAxis.convertToPixel(data.lower);
          if (Number.isFinite(yTop) && Number.isFinite(yBottom)) {
            top.push([x, yTop]); bottom.push([x, yBottom]);
          }
        }
        if (top.length > 1) {
          ctx.beginPath();
          ctx.moveTo(...top[0]);
          for (const p of top.slice(1)) ctx.lineTo(...p);
          for (const p of bottom.reverse()) ctx.lineTo(...p);
          ctx.closePath();
          ctx.fill();
        }
      } else {
        const a = yAxis.convertToPixel(c.values.upper), b = yAxis.convertToPixel(c.values.lower);
        ctx.fillRect(0, Math.min(a, b), bounding.width, Math.abs(a - b));
      }
    }
    for (const r of c.refs.filter(r => r.enabled)) {
      const y = yAxis.convertToPixel(referenceValue(c, r));
      if (!Number.isFinite(y)) continue;
      ctx.beginPath();
      ctx.strokeStyle = r.color; ctx.lineWidth = r.size; ctx.setLineDash(dash[r.style]);
      ctx.moveTo(0, y + (r.size === 1 ? 0.5 : 0));
      ctx.lineTo(bounding.width, y + (r.size === 1 ? 0.5 : 0));
      ctx.stroke();
    }
    const customLines = def === defs.ema && c.values.offset > 0 || def === defs.supertrend;
    if (customLines) {
      for (const l of activeLines(c)) {
        const end = Math.min(indicator.result.length, visibleEnd + (def === defs.ema ? c.values.offset : 0));
        ctx.lineWidth = l.size;
        ctx.setLineDash(dash[l.style]);
        let previous, drawing = false;
        const endPath = () => {
          if (drawing) ctx.stroke();
          drawing = false;
        };
        for (let i = visibleStart; i < end; i++) {
          const point = indicator.result[i];
          const value = point?.[l.key];
          const x = xAxis.convertToPixel(i), y = Number.isFinite(value) ? yAxis.convertToPixel(value) : NaN;
          if (x > bounding.width + 10) break;
          if (!Number.isFinite(y)) {
            endPath();
            previous = undefined;
            continue;
          }
          const color = tooltipColor(l, point);
          if (previous?.color !== color) {
            endPath();
            ctx.strokeStyle = color;
            ctx.beginPath();
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
            drawing = true;
          }
          previous = { color };
        }
        endPath();
      }
    }
    ctx.restore();
    return customLines;
  }

  function tooltip() {
    return { name: '', calcParamsText: '', values: [], icons: [] };
  }

  for (const def of Object.values(defs)) {
    const c = defaultConfig(def);
    klinecharts.registerIndicator({
      name: def.name, shortName: def.title, extendData: c,
      precision: def.precision ?? 2, shouldFormatBigNumber: Boolean(def.bigNumber),
      figures: figures(def, c), calc: (bars, indicator) => calculate(def, bars, indicator),
      draw: args => drawIndicator(def, args),
      createTooltipDataSource: tooltip,
    });
  }

  let currentChart, currentInterval, pricePrecision = 2;
  const applied = new Map();
  const hookedWidgets = new WeakSet();
  const levelOf = interval => /[My]$/.test(interval) ? 'M' : interval?.slice(-1);
  const displayed = key => Boolean(visibility[key]) && settings[key].levels[levelOf(currentInterval)] !== false;
  const LEGEND_COLLAPSED = 'chartsite.indLegendCollapsed.v1';
  let mainLegendCollapsed = read(LEGEND_COLLAPSED) === true;
  const SUBPANE_LEGEND_COLLAPSED = 'chartsite.subpaneLegendCollapsed.v1';
  let subpaneLegendCollapsed = read(SUBPANE_LEGEND_COLLAPSED) === true;
  let mainLegendIndex = null, mainLegendFrame = 0;
  let mainLegendList, mainLegendToggle;
  const legendRows = new Map();

  const legendCharts = new WeakSet();
  const subpaneLegends = new Map();
  let positionFrame = 0;

  function positionSubpaneLegends() {
    const stage = $('chartStage')?.getBoundingClientRect();
    if (!stage || !currentChart || CS.getChart() !== currentChart) return;
    for (const [key, { host }] of subpaneLegends) {
      const rect = currentChart.getDom(defs[key].pane, 'main')?.getBoundingClientRect();
      host.hidden = !rect?.height;
      if (!host.hidden) {
        host.style.left = (rect.left - stage.left + 8) + 'px';
        host.style.top = (rect.top - stage.top + 3) + 'px';
      }
    }
  }

  function queueSubpanePositions() {
    if (positionFrame || !subpaneLegends.size) return;
    positionFrame = requestAnimationFrame(() => {
      positionFrame = 0;
      positionSubpaneLegends();
    });
  }

  function createSubpaneLegend(key) {
    const host = make('div', 'tv-ind-legend tv-subpane-legend');
    const list = make('div', 'tv-ind-legend-list');
    const toggle = make('button', 'tv-ind-collapse-btn');
    list.id = 'subpaneLegend-' + key;
    toggle.type = 'button';
    toggle.setAttribute('aria-controls', list.id);
    toggle.onclick = () => {
      subpaneLegendCollapsed = !subpaneLegendCollapsed;
      write(SUBPANE_LEGEND_COLLAPSED, subpaneLegendCollapsed);
      applySubpaneLegendCollapse();
    };
    host.append(list, toggle);
    $('chartStage').append(host);
    subpaneLegends.set(key, { host, list, toggle });
    return list;
  }

  function applySubpaneLegendCollapse() {
    const count = subpaneLegends.size;
    for (const { list, toggle } of subpaneLegends.values()) {
      list.hidden = subpaneLegendCollapsed;
      toggle.innerHTML = window.ChartSiteIcons.svg(subpaneLegendCollapsed ? 'chevronDown' : 'chevronUp', 14);
      if (subpaneLegendCollapsed && count > 1) toggle.append(make('span', 'tv-ind-count', String(count)));
      toggle.title = (subpaneLegendCollapsed ? '一键展开全部附图图例' : '一键隐藏全部附图图例') + (count > 1 ? ' (' + count + ')' : '');
      toggle.setAttribute('aria-label', toggle.title);
      toggle.setAttribute('aria-expanded', String(!subpaneLegendCollapsed));
    }
  }

  function updateMainLegendValues() {
    if (!currentChart || CS.getChart() !== currentChart) return;
    const lastIndex = currentChart.getDataList().length - 1;
    const index = mainLegendIndex == null || mainLegendIndex < 0 ? lastIndex : Math.min(mainLegendIndex, lastIndex);
    const showValues = CS.getChartSettings?.().showIndicatorValue !== false;
    for (const [key, entry] of legendRows) {
      const config = settings[key];
      entry.values.hidden = !showValues || visibility[key] === 'hidden' || !config.output.statusValues;
      if (entry.values.hidden) continue;
      const indicator = currentChart.getIndicatorByPaneId(defs[key].pane, defs[key].name);
      const data = indicator?.result[index] || {};
      const precision = config.output.precision === 'auto' ? (defs[key].main ? pricePrecision : indicator?.precision ?? 2) : Number(config.output.precision);
      const barColor = config.bars?.colors.find(p => p.key === data.paint)?.color ?? config.bars?.colors[0]?.color;
      for (const { line, span, label, bar, signal } of entry.spans) {

        const value = data[line.key];
        if (signal) {
          span.hidden = !value;
          span.textContent = value || '';
          span.style.backgroundColor = barColor ? hexToRgba(barColor, 22) : '';
          span.style.color = barColor ? contrastText(barColor) : '';
          continue;
        }
        const digits = key === 'difCci' && line.key.startsWith('cci') && config.output.precision === 'auto' ? 2 : precision;
        span.textContent = label + (Number.isFinite(value)
          ? value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—');
        span.style.color = bar ? contrastText(barColor) : tooltipColor(line, data);
      }
    }
  }

  function queueMainLegendValues() {
    if (mainLegendFrame) return;
    mainLegendFrame = requestAnimationFrame(() => {
      mainLegendFrame = 0;
      updateMainLegendValues();
    });
  }

  function applyMainLegendCollapse() {
    if (!mainLegendList || !mainLegendToggle) return;
    mainLegendList.hidden = mainLegendCollapsed;
    mainLegendToggle.innerHTML = window.ChartSiteIcons.svg(mainLegendCollapsed ? 'chevronDown' : 'chevronUp', 14);
    if (mainLegendCollapsed && mainLegendList.childElementCount > 1) {
      mainLegendToggle.append(make('span', 'tv-ind-count', String(mainLegendList.childElementCount)));
    }
    mainLegendToggle.title = mainLegendCollapsed ? '展开指标图例' : '隐藏指标图例';
    mainLegendToggle.setAttribute('aria-label', mainLegendToggle.title);
    mainLegendToggle.setAttribute('aria-expanded', String(!mainLegendCollapsed));
  }

  function renderMainIndicatorLegend(crosshairIndex = mainLegendIndex) {
    const host = $('indicatorLegend');
    if (!host) return;
    mainLegendIndex = crosshairIndex;
    const keys = Object.keys(defs).filter(displayed);
    host.hidden = !keys.some(key => defs[key].main);
    host.classList.toggle('legend-hidden', Boolean(CS.getLegendCollapsed?.()));
    if (!mainLegendList) {
      mainLegendList = make('div', 'tv-ind-legend-list');
      mainLegendList.id = 'mainIndicatorLegendList';
      mainLegendToggle = make('button', 'tv-ind-collapse-btn');
      mainLegendToggle.id = 'indLegendToggle';
      mainLegendToggle.type = 'button';
      mainLegendToggle.setAttribute('aria-controls', mainLegendList.id);
      mainLegendToggle.onclick = () => {
        mainLegendCollapsed = !mainLegendCollapsed;
        write(LEGEND_COLLAPSED, mainLegendCollapsed);
        applyMainLegendCollapse();
      };
      host.append(mainLegendList, mainLegendToggle);
    }
    for (const [key, entry] of legendRows) {
      if (!keys.includes(key)) { entry.row.remove(); legendRows.delete(key); subpaneLegends.get(key)?.host.remove(); subpaneLegends.delete(key); }
    }
    for (const key of keys) {
      const def = defs[key], config = settings[key];
      let entry = legendRows.get(key);
      if (!entry) {
        const row = make('div', 'tv-ind-row');
        row.dataset.indicator = key;
        const name = make('span', 'tv-ind-name');
        const values = make('span', 'tv-ind-vals');
        const actions = make('div', 'tv-ind-actions');
        const eye = button('tv-ind-action-btn tv-ind-eye', '隐藏指标线', () => setVisible(key, visibility[key] === 'hidden' ? true : 'hidden'));
        const gear = button('tv-ind-action-btn', '参数与样式设置', () => openModal(key));
        const remove = button('tv-ind-action-btn', '移除指标', () => setVisible(key, false));
        gear.innerHTML = window.ChartSiteIcons.svg('settings', 14);
        remove.innerHTML = window.ChartSiteIcons.svg('close', 14);
        for (const [control, label] of [[gear, '参数与样式设置'], [remove, '移除指标']]) {
          control.title = label + ' · ' + def.title;
          control.setAttribute('aria-label', control.title);
        }
        actions.append(eye, gear, remove);
        row.append(name, values, actions);
        (def.main ? mainLegendList : createSubpaneLegend(key)).append(row);
        entry = { row, name, values, eye, spans: [] };
        legendRows.set(key, entry);
      }
      const hidden = visibility[key] === 'hidden';
      entry.row.classList.toggle('is-hidden', hidden);
      entry.eye.innerHTML = window.ChartSiteIcons.svg(hidden ? 'eyeOff' : 'eye', 14);
      entry.eye.title = (hidden ? '显示指标线' : '隐藏指标线') + ' · ' + def.title;
      entry.eye.setAttribute('aria-label', entry.eye.title);
      entry.eye.setAttribute('aria-pressed', String(!hidden));
      const params = summary(def, config);
      entry.name.textContent = def.title + (params ? ' (' + params + ')' : '');
      entry.name.title = entry.name.textContent;
      if (entry.config !== config) {
        entry.values.replaceChildren();

        const lines = activeLines(config).map(line => ({ line }));
        if (config.bars?.enabled || key === 'difCci') lines.unshift({ line: def.bars, bar: true });
        if (key === 'difCci') {
          lines.push({ line: { key: 'cci13', label: 'CCI' + config.values.cciFast }, bar: true },
            { line: { key: 'cci89', label: 'CCI' + config.values.cciSlow }, bar: true },
            { line: { key: 'signal', label: '信号' }, signal: true });
        }
        entry.spans = lines.map(({ line, bar, signal }) => {
          const span = make('span', signal ? 'tv-ind-signal' : null);
          span.title = line.label + (line.period ? ' (' + line.period + ')' : '');
          entry.values.append(span);
          const label = !def.main ? line.label + ' ' : key === 'ema' || key === 'ma' || config.lines.length === 1 ? ''
            : ({ upper: '上 ', middle: '中 ', lower: '下 ' }[line.key] || line.label + ' ');
          return { line, span, label, bar, signal };
        });
        entry.config = config;
      }
    }

    for (const { host } of subpaneLegends.values()) {
      host.classList.toggle('legend-hidden', Boolean(CS.getLegendCollapsed?.()));
    }
    applyMainLegendCollapse();
    applySubpaneLegendCollapse();
    positionSubpaneLegends();
    queueSubpanePositions();
    updateMainLegendValues();
    queueMainLegendValues();
  }
  const paneHeight = count => {
    const height = $('chart').clientHeight;
    return count === 1 ? Math.max(48, Math.min(130, Math.floor(height * 0.28)))
      : Math.max(22, Math.min(105, Math.floor((height * 0.55 - count) / Math.max(1, count))));
  };

  function hookAxisLabels(chart, paneId) {
    const view = chart.getDrawPaneById(paneId)?.getYAxisWidget()?._indicatorLastValueView;
    if (!view || hookedWidgets.has(view)) return;
    hookedWidgets.add(view);
    const store = chart.getChartStore();
    const indicators = store.getIndicatorStore();
    const draw = view.drawImp;
    view.drawImp = function (ctx) {
      const getStyles = store.getStyles;
      const getInstances = indicators.getInstances;
      const styles = getStyles.call(store);
      const marking = styles.indicator.lastValueMark;
      const instances = getInstances.call(indicators, paneId);
      const included = instances.filter(ind => ind.visible && (ind.extendData?.output?.axisLabel ?? marking.show));
      if (!included.length) return;
      // This drawing pass has its own list and visibility. Other views keep the workspace defaults.
      store.getStyles = () => ({ ...styles, indicator: { ...styles.indicator, lastValueMark: { ...marking, show: true } } });
      indicators.getInstances = id => id === paneId ? included : getInstances.call(indicators, id);
      try { draw.call(this, ctx); }
      finally { store.getStyles = getStyles; indicators.getInstances = getInstances; }
    };
  }

  function sync() {
    if (!currentChart || CS.getChart() !== currentChart) return;
    const chart = currentChart;
    const count = Object.keys(defs).filter(key => !defs[key].main && displayed(key)).length;
    const height = paneHeight(count);
    for (const [key, def] of Object.entries(defs)) {
      const prior = applied.get(key);
      if (!displayed(key)) {
        if (prior) chart.removeIndicator(def.pane, def.name);
        applied.delete(key);
        continue;
      }
      const c = settings[key];
      const visible = visibility[key] !== 'hidden';
      if (prior?.config !== c || prior?.visible !== visible) {
        const precision = c.output.precision === 'auto'
          ? def === defs.difCci ? Math.max(def.precision, pricePrecision) : def.main ? pricePrecision : def.bigNumber ? 0 : 2
          : Number(c.output.precision);
        const spec = {
          name: def.name, extendData: c, visible, precision,
          figures: visible ? figures(def, c) : [],
          styles: { lines: activeLines(c).filter(l => !l.shape).map(styleOf) },
        };
        if (prior) chart.overrideIndicator(spec, def.pane);
        else chart.createIndicator(spec, true, def.main ? { id: def.pane } : { id: def.pane, height, minHeight: 20 });
      }
      if (!def.main && prior && prior.height !== height) chart.setPaneOptions({ id: def.pane, height, minHeight: 20 });
      hookAxisLabels(chart, def.pane);
      applied.set(key, { config: c, visible, height });
    }
    renderMainIndicatorLegend();
  }


  window.addEventListener('resize', queueSubpanePositions);
  for (const event of ['pointerup', 'pointermove']) {
    $('chart')?.addEventListener(event, queueSubpanePositions, { passive: true });
  }
  if (window.ResizeObserver && $('chartStage')) {
    new ResizeObserver(queueSubpanePositions).observe($('chartStage'));
  }

  function attach(chart, interval, decimals) {
    for (const [key, { host }] of subpaneLegends) {
      host.remove();
      legendRows.delete(key);
    }
    subpaneLegends.clear();
    currentChart = chart;
    currentInterval = interval;
    pricePrecision = decimals;
    mainLegendIndex = null;
    applied.clear();
    if (!legendCharts.has(chart)) {
      legendCharts.add(chart);
      chart.subscribeAction('onCrosshairChange', ({ dataIndex } = {}) => {
        if (chart !== currentChart) return;
        mainLegendIndex = dataIndex;
        queueMainLegendValues();
      });
      chart.subscribeAction('onDataReady', () => {
        if (chart !== currentChart) return;
        queueMainLegendValues();
        queueSubpanePositions();
      });
    }
    sync();
  }

  function setVisible(key, value) {
    visibility[key] = value;
    persist();
    sync();
  }

  function toggleAllSubpanesHidden() {
    const keys = Object.keys(defs).filter(key => !defs[key].main && visibility[key]);
    const hide = keys.some(key => visibility[key] !== 'hidden');
    for (const key of keys) visibility[key] = hide ? 'hidden' : true;
    persist();
    sync();
    if (!manager.hidden) renderManager('bulk', 'bulk');
  }


  const trigger = $('indicatorsTrigger');
  const manager = $('indicatorMenu');
  let filter = 'all';
  let managerSearch, filters, list;

  function make(tag, className, title) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (title != null) el.textContent = title;
    return el;
  }

  function button(className, title, action, icon) {
    const el = make('button', className, icon ? null : title);
    el.type = 'button';
    if (icon) {
      el.innerHTML = CS.icon(icon);
      el.title = title;
      el.setAttribute('aria-label', title);
    }
    el.onclick = action;
    return el;
  }

  function closeManager(restore = false) {
    if (manager.hidden) return;
    manager.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restore) trigger.focus({ preventScroll: true });
  }

  function renderManager(focusKey, focusAction) {
    const enabledCount = Object.keys(defs).filter(key => Boolean(visibility[key])).length;
    filters.replaceChildren();
    for (const [key, label] of [['all', '全部'], ['enabled', '已启用 (' + enabledCount + ')'], ['main', '主图叠加'], ['sub', '副图指标']]) {
      const chip = button('tv-filter-chip', label, () => { filter = key; renderManager(key, 'filter'); });
      chip.dataset.filter = key;
      chip.setAttribute('aria-pressed', String(filter === key));
      filters.append(chip);
    }
    list.replaceChildren();
    const subKeys = Object.keys(defs).filter(key => !defs[key].main && visibility[key]);
    if (filter === 'sub' || subKeys.length) {
      const allHidden = subKeys.length > 0 && subKeys.every(key => visibility[key] === 'hidden');
      const bulk = button('indicator-menu-bulk-row', allHidden ? '一键显示全部附图指标' : '一键隐藏全部附图指标', toggleAllSubpanesHidden);
      bulk.dataset.indAction = 'bulk';
      bulk.disabled = !subKeys.length;
      list.append(bulk);
    }
    const term = managerSearch.value.trim().toLowerCase();
    for (const [key, def] of Object.entries(defs)) {
      if (filter === 'enabled' && !visibility[key] || filter === 'main' && !def.main || filter === 'sub' && def.main) continue;
      if (term && !(key + ' ' + def.title + ' ' + (key === 'ema' ? 'EMA 均线' : '')).toLowerCase().includes(term)) continue;
      const row = make('div', 'indicator-menu-row');
      row.dataset.indicator = key;
      const text = make('div', 'indicator-menu-title');
      const name = make('strong', '', def.title);
      name.title = def.title;
      const params = summary(def, settings[key]);
      const offRange = Boolean(visibility[key]) && !displayed(key);
      const details = (params ? '(' + params + ')' : '') + (offRange ? ' · 当前周期隐藏' : '');
      text.append(name, make('small', '', details));
      const on = visibility[key] === true;
      const eye = button('indicator-action', (on ? '隐藏 ' : '显示 ') + def.title, () => {
        setVisible(key, on ? false : true);
        renderManager(key, 'eye');
      }, on ? 'eye' : 'eyeOff');
      eye.dataset.indAction = 'eye';
      eye.setAttribute('aria-pressed', String(on));
      const gear = button('indicator-action', def.title + '设置', () => {
        closeManager();
        openModal(key);
      }, 'settings');
      gear.dataset.indAction = 'settings';
      row.append(text, eye, gear);
      list.append(row);
    }
    if (!list.querySelector('.indicator-menu-row')) list.append(make('p', 'indicator-menu-empty', '没有匹配的指标'));
    if (focusAction === 'filter') filters.querySelector('[data-filter="' + focusKey + '"]')?.focus();
    else if (focusAction === 'bulk') list.querySelector('[data-ind-action="bulk"]')?.focus();
    else if (focusKey) (list.querySelector('[data-indicator="' + focusKey + '"] [data-ind-action="' + focusAction + '"]') || managerSearch).focus();
  }

  function initManager() {
    const label = make('label', 'indicator-search-label', '搜索指标');
    managerSearch = make('input', 'indicator-search');
    managerSearch.type = 'search';
    managerSearch.placeholder = '名称或缩写';
    label.append(managerSearch);
    managerSearch.oninput = () => renderManager();
    filters = make('div', 'indicator-filter-list');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', '指标分类');
    list = make('div', 'indicator-menu-list');
    const reset = button('indicator-menu-reset', '恢复全部指标系统预设', () => {
      settings = defaultSettings();
      visibility = { ...DEFAULT_VISIBLE };
      persist();
      sync();
      renderManager();
    });
    manager.append(label, filters, list, reset);
    trigger.onclick = () => {
      if (!manager.hidden) { closeManager(true); return; }
      $('candleStyleMenu').hidden = true;
      manager.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      renderManager();
      const bounds = trigger.getBoundingClientRect();
      manager.style.left = Math.max(6, Math.min(bounds.left, innerWidth - manager.offsetWidth - 8)) + 'px';
      manager.style.top = bounds.bottom + 5 + 'px';
      managerSearch.focus();
    };
    document.addEventListener('pointerdown', event => {
      if (!manager.contains(event.target) && !trigger.contains(event.target)) closeManager();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !manager.hidden) {
        event.preventDefault();
        closeManager(true);
      }
    });
  }

  const modal = $('indModalBackdrop');
  const body = $('indModalBody');
  const tabs = [...modal.querySelectorAll('[data-tab]')];
  const modalError = $('indModalError');
  let draft, selectedKey, tab, restoreFocus;

  function fieldRow(label, control, className = '') {
    const row = make('label', 'indicator-field ' + className);
    row.append(make('span', '', label), control);
    return row;
  }

  function numberField(target, key, label, min, max, step) {
    const el = make('input');
    el.type = 'number'; el.min = min; el.max = max; el.step = step; el.required = true;
    el.value = target[key];
    el.oninput = () => { if (el.validity.valid) target[key] = el.valueAsNumber; };
    return fieldRow(label, el);
  }

  function selectField(target, key, label, options) {
    const el = make('select');
    for (const [value, caption] of Object.entries(options)) el.add(new Option(caption, value));
    el.value = target[key];
    el.onchange = () => { target[key] = el.value; };
    return fieldRow(label, el);
  }

  function checkField(target, key, label, fallback = false) {
    const el = make('input');
    el.type = 'checkbox';
    el.checked = target[key] ?? fallback;
    el.onchange = () => { target[key] = el.checked; };
    const row = make('label', 'indicator-check');
    row.append(el, make('span', '', label));
    return row;
  }

  function colorField(target, key, label) {
    const el = make('input');
    el.type = 'color'; el.value = target[key];
    el.setAttribute('aria-label', label);
    const hex = make('span', 'indicator-hex', el.value.toUpperCase());
    el.oninput = () => { target[key] = el.value; hex.textContent = el.value.toUpperCase(); };
    const preview = make('span', 'indicator-color-control');
    preview.append(el, hex);
    return fieldRow(label, preview);
  }

  function block(title) {
    const box = make('fieldset', 'indicator-config-block');
    box.append(make('legend', '', title));
    body.append(box);
    return box;
  }

  function renderInputs(def) {
    if (def.inputs?.length) {
      const group = block('参数');
      for (const f of def.inputs) {
        group.append(f.type === 'select' ? selectField(draft.values, f.key, f.label, f.options)
          : numberField(draft.values, f.key, f.label, f.min, f.max, f.step));
      }
    }
    for (const l of draft.lines.filter(l => l.period)) {
      const lGroup = block(l.label);
      lGroup.append(checkField(l, 'enabled', '显示 ' + l.label), numberField(l, 'period', '周期', 1, 500, 1));
      if (l.maType) lGroup.append(selectField(l, 'maType', '均线类型', MA_TYPE));
      if (l.source) lGroup.append(selectField(l, 'source', '数据源', SOURCE));
    }
  }

  function renderStyles(def) {
    for (const l of draft.lines) {
      const group = block(l.label);
      group.append(checkField(l, 'enabled', '显示 ' + l.label));
      group.append(colorField(l, 'color', l.altColor ? '多头颜色' : '颜色'));
      if (l.altColor) group.append(colorField(l, 'altColor', '空头颜色'));
      group.append(numberField(l, 'size', l.shape ? '圆点半径' : '线宽', 0.5, l.shape ? 10 : 6, 0.1));
      if (!l.shape) group.append(selectField(l, 'style', '线型', LINE_STYLE));
    }
    if (draft.bars) {
      const group = block(def.bars.label);
      group.append(checkField(draft.bars, 'enabled', '显示柱体'));
      for (const c of draft.bars.colors) {
        group.append(colorField(c, 'color', c.label), numberField(c, 'opacity', c.label + '不透明度（%）', 0, 100, 1));
      }
    }
    if (draft.fill) {
      const group = block(def.fillLabel);
      group.append(checkField(draft.fill, 'enabled', '显示填充'), colorField(draft.fill, 'color', '填充颜色'),
        numberField(draft.fill, 'opacity', '填充不透明度（%）', 0, 100, 1));
    }
    for (const r of draft.refs) {
      const group = block(r.label);
      const config = Object.hasOwn(draft.values, r.key) ? def.inputs.find(f => f.key === r.key) : null;
      group.append(checkField(r, 'enabled', '显示参考线'),
        config ? numberField(draft.values, r.key, '参考值', config.min, config.max, config.step) : numberField(r, 'value', '参考值', -100000, 100000, 0.01),
        colorField(r, 'color', '参考线颜色'),
        numberField(r, 'size', '参考线线宽', 0.5, 6, 0.1), selectField(r, 'style', '参考线线型', LINE_STYLE));
    }
    const output = block('输出值');
    const precision = { auto: '系统预设', ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i, i + ' 位小数'])) };
    const field = selectField(draft.output, 'precision', '精确度', precision);
    const autoOption = field.querySelector('[value="auto"]');
    autoOption.parentElement.prepend(autoOption);
    output.append(field,
      checkField(draft.output, 'axisLabel', '价格坐标上的标签', CS.getChart()?.getStyles().indicator.lastValueMark.show),
      checkField(draft.output, 'statusValues', '状态行中的值'));
  }

  function renderModal() {
    const def = defs[selectedKey];
    $('indModalTitle').textContent = def.title + '设置';
    body.replaceChildren();
    modalError.hidden = true;
    for (const control of tabs) {
      const on = control.dataset.tab === tab;
      control.setAttribute('aria-selected', String(on));
      control.classList.toggle('on', on);
      control.tabIndex = on ? 0 : -1;
      if (on) body.setAttribute('aria-labelledby', control.id);
    }
    if (tab === 'inputs') renderInputs(def);
    else if (tab === 'styles') renderStyles(def);
    else {
      const group = block('在这些周期显示指标');
      for (const [level, label] of Object.entries(LEVELS)) group.append(checkField(draft.levels, level, label));
    }
    body.scrollTop = 0;
  }

  function validate() {
    const invalid = [...body.querySelectorAll('input[type="number"]')].find(el => !el.validity.valid);
    if (invalid) {
      modalError.textContent = '请填写有效的数值';
      modalError.hidden = false;
      invalid.reportValidity();
      return false;
    }
    return true;
  }

  function openModal(key) {
    closeManager();
    selectedKey = key;
    draft = clone(settings[key]);
    tab = 'inputs';
    renderModal();
    modal.hidden = false;
    restoreFocus = CS.focusModal(modal, closeModal, trigger);
  }

  function closeModal() {
    modal.hidden = true;
    restoreFocus?.();
    restoreFocus = null;
  }

  function activateTab(control) {
    if (!validate()) return;
    tab = control.dataset.tab;
    renderModal();
    control.focus();
  }

  for (const [i, control] of tabs.entries()) {
    control.onclick = () => activateTab(control);
    control.onkeydown = event => {
      const next = { ArrowLeft: (i + tabs.length - 1) % tabs.length, ArrowRight: (i + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
      if (next !== undefined) {
        event.preventDefault();
        activateTab(tabs[next]);
      }
    };
  }
  $('indModalClose').onclick = closeModal;
  $('indModalCancel').onclick = closeModal;
  modal.onclick = event => { if (event.target === modal) closeModal(); };
  $('indModalReset').onclick = () => {
    draft = defaultConfig(defs[selectedKey]);
    renderModal();
  };
  $('indModalApply').onclick = () => {
    if (!validate()) return;
    const { upper, lower } = draft.values;
    if (Number.isFinite(upper) && Number.isFinite(lower) && upper <= lower) {
      modalError.textContent = '上方参考值须大于下方参考值';
      modalError.hidden = false;
      return;
    }
    settings[selectedKey] = normalizeConfig(defs[selectedKey], draft);
    setVisible(selectedKey, true);
    closeModal();
  };

  initManager();
  window.addEventListener('resize', sync);
  CS.onEvent('customBarsApplied', queueMainLegendValues);
  CS.indicators = { attach, closeManager, refreshMainLegend: renderMainIndicatorLegend, toggleAllSubpanesHidden };
})();

