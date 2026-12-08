/* Custom KLineChart v9 overlay registrations + drawing tool catalog & SVG icons */
(() => {
  'use strict';

  const DEFAULT_STYLE = {
    color: '#2962ff',
    lineWidth: 1.5,
    lineStyle: 'solid', // 'solid' | 'dashed' | 'dotted'
    fillAlpha: 14,
  };

  const FIB_RET_LEVELS = [
    { r: 0, color: '#787b86' },
    { r: 0.236, color: '#f44336' },
    { r: 0.382, color: '#ff9800' },
    { r: 0.5, color: '#4caf50' },
    { r: 0.618, color: '#009688' },
    { r: 0.786, color: '#2196f3' },
    { r: 1, color: '#787b86' },
    { r: 1.272, color: '#9c27b0' },
    { r: 1.618, color: '#e91e63' },
    { r: 2.618, color: '#795548' },
  ];

  const FIB_EXT_LEVELS = [
    { r: 0, color: '#787b86' },
    { r: 0.382, color: '#ff9800' },
    { r: 0.618, color: '#26a69a' },
    { r: 1, color: '#434651' },
    { r: 1.272, color: '#9c27b0' },
    { r: 1.618, color: '#2962ff' },
    { r: 2, color: '#787b86' },
    { r: 2.618, color: '#787b86' },
  ];

  /* ---- C3a: exported default level sets (15-level fib + channel + stickers) ---- */
  const DEFAULT_FIB_RET_LEVELS = [
    { r: 0,     enabled: true,  color: '#787b86' },
    { r: 0.236, enabled: true,  color: '#f44336' },
    { r: 0.382, enabled: true,  color: '#ff9800' },
    { r: 0.5,   enabled: true,  color: '#4caf50' },
    { r: 0.618, enabled: true,  color: '#009688' },
    { r: 0.666, enabled: false, color: '#26a69a' },
    { r: 0.786, enabled: true,  color: '#2196f3' },
    { r: 1,     enabled: true,  color: '#787b86' },
    { r: 1.272, enabled: false, color: '#9c27b0' },
    { r: 1.382, enabled: false, color: '#ab47bc' },
    { r: 1.618, enabled: true,  color: '#e91e63' },
    { r: 2.272, enabled: false, color: '#795548' },
    { r: 2.414, enabled: false, color: '#8d6e63' },
    { r: 2.618, enabled: true,  color: '#795548' },
    { r: 4.236, enabled: false, color: '#546e7a' },
  ];

  const DEFAULT_FIB_EXT_LEVELS = [
    { r: 0,     enabled: true,  color: '#787b86' },
    { r: 0.236, enabled: true,  color: '#f44336' },
    { r: 0.382, enabled: true,  color: '#ff9800' },
    { r: 0.5,   enabled: false, color: '#4caf50' },
    { r: 0.618, enabled: true,  color: '#26a69a' },
    { r: 0.666, enabled: false, color: '#26a69a' },
    { r: 0.786, enabled: false, color: '#2196f3' },
    { r: 1,     enabled: true,  color: '#434651' },
    { r: 1.272, enabled: false, color: '#9c27b0' },
    { r: 1.382, enabled: false, color: '#ab47bc' },
    { r: 1.618, enabled: true,  color: '#2962ff' },
    { r: 2.272, enabled: false, color: '#795548' },
    { r: 2.414, enabled: false, color: '#8d6e63' },
    { r: 2.618, enabled: true,  color: '#787b86' },
    { r: 4.236, enabled: false, color: '#546e7a' },
  ];

  const DEFAULT_CHANNEL_LEVELS = [
    { r: -0.25, enabled: false, color: '#2962ff', style: 'dashed' },
    { r: 0,     enabled: true,  color: '#2962ff', style: 'solid'  },
    { r: 0.25,  enabled: false, color: '#2962ff', style: 'dashed' },
    { r: 0.5,   enabled: true,  color: '#2962ff', style: 'dashed' },
    { r: 0.75,  enabled: false, color: '#2962ff', style: 'dashed' },
    { r: 1,     enabled: true,  color: '#2962ff', style: 'solid'  },
    { r: 1.25,  enabled: false, color: '#2962ff', style: 'dashed' },
  ];

  const PATH_MARKERS = [
    { id: 'none', label: '无' },
    { id: 'arrow', label: '实心箭头' },
    { id: 'openArrow', label: '折线箭头' },
    { id: 'dot', label: '实心圆点' },
    { id: 'circle', label: '空心圆' },
    { id: 'diamond', label: '菱形' },
    { id: 'square', label: '方形' },
    { id: 'star', label: '星形' },
    { id: 'cross', label: '叉号' },
  ];

  const STICKER_DEFS = [
    { id: 'arrowUp',   label: '向上箭头' },
    { id: 'arrowDown', label: '向下箭头' },
    { id: 'star',      label: '星形'     },
    { id: 'check',     label: '勾选'     },
    { id: 'cross',     label: '叉号'     },
    { id: 'warning',   label: '警告'     },
    { id: 'flag',      label: '旗标'     },
    { id: 'flame',     label: '火焰'     },
    { id: 'target',    label: '目标'     },
    { id: 'crown',     label: '皇冠'     },
    { id: 'buyBadge',  label: '买入'     },
    { id: 'sellBadge', label: '卖出'     },
  ];

  function normalizeHex(val, fallback = '#2962ff') {
    if (typeof val !== 'string') return fallback;
    const s = val.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    }
    return fallback;
  }

  function hexToRgba(hex, alphaPct) {
    const clean = normalizeHex(hex, '#2962ff').slice(1);
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const a = Math.max(0, Math.min(1, Number(alphaPct ?? 14) / 100));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  function resolveStyle(overlay, fallbackColor = DEFAULT_STYLE.color) {
    const ext = (overlay && overlay.extendData) || {};
    const sLine = (overlay && overlay.styles && overlay.styles.line) || {};
    const color = normalizeHex(ext.color || sLine.color, fallbackColor);
    const lineWidth = Math.max(1, Math.min(6, Number(ext.lineWidth || sLine.size || DEFAULT_STYLE.lineWidth) || 1.5));
    const lineStyle = ext.lineStyle || (sLine.style === 'dashed'
      ? (Array.isArray(sLine.dashedValue) && sLine.dashedValue[0] <= 2 ? 'dotted' : 'dashed')
      : 'solid');
    const dashedValue = lineStyle === 'dotted' ? [2, 3] : [6, 4];
    const kfStyle = lineStyle === 'solid' ? 'solid' : 'dashed';
    let fillAlpha = DEFAULT_STYLE.fillAlpha;
    if (Number.isFinite(Number(ext.fillAlpha))) {
      const val = Number(ext.fillAlpha);
      fillAlpha = Math.max(0, Math.min(100, val > 0 && val <= 1 ? val * 100 : val));
    }
    const fillHex = normalizeHex(ext.fillColor || ext.bgColor || color, color);
    const fillColor = hexToRgba(fillHex, fillAlpha);
    return { ext, color, lineWidth, lineStyle, dashedValue, kfStyle, fillColor, fillAlpha };
  }

  function lineStyleObj(st, overrides = {}) {
    return {
      style: overrides.style || st.kfStyle,
      size: overrides.size ?? st.lineWidth,
      color: overrides.color || st.color,
      dashedValue: overrides.dashedValue || st.dashedValue,
      smooth: Boolean(overrides.smooth),
    };
  }

  function shapeText(st, x, y) {
    const ext = st.ext;
    const raw = ext.text;
    const text = typeof raw === 'object' ? raw?.content : raw;
    if (text == null || !String(text).trim()) return null;
    return {
      type: 'text', ignoreEvent: true,
      attrs: { x, y, text: String(text), align: ext.textAlignH || 'center', baseline: ext.textAlignV || 'middle' },
      styles: {
        style: 'fill', color: ext.textColor || raw?.color || st.color,
        size: ext.fontSize || raw?.size || 12, weight: ext.bold || raw?.bold ? '700' : '400',
      },
    };
  }

  function formatPrice(val, precision) {
    const num = Number(val);
    if (!Number.isFinite(num)) return '-';
    const dec = Math.max(0, Math.min(8, Number(precision?.price ?? window.ChartSite?.getPriceDecimals?.() ?? 2)));
    return num.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }

  function formatDuration(ms) {
    const abs = Math.abs(Number(ms) || 0);
    if (!abs) return '';
    const mins = Math.round(abs / 60000);
    if (mins < 60) return `${mins}分钟`;
    const hours = Math.round(abs / 3600000);
    if (hours < 48) return `${hours}小时`;
    const days = Math.round(abs / 86400000);
    if (days < 60) return `${days}天`;
    const months = Math.round((days / 30.4375) * 10) / 10;
    if (months < 24) return `${months}个月`;
    const years = Math.round((days / 365.25) * 10) / 10;
    return `${years}年`;
  }

  function measureSummary(overlay) {
    const pts = overlay?.points || [];
    if (pts.length < 2) return null;
    const p0 = pts[0];
    const p1 = pts[1];
    if (!Number.isFinite(p0?.value) || !Number.isFinite(p1?.value)) return null;
    const diff = p1.value - p0.value;
    const pct = p0.value !== 0 ? (diff / p0.value) * 100 : 0;
    const bars = p0.dataIndex != null && p1.dataIndex != null
      ? Math.abs(Math.round(p1.dataIndex) - Math.round(p0.dataIndex)) + 1
      : null;
    const dur = p0.timestamp != null && p1.timestamp != null
      ? formatDuration(p1.timestamp - p0.timestamp)
      : '';
    return { diff, pct, bars, dur };
  }

  function levelY(yAxis, val, fallbackY) {
    if (yAxis && typeof yAxis.convertToPixel === 'function' && Number.isFinite(val)) {
      const y = yAxis.convertToPixel(val);
      if (Number.isFinite(y)) return y;
    }
    return fallbackY;
  }

  function normRect(x1, y1, x2, y2) {
    return {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      width: Math.abs(x2 - x1),
      height: Math.abs(y2 - y1),
    };
  }

  /* ---------------- register custom KLineChart v9 overlays ---------------- */

  // Keep validation local to this catalog, including later replacement registrations.
  function registerOverlay(definition) {
    const build = definition.createPointFigures;
    klinecharts.registerOverlay({
      ...definition,
      createPointFigures(args) {
        const coordinates = args?.coordinates;
        const bounding = args?.bounding;
        if (!Array.isArray(coordinates) || !coordinates.every(isPt)) return [];
        if (!bounding || !Number.isFinite(bounding.width) || !Number.isFinite(bounding.height)
          || bounding.width <= 0 || bounding.height <= 0) return [];
        return sanitizeFigures(build.call(this, args) || [], bounding);
      },
    });
  }

  registerOverlay({
    name: 'tvRect',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, bounding, overlay }) => {
      if (coordinates.length < 2) return [];
      const st = resolveStyle(overlay);
      const ext = st.ext;
      const r = normRect(coordinates[0].x, coordinates[0].y, coordinates[1].x, coordinates[1].y);
      const right = r.x + r.width;
      if (ext.extend === 'left' || ext.extend === 'both') r.x = Math.min(0, r.x);
      r.width = (ext.extend === 'right' || ext.extend === 'both' ? Math.max(bounding.width, right) : right) - r.x;
      const figs = [
        {
          type: 'rect',
          attrs: r,
          styles: {
            style: ext.showBackground !== false ? 'stroke_fill' : 'stroke',
            color: st.fillColor,
            borderColor: st.color,
            borderSize: st.lineWidth,
            borderStyle: st.kfStyle,
            borderDashedValue: st.dashedValue,
            borderRadius: 0,
          },
        },
      ];
      if (ext.showMidline) {
        const midStyle = ext.midlineStyle || 'dashed';
        const y = r.y + r.height / 2;
        figs.push({ type: 'line', attrs: { coordinates: [{ x: r.x, y }, { x: r.x + r.width, y }] },
          styles: lineStyleObj(st, { color: ext.midlineColor || st.color, style: midStyle === 'solid' ? 'solid' : 'dashed', dashedValue: midStyle === 'dotted' ? [2, 3] : [6, 4] }) });
      }
      const padX = Math.min(4, r.width / 2), padY = Math.min(4, r.height / 2);
      const tx = ext.textAlignH === 'left' ? r.x + padX : ext.textAlignH === 'right' ? r.x + r.width - padX : r.x + r.width / 2;
      const ty = ext.textAlignV === 'top' ? r.y + padY : ext.textAlignV === 'bottom' ? r.y + r.height - padY : r.y + r.height / 2;
      const label = shapeText(st, tx, ty);
      if (label) figs.push(label);
      return figs;
    },
  });

  registerOverlay({
    name: 'tvTriangle',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const st = resolveStyle(overlay);
      if (coordinates.length === 2) {
        return [{ type: 'line', attrs: { coordinates }, styles: lineStyleObj(st) }];
      }
      const figs = [
        {
          type: 'polygon',
          attrs: { coordinates: coordinates.slice(0, 3) },
          styles: {
            style: st.ext.showBackground !== false ? 'stroke_fill' : 'stroke',
            color: st.fillColor,
            borderColor: st.color,
            borderSize: st.lineWidth,
            borderStyle: st.kfStyle,
            borderDashedValue: st.dashedValue,
          },
        },
      ];
      const label = shapeText(st, (coordinates[0].x + coordinates[1].x + coordinates[2].x) / 3, (coordinates[0].y + coordinates[1].y + coordinates[2].y) / 3);
      if (label) figs.push(label);
      return figs;
    },
  });

  registerOverlay({
    name: 'tvCircle',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const st = resolveStyle(overlay);
      const r = Math.max(4, Math.hypot(coordinates[1].x - coordinates[0].x, coordinates[1].y - coordinates[0].y));
      const figs = [
        {
          type: 'circle',
          attrs: { x: coordinates[0].x, y: coordinates[0].y, r },
          styles: {
            style: st.ext.showBackground !== false ? 'stroke_fill' : 'stroke',
            color: st.fillColor,
            borderColor: st.color,
            borderSize: st.lineWidth,
            borderStyle: st.kfStyle,
            borderDashedValue: st.dashedValue,
          },
        },
      ];
      const label = shapeText(st, coordinates[0].x, coordinates[0].y);
      if (label) figs.push(label);
      return figs;
    },
  });

  registerOverlay({
    name: 'tvCurve',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const st = resolveStyle(overlay);
      if (coordinates.length === 2) {
        return [{ type: 'line', attrs: { coordinates }, styles: lineStyleObj(st) }];
      }
      const [p0, p2, ctrl] = [coordinates[0], coordinates[2], coordinates[1]];
      const pts = [];
      const steps = 28;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const inv = 1 - t;
        pts.push({
          x: inv * inv * p0.x + 2 * inv * t * ctrl.x + t * t * p2.x,
          y: inv * inv * p0.y + 2 * inv * t * ctrl.y + t * t * p2.y,
        });
      }
      return [
        { type: 'line', attrs: { coordinates: [p0, ctrl, p2] }, styles: { style: 'dashed', size: 1, color: '#9ca3af', dashedValue: [3, 3] } },
        { type: 'line', attrs: { coordinates: pts }, styles: lineStyleObj(st) },
      ];
    },
  });

  function arrowHead(from, to, size = 8) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy);
    if (len < 6) return null;
    const ux = dx / len;
    const uy = dy / len;
    const px = -uy;
    const py = ux;
    return [
      { x: to.x, y: to.y },
      { x: to.x - ux * size + px * (size * 0.45), y: to.y - uy * size + py * (size * 0.45) },
      { x: to.x - ux * size - px * (size * 0.45), y: to.y - uy * size - py * (size * 0.45) },
    ];
  }

  function buildPathMarkerFigures(type, from, to, size, color, lineWidth) {
    if (type === 'none' || !to) return [];
    const dx = to.x - from.x, dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    const ux = length > 0 ? dx / length : 1;
    const uy = length > 0 ? dy / length : 0;
    const point = (along, across) => ({ x: to.x + ux * along - uy * across, y: to.y + uy * along + ux * across });
    const polygon = (coordinates) => ({ type: 'polygon', attrs: { coordinates }, styles: { style: 'fill', color } });
    const line = (coordinates) => ({ type: 'line', attrs: { coordinates }, styles: { style: 'solid', color, size: lineWidth } });
    switch (type) {
      case 'arrow': return [polygon([to, point(-size, size * 0.45), point(-size, -size * 0.45)])];
      case 'openArrow': return [line([point(-size, size * 0.45), to, point(-size, -size * 0.45)])];
      case 'dot':
      case 'circle': return [{ type: 'circle', attrs: { x: to.x, y: to.y, r: size * (type === 'dot' ? 0.36 : 0.38) }, styles: type === 'dot'
        ? { style: 'fill', color }
        : { style: 'stroke_fill', color: '#FFFDEA', borderColor: color, borderSize: lineWidth, borderStyle: 'solid' } }];
      case 'diamond': return [polygon([point(size * 0.5, 0), point(0, size * 0.5), point(-size * 0.5, 0), point(0, -size * 0.5)])];
      case 'square': return [polygon([point(size * 0.38, size * 0.38), point(-size * 0.38, size * 0.38), point(-size * 0.38, -size * 0.38), point(size * 0.38, -size * 0.38)])];
      case 'star': return [polygon(Array.from({ length: 10 }, (_, i) => {
        const angle = i * Math.PI / 5;
        const radius = size * (i % 2 === 0 ? 0.5 : 0.22);
        return point(Math.cos(angle) * radius, Math.sin(angle) * radius);
      }))];
      case 'cross': return [line([point(-size * 0.35, -size * 0.35), point(size * 0.35, size * 0.35)]), line([point(-size * 0.35, size * 0.35), point(size * 0.35, -size * 0.35)])];
      default: return [];
    }
  }

  function pathMarkerFigures(coordinates, st, defaultEnd) {
    const ext = st.ext;
    const size = Math.max(6, Math.min(20, Number(ext.markerSize) || 10));
    const figs = [
      ...buildPathMarkerFigures(ext.startMarker || 'none', coordinates[1], coordinates[0], size, st.color, st.lineWidth),
      ...buildPathMarkerFigures(ext.endMarker || defaultEnd, coordinates.at(-2), coordinates.at(-1), size, st.color, st.lineWidth),
    ];
    if (Boolean(ext.nodeMarker)) {
      coordinates.slice(1, -1).forEach((p) => figs.push({ type: 'circle', attrs: { x: p.x, y: p.y, r: Math.max(2.5, size * 0.28) }, styles: { style: 'fill', color: st.color } }));
    }
    return figs;
  }

  registerOverlay({
    name: 'tvPath',
    totalStep: 50,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const st = resolveStyle(overlay);
      const figs = [{ type: 'line', attrs: { coordinates }, styles: lineStyleObj(st) }];
      figs.push(...pathMarkerFigures(coordinates, st, 'arrow'));
      return figs;
    },
  });

  registerOverlay({
    name: 'tvBrush',
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const st = resolveStyle(overlay);
      return [{ type: 'line', attrs: { coordinates }, styles: lineStyleObj(st, { smooth: true }) }];
    },
  });

  registerOverlay({
    name: 'tvElliottWave',
    totalStep: 7,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 1) return [];
      const st = resolveStyle(overlay, '#1e88e5');
      const labels = ['(0)', '(1)', '(2)', '(3)', '(4)', '(5)'];
      const figs = [];
      if (coordinates.length >= 2) {
        figs.push({ type: 'line', attrs: { coordinates }, styles: lineStyleObj(st) });
      }
      const texts = coordinates.map((c, idx) => {
        const prev = coordinates[idx - 1];
        const next = coordinates[idx + 1];
        const isPeak = (prev && c.y <= prev.y) || (next && c.y <= next.y && (!prev || c.y <= prev.y));
        return {
          x: c.x,
          y: c.y + (isPeak ? -10 : 10),
          text: labels[idx] || String(idx),
          align: 'center',
          baseline: isPeak ? 'bottom' : 'top',
        };
      });
      figs.push({
        type: 'text',
        ignoreEvent: true,
        attrs: texts,
        styles: {
          style: 'fill',
          color: '#ffffff',
          backgroundColor: st.color,
          borderColor: st.color,
          borderSize: 0,
          borderRadius: 4,
          size: 11,
          weight: '600',
          paddingLeft: 4,
          paddingRight: 4,
          paddingTop: 2,
          paddingBottom: 2,
        },
      });
      return figs;
    },
  });

  registerOverlay({
    name: 'tvHeadShoulders',
    totalStep: 8,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 1) return [];
      const st = resolveStyle(overlay, '#7e57c2');
      const labels = ['A', '左肩', '颈1', '头部', '颈2', '右肩', 'B'];
      const figs = [];
      if (coordinates.length >= 2) {
        figs.push({ type: 'line', attrs: { coordinates }, styles: lineStyleObj(st) });
      }
      if (coordinates.length >= 3) {
        figs.push({
          type: 'polygon',
          attrs: { coordinates: coordinates.slice(0, 3) },
          styles: { style: 'fill', color: st.fillColor },
        });
      }
      if (coordinates.length >= 5) {
        figs.push({
          type: 'polygon',
          attrs: { coordinates: coordinates.slice(2, 5) },
          styles: { style: 'fill', color: hexToRgba(st.color, Math.min(30, (st.ext.fillAlpha ?? 14) + 6)) },
        });
        // Neckline passing through P2 and P4
        const n1 = coordinates[2];
        const n2 = coordinates[4];
        const dx = n2.x - n1.x;
        let neckCoords = [n1, n2];
        if (Math.abs(dx) > 1) {
          const slope = (n2.y - n1.y) / dx;
          const xStart = coordinates[0].x - 20;
          const xEnd = (coordinates[6] ? coordinates[6].x : n2.x) + 40;
          neckCoords = [
            { x: xStart, y: n1.y + slope * (xStart - n1.x) },
            { x: xEnd, y: n1.y + slope * (xEnd - n1.x) },
          ];
        }
        figs.push({
          type: 'line',
          attrs: { coordinates: neckCoords },
          styles: { style: 'dashed', size: st.lineWidth, color: '#f23645', dashedValue: [5, 4] },
        });
      }
      if (coordinates.length >= 7) {
        figs.push({
          type: 'polygon',
          attrs: { coordinates: coordinates.slice(4, 7) },
          styles: { style: 'fill', color: st.fillColor },
        });
      }
      const texts = coordinates.map((c, idx) => {
        const up = idx === 1 || idx === 3 || idx === 5;
        return {
          x: c.x,
          y: c.y + (up ? -10 : 10),
          text: labels[idx] || String(idx),
          align: 'center',
          baseline: up ? 'bottom' : 'top',
        };
      });
      figs.push({
        type: 'text',
        ignoreEvent: true,
        attrs: texts,
        styles: {
          style: 'stroke_fill',
          color: st.color,
          backgroundColor: 'rgba(255,253,234,0.92)',
          borderColor: st.color,
          borderSize: 1,
          borderRadius: 4,
          size: 11,
          weight: '600',
          paddingLeft: 4,
          paddingRight: 4,
          paddingTop: 2,
          paddingBottom: 2,
        },
      });
      return figs;
    },
  });

  registerOverlay({
    name: 'tvFibRetracement',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, bounding, overlay, yAxis, precision }) => {
      if (coordinates.length < 2) return [];
      const pts = overlay.points || [];
      if (!Number.isFinite(pts[0]?.value) || !Number.isFinite(pts[1]?.value)) return [];
      const st = resolveStyle(overlay, '#787b86');
      const [c0, c1] = coordinates;
      const x1 = Math.min(c0.x, c1.x);
      const x2 = Math.max(c0.x, c1.x, Math.min(bounding.width - 12, x1 + 220));
      const v0 = pts[0].value;
      const v1 = pts[1].value;
      const span = v0 - v1;
      const ySpan = c0.y - c1.y;
      const customLevels = Array.isArray(st.ext.levels) ? st.ext.levels : FIB_RET_LEVELS;
      const figs = [
        {
          type: 'line',
          attrs: { coordinates: [c0, c1] },
          styles: { style: 'dashed', size: 1, color: '#787b86', dashedValue: [4, 4] },
        },
      ];
      let prevY = null;
      customLevels.forEach((lv, i) => {
        const val = v1 + span * lv.r;
        const y = levelY(yAxis, val, c1.y + ySpan * lv.r);
        const col = st.ext.color ? st.color : lv.color;
        if (prevY !== null && i % 2 === 1) {
          figs.push({
            type: 'rect',
            ignoreEvent: true,
            attrs: normRect(x1, prevY, x2, y),
            styles: { style: 'fill', color: hexToRgba(col, 6) },
          });
        }
        prevY = y;
        figs.push({
          type: 'line',
          attrs: { coordinates: [{ x: x1, y }, { x: x2, y }] },
          styles: lineStyleObj(st, { color: col, size: lv.r === 0 || lv.r === 1 ? Math.max(1.2, st.lineWidth) : 1 }),
        });
        figs.push({
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: x1 + 4,
            y: y - 2,
            text: `${lv.r} (${formatPrice(val, precision)})`,
            align: 'left',
            baseline: 'bottom',
          },
          styles: {
            style: 'fill',
            color: col,
            backgroundColor: 'rgba(255,253,234,0.82)',
            size: 11,
            weight: '500',
            paddingLeft: 3,
            paddingRight: 3,
            paddingTop: 1,
            paddingBottom: 1,
          },
        });
      });
      return figs;
    },
  });

  registerOverlay({
    name: 'tvFibExtension',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, bounding, overlay, yAxis, precision }) => {
      if (coordinates.length < 2) return [];
      const st = resolveStyle(overlay, '#787b86');
      const pts = overlay.points || [];
      const figs = [
        {
          type: 'line',
          attrs: { coordinates: coordinates.slice(0, 3) },
          styles: { style: 'dashed', size: 1, color: '#787b86', dashedValue: [4, 4] },
        },
      ];
      if (coordinates.length < 3 || !Number.isFinite(pts[0]?.value) || !Number.isFinite(pts[1]?.value) || !Number.isFinite(pts[2]?.value)) {
        return figs;
      }
      const c2 = coordinates[2];
      const baseMove = pts[1].value - pts[0].value;
      const yMove = coordinates[1].y - coordinates[0].y;
      const x1 = Math.max(0, Math.min(c2.x, bounding.width - 140));
      const x2 = Math.max(x1 + 180, bounding.width - 10);
      const labelX = Math.min(bounding.width - 70, (x1 + x2) / 2);
      const customLevels = Array.isArray(st.ext.levels) ? st.ext.levels : FIB_EXT_LEVELS;
      customLevels.forEach((lv) => {
        const val = pts[2].value + baseMove * lv.r;
        const y = levelY(yAxis, val, c2.y + yMove * lv.r);
        const col = st.ext.color ? st.color : lv.color;
        figs.push({
          type: 'line',
          attrs: { coordinates: [{ x: x1, y }, { x: x2, y }] },
          styles: lineStyleObj(st, { color: col, size: lv.r === 1 || lv.r === 1.618 ? Math.max(1.2, st.lineWidth) : 1 }),
        });
        figs.push({
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: labelX,
            y: y - 2,
            text: `${lv.r} (${formatPrice(val, precision)})`,
            align: 'center',
            baseline: 'bottom',
          },
          styles: {
            style: 'fill',
            color: col,
            backgroundColor: 'rgba(255,253,234,0.86)',
            size: 11,
            weight: '500',
            paddingLeft: 4,
            paddingRight: 4,
            paddingTop: 1,
            paddingBottom: 1,
          },
        });
      });
      return figs;
    },
  });

  function renderRangeFigures(coordinates, overlay, precision, defaultColor) {
    if (coordinates.length < 2) return [];
    const st = resolveStyle(overlay, defaultColor);
    const [c0, c1] = coordinates;
    const summary = measureSummary(overlay);
    const up = (summary?.diff ?? (c1.y <= c0.y ? 1 : -1)) >= 0;
    const boxColor = st.ext.color ? st.color : (up ? '#2962ff' : '#f23645');
    const r = normRect(c0.x, c0.y, c1.x, c1.y);
    const figs = [
      {
        type: 'rect',
        attrs: r,
        styles: {
          style: 'stroke_fill',
          color: hexToRgba(boxColor, 14),
          borderColor: boxColor,
          borderSize: st.lineWidth,
          borderStyle: 'solid',
        },
      },
      {
        type: 'line',
        attrs: [
          { coordinates: [{ x: r.x + r.width / 2, y: r.y }, { x: r.x + r.width / 2, y: r.y + r.height }] },
          { coordinates: [{ x: r.x, y: r.y + r.height / 2 }, { x: r.x + r.width, y: r.y + r.height / 2 }] },
        ],
        styles: { style: 'dashed', size: 1, color: boxColor, dashedValue: [3, 3] },
      },
    ];
    if (summary) {
      const sign = summary.diff >= 0 ? '+' : '';
      const line1 = `${sign}${formatPrice(summary.diff, precision)} (${sign}${summary.pct.toFixed(2)}%)`;
      const parts = [];
      if (summary.bars != null) parts.push(`${summary.bars}根`);
      if (summary.dur) parts.push(summary.dur);
      const label = parts.length ? `${line1} · ${parts.join(' ')}` : line1;
      figs.push({
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: r.x + r.width / 2,
          y: up ? Math.max(22, r.y - 6) : r.y + r.height + 6,
          text: label,
          align: 'center',
          baseline: up ? 'bottom' : 'top',
        },
        styles: {
          style: 'fill',
          color: '#ffffff',
          backgroundColor: boxColor,
          borderRadius: 4,
          size: 11,
          weight: '600',
          paddingLeft: 8,
          paddingRight: 8,
          paddingTop: 4,
          paddingBottom: 4,
        },
      });
    }
    return figs;
  }

  registerOverlay({
    name: 'tvPriceRange',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay, precision }) =>
      renderRangeFigures(coordinates, overlay, precision, '#2962ff'),
  });

  registerOverlay({
    name: 'tvRuler',
    totalStep: 3,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay, precision }) =>
      renderRangeFigures(coordinates, overlay, precision, '#2962ff'),
  });

  function renderPosition(isLong, { coordinates, overlay, precision }) {
    if (coordinates.length < 2) return [];
    const pts = overlay.points || [];
    const c0 = coordinates[0];
    const c1 = coordinates[1];
    const c2 = coordinates[2] || {
      x: c1.x,
      y: c0.y - (c1.y - c0.y) * 2,
    };
    const v0 = pts[0]?.value;
    const v1 = pts[1]?.value;
    const v2 = pts[2]?.value ?? (Number.isFinite(v0) && Number.isFinite(v1) ? v0 + (v0 - v1) * 2 : undefined);

    const xLeft = Math.min(c0.x, c1.x, c2.x);
    const xRight = Math.max(xLeft + 80, c0.x, c1.x, c2.x);
    const profitRect = normRect(xLeft, c0.y, xRight, c2.y);
    const lossRect = normRect(xLeft, c0.y, xRight, c1.y);
    const figs = [
      {
        type: 'rect',
        attrs: profitRect,
        styles: { style: 'stroke_fill', color: 'rgba(8, 153, 129, 0.2)', borderColor: '#089981', borderSize: 1, borderStyle: 'solid' },
      },
      {
        type: 'rect',
        attrs: lossRect,
        styles: { style: 'stroke_fill', color: 'rgba(242, 54, 69, 0.2)', borderColor: '#f23645', borderSize: 1, borderStyle: 'solid' },
      },
      {
        type: 'line',
        attrs: { coordinates: [{ x: xLeft, y: c0.y }, { x: xRight, y: c0.y }] },
        styles: { style: 'dashed', size: 1.4, color: '#434651', dashedValue: [4, 3] },
      },
    ];
    if (Number.isFinite(v0) && Number.isFinite(v1) && Number.isFinite(v2) && v0 !== 0) {
      const tpDiff = isLong ? v2 - v0 : v0 - v2;
      const slDiff = isLong ? v0 - v1 : v1 - v0;
      const tpPct = (tpDiff / v0) * 100;
      const slPct = (slDiff / v0) * 100;
      const rr = Math.abs(slDiff) > 0 ? (Math.abs(tpDiff) / Math.abs(slDiff)).toFixed(2) : '∞';
      const cx = (xLeft + xRight) / 2;
      figs.push({
        type: 'text',
        ignoreEvent: true,
        attrs: [
          {
            x: cx,
            y: Math.min(c0.y, c2.y) + 4,
            text: `目标 ${formatPrice(v2, precision)} (${tpPct >= 0 ? '+' : ''}${tpPct.toFixed(2)}%)`,
            align: 'center',
            baseline: 'top',
          },
        ],
        styles: { style: 'fill', color: '#ffffff', backgroundColor: '#089981', borderRadius: 3, size: 11, weight: '600', paddingLeft: 6, paddingRight: 6, paddingTop: 2, paddingBottom: 2 },
      });
      figs.push({
        type: 'text',
        ignoreEvent: true,
        attrs: [
          {
            x: cx,
            y: c0.y,
            text: `${isLong ? '做多' : '做空'} 盈亏比 1 : ${rr}`,
            align: 'center',
            baseline: 'middle',
          },
        ],
        styles: { style: 'fill', color: '#ffffff', backgroundColor: '#434651', borderRadius: 3, size: 11, weight: '600', paddingLeft: 6, paddingRight: 6, paddingTop: 2, paddingBottom: 2 },
      });
      figs.push({
        type: 'text',
        ignoreEvent: true,
        attrs: [
          {
            x: cx,
            y: Math.max(c0.y, c1.y) - 4,
            text: `止损 ${formatPrice(v1, precision)} (-${Math.abs(slPct).toFixed(2)}%)`,
            align: 'center',
            baseline: 'bottom',
          },
        ],
        styles: { style: 'fill', color: '#ffffff', backgroundColor: '#f23645', borderRadius: 3, size: 11, weight: '600', paddingLeft: 6, paddingRight: 6, paddingTop: 2, paddingBottom: 2 },
      });
    }
    return figs;
  }

  registerOverlay({
    name: 'tvLongPosition',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: (args) => renderPosition(true, args),
  });

  registerOverlay({
    name: 'tvShortPosition',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: (args) => renderPosition(false, args),
  });

  registerOverlay({
    name: 'tvCallout',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay, precision }) => {
      if (coordinates.length < 1) return [];
      const st = resolveStyle(overlay, '#7e57c2');
      const p0 = coordinates[0];
      const p1 = coordinates[1] || { x: p0.x + 28, y: p0.y - 26 };
      const label = (st.ext.text && String(st.ext.text).trim())
        ? String(st.ext.text)
        : formatPrice(overlay.points?.[0]?.value, precision);
      return [
        {
          type: 'line',
          attrs: { coordinates: [p0, p1] },
          styles: lineStyleObj(st, { size: Math.max(1.2, st.lineWidth) }),
        },
        {
          type: 'circle',
          ignoreEvent: true,
          attrs: { x: p0.x, y: p0.y, r: 3.5 },
          styles: { style: 'fill', color: st.color },
        },
        {
          type: 'text',
          attrs: { x: p1.x, y: p1.y, text: label, align: 'center', baseline: 'middle' },
          styles: {
            style: 'stroke_fill',
            color: '#ffffff',
            backgroundColor: st.color,
            borderColor: '#ffffff',
            borderSize: 1,
            borderRadius: 6,
            size: 12,
            weight: '600',
            paddingLeft: 8,
            paddingRight: 8,
            paddingTop: 4,
            paddingBottom: 4,
          },
        },
      ];
    },
  });

  registerOverlay({
    name: 'tvText',
    totalStep: 2,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (!coordinates.length) return [];
      const st = resolveStyle(overlay, '#131722');
      const text = (st.ext.text && String(st.ext.text).trim()) ? String(st.ext.text) : '双击编辑文字';
      return [
        {
          type: 'text',
          attrs: { x: coordinates[0].x, y: coordinates[0].y, text, align: 'left', baseline: 'middle' },
          styles: {
            style: 'stroke_fill',
            color: st.color,
            backgroundColor: 'rgba(255,253,234,0.92)',
            borderColor: hexToRgba(st.color, 35),
            borderSize: 1,
            borderRadius: 4,
            size: 13,
            weight: '600',
            paddingLeft: 7,
            paddingRight: 7,
            paddingTop: 4,
            paddingBottom: 4,
          },
        },
      ];
    },
  });

  registerOverlay({
    name: 'tvTrendAngle',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const st = resolveStyle(overlay, '#2962ff');
      const [c0, c1] = coordinates;
      const dx = c1.x - c0.x;
      const dy = c1.y - c0.y;
      const len = Math.hypot(dx, dy);
      const baseLen = Math.max(54, Math.abs(dx));
      const ang = Math.atan2(dy, dx);
      const deg = (-ang * 180) / Math.PI;
      const r = Math.max(18, Math.min(44, len * 0.45));
      const startA = ang < 0 ? ang : 0;
      const endA = ang < 0 ? 0 : ang;
      const figs = [
        { type: 'line', attrs: { coordinates: [c0, c1] }, styles: lineStyleObj(st) },
        {
          type: 'line',
          attrs: { coordinates: [c0, { x: c0.x + baseLen, y: c0.y }] },
          styles: { style: 'dashed', size: 1, color: '#787b86', dashedValue: [3, 3] },
        },
      ];
      if (len > 12 && Math.abs(deg) <= 95) {
        figs.push({
          type: 'arc',
          attrs: { x: c0.x, y: c0.y, r, startAngle: startA, endAngle: endA },
          styles: { style: 'solid', size: 1.2, color: st.color },
        });
      }
      figs.push({
        type: 'text',
        ignoreEvent: true,
        attrs: { x: c0.x + r + 8, y: c0.y + (dy <= 0 ? -6 : 6), text: `${deg.toFixed(1)}°`, align: 'left', baseline: dy <= 0 ? 'bottom' : 'top' },
        styles: { style: 'fill', color: st.color, backgroundColor: 'rgba(255,253,234,0.88)', size: 11, weight: '600', paddingLeft: 4, paddingRight: 4, paddingTop: 1, paddingBottom: 1 },
      });
      return figs;
    },
  });

  registerOverlay({
    name: 'tvFlagMark',
    totalStep: 2,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (!coordinates.length) return [];
      const st = resolveStyle(overlay, '#f23645');
      const { x, y } = coordinates[0];
      return [
        {
          type: 'line',
          attrs: { coordinates: [{ x, y }, { x, y: y - 24 }] },
          styles: { style: 'solid', size: 1.6, color: '#131722' },
        },
        {
          type: 'polygon',
          attrs: { coordinates: [{ x, y: y - 24 }, { x: x + 16, y: y - 18 }, { x, y: y - 12 }] },
          styles: { style: 'fill', color: st.color },
        },
      ];
    },
  });

  /* =====================================================================
   * B2: extended TradingView-style overlays (helpers)
   * Every new overlay goes through reg(): it validates the coordinates,
   * catches render exceptions and strips figures with non-finite attrs.
   * ===================================================================== */

  const B2 = { renderErrors: 0, lastError: '' };
  const FIN = Number.isFinite;
  const isPt = (p) => !!p && FIN(p.x) && FIN(p.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const LINE_DEFAULTS = { style: 'solid', size: 1, color: '#2962ff', dashedValue: [4, 4], smooth: false };
  const UP_COLOR = '#089981';
  const DOWN_COLOR = '#f23645';
  const CANVAS_BG = 'rgba(255,253,234,0.9)';

  function fullLine(color, size = 1, style = 'solid', dashedValue = [4, 4], smooth = false) {
    return {
      style: style === 'dashed' ? 'dashed' : 'solid',
      size: FIN(size) && size > 0 ? size : 1,
      color: color || LINE_DEFAULTS.color,
      dashedValue: Array.isArray(dashedValue) && dashedValue.length >= 2 ? dashedValue : [4, 4],
      smooth: Boolean(smooth),
    };
  }
  const dashedLine = (color, size = 1, dv = [4, 4]) => fullLine(color, size, 'dashed', dv);
  const stLine = (st, o = {}) => fullLine(o.color || st.color, o.size ?? st.lineWidth, o.style || st.kfStyle, o.dashedValue || st.dashedValue, o.smooth);
  const fillOnly = (color) => ({ style: 'fill', color });

  function polyStyle(st, fill, o = {}) {
    return {
      style: o.style || 'stroke_fill',
      color: fill ?? st.fillColor,
      borderColor: o.borderColor || st.color,
      borderSize: o.borderSize ?? st.lineWidth,
      borderStyle: o.borderStyle || st.kfStyle,
      borderDashedValue: st.dashedValue,
      borderRadius: o.borderRadius ?? 0,
    };
  }

  function labelStyle(color, bg, o = {}) {
    return {
      style: o.style || 'fill',
      color,
      backgroundColor: bg || 'transparent',
      borderColor: o.borderColor || bg || 'transparent',
      borderSize: o.borderSize ?? 0,
      borderStyle: 'solid',
      borderDashedValue: [2, 2],
      borderRadius: o.radius ?? 3,
      size: o.size || 11,
      weight: o.weight || '600',
      paddingLeft: o.px ?? 5,
      paddingRight: o.px ?? 5,
      paddingTop: o.py ?? 2,
      paddingBottom: o.py ?? 2,
    };
  }
  const boxLabel = (color, o = {}) => labelStyle(color, CANVAS_BG, { borderColor: color, borderSize: 1, style: 'stroke_fill', size: 10, weight: '500', px: 4, py: 1, ...o });

  function textFig(x, y, text, styles, o = {}) {
    return {
      type: 'text',
      ignoreEvent: o.ignoreEvent !== false,
      attrs: { x, y, text: String(text), align: o.align || 'left', baseline: o.baseline || 'middle' },
      styles,
    };
  }

  function finiteAttr(type, a) {
    if (!a || typeof a !== 'object') return false;
    switch (type) {
      case 'line': return Array.isArray(a.coordinates) && a.coordinates.length >= 2 && a.coordinates.every(isPt);
      case 'polygon': return Array.isArray(a.coordinates) && a.coordinates.length >= 3 && a.coordinates.every(isPt);
      case 'rect':
      case 'csImage': return FIN(a.x) && FIN(a.y) && FIN(a.width) && FIN(a.height) && a.width >= 0 && a.height >= 0;
      case 'circle': return FIN(a.x) && FIN(a.y) && FIN(a.r) && a.r > 0;
      case 'arc': return FIN(a.x) && FIN(a.y) && FIN(a.r) && a.r > 0 && FIN(a.startAngle) && FIN(a.endAngle);
      case 'stickerGlyph': return FIN(a.x) && FIN(a.y) && FIN(a.sz) && a.sz > 0;
      case 'text':
      case 'rectText': return FIN(a.x) && FIN(a.y) && a.text != null && String(a.text).length > 0;
      default: return false;
    }
  }

  function safeFigureAttrs(type, attrs, bounding) {
    const lo = -bounding.width * 2, hi = bounding.width * 3;
    const inside = (p) => p.x >= lo && p.x <= hi;
    const atX = (a, b, x) => ({ x, y: a.y + (b.y - a.y) * ((x - a.x) / (b.x - a.x)) });
    if (type === 'line') {
      const points = attrs.coordinates;
      if (points.every(inside)) return [attrs];
      const segments = [];
      let path = [];
      for (let i = 1; i < points.length; i++) {
        let a = points[i - 1], b = points[i];
        if ((a.x < lo && b.x < lo) || (a.x > hi && b.x > hi)) {
          if (path.length >= 2) segments.push({ ...attrs, coordinates: path });
          path = [];
          continue;
        }
        const start = inside(a) ? a : atX(a, b, a.x < lo ? lo : hi);
        const end = inside(b) ? b : atX(a, b, b.x < lo ? lo : hi);
        if (!path.length) path.push(start);
        path.push(end);
        if (!inside(b)) {
          segments.push({ ...attrs, coordinates: path });
          path = [];
        }
      }
      if (path.length >= 2) segments.push({ ...attrs, coordinates: path });
      return segments;
    }
    if (type === 'polygon') {
      let points = attrs.coordinates;
      for (const [edge, keep] of [[lo, (p) => p.x >= lo], [hi, (p) => p.x <= hi]]) {
        const clipped = [];
        for (let i = 0; i < points.length; i++) {
          const a = points[(i + points.length - 1) % points.length], b = points[i];
          if (keep(a) !== keep(b)) clipped.push(atX(a, b, edge));
          if (keep(b)) clipped.push(b);
        }
        points = clipped;
      }
      return points.length >= 3 ? [{ ...attrs, coordinates: points }] : [];
    }
    if (type === 'rect') {
      // Intersect both edges; clamping only the origin invents large filled boxes.
      const x = Math.max(lo, attrs.x), right = Math.min(hi, attrs.x + attrs.width);
      return right >= x ? [{ ...attrs, x, width: right - x }] : [];
    }
    return [attrs];
  }

  function sanitizeFigures(figs, bounding) {
    const out = [];
    for (const f of figs) {
      if (!f || !f.type) continue;
      let attrs = f.attrs;
      if (Array.isArray(attrs)) {
        attrs = attrs.filter((a) => finiteAttr(f.type, a));
        if (!attrs.length) continue;
      } else if (!finiteAttr(f.type, attrs)) {
        continue;
      }
      if (bounding) {
        const safe = (Array.isArray(attrs) ? attrs : [attrs])
          .flatMap((a) => safeFigureAttrs(f.type, a, bounding))
          .filter((a) => finiteAttr(f.type, a));
        if (!safe.length) continue;
        attrs = Array.isArray(attrs) || safe.length > 1 ? safe : safe[0];
      }
      let styles = f.styles;
      if (f.type === 'line' || f.type === 'arc') {
        const s = { ...LINE_DEFAULTS, ...(styles || {}) };
        if (!Array.isArray(s.dashedValue) || s.dashedValue.length < 2) s.dashedValue = [4, 4];
        if (!FIN(s.size) || s.size <= 0) s.size = 1;
        s.smooth = Boolean(s.smooth);
        styles = s;
      }
      out.push({ ...f, attrs, styles });
    }
    return out;
  }

  const NEW_OVERLAYS = [];
  function reg(name, totalStep, minCoords, build, extra = {}) {
    NEW_OVERLAYS.push(name);
    registerOverlay({
      name,
      totalStep,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: true,
      ...extra,
      createPointFigures: (args) => {
        const coords = Array.isArray(args?.coordinates) ? args.coordinates : [];
        if (coords.length < minCoords || !coords.every(isPt)) return [];
        const bd = args.bounding;
        if (!bd || !(bd.width > 0) || !(bd.height > 0)) return [];
        try {
          return build(args, coords) || [];
        } catch (err) {
          B2.renderErrors += 1;
          B2.lastError = `${name}: ${String((err && err.stack) || err)}`;
          return [];
        }
      },
    });
  }

  /* ---------- data helpers (bars come from ChartSite.getDisplayBars) ---------- */

  function getBars() {
    try {
      const b = window.ChartSite?.getDisplayBars?.();
      if (Array.isArray(b) && b.length) return b;
    } catch (_) { /* fall through */ }
    try {
      const b = window.ChartSite?.getChart?.()?.getDataList?.();
      if (Array.isArray(b)) return b;
    } catch (_) { /* ignore */ }
    return [];
  }

  function bsearchTs(bars, ts) {
    let lo = 0;
    let hi = bars.length - 1;
    if (hi < 0 || !FIN(ts)) return null;
    if (ts <= bars[0].timestamp) return 0;
    if (ts >= bars[hi].timestamp) return hi;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (bars[m].timestamp <= ts) lo = m;
      else hi = m - 1;
    }
    return lo;
  }

  function pointIndex(overlay, i, coord, xAxis, bars) {
    const p = overlay?.points?.[i];
    if (p && FIN(p.timestamp) && bars.length) return bsearchTs(bars, p.timestamp);
    if (p && FIN(p.dataIndex)) return Math.round(p.dataIndex);
    if (coord && xAxis && typeof xAxis.convertFromPixel === 'function') {
      const v = xAxis.convertFromPixel(coord.x);
      if (FIN(v)) return Math.round(v);
    }
    return null;
  }

  const ptVal = (overlay, i) => {
    const v = overlay?.points?.[i]?.value;
    return FIN(v) ? v : null;
  };
  const xPix = (xAxis, idx) => {
    if (!xAxis || !FIN(idx)) return null;
    const v = xAxis.convertToPixel(idx);
    return FIN(v) ? v : null;
  };
  const yPix = (yAxis, val) => {
    if (!yAxis || !FIN(val)) return null;
    const v = yAxis.convertToPixel(val);
    return FIN(v) ? v : null;
  };

  const CALC_CACHE = new Map();
  function memo(key, fn) {
    if (CALC_CACHE.has(key)) return CALC_CACHE.get(key);
    const v = fn();
    CALC_CACHE.set(key, v);
    if (CALC_CACHE.size > 96) CALC_CACHE.delete(CALC_CACHE.keys().next().value);
    return v;
  }
  function barsKey(bars) {
    const last = bars[bars.length - 1];
    return `${bars.length}|${last?.timestamp}|${last?.close}|${last?.volume}|${bars[0]?.timestamp}|${bars[0]?.close}`;
  }

  function barStep(bars) {
    if (bars.length < 2) return 0;
    return memo(`step|${barsKey(bars)}`, () => {
      const diffs = [];
      for (let k = Math.max(1, bars.length - 60); k < bars.length; k++) {
        const d = bars[k].timestamp - bars[k - 1].timestamp;
        if (FIN(d) && d > 0) diffs.push(d);
      }
      diffs.sort((a, b) => a - b);
      return diffs.length ? diffs[diffs.length >> 1] : 0;
    });
  }

  function tsOfIndex(bars, idx) {
    if (!FIN(idx) || !bars.length) return null;
    const last = bars.length - 1;
    if (idx >= 0 && idx <= last) return bars[Math.round(idx)]?.timestamp ?? null;
    const step = barStep(bars);
    if (!step) return null;
    return idx > last ? bars[last].timestamp + (idx - last) * step : bars[0].timestamp + idx * step;
  }

  function sumVolume(bars, i0, i1) {
    if (!bars.length || i0 == null || i1 == null) return null;
    const lo = clamp(Math.min(i0, i1), 0, bars.length - 1);
    const hi = clamp(Math.max(i0, i1), 0, bars.length - 1);
    return memo(`vol|${barsKey(bars)}|${lo}|${hi}`, () => {
      let s = 0;
      for (let k = lo; k <= hi; k++) {
        const v = Number(bars[k]?.volume);
        if (FIN(v) && v > 0) s += v;
      }
      return s;
    });
  }

  /* ---------- formatters ---------- */

  function fmtPct(from, to) {
    if (!FIN(from) || !FIN(to) || from === 0) return '—';
    const p = ((to - from) / Math.abs(from)) * 100;
    return `${p >= 0 ? '+' : ''}${p.toFixed(2)}%`;
  }
  const fmtSigned = (diff, precision) => (FIN(diff) ? `${diff >= 0 ? '+' : ''}${formatPrice(diff, precision)}` : '—');
  function ratioOf(num, den) {
    if (!FIN(num) || !FIN(den) || Math.abs(den) < 1e-12) return null;
    return Math.abs(num) / Math.abs(den);
  }
  const fmtRatio = (r) => (r == null || !FIN(r) ? '—' : r.toFixed(3));
  function fmtVol(v) {
    if (!FIN(v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
    if (a >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
    return String(Math.round(v));
  }
  const TIME_FMTS = {};
  function fmtTime(ts, bars) {
    if (!FIN(ts)) return '';
    const daily = barStep(bars || []) >= 86400000 * 0.9;
    const k = daily ? 'd' : 't';
    try {
      TIME_FMTS[k] = TIME_FMTS[k] || new Intl.DateTimeFormat('zh-CN', daily
        ? { timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit' }
        : { timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      return TIME_FMTS[k].format(ts);
    } catch (_) {
      return '';
    }
  }

  function approxTextWidth(text, size = 12) {
    let w = 0;
    for (const ch of String(text)) w += ch.charCodeAt(0) > 0x2e80 ? size : size * 0.6;
    return w;
  }
  function wrapText(text, maxWidth, size, maxLines) {
    const out = [];
    for (const para of String(text ?? '').split(/\r?\n/)) {
      let line = '';
      for (const ch of para) {
        if (approxTextWidth(line + ch, size) > maxWidth && line) {
          out.push(line);
          line = ch;
        } else {
          line += ch;
        }
      }
      out.push(line);
      if (out.length >= maxLines) break;
    }
    const res = out.slice(0, maxLines).filter((l, i) => l || i === 0);
    return res.length ? res : [''];
  }
  const extText = (st, fallback) => (st.ext.text != null && String(st.ext.text).trim() ? String(st.ext.text) : fallback);

  /* ---------- geometry ---------- */

  function rayEnd(from, through, bounding) {
    const dx = through.x - from.x;
    const dy = through.y - from.y;
    const len = Math.hypot(dx, dy);
    if (!(len > 1e-6)) return null;
    const far = (bounding.width + bounding.height) * 2 + Math.abs(from.x) + Math.abs(from.y);
    return { x: from.x + (dx / len) * far, y: from.y + (dy / len) * far };
  }
  function rayFig(from, through, bounding, styles) {
    const e = rayEnd(from, through, bounding);
    return e ? { type: 'line', attrs: { coordinates: [from, e] }, styles } : null;
  }
  function normAngle(a) {
    let v = a % (Math.PI * 2);
    if (v > Math.PI) v -= Math.PI * 2;
    if (v <= -Math.PI) v += Math.PI * 2;
    return v;
  }
  function arcPoints(c, r0, r1, a0, sweep, n = 36) {
    const pts = [];
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const r = r0 + (r1 - r0) * t;
      const a = a0 + sweep * t;
      pts.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
    }
    return pts;
  }
  function circumcircle(a, b, c) {
    const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
    if (Math.abs(d) < 1e-6) return null;
    const a2 = a.x * a.x + a.y * a.y;
    const b2 = b.x * b.x + b.y * b.y;
    const c2 = c.x * c.x + c.y * c.y;
    const x = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
    const y = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
    const r = Math.hypot(a.x - x, a.y - y);
    return FIN(r) && r < 1e5 ? { x, y, r } : null;
  }
  const lineFig = (coordinates, styles, o = {}) => ({ type: 'line', ignoreEvent: Boolean(o.ignoreEvent), attrs: { coordinates }, styles });

  /** Card: rounded rect + stacked text lines. Returns figure array with `.box`. */
  function card(x, y, lines, o = {}) {
    const size = o.size || 11;
    const lh = size + 5;
    const padX = o.padX ?? 8;
    const padY = o.padY ?? 5;
    const items = lines.filter((l) => l != null && l !== '').map((l) => (typeof l === 'string' ? { text: l } : l)).filter((it) => it.text !== '');
    const figs = [];
    if (!items.length) {
      figs.box = { x, y, width: 0, height: 0 };
      return figs;
    }
    const w = Math.max(o.minWidth || 0, ...items.map((it) => approxTextWidth(it.text, it.size || size))) + padX * 2;
    const h = items.length * lh + padY * 2;
    let left = x;
    let top = y;
    const ax = o.anchorX || 'left';
    const ay = o.anchorY || 'middle';
    if (ax === 'center') left = x - w / 2;
    else if (ax === 'right') left = x - w;
    if (ay === 'middle') top = y - h / 2;
    else if (ay === 'bottom') top = y - h;
    const ev = o.ignoreEvent ?? true;
    figs.push({
      type: 'rect',
      ignoreEvent: ev,
      attrs: { x: left, y: top, width: w, height: h },
      styles: {
        style: 'stroke_fill',
        color: o.bg || '#ffffff',
        borderColor: o.border || '#e0e3eb',
        borderSize: 1,
        borderStyle: 'solid',
        borderDashedValue: [2, 2],
        borderRadius: o.radius ?? 4,
      },
    });
    items.forEach((it, k) => {
      const weight = it.weight || (k === 0 && o.firstBold !== false ? '600' : '400');
      figs.push(textFig(left + padX, top + padY + k * lh + lh / 2, it.text,
        labelStyle(it.color || o.color || '#131722', 'transparent', { size: it.size || size, weight, px: 0, py: 0, radius: 0 }),
        { ignoreEvent: ev }));
    });
    figs.box = { x: left, y: top, width: w, height: h };
    return figs;
  }

  function vertexLabels(coords, labels, color) {
    const attrs = coords.map((c, i) => {
      const prev = coords[i - 1];
      const next = coords[i + 1];
      let up;
      if (prev && next) {
        if (c.y <= Math.min(prev.y, next.y)) up = true;
        else if (c.y >= Math.max(prev.y, next.y)) up = false;
        else up = c.y < (prev.y + next.y) / 2;
      } else if (next) up = c.y < next.y;
      else if (prev) up = c.y < prev.y;
      else up = true;
      return { x: c.x, y: c.y + (up ? -9 : 9), text: labels[i] ?? '', align: 'center', baseline: up ? 'bottom' : 'top' };
    }).filter((a) => a.text);
    return { type: 'text', ignoreEvent: true, attrs, styles: labelStyle('#ffffff', color, { radius: 4, px: 4, py: 2 }) };
  }

  function dashRatio(figs, c, i, j, text, color) {
    if (!c[i] || !c[j]) return;
    figs.push(lineFig([c[i], c[j]], dashedLine(color, 1, [4, 3])));
    if (text) {
      const m = mid(c[i], c[j]);
      figs.push(textFig(m.x, m.y, text, boxLabel(color), { align: 'center' }));
    }
  }

  function arrowHeadPoly(from, to, size, color) {
    const head = arrowHead(from, to, size);
    return head ? { type: 'polygon', attrs: { coordinates: head }, styles: fillOnly(color) } : null;
  }

  /* ---------- analytics (memoised per bar set) ---------- */

  function linReg(bars, i0, i1) {
    const n = bars.length;
    if (n < 2 || i0 == null || i1 == null) return null;
    const lo = clamp(Math.min(i0, i1), 0, n - 1);
    const hi = clamp(Math.max(i0, i1), 0, n - 1);
    if (hi - lo < 1) return null;
    return memo(`reg|${barsKey(bars)}|${lo}|${hi}`, () => {
      let sx = 0; let sy = 0; let sxx = 0; let sxy = 0; let m = 0;
      for (let k = lo; k <= hi; k++) {
        const y = bars[k]?.close;
        if (!FIN(y)) continue;
        const x = k - lo;
        sx += x; sy += y; sxx += x * x; sxy += x * y; m++;
      }
      if (m < 2) return null;
      const den = m * sxx - sx * sx;
      if (Math.abs(den) < 1e-12) return null;
      const slope = (m * sxy - sx * sy) / den;
      const icpt = (sy - slope * sx) / m;
      let ss = 0;
      for (let k = lo; k <= hi; k++) {
        const y = bars[k]?.close;
        if (!FIN(y)) continue;
        const r = y - (icpt + slope * (k - lo));
        ss += r * r;
      }
      return { lo, hi, slope, icpt, sd: Math.sqrt(ss / m), at: (k) => icpt + slope * (k - lo) };
    });
  }

  function volumeProfile(bars, i0, i1, rows = 24) {
    const n = bars.length;
    if (!n || i0 == null || i1 == null) return null;
    const lo = clamp(Math.min(i0, i1), 0, n - 1);
    const hi = clamp(Math.max(i0, i1), 0, n - 1);
    return memo(`vp|${barsKey(bars)}|${lo}|${hi}|${rows}`, () => {
      let pmin = Infinity; let pmax = -Infinity; let totVol = 0;
      for (let k = lo; k <= hi; k++) {
        const b = bars[k];
        if (!b || !FIN(b.high) || !FIN(b.low)) continue;
        if (b.low < pmin) pmin = b.low;
        if (b.high > pmax) pmax = b.high;
        const v = Number(b.volume);
        if (FIN(v) && v > 0) totVol += v;
      }
      if (!FIN(pmin) || !FIN(pmax)) return null;
      if (!(pmax > pmin)) {
        const pad = Math.abs(pmax) * 0.001 || 1e-6;
        pmin -= pad;
        pmax += pad;
      }
      const step = (pmax - pmin) / rows;
      const up = new Array(rows).fill(0);
      const dn = new Array(rows).fill(0);
      const useCount = !(totVol > 0);
      for (let k = lo; k <= hi; k++) {
        const b = bars[k];
        if (!b || !FIN(b.high) || !FIN(b.low) || !FIN(b.close)) continue;
        const vol = Number(b.volume);
        const w = useCount ? 1 : (FIN(vol) && vol > 0 ? vol : 0);
        if (!w) continue;
        const bucket = (b.close >= (FIN(b.open) ? b.open : b.close)) ? up : dn;
        const blo = Math.max(pmin, b.low);
        const bhi = Math.min(pmax, b.high);
        const span = bhi - blo;
        if (!(span > 0)) {
          bucket[clamp(Math.floor((b.close - pmin) / step), 0, rows - 1)] += w;
          continue;
        }
        const r0 = clamp(Math.floor((blo - pmin) / step), 0, rows - 1);
        const r1 = clamp(Math.floor((bhi - pmin) / step), 0, rows - 1);
        for (let r = r0; r <= r1; r++) {
          const ov = Math.min(bhi, pmin + (r + 1) * step) - Math.max(blo, pmin + r * step);
          if (ov > 0) bucket[r] += (w * ov) / span;
        }
      }
      const totals = up.map((u, r) => u + dn[r]);
      let poc = 0;
      for (let r = 1; r < rows; r++) if (totals[r] > totals[poc]) poc = r;
      const total = totals.reduce((s, v) => s + v, 0);
      if (!(total > 0)) return null;
      let a = poc; let b2 = poc; let va = totals[poc];
      while (va < total * 0.7 && (a > 0 || b2 < rows - 1)) {
        const above = b2 < rows - 1 ? totals[b2 + 1] : -1;
        const below = a > 0 ? totals[a - 1] : -1;
        if (above >= below) { b2 += 1; va += above; } else { a -= 1; va += below; }
      }
      return {
        lo, hi, pmin, pmax, step, up, dn, totals, poc, max: totals[poc], useCount,
        vaLo: a, vaHi: b2, vaLow: pmin + a * step, vaHigh: pmin + (b2 + 1) * step, pocPrice: pmin + (poc + 0.5) * step,
      };
    });
  }

  function anchoredVwap(bars, start) {
    return memo(`vwap|${barsKey(bars)}|${start}`, () => {
      const values = [];
      let pv = 0; let vv = 0; let tp = 0; let n = 0;
      for (let k = start; k < bars.length; k++) {
        const b = bars[k];
        if (!b || !FIN(b.high) || !FIN(b.low) || !FIN(b.close)) { values.push(values.length ? values[values.length - 1] : NaN); continue; }
        const typical = (b.high + b.low + b.close) / 3;
        const vol = Number(b.volume);
        const w = FIN(vol) && vol > 0 ? vol : 0;
        pv += typical * w; vv += w; tp += typical; n += 1;
        values.push(vv > 0 ? pv / vv : tp / n);
      }
      return { start, values, usedVolume: vv > 0 };
    });
  }

  function hashStr(s) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }
  function mulberry32(seed) {
    let a = seed | 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  /** Deterministic brownian-bridge candles from v0 to v1 (same seed => same bars). */
  function ghostSeries(seed, n, v0, v1) {
    return memo(`ghost|${seed}|${n}|${v0}|${v1}`, () => {
      const rnd = mulberry32(seed);
      const gauss = () => { let s = 0; for (let i = 0; i < 4; i++) s += rnd(); return (s - 2) * 1.732; };
      const vol = Math.max((Math.abs(v1 - v0) / Math.sqrt(n)) * 0.9, Math.abs(v0) * 0.003, 1e-9);
      const w = [0];
      for (let k = 1; k <= n; k++) w.push(w[k - 1] + gauss() * vol);
      const closes = [];
      for (let k = 0; k <= n; k++) closes.push(v0 + ((v1 - v0) * k) / n + (w[k] - (k / n) * w[n]) * 0.7);
      const out = [];
      for (let k = 1; k <= n; k++) {
        const o = closes[k - 1];
        const c = closes[k];
        const span = vol * (0.3 + rnd() * 0.7);
        out.push({ o, c, h: Math.max(o, c) + span * rnd(), l: Math.min(o, c) - span * rnd() });
      }
      return out;
    });
  }

  /** Semi-transparent candles. list: [{idx,o,h,l,c}] */
  function candleFigs(list, xAxis, yAxis, barSpace, bounding, alpha = 38) {
    const half = Math.max(0.5, (FIN(barSpace?.gapBar) ? barSpace.gapBar : 4) / 2);
    const upBody = []; const dnBody = []; const upWick = []; const dnWick = [];
    for (const b of list) {
      const x = xPix(xAxis, b.idx);
      if (x == null || x < -20 || x > bounding.width + 20) continue;
      const yo = yPix(yAxis, b.o); const yc = yPix(yAxis, b.c);
      const yh = yPix(yAxis, b.h); const yl = yPix(yAxis, b.l);
      if (yo == null || yc == null || yh == null || yl == null) continue;
      const isUp = b.c >= b.o;
      (isUp ? upWick : dnWick).push({ coordinates: [{ x, y: yh }, { x, y: yl }] });
      (isUp ? upBody : dnBody).push({ x: x - half, y: Math.min(yo, yc), width: half * 2, height: Math.max(1, Math.abs(yo - yc)) });
    }
    const figs = [];
    if (upWick.length) figs.push({ type: 'line', ignoreEvent: true, attrs: upWick, styles: fullLine(hexToRgba(UP_COLOR, alpha + 20), 1) });
    if (dnWick.length) figs.push({ type: 'line', ignoreEvent: true, attrs: dnWick, styles: fullLine(hexToRgba(DOWN_COLOR, alpha + 20), 1) });
    if (upBody.length) figs.push({ type: 'rect', attrs: upBody, styles: fillOnly(hexToRgba(UP_COLOR, alpha)) });
    if (dnBody.length) figs.push({ type: 'rect', attrs: dnBody, styles: fillOnly(hexToRgba(DOWN_COLOR, alpha)) });
    return figs;
  }

  /* ---------- image figure (async cached) ---------- */

  const IMG_CACHE = new Map();
  let imgRedrawTimer = 0;
  function requestImageRedraw() {
    clearTimeout(imgRedrawTimer);
    imgRedrawTimer = setTimeout(() => {
      const chart = window.ChartSite?.getChart?.();
      if (!chart) return;
      try {
        for (const ov of window.ChartSite.getState().overlays || []) {
          if (ov.name !== 'tvImageStamp') continue;
          const inst = chart.getOverlayById(ov.id);
          if (inst) chart.overrideOverlay({ id: ov.id, extendData: { ...(inst.extendData || {}) } });
        }
      } catch (_) { /* chart re-initialising */ }
    }, 30);
  }
  function loadImage(src) {
    if (typeof src !== 'string' || !/^(https?:\/\/|data:image\/|\/)/i.test(src)) return null;
    let rec = IMG_CACHE.get(src);
    if (rec) return rec;
    rec = { img: new Image(), ok: false, failed: false };
    rec.img.decoding = 'async';
    rec.img.onload = () => { rec.ok = true; requestImageRedraw(); };
    rec.img.onerror = () => { rec.failed = true; requestImageRedraw(); };
    rec.img.src = src;
    IMG_CACHE.set(src, rec);
    if (IMG_CACHE.size > 40) IMG_CACHE.delete(IMG_CACHE.keys().next().value);
    return rec;
  }
  if (typeof klinecharts.registerFigure === 'function') {
    klinecharts.registerFigure({
      name: 'csImage',
      checkEventOn: (pt, a) => pt.x >= a.x && pt.x <= a.x + a.width && pt.y >= a.y && pt.y <= a.y + a.height,
      draw: (ctx, a) => {
        const rec = loadImage(a.src);
        if (!rec || !rec.ok) return;
        const iw = rec.img.naturalWidth;
        const ih = rec.img.naturalHeight;
        if (!(iw > 0 && ih > 0) || !(a.width > 0 && a.height > 0)) return;
        const s = Math.min(a.width / iw, a.height / ih);
        const w = iw * s;
        const h = ih * s;
        try { ctx.drawImage(rec.img, a.x + (a.width - w) / 2, a.y + (a.height - h) / 2, w, h); } catch (_) { /* decode race */ }
      },
    });
  }

  const FIB_COLORS = {
    0: '#787b86', 0.236: '#f44336', 0.25: '#f44336', 0.382: '#ff9800', 0.5: '#4caf50', 0.618: '#009688',
    0.75: '#2196f3', 0.786: '#2196f3', 1: '#787b86', 1.272: '#9c27b0', 1.618: '#e91e63', 2: '#787b86', 2.618: '#795548',
  };
  const RAY_COLORS = ['#f44336', '#ff9800', '#4caf50', '#009688', '#2962ff', '#2196f3', '#9c27b0', '#e91e63', '#795548'];
  /** Palette colours while the user keeps the tool default; a custom colour overrides all levels. */
  function levelColor(st, r, defColor) {
    const custom = st.ext.color && normalizeHex(st.ext.color) !== normalizeHex(defColor);
    return custom ? st.color : (FIB_COLORS[r] || st.color);
  }

  /* ---------------- B. trend: lines / channels / pitchforks ---------------- */

  reg('tvInfoLine', 3, 2, ({ overlay, precision, xAxis, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [a, b] = c;
    const bars = getBars();
    const v0 = ptVal(overlay, 0);
    const v1 = ptVal(overlay, 1);
    const i0 = pointIndex(overlay, 0, a, xAxis, bars);
    const i1 = pointIndex(overlay, 1, b, xAxis, bars);
    const figs = [lineFig([a, b], stLine(st))];
    const lines = [];
    if (v0 != null && v1 != null) lines.push({ text: `${fmtSigned(v1 - v0, precision)} (${fmtPct(v0, v1)})`, color: v1 >= v0 ? UP_COLOR : DOWN_COLOR });
    if (i0 != null && i1 != null) lines.push(`${Math.abs(i1 - i0)} 根K线`);
    if (dist(a, b) > 2) lines.push(`${((Math.atan2(-(b.y - a.y), b.x - a.x) * 180) / Math.PI).toFixed(1)}°`);
    figs.push(...card(b.x + 10, b.y, lines, { border: st.color, bounding }));
    return figs;
  });

  reg('tvCrossLine', 2, 1, ({ overlay, bounding, precision }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const p = c[0];
    const figs = [
      lineFig([{ x: 0, y: p.y }, { x: bounding.width, y: p.y }], stLine(st)),
      lineFig([{ x: p.x, y: 0 }, { x: p.x, y: bounding.height }], stLine(st)),
    ];
    const v = ptVal(overlay, 0);
    if (v != null) figs.push(textFig(bounding.width - 4, p.y - 3, formatPrice(v, precision), labelStyle('#ffffff', st.color), { align: 'right', baseline: 'bottom' }));
    const bars = getBars();
    const pt = overlay.points?.[0];
    const t = fmtTime(FIN(pt?.timestamp) ? pt.timestamp : tsOfIndex(bars, pt?.dataIndex), bars);
    if (t) figs.push(textFig(p.x + 4, bounding.height - 4, t, labelStyle('#ffffff', st.color), { align: 'left', baseline: 'bottom' }));
    return figs;
  });

  reg('tvRegressionTrend', 3, 2, ({ overlay, xAxis, yAxis, precision }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const bars = getBars();
    const r = linReg(bars, pointIndex(overlay, 0, c[0], xAxis, bars), pointIndex(overlay, 1, c[1], xAxis, bars));
    if (!r) return [lineFig([c[0], c[1]], dashedLine(st.color, 1))];
    const off = 2 * r.sd;
    const pt = (k, o) => ({ x: xPix(xAxis, k), y: yPix(yAxis, r.at(k) + o) });
    const cl = [pt(r.lo, 0), pt(r.hi, 0)];
    const up = [pt(r.lo, off), pt(r.hi, off)];
    const dn = [pt(r.lo, -off), pt(r.hi, -off)];
    return [
      { type: 'polygon', ignoreEvent: true, attrs: { coordinates: [up[0], up[1], dn[1], dn[0]] }, styles: fillOnly(st.fillColor) },
      lineFig(up, stLine(st)),
      lineFig(dn, stLine(st)),
      lineFig(cl, dashedLine(DOWN_COLOR, Math.max(1, st.lineWidth), [6, 4])),
      textFig((cl[1].x ?? NaN) + 4, cl[1].y ?? NaN, `±2σ ${formatPrice(off, precision)}`, boxLabel(st.color), { align: 'left' }),
    ];
  });

  reg('tvFlatChannel', 4, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [a, b] = c;
    if (c.length < 3) return [lineFig([a, b], stLine(st))];
    const y = c[2].y;
    const flat = [{ x: a.x, y }, { x: b.x, y }];
    return [
      { type: 'polygon', ignoreEvent: true, attrs: { coordinates: [a, b, flat[1], flat[0]] }, styles: fillOnly(st.fillColor) },
      lineFig([a, b], stLine(st)),
      lineFig(flat, stLine(st)),
      lineFig([mid(a, flat[0]), mid(b, flat[1])], dashedLine(st.color, 1, [4, 4]), { ignoreEvent: true }),
    ];
  });

  reg('tvDisjointChannel', 4, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [a, b] = c;
    if (c.length < 3) return [lineFig([a, b], stLine(st))];
    const s = { x: a.x, y: c[2].y };
    const e = { x: b.x, y: c[2].y - (b.y - a.y) };
    return [
      { type: 'polygon', ignoreEvent: true, attrs: { coordinates: [a, b, e, s] }, styles: fillOnly(st.fillColor) },
      lineFig([a, b], stLine(st)),
      lineFig([s, e], stLine(st)),
      lineFig([mid(a, s), mid(b, e)], dashedLine(st.color, 1, [4, 4]), { ignoreEvent: true }),
    ];
  });

  function pitchfork(c, bounding, st, schiff) {
    const [p0, p1] = c;
    if (c.length < 3) return [lineFig([p0, p1], stLine(st))];
    const p2 = c[2];
    const m = mid(p1, p2);
    const origin = schiff ? mid(p0, p1) : p0;
    const dx = m.x - origin.x;
    const dy = m.y - origin.y;
    const len = Math.hypot(dx, dy);
    const figs = [lineFig([p1, p2], stLine(st))];
    if (!(len > 1e-6)) return figs;
    const far = (bounding.width + bounding.height) * 2 + Math.abs(origin.x);
    const ext = (p) => ({ x: p.x + (dx / len) * far, y: p.y + (dy / len) * far });
    figs.unshift({ type: 'polygon', ignoreEvent: true, attrs: { coordinates: [p1, ext(p1), ext(p2), p2] }, styles: fillOnly(st.fillColor) });
    figs.push(lineFig([origin, ext(m)], stLine(st, { color: DOWN_COLOR })));
    figs.push(lineFig([p1, ext(p1)], stLine(st)));
    figs.push(lineFig([p2, ext(p2)], stLine(st)));
    if (schiff) figs.push(lineFig([p0, origin], dashedLine(st.color, 1, [3, 3])));
    return figs;
  }
  reg('tvPitchfork', 4, 2, ({ overlay, bounding }, c) => pitchfork(c, bounding, resolveStyle(overlay, '#2962ff'), false));
  reg('tvSchiffPitchfork', 4, 2, ({ overlay, bounding }, c) => pitchfork(c, bounding, resolveStyle(overlay, '#2962ff'), true));

  /* ---------------- C. fibonacci & gann ---------------- */

  const FIB_DEF = '#787b86';

  reg('tvFibChannel', 4, 2, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, FIB_DEF);
    const [a, b] = c;
    if (c.length < 3) return [lineFig([a, b], stLine(st))];
    const p = c[2];
    const dx = b.x - a.x;
    const baseY = Math.abs(dx) > 1e-6 ? a.y + ((b.y - a.y) * (p.x - a.x)) / dx : a.y;
    const off = p.y - baseY;
    const figs = [];
    let prev = null;
    for (const r of [0, 0.382, 0.5, 0.618, 1]) {
      const s = { x: a.x, y: a.y + off * r };
      const e = rayEnd(s, { x: b.x, y: b.y + off * r }, bounding) || { x: b.x, y: b.y + off * r };
      const col = levelColor(st, r, FIB_DEF);
      if (prev) figs.push({ type: 'polygon', ignoreEvent: true, attrs: { coordinates: [prev.s, prev.e, e, s] }, styles: fillOnly(hexToRgba(col, 7)) });
      figs.push(lineFig([s, e], stLine(st, { color: col, size: r === 0 || r === 1 ? Math.max(1.2, st.lineWidth) : 1 })));
      figs.push(textFig(s.x - 4, s.y, String(r), boxLabel(col), { align: 'right' }));
      prev = { s, e };
    }
    return figs;
  });

  reg('tvFibTimeZone', 3, 2, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [a, b] = c;
    const dx = b.x - a.x;
    const figs = [lineFig([a, b], dashedLine('#9ca3af', 1, [3, 3]))];
    const seq = Math.abs(dx) < 1 ? [0] : [0, 1, 2, 3, 5, 8, 13, 21];
    const lines = [];
    seq.forEach((f, k) => {
      const x = a.x + dx * f;
      if (x < -2 || x > bounding.width + 2) return;
      lines.push({ coordinates: [{ x, y: 0 }, { x, y: bounding.height }] });
      figs.push(textFig(x + 3, 14, String(f), boxLabel(RAY_COLORS[k % RAY_COLORS.length])));
    });
    if (lines.length) figs.unshift({ type: 'line', attrs: lines, styles: stLine(st) });
    return figs;
  });

  reg('tvFibSpeedFan', 3, 2, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, FIB_DEF);
    const [a, b] = c;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const figs = [{
      type: 'rect', ignoreEvent: true, attrs: normRect(a.x, a.y, b.x, b.y),
      styles: { style: 'stroke', color: 'transparent', borderColor: '#b2b5be', borderSize: 1, borderStyle: 'dashed', borderDashedValue: [3, 3] },
    }];
    for (const r of [0.25, 0.382, 0.5, 0.618, 0.75]) {
      const col = levelColor(st, r, FIB_DEF);
      const t1 = { x: b.x, y: a.y + dy * r };
      const t2 = { x: a.x + dx * r, y: b.y };
      figs.push(rayFig(a, t1, bounding, stLine(st, { color: col, size: 1 })));
      figs.push(rayFig(a, t2, bounding, stLine(st, { color: col, size: 1 })));
      figs.push(textFig(t1.x + 3, t1.y, String(r), boxLabel(col)));
      figs.push(textFig(t2.x, t2.y + (dy >= 0 ? 4 : -4), String(r), boxLabel(col), { align: 'center', baseline: dy >= 0 ? 'top' : 'bottom' }));
    }
    figs.push(rayFig(a, b, bounding, stLine(st, { size: Math.max(1.2, st.lineWidth) })));
    return figs;
  });

  reg('tvFibTrendTime', 4, 2, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, FIB_DEF);
    const figs = [lineFig(c.slice(0, 3), dashedLine('#9ca3af', 1, [3, 3]))];
    if (c.length < 3) return figs;
    const dx = c[1].x - c[0].x;
    if (Math.abs(dx) < 1) return figs;
    for (const r of [0, 0.382, 0.5, 0.618, 1, 1.618, 2.618]) {
      const x = c[2].x + dx * r;
      if (x < -2 || x > bounding.width + 2) continue;
      const col = levelColor(st, r, FIB_DEF);
      figs.push(lineFig([{ x, y: 0 }, { x, y: bounding.height }], stLine(st, { color: col, size: 1 })));
      figs.push(textFig(x + 3, 14, String(r), boxLabel(col)));
    }
    return figs;
  });

  reg('tvFibCircles', 3, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, FIB_DEF);
    const [a, b] = c;
    const R = dist(a, b);
    const figs = [lineFig([a, b], dashedLine('#9ca3af', 1, [3, 3]))];
    if (R < 2) return figs;
    for (const r of [0.236, 0.382, 0.5, 0.618, 1, 1.618]) {
      const col = levelColor(st, r, FIB_DEF);
      figs.push({ type: 'arc', attrs: { x: a.x, y: a.y, r: R * r, startAngle: 0, endAngle: Math.PI * 2 }, styles: stLine(st, { color: col, size: r === 1 ? Math.max(1.2, st.lineWidth) : 1 }) });
      figs.push(textFig(a.x + R * r + 2, a.y - 2, String(r), boxLabel(col), { baseline: 'bottom' }));
    }
    return figs;
  });

  reg('tvFibSpiral', 3, 2, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [a, b] = c;
    const R = dist(a, b);
    const figs = [lineFig([a, b], dashedLine('#9ca3af', 1, [3, 3]))];
    if (R < 2) return figs;
    const a0 = Math.atan2(b.y - a.y, b.x - a.x);
    const k = Math.log(1.6180339887) / (Math.PI / 2);
    const maxR = (bounding.width + bounding.height) * 1.5;
    const pts = [];
    for (let th = -6 * Math.PI; th <= 8 * Math.PI && pts.length < 600; th += Math.PI / 24) {
      const r = R * Math.exp(k * th);
      if (r < 0.5) continue;
      if (r > maxR) break;
      pts.push({ x: a.x + r * Math.cos(a0 + th), y: a.y + r * Math.sin(a0 + th) });
    }
    if (pts.length >= 2) figs.push(lineFig(pts, stLine(st)));
    figs.push(textFig(b.x + 4, b.y, 'φ 1.618', boxLabel(st.color)));
    return figs;
  });

  reg('tvFibSpeedArc', 3, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, FIB_DEF);
    const [a, b] = c;
    const R = dist(a, b);
    const figs = [lineFig([a, b], stLine(st, { size: 1 }))];
    if (R < 2) return figs;
    const th = Math.atan2(b.y - a.y, b.x - a.x);
    for (const r of [0.236, 0.382, 0.5, 0.618, 0.786, 1]) {
      const col = levelColor(st, r, FIB_DEF);
      figs.push({ type: 'arc', attrs: { x: a.x, y: a.y, r: R * r, startAngle: th - Math.PI / 2, endAngle: th + Math.PI / 2 }, styles: stLine(st, { color: col, size: 1 }) });
      figs.push(textFig(a.x + R * r * Math.cos(th), a.y + R * r * Math.sin(th), String(r), boxLabel(col), { align: 'center' }));
    }
    return figs;
  });

  reg('tvFibWedge', 4, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, FIB_DEF);
    const [a, b] = c;
    if (c.length < 3) return [lineFig([a, b], stLine(st))];
    const p = c[2];
    const R = dist(a, b);
    if (R < 2 || dist(a, p) < 1) return [lineFig([a, b], stLine(st))];
    const a1 = Math.atan2(b.y - a.y, b.x - a.x);
    const sweep = normAngle(Math.atan2(p.y - a.y, p.x - a.x) - a1);
    const edge2 = { x: a.x + R * Math.cos(a1 + sweep), y: a.y + R * Math.sin(a1 + sweep) };
    const figs = [
      { type: 'polygon', ignoreEvent: true, attrs: { coordinates: [a, ...arcPoints(a, R, R, a1, sweep, 36)] }, styles: fillOnly(st.fillColor) },
      lineFig([a, b], stLine(st)),
      lineFig([a, edge2], stLine(st)),
    ];
    for (const r of [0.236, 0.382, 0.5, 0.618, 0.786, 1]) {
      const col = levelColor(st, r, FIB_DEF);
      const pts = arcPoints(a, R * r, R * r, a1, sweep, 28);
      figs.push(lineFig(pts, stLine(st, { color: col, size: 1 })));
      figs.push(textFig(pts[pts.length - 1].x + 3, pts[pts.length - 1].y, String(r), boxLabel(col)));
    }
    return figs;
  });

  reg('tvPitchfan', 4, 2, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, FIB_DEF);
    const [p0, p1] = c;
    if (c.length < 3) return [lineFig([p0, p1], stLine(st))];
    const p2 = c[2];
    const figs = [lineFig([p1, p2], dashedLine(st.color, 1, [3, 3]))];
    for (const r of [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1]) {
      const t = { x: p1.x + (p2.x - p1.x) * r, y: p1.y + (p2.y - p1.y) * r };
      const col = r === 0.5 ? DOWN_COLOR : levelColor(st, r, FIB_DEF);
      figs.push(rayFig(p0, t, bounding, stLine(st, { color: col, size: r === 0.5 ? Math.max(1.2, st.lineWidth) : 1 })));
      figs.push(textFig(t.x + 3, t.y, String(r), boxLabel(col)));
    }
    return figs;
  });

  function gridLines(r, ratios) {
    const v = [];
    const h = [];
    for (const k of ratios) {
      const x = r.x + r.width * k;
      const y = r.y + r.height * k;
      v.push({ coordinates: [{ x, y: r.y }, { x, y: r.y + r.height }] });
      h.push({ coordinates: [{ x: r.x, y }, { x: r.x + r.width, y }] });
    }
    return { v, h };
  }

  reg('tvGannBox', 3, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, FIB_DEF);
    const [a, b] = c;
    const r = normRect(a.x, a.y, b.x, b.y);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const figs = [{ type: 'rect', attrs: r, styles: polyStyle(st, hexToRgba(st.color, 6), { borderStyle: 'solid' }) }];
    for (const k of [0.25, 0.382, 0.5, 0.618, 0.75]) {
      const col = levelColor(st, k, FIB_DEF);
      const x = a.x + dx * k;
      const y = a.y + dy * k;
      figs.push(lineFig([{ x, y: r.y }, { x, y: r.y + r.height }], stLine(st, { color: col, size: 1 }), { ignoreEvent: true }));
      figs.push(lineFig([{ x: r.x, y }, { x: r.x + r.width, y }], stLine(st, { color: col, size: 1 }), { ignoreEvent: true }));
      figs.push(textFig(x, r.y - 3, String(k), boxLabel(col), { align: 'center', baseline: 'bottom' }));
      figs.push(textFig(r.x - 3, y, String(k), boxLabel(col), { align: 'right' }));
    }
    figs.push(lineFig([a, b], dashedLine(st.color, 1, [4, 3])));
    figs.push(lineFig([{ x: a.x, y: b.y }, { x: b.x, y: a.y }], dashedLine(st.color, 1, [4, 3])));
    return figs;
  });

  function quadrantStart(sx, sy) {
    if (sx > 0 && sy > 0) return 0;
    if (sx < 0 && sy > 0) return Math.PI / 2;
    if (sx < 0 && sy < 0) return Math.PI;
    return Math.PI * 1.5;
  }

  reg('tvGannSquareFixed', 3, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, FIB_DEF);
    const [a, b] = c;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const s = Math.max(Math.abs(dx), Math.abs(dy));
    if (s < 2) return [lineFig([a, b], stLine(st))];
    const sx = dx >= 0 ? 1 : -1;
    const sy = dy > 0 ? 1 : -1;
    const far = { x: a.x + sx * s, y: a.y + sy * s };
    const r = normRect(a.x, a.y, far.x, far.y);
    const g = gridLines(r, [0.25, 0.5, 0.75]);
    const q = quadrantStart(sx, sy);
    const figs = [
      { type: 'rect', attrs: r, styles: polyStyle(st, hexToRgba(st.color, 6), { borderStyle: 'solid' }) },
      { type: 'line', ignoreEvent: true, attrs: [...g.v, ...g.h], styles: dashedLine(hexToRgba(st.color, 60), 1, [2, 3]) },
      lineFig([a, far], stLine(st, { size: 1 })),
      lineFig([{ x: a.x, y: far.y }, { x: far.x, y: a.y }], stLine(st, { size: 1 })),
    ];
    for (const k of [0.25, 0.5, 0.75, 1]) {
      figs.push({ type: 'arc', attrs: { x: a.x, y: a.y, r: s * k, startAngle: q, endAngle: q + Math.PI / 2 }, styles: stLine(st, { color: levelColor(st, k, FIB_DEF), size: 1 }) });
    }
    figs.push(textFig(far.x + 3 * sx, far.y, '1:1', boxLabel(st.color), { align: sx > 0 ? 'left' : 'right' }));
    return figs;
  });

  reg('tvGannSquare', 3, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, FIB_DEF);
    const [a, b] = c;
    const r = normRect(a.x, a.y, b.x, b.y);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const g = gridLines(r, [0.25, 0.5, 0.75]);
    const figs = [
      { type: 'rect', attrs: r, styles: polyStyle(st, hexToRgba(st.color, 6), { borderStyle: 'solid' }) },
      { type: 'line', ignoreEvent: true, attrs: [...g.v, ...g.h], styles: dashedLine(hexToRgba(st.color, 60), 1, [2, 3]) },
      lineFig([a, b], stLine(st)),
      lineFig([{ x: a.x, y: b.y }, { x: b.x, y: a.y }], stLine(st, { size: 1 })),
    ];
    for (const k of [0.25, 0.5, 0.75]) {
      const col = levelColor(st, k, FIB_DEF);
      figs.push(lineFig([a, { x: b.x, y: a.y + dy * k }], stLine(st, { color: col, size: 1 }), { ignoreEvent: true }));
      figs.push(lineFig([a, { x: a.x + dx * k, y: b.y }], stLine(st, { color: col, size: 1 }), { ignoreEvent: true }));
    }
    return figs;
  });

  reg('tvGannFan', 3, 2, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, FIB_DEF);
    const [a, b] = c;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return [];
    const L = clamp(dist(a, b) * 1.15, 60, 260);
    const figs = [];
    const custom = normalizeHex(st.ext.color || FIB_DEF) !== FIB_DEF;
    [[1, 8], [1, 4], [1, 3], [1, 2], [1, 1], [2, 1], [3, 1], [4, 1], [8, 1]].forEach(([p, t], k) => {
      const v = { x: dx, y: (dy * p) / t };
      const len = Math.hypot(v.x, v.y);
      if (!(len > 1e-6)) return;
      const col = custom ? st.color : (p === 1 && t === 1 ? '#2962ff' : RAY_COLORS[k % RAY_COLORS.length]);
      figs.push(rayFig(a, { x: a.x + v.x, y: a.y + v.y }, bounding, stLine(st, { color: col, size: p === 1 && t === 1 ? Math.max(1.4, st.lineWidth) : 1 })));
      figs.push(textFig(a.x + (v.x / len) * L, a.y + (v.y / len) * L, `${p}x${t}`, boxLabel(col), { align: 'center' }));
    });
    return figs;
  });

  /* ---------------- D. chart patterns / elliott / cycles ---------------- */

  function patternBase(c, st, labels, fills) {
    const figs = [];
    for (const [i, j, k] of fills) {
      if (c[k]) figs.push({ type: 'polygon', ignoreEvent: true, attrs: { coordinates: [c[i], c[j], c[k]] }, styles: fillOnly(st.fillColor) });
    }
    if (c.length >= 2) figs.push(lineFig(c, stLine(st)));
    figs.push(vertexLabels(c, labels, st.color));
    return figs;
  }

  reg('tvXabcd', 6, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const v = (i) => ptVal(overlay, i);
    const figs = patternBase(c, st, ['X', 'A', 'B', 'C', 'D'], [[0, 1, 2], [2, 3, 4]]);
    dashRatio(figs, c, 0, 2, `AB/XA ${fmtRatio(ratioOf(v(2) - v(1), v(1) - v(0)))}`, st.color);
    dashRatio(figs, c, 1, 3, `BC/AB ${fmtRatio(ratioOf(v(3) - v(2), v(2) - v(1)))}`, st.color);
    dashRatio(figs, c, 2, 4, `CD/BC ${fmtRatio(ratioOf(v(4) - v(3), v(3) - v(2)))}`, st.color);
    if (c[4]) figs.push(textFig(c[4].x + 8, c[4].y, `XD/XA ${fmtRatio(ratioOf(v(4) - v(1), v(1) - v(0)))}`, boxLabel(st.color)));
    return figs;
  });

  reg('tvCypher', 6, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#7e57c2');
    const v = (i) => ptVal(overlay, i);
    const figs = patternBase(c, st, ['X', 'A', 'B', 'C', 'D'], [[0, 1, 2], [2, 3, 4]]);
    if (c[2]) figs.push(textFig(c[2].x + 8, c[2].y, `AB/XA ${fmtRatio(ratioOf(v(2) - v(1), v(1) - v(0)))}`, boxLabel(st.color)));
    dashRatio(figs, c, 0, 3, `XC/XA ${fmtRatio(ratioOf(v(3) - v(0), v(1) - v(0)))}`, st.color);
    dashRatio(figs, c, 2, 4, `CD/XC ${fmtRatio(ratioOf(v(4) - v(3), v(3) - v(0)))}`, st.color);
    return figs;
  });

  reg('tvAbcd', 5, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#089981');
    const v = (i) => ptVal(overlay, i);
    const figs = patternBase(c, st, ['A', 'B', 'C', 'D'], []);
    dashRatio(figs, c, 0, 2, `BC/AB ${fmtRatio(ratioOf(v(2) - v(1), v(1) - v(0)))}`, st.color);
    dashRatio(figs, c, 1, 3, `CD/BC ${fmtRatio(ratioOf(v(3) - v(2), v(2) - v(1)))}`, st.color);
    return figs;
  });

  reg('tvPatternTriangle', 5, 2, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, '#ff9800');
    const figs = [];
    if (c.length >= 3) figs.push({ type: 'polygon', ignoreEvent: true, attrs: { coordinates: c }, styles: fillOnly(st.fillColor) });
    figs.push(lineFig(c, stLine(st)));
    if (c[2]) figs.push(rayFig(c[0], c[2], bounding, dashedLine(st.color, 1, [4, 3])));
    if (c[3]) figs.push(rayFig(c[1], c[3], bounding, dashedLine(st.color, 1, [4, 3])));
    figs.push(vertexLabels(c, ['A', 'B', 'C', 'D'], st.color));
    return figs;
  });

  reg('tvThreeDrives', 7, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#e91e63');
    const v = (i) => ptVal(overlay, i);
    const figs = patternBase(c, st, ['1', 'A', '2', 'B', '3', 'C'], []);
    dashRatio(figs, c, 0, 2, `驱动2 ${fmtRatio(ratioOf(v(2) - v(1), v(0) - v(1)))}`, st.color);
    dashRatio(figs, c, 1, 3, `回调 ${fmtRatio(ratioOf(v(3) - v(2), v(2) - v(1)))}`, st.color);
    dashRatio(figs, c, 2, 4, `驱动3 ${fmtRatio(ratioOf(v(4) - v(3), v(2) - v(3)))}`, st.color);
    if (c[5]) figs.push(textFig(c[5].x + 8, c[5].y, `回调 ${fmtRatio(ratioOf(v(5) - v(4), v(4) - v(3)))}`, boxLabel(st.color)));
    return figs;
  });

  function waveReg(name, steps, labels, color, extra) {
    reg(name, steps, 1, (args, c) => {
      const st = resolveStyle(args.overlay, color);
      const figs = [];
      if (c.length >= 2) figs.push(lineFig(c, stLine(st)));
      if (extra) extra(figs, c, st, args);
      figs.push(vertexLabels(c, labels, st.color));
      return figs;
    });
  }
  waveReg('tvElliottABC', 5, ['(0)', '(A)', '(B)', '(C)'], '#f57c00');
  waveReg('tvElliottTriangle', 7, ['(0)', '(A)', '(B)', '(C)', '(D)', '(E)'], '#00897b', (figs, c, st, { bounding }) => {
    if (c[3]) figs.push(rayFig(c[1], c[3], bounding, dashedLine(st.color, 1, [4, 3])));
    if (c[4]) figs.push(rayFig(c[2], c[4], bounding, dashedLine(st.color, 1, [4, 3])));
  });
  waveReg('tvElliottWXY', 5, ['(0)', '(W)', '(X)', '(Y)'], '#8e24aa');
  waveReg('tvElliottWXYXZ', 7, ['(0)', '(W)', '(X)', '(Y)', '(X)', '(Z)'], '#6d4c41');

  reg('tvCyclicLines', 3, 2, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [a, b] = c;
    const d = Math.abs(b.x - a.x);
    const figs = [lineFig([a, b], dashedLine('#9ca3af', 1, [3, 3]))];
    const lines = [];
    if (d >= 3) {
      const kmin = Math.ceil((0 - a.x) / d);
      const kmax = Math.floor((bounding.width - a.x) / d);
      for (let k = kmin; k <= kmax && lines.length < 400; k++) {
        const x = a.x + k * d;
        lines.push({ coordinates: [{ x, y: 0 }, { x, y: bounding.height }] });
      }
    } else {
      lines.push({ coordinates: [{ x: a.x, y: 0 }, { x: a.x, y: bounding.height }] });
    }
    if (lines.length) figs.push({ type: 'line', attrs: lines, styles: stLine(st) });
    return figs;
  });

  reg('tvTimeCycles', 3, 2, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [a, b] = c;
    const d = b.x - a.x;
    if (Math.abs(d) < 4) return [lineFig([a, b], stLine(st))];
    const r = Math.abs(d) / 2;
    const arcs = [];
    const ticks = [];
    for (let k = 0; k < 400; k++) {
      const cx = a.x + d * (k + 0.5);
      if (d > 0 ? cx - r > bounding.width : cx + r < 0) break;
      arcs.push({ x: cx, y: a.y, r, startAngle: Math.PI, endAngle: Math.PI * 2 });
      ticks.push({ coordinates: [{ x: a.x + d * k, y: a.y - 4 }, { x: a.x + d * k, y: a.y + 4 }] });
    }
    return [
      lineFig([a, { x: d > 0 ? bounding.width : 0, y: a.y }], dashedLine(hexToRgba(st.color, 50), 1, [3, 3]), { ignoreEvent: true }),
      { type: 'arc', attrs: arcs, styles: stLine(st) },
      { type: 'line', ignoreEvent: true, attrs: ticks, styles: fullLine(st.color, 1) },
    ];
  });

  reg('tvSineLine', 3, 2, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [a, b] = c;
    const half = b.x - a.x;
    if (Math.abs(half) < 2) return [lineFig([a, b], stLine(st))];
    const amp = (b.y - a.y) / 2;
    const midY = (a.y + b.y) / 2;
    const pts = [];
    for (let x = -4; x <= bounding.width + 4; x += 3) {
      pts.push({ x, y: midY - amp * Math.cos((Math.PI * (x - a.x)) / half) });
    }
    return [lineFig(pts, stLine(st))];
  });

  /* ---------------- E. forecasting / volume based / measuring ---------------- */

  reg('tvForecast', 3, 2, ({ overlay, xAxis, precision, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [a, b] = c;
    const figs = [
      lineFig([a, b], dashedLine(st.color, Math.max(1.2, st.lineWidth), [6, 4])),
      arrowHeadPoly(a, b, 10, st.color),
      { type: 'circle', attrs: { x: a.x, y: a.y, r: 4 }, styles: { style: 'stroke_fill', color: '#ffffff', borderColor: st.color, borderSize: 1.5 } },
      lineFig([{ x: b.x - 26, y: b.y }, { x: b.x + 26, y: b.y }], fullLine(st.color, 1.5)),
    ];
    const v0 = ptVal(overlay, 0);
    const v1 = ptVal(overlay, 1);
    if (v0 == null || v1 == null) return figs;
    const bars = getBars();
    const i0 = pointIndex(overlay, 0, a, xAxis, bars);
    const i1 = pointIndex(overlay, 1, b, xAxis, bars);
    let status = '进行中';
    let sColor = '#2962ff';
    if (i0 != null && i1 != null && bars.length) {
      const last = bars.length - 1;
      const lo = clamp(Math.min(i0, i1) + 1, 0, last);
      const hi = clamp(Math.max(i0, i1), 0, last);
      const up = v1 >= v0;
      const hit = memo(`fc|${barsKey(bars)}|${lo}|${hi}|${v1}|${up}`, () => {
        for (let k = lo; k <= hi; k++) {
          const bar = bars[k];
          if (up ? bar?.high >= v1 : bar?.low <= v1) return true;
        }
        return false;
      });
      if (hit) { status = '已达成'; sColor = UP_COLOR; } else if (Math.max(i0, i1) <= last) { status = '未达成'; sColor = DOWN_COLOR; }
    }
    figs.push(...card(b.x + 10, b.y, [
      `目标 ${formatPrice(v1, precision)}`,
      { text: `${fmtSigned(v1 - v0, precision)} (${fmtPct(v0, v1)})`, color: v1 >= v0 ? UP_COLOR : DOWN_COLOR },
      { text: `● ${status}`, color: sColor, weight: '600' },
    ], { border: st.color, bounding }));
    return figs;
  });

  reg('tvBarsPattern', 4, 2, ({ overlay, xAxis, yAxis, barSpace, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const bars = getBars();
    const figs = [lineFig([c[0], c[1]], dashedLine(st.color, 1, [3, 3]))];
    const i0 = pointIndex(overlay, 0, c[0], xAxis, bars);
    const i1 = pointIndex(overlay, 1, c[1], xAxis, bars);
    if (i0 == null || i1 == null || !bars.length) return figs;
    const lo = clamp(Math.min(i0, i1), 0, bars.length - 1);
    const hi = clamp(Math.max(i0, i1), 0, bars.length - 1);
    const n = Math.min(300, hi - lo + 1);
    let hiP = -Infinity;
    let loP = Infinity;
    for (let k = lo; k < lo + n; k++) {
      if (FIN(bars[k]?.high)) hiP = Math.max(hiP, bars[k].high);
      if (FIN(bars[k]?.low)) loP = Math.min(loP, bars[k].low);
    }
    const yH = yPix(yAxis, hiP);
    const yL = yPix(yAxis, loP);
    const xl = xPix(xAxis, lo);
    const xr = xPix(xAxis, lo + n - 1);
    if (yH != null && yL != null && xl != null && xr != null) {
      figs.push({ type: 'rect', attrs: normRect(xl - 3, yH - 3, xr + 3, yL + 3), styles: { style: 'stroke_fill', color: hexToRgba(st.color, 6), borderColor: st.color, borderSize: 1, borderStyle: 'dashed', borderDashedValue: [3, 3] } });
    }
    if (c.length < 3) return figs;
    const i2 = pointIndex(overlay, 2, c[2], xAxis, bars);
    const v2 = ptVal(overlay, 2);
    const base = ptVal(overlay, 0) ?? bars[lo].close;
    if (i2 == null || v2 == null || !FIN(base)) return figs;
    const list = [];
    for (let j = 0; j < n; j++) {
      const b = bars[lo + j];
      if (!b || !FIN(b.open) || !FIN(b.high) || !FIN(b.low) || !FIN(b.close)) continue;
      list.push({ idx: i2 + j, o: v2 + b.open - base, h: v2 + b.high - base, l: v2 + b.low - base, c: v2 + b.close - base });
    }
    figs.push(...candleFigs(list, xAxis, yAxis, barSpace, bounding, 36));
    return figs;
  });

  reg('tvGhostFeed', 3, 2, ({ overlay, xAxis, yAxis, barSpace, bounding }, c) => {
    const st = resolveStyle(overlay, '#787b86');
    const figs = [lineFig([c[0], c[1]], dashedLine(st.color, 1, [3, 3]))];
    const bars = getBars();
    let i0 = pointIndex(overlay, 0, c[0], xAxis, bars);
    let i1 = pointIndex(overlay, 1, c[1], xAxis, bars);
    let v0 = ptVal(overlay, 0);
    let v1 = ptVal(overlay, 1);
    if (i0 == null || i1 == null || v0 == null || v1 == null || i0 === i1) return figs;
    if (i0 > i1) { [i0, i1] = [i1, i0]; [v0, v1] = [v1, v0]; }
    const n = clamp(i1 - i0, 1, 400);
    const p0 = overlay.points?.[0] || {};
    const p1 = overlay.points?.[1] || {};
    const seed = hashStr(`${p0.timestamp ?? p0.dataIndex}|${p0.value}|${p1.timestamp ?? p1.dataIndex}|${p1.value}`);
    const series = ghostSeries(seed, n, v0, v1);
    figs.push(...candleFigs(series.map((b, k) => ({ idx: i0 + k + 1, o: b.o, h: b.h, l: b.l, c: b.c })), xAxis, yAxis, barSpace, bounding, 30));
    return figs;
  });

  reg('tvProjection', 4, 2, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [p0, p1] = c;
    if (c.length < 3) return [lineFig([p0, p1], stLine(st))];
    const p2 = c[2];
    const r1 = dist(p0, p1);
    const r2 = dist(p0, p2);
    if (r1 < 1 || r2 < 1) return [lineFig([p0, p1], stLine(st))];
    const a1 = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    const sweep = normAngle(Math.atan2(p2.y - p0.y, p2.x - p0.x) - a1);
    const arc = arcPoints(p0, r1, r2, a1, sweep, 36);
    const midA = a1 + sweep / 2;
    const midPt = { x: p0.x + Math.cos(midA), y: p0.y + Math.sin(midA) };
    return [
      { type: 'polygon', ignoreEvent: true, attrs: { coordinates: [p0, ...arc] }, styles: fillOnly(st.fillColor) },
      lineFig(arc, stLine(st)),
      rayFig(p0, p1, bounding, dashedLine(UP_COLOR, 1, [4, 3])),
      rayFig(p0, p2, bounding, dashedLine(DOWN_COLOR, 1, [4, 3])),
      rayFig(p0, midPt, bounding, dashedLine(st.color, 1, [2, 3])),
      lineFig([p0, p1], stLine(st)),
      lineFig([p0, p2], stLine(st)),
    ];
  });

  reg('tvAnchoredVwap', 2, 1, ({ overlay, xAxis, yAxis, bounding, precision }, c) => {
    const st = resolveStyle(overlay, '#ff9800');
    const bars = getBars();
    const figs = [{ type: 'circle', attrs: { x: c[0].x, y: c[0].y, r: 3.5 }, styles: { style: 'fill', color: st.color } }];
    const i0 = pointIndex(overlay, 0, c[0], xAxis, bars);
    if (i0 == null || !bars.length || i0 > bars.length - 1) return figs;
    const res = anchoredVwap(bars, Math.max(0, i0));
    const pts = [];
    let last = null;
    for (let k = 0; k < res.values.length; k++) {
      const x = xPix(xAxis, res.start + k);
      if (x == null || x < -10) continue;
      if (x > bounding.width + 10) break;
      const y = yPix(yAxis, res.values[k]);
      if (y == null) continue;
      pts.push({ x, y });
      last = { x, y, v: res.values[k] };
    }
    if (pts.length >= 2) figs.push(lineFig(pts, stLine(st, { size: Math.max(1.5, st.lineWidth) })));
    if (last) figs.push(textFig(last.x + 4, last.y, `VWAP${res.usedVolume ? '' : '*'} ${formatPrice(last.v, precision)}`, labelStyle('#ffffff', st.color), { align: 'left' }));
    return figs;
  });

  function renderProfile(prof, xl, xr, maxW, yAxis, precision, st) {
    const figs = [];
    const yT = yPix(yAxis, prof.pmax);
    const yB = yPix(yAxis, prof.pmin);
    if (yT == null || yB == null) return figs;
    figs.push({
      type: 'rect', attrs: normRect(xl, yT, xr, yB),
      styles: { style: 'stroke_fill', color: 'rgba(41,98,255,0.03)', borderColor: hexToRgba(st.color, 45), borderSize: 1, borderStyle: 'dashed', borderDashedValue: [3, 3], borderRadius: 0 },
    });
    const vah = yPix(yAxis, prof.vaHigh);
    const val = yPix(yAxis, prof.vaLow);
    if (vah != null && val != null) figs.push({ type: 'rect', ignoreEvent: true, attrs: normRect(xl, vah, xr, val), styles: fillOnly('rgba(41,98,255,0.08)') });
    const buckets = { upVA: [], up: [], dnVA: [], dn: [] };
    for (let k = 0; k < prof.totals.length; k++) {
      if (!(prof.totals[k] > 0) || !(prof.max > 0)) continue;
      const y1 = yPix(yAxis, prof.pmin + (k + 1) * prof.step);
      const y0 = yPix(yAxis, prof.pmin + k * prof.step);
      if (y0 == null || y1 == null) continue;
      const top = Math.min(y0, y1) + 0.5;
      const h = Math.max(1, Math.abs(y0 - y1) - 1);
      const wu = (prof.up[k] / prof.max) * maxW;
      const wd = (prof.dn[k] / prof.max) * maxW;
      const inVA = k >= prof.vaLo && k <= prof.vaHi;
      if (wu > 0.3) buckets[inVA ? 'upVA' : 'up'].push({ x: xl, y: top, width: wu, height: h });
      if (wd > 0.3) buckets[inVA ? 'dnVA' : 'dn'].push({ x: xl + wu, y: top, width: wd, height: h });
    }
    const colors = { upVA: hexToRgba(UP_COLOR, 55), up: hexToRgba(UP_COLOR, 26), dnVA: hexToRgba(DOWN_COLOR, 55), dn: hexToRgba(DOWN_COLOR, 26) };
    for (const key of Object.keys(buckets)) {
      if (buckets[key].length) figs.push({ type: 'rect', attrs: buckets[key], styles: fillOnly(colors[key]) });
    }
    const yPoc = yPix(yAxis, prof.pocPrice);
    if (yPoc != null) {
      figs.push(lineFig([{ x: xl, y: yPoc }, { x: xr, y: yPoc }], fullLine('#f23645', 1.5)));
      figs.push(textFig(xr + 4, yPoc, `POC ${formatPrice(prof.pocPrice, precision)}`, labelStyle('#ffffff', '#f23645'), { align: 'left' }));
    }
    if (vah != null && val != null) {
      figs.push({ type: 'line', ignoreEvent: true, attrs: [{ coordinates: [{ x: xl, y: vah }, { x: xr, y: vah }] }, { coordinates: [{ x: xl, y: val }, { x: xr, y: val }] }], styles: dashedLine('#2962ff', 1, [4, 3]) });
      figs.push(textFig(xr + 4, vah, `VAH ${formatPrice(prof.vaHigh, precision)}`, boxLabel('#2962ff'), { align: 'left' }));
      figs.push(textFig(xr + 4, val, `VAL ${formatPrice(prof.vaLow, precision)}`, boxLabel('#2962ff'), { align: 'left' }));
    }
    return figs;
  }

  reg('tvFixedRangeVP', 3, 2, ({ overlay, xAxis, yAxis, precision }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const bars = getBars();
    const prof = volumeProfile(bars, pointIndex(overlay, 0, c[0], xAxis, bars), pointIndex(overlay, 1, c[1], xAxis, bars), 24);
    if (!prof) return [lineFig([c[0], c[1]], dashedLine(st.color, 1, [3, 3]))];
    const xl = xPix(xAxis, prof.lo);
    const xr = xPix(xAxis, prof.hi);
    if (xl == null || xr == null) return [];
    const w = Math.max(xr - xl, 1);
    return renderProfile(prof, xl, Math.max(xr, xl + 40), Math.max(40, w * 0.7), yAxis, precision, st);
  });

  reg('tvAnchoredVP', 2, 1, ({ overlay, xAxis, yAxis, precision }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const bars = getBars();
    const i0 = pointIndex(overlay, 0, c[0], xAxis, bars);
    const figs = [{ type: 'circle', attrs: { x: c[0].x, y: c[0].y, r: 3.5 }, styles: { style: 'fill', color: st.color } }];
    if (i0 == null || !bars.length || i0 > bars.length - 1) return figs;
    const prof = volumeProfile(bars, Math.max(0, i0), bars.length - 1, 24);
    if (!prof) return figs;
    const xl = xPix(xAxis, prof.lo);
    const xr = xPix(xAxis, prof.hi);
    if (xl == null || xr == null) return figs;
    figs.push(...renderProfile(prof, xl, Math.max(xr, xl + 40), clamp((xr - xl) * 0.6, 40, 260), yAxis, precision, st));
    return figs;
  });

  function rangeBox({ overlay, xAxis, precision, bounding }, c, withPrice) {
    const [a, b] = c;
    const v0 = ptVal(overlay, 0);
    const v1 = ptVal(overlay, 1);
    const up = !withPrice || v0 == null || v1 == null || v1 >= v0;
    const st = resolveStyle(overlay, '#2962ff');
    const custom = normalizeHex(st.ext.color || '#2962ff') !== '#2962ff';
    const color = custom ? st.color : (up ? '#2962ff' : DOWN_COLOR);
    const r = normRect(a.x, a.y, b.x, b.y);
    const my = r.y + r.height / 2;
    const mx = r.x + r.width / 2;
    const figs = [
      { type: 'rect', attrs: r, styles: { style: 'stroke_fill', color: hexToRgba(color, 14), borderColor: color, borderSize: 1, borderStyle: 'solid', borderDashedValue: [2, 2], borderRadius: 0 } },
      lineFig([{ x: a.x, y: my }, { x: b.x, y: my }], fullLine(color, 1)),
      arrowHeadPoly({ x: a.x, y: my }, { x: b.x, y: my }, 8, color),
    ];
    if (withPrice) {
      figs.push(lineFig([{ x: mx, y: a.y }, { x: mx, y: b.y }], fullLine(color, 1)));
      figs.push(arrowHeadPoly({ x: mx, y: a.y }, { x: mx, y: b.y }, 8, color));
    }
    const bars = getBars();
    const i0 = pointIndex(overlay, 0, a, xAxis, bars);
    const i1 = pointIndex(overlay, 1, b, xAxis, bars);
    const lines = [];
    if (withPrice && v0 != null && v1 != null) lines.push(`${fmtSigned(v1 - v0, precision)} (${fmtPct(v0, v1)})`);
    if (i0 != null && i1 != null) {
      const p0 = overlay.points?.[0];
      const p1 = overlay.points?.[1];
      const t0 = FIN(p0?.timestamp) ? p0.timestamp : tsOfIndex(bars, i0);
      const t1 = FIN(p1?.timestamp) ? p1.timestamp : tsOfIndex(bars, i1);
      const dur = FIN(t0) && FIN(t1) ? formatDuration(t1 - t0) : '';
      lines.push(`${Math.abs(i1 - i0)} 根K线${dur ? `, ${dur}` : ''}`);
      const vol = sumVolume(bars, i0, i1);
      if (vol != null) lines.push(`成交量 ${fmtVol(vol)}`);
    }
    const below = withPrice ? !up : true;
    figs.push(...card(mx, below ? r.y + r.height + 6 : r.y - 6, lines, { anchorX: 'center', anchorY: below ? 'top' : 'bottom', bg: color, border: color, color: '#ffffff', bounding }));
    return figs;
  }
  reg('tvDateRange', 3, 2, (args, c) => rangeBox(args, c, false));
  reg('tvDatePriceRange', 3, 2, (args, c) => rangeBox(args, c, true));

  /* ---------------- F. brushes / arrows / shapes ---------------- */

  reg('tvHighlighter', 2, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#f9a825');
    const alpha = FIN(Number(st.ext.highlightAlpha)) ? Number(st.ext.highlightAlpha) : 38;
    const size = clamp(st.lineWidth * 6, 6, 30);
    return [lineFig(c, fullLine(hexToRgba(st.color, alpha), size, 'solid', [4, 4], true))];
  }, { needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false });

  function thickArrow(a, b, shaft, head) {
    const len = dist(a, b);
    if (len < 4) return null;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const px = -uy;
    const py = ux;
    const hl = Math.min(head * 1.3, len * 0.6);
    const base = { x: b.x - ux * hl, y: b.y - uy * hl };
    const P = (o, k) => ({ x: o.x + px * k, y: o.y + py * k });
    return [P(a, shaft * 0.3), P(base, shaft / 2), P(base, head / 2), b, P(base, -head / 2), P(base, -shaft / 2), P(a, -shaft * 0.3)];
  }

  reg('tvArrowMarker', 3, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const poly = thickArrow(c[0], c[1], 8, 20);
    if (!poly) return [lineFig([c[0], c[1]], stLine(st))];
    return [{ type: 'polygon', attrs: { coordinates: poly }, styles: polyStyle(st, hexToRgba(st.color, 70), { borderSize: 1, borderStyle: 'solid' }) }];
  });

  reg('tvArrowLine', 3, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    return [lineFig([c[0], c[1]], stLine(st)), arrowHeadPoly(c[0], c[1], 9 + st.lineWidth * 1.5, st.color)];
  });

  function arrowIcon(p, up) {
    const s = up ? 1 : -1;
    const tipY = p.y + s * 3;
    const headY = tipY + s * 11;
    const tailY = tipY + s * 24;
    return [
      { x: p.x, y: tipY }, { x: p.x + 9, y: headY }, { x: p.x + 3.5, y: headY }, { x: p.x + 3.5, y: tailY },
      { x: p.x - 3.5, y: tailY }, { x: p.x - 3.5, y: headY }, { x: p.x - 9, y: headY },
    ];
  }
  function arrowIconFigs(overlay, c, up) {
    const st = resolveStyle(overlay, up ? UP_COLOR : DOWN_COLOR);
    const p = c[0];
    const figs = [{ type: 'polygon', attrs: { coordinates: arrowIcon(p, up) }, styles: { style: 'stroke_fill', color: st.color, borderColor: '#ffffff', borderSize: 1, borderStyle: 'solid', borderDashedValue: [2, 2] } }];
    const t = extText(st, '');
    if (t) figs.push(textFig(p.x, p.y + (up ? 32 : -32), t, labelStyle(st.color, CANVAS_BG, { size: 11 }), { align: 'center', baseline: up ? 'top' : 'bottom' }));
    return figs;
  }
  reg('tvArrowUp', 2, 1, ({ overlay }, c) => arrowIconFigs(overlay, c, true));
  reg('tvArrowDown', 2, 1, ({ overlay }, c) => arrowIconFigs(overlay, c, false));

  reg('tvRotatedRect', 4, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [a, b] = c;
    if (c.length < 3) return [lineFig([a, b], stLine(st))];
    const len = dist(a, b);
    if (!(len > 1e-6)) return [];
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    const h = (c[2].x - a.x) * nx + (c[2].y - a.y) * ny;
    return [{ type: 'polygon', attrs: { coordinates: [a, b, { x: b.x + nx * h, y: b.y + ny * h }, { x: a.x + nx * h, y: a.y + ny * h }] }, styles: polyStyle(st) }];
  });

  reg('tvEllipse', 4, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [a, b] = c;
    const len = dist(a, b);
    if (len < 2) return [];
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    const A = len / 2;
    const th = Math.atan2(b.y - a.y, b.x - a.x);
    let B = A * 0.5;
    if (c[2]) B = Math.abs((c[2].x - a.x) * (-(b.y - a.y) / len) + (c[2].y - a.y) * ((b.x - a.x) / len));
    B = Math.max(1, B);
    const pts = [];
    for (let k = 0; k < 72; k++) {
      const t = (k / 72) * Math.PI * 2;
      pts.push({
        x: cx + A * Math.cos(t) * Math.cos(th) - B * Math.sin(t) * Math.sin(th),
        y: cy + A * Math.cos(t) * Math.sin(th) + B * Math.sin(t) * Math.cos(th),
      });
    }
    const figs = [
      { type: 'polygon', attrs: { coordinates: pts }, styles: polyStyle(st, undefined, { style: st.ext.showBackground !== false ? 'stroke_fill' : 'stroke' }) },
      lineFig([a, b], dashedLine(hexToRgba(st.color, 55), 1, [3, 3]), { ignoreEvent: true }),
    ];
    const label = shapeText(st, cx, cy);
    if (label) figs.push(label);
    return figs;
  });

  reg('tvPolyline', 50, 2, ({ overlay }, c) => {
    const st = st0(overlay);
    return [lineFig(c, stLine(st)), ...pathMarkerFigures(c, st, 'none')];
  });
  function st0(overlay) { return resolveStyle(overlay, '#2962ff'); }

  reg('tvArc', 4, 2, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const [a, b] = c;
    if (c.length < 3) return [lineFig([a, b], stLine(st))];
    const cc = circumcircle(a, b, c[2]);
    if (!cc) return [lineFig([a, c[2], b], stLine(st))];
    const a0 = Math.atan2(a.y - cc.y, a.x - cc.x);
    const a1 = Math.atan2(b.y - cc.y, b.x - cc.x);
    const a2 = Math.atan2(c[2].y - cc.y, c[2].x - cc.x);
    const TAU = Math.PI * 2;
    const ccw = ((a1 - a0) % TAU + TAU) % TAU;
    const toMid = ((a2 - a0) % TAU + TAU) % TAU;
    const sweep = toMid <= ccw ? ccw : ccw - TAU;
    const pts = arcPoints(cc, cc.r, cc.r, a0, sweep, 48);
    return [
      { type: 'polygon', ignoreEvent: true, attrs: { coordinates: pts }, styles: fillOnly(st.fillColor) },
      lineFig(pts, stLine(st)),
    ];
  });

  /* ---------------- G. text, notes & content ---------------- */

  reg('tvNote', 2, 1, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const p = c[0];
    const figs = [
      { type: 'rect', attrs: { x: p.x - 8, y: p.y - 8, width: 16, height: 16 }, styles: { style: 'stroke_fill', color: '#ffffff', borderColor: st.color, borderSize: 1.4, borderStyle: 'solid', borderDashedValue: [2, 2], borderRadius: 2 } },
      { type: 'polygon', ignoreEvent: true, attrs: { coordinates: [{ x: p.x + 2, y: p.y + 8 }, { x: p.x + 8, y: p.y + 2 }, { x: p.x + 8, y: p.y + 8 }] }, styles: fillOnly(st.color) },
      { type: 'line', ignoreEvent: true, attrs: [{ coordinates: [{ x: p.x - 4, y: p.y - 3 }, { x: p.x + 4, y: p.y - 3 }] }, { coordinates: [{ x: p.x - 4, y: p.y + 1 }, { x: p.x + 1, y: p.y + 1 }] }], styles: fullLine(st.color, 1.2) },
    ];
    figs.push(...card(p.x + 14, p.y - 8, wrapText(extText(st, '双击编辑笔记'), 220, 12, 6), { anchorY: 'top', border: st.color, size: 12, firstBold: false, ignoreEvent: false, bounding }));
    return figs;
  });

  reg('tvPriceNote', 3, 1, ({ overlay, precision, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const p0 = c[0];
    const p1 = c[1] || { x: p0.x + 40, y: p0.y - 36 };
    const price = formatPrice(ptVal(overlay, 0), precision);
    const figs = [
      lineFig([p0, p1], stLine(st, { size: Math.max(1, st.lineWidth) })),
      { type: 'circle', attrs: { x: p0.x, y: p0.y, r: 3.5 }, styles: { style: 'fill', color: st.color } },
    ];
    const lines = [{ text: price, color: st.color, weight: '700' }, ...wrapText(extText(st, '双击添加注释'), 200, 12, 4).map((t) => ({ text: t, weight: '400' }))];
    figs.push(...card(p1.x, p1.y, lines, { anchorX: 'left', anchorY: 'bottom', border: st.color, size: 12, ignoreEvent: false, bounding }));
    return figs;
  });

  reg('tvPin', 2, 1, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#f23645');
    const p = c[0];
    const figs = [
      { type: 'polygon', attrs: { coordinates: [{ x: p.x - 7.6, y: p.y - 17 }, { x: p.x + 7.6, y: p.y - 17 }, { x: p.x, y: p.y }] }, styles: fillOnly(st.color) },
      { type: 'circle', attrs: { x: p.x, y: p.y - 22, r: 9 }, styles: { style: 'fill', color: st.color } },
      { type: 'circle', ignoreEvent: true, attrs: { x: p.x, y: p.y - 22, r: 3.5 }, styles: { style: 'fill', color: '#ffffff' } },
    ];
    const t = extText(st, '');
    if (t) figs.push(textFig(p.x, p.y - 34, t.slice(0, 24), labelStyle('#ffffff', st.color, { radius: 4 }), { align: 'center', baseline: 'bottom', ignoreEvent: false }));
    return figs;
  });

  function parseTable(text, fallbackRows) {
    const raw = text != null && String(text).trim() ? String(text) : null;
    const rows = raw ? raw.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('|').map((s) => s.trim())) : fallbackRows;
    const clipped = rows.slice(0, 10).map((r) => r.slice(0, 5));
    const cols = Math.max(1, ...clipped.map((r) => r.length));
    return clipped.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ''));
  }

  reg('tvTable', 2, 1, ({ overlay, precision }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const p = c[0];
    const rows = parseTable(st.ext.text, [['指标', '数值'], ['价格', formatPrice(ptVal(overlay, 0), precision)]]);
    const cols = rows[0].length;
    const widths = Array.from({ length: cols }, (_, i) => Math.max(48, ...rows.map((r) => approxTextWidth(r[i], 12) + 16)));
    const rowH = 22;
    const W = widths.reduce((s, w) => s + w, 0);
    const H = rows.length * rowH;
    const x0 = p.x + 6;
    const y0 = p.y + 6;
    const figs = [
      { type: 'circle', attrs: { x: p.x, y: p.y, r: 3 }, styles: { style: 'fill', color: st.color } },
      { type: 'rect', attrs: { x: x0, y: y0, width: W, height: H }, styles: { style: 'stroke_fill', color: '#ffffff', borderColor: st.color, borderSize: 1, borderStyle: 'solid', borderDashedValue: [2, 2], borderRadius: 3 } },
      { type: 'rect', ignoreEvent: true, attrs: { x: x0 + 0.5, y: y0 + 0.5, width: W - 1, height: rowH - 1 }, styles: fillOnly(hexToRgba(st.color, 14)) },
    ];
    const grid = [];
    for (let r = 1; r < rows.length; r++) grid.push({ coordinates: [{ x: x0, y: y0 + r * rowH }, { x: x0 + W, y: y0 + r * rowH }] });
    let cx = x0;
    for (let i = 0; i < cols - 1; i++) {
      cx += widths[i];
      grid.push({ coordinates: [{ x: cx, y: y0 }, { x: cx, y: y0 + H }] });
    }
    if (grid.length) figs.push({ type: 'line', ignoreEvent: true, attrs: grid, styles: fullLine(hexToRgba(st.color, 40), 1) });
    rows.forEach((row, r) => {
      let x = x0;
      row.forEach((cell, i) => {
        if (cell) figs.push(textFig(x + 8, y0 + r * rowH + rowH / 2, cell, labelStyle('#131722', 'transparent', { size: 12, weight: r === 0 ? '600' : '400', px: 0, py: 0 }), { ignoreEvent: false }));
        x += widths[i];
      });
    });
    return figs;
  });

  reg('tvComment', 2, 1, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const p = c[0];
    const cf = card(p.x + 8, p.y - 12, wrapText(extText(st, '双击编辑评论'), 220, 12, 6), { anchorY: 'bottom', radius: 10, border: st.color, size: 12, firstBold: false, ignoreEvent: false, bounding });
    const by = cf.box.y + cf.box.height;
    return [
      ...cf,
      { type: 'polygon', attrs: { coordinates: [{ x: p.x, y: p.y }, { x: cf.box.x + 8, y: by - 1 }, { x: cf.box.x + 20, y: by - 1 }] }, styles: { style: 'stroke_fill', color: '#ffffff', borderColor: st.color, borderSize: 1, borderStyle: 'solid', borderDashedValue: [2, 2] } },
    ];
  });

  reg('tvPriceLabel', 2, 1, ({ overlay, precision }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const p = c[0];
    const note = extText(st, '');
    const label = `${formatPrice(ptVal(overlay, 0), precision)}${note ? `  ${note.slice(0, 30)}` : ''}`;
    const w = approxTextWidth(label, 12) + 16;
    const h = 22;
    return [
      { type: 'rect', attrs: { x: p.x - w / 2, y: p.y - 8 - h, width: w, height: h }, styles: { style: 'fill', color: st.color, borderColor: st.color, borderSize: 0, borderStyle: 'solid', borderDashedValue: [2, 2], borderRadius: 4 } },
      { type: 'polygon', attrs: { coordinates: [{ x: p.x - 6, y: p.y - 8.5 }, { x: p.x + 6, y: p.y - 8.5 }, { x: p.x, y: p.y - 1 }] }, styles: fillOnly(st.color) },
      textFig(p.x, p.y - 8 - h / 2, label, labelStyle('#ffffff', 'transparent', { size: 12, weight: '600', px: 0, py: 0 }), { align: 'center', ignoreEvent: false }),
    ];
  });

  reg('tvSignpost', 2, 1, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const p = c[0];
    return [
      lineFig([p, { x: p.x, y: p.y - 40 }], fullLine('#131722', 1.5)),
      { type: 'circle', attrs: { x: p.x, y: p.y, r: 3 }, styles: { style: 'fill', color: '#131722' } },
      ...card(p.x, p.y - 40, wrapText(extText(st, '指示牌'), 160, 12, 3), { anchorX: 'center', anchorY: 'bottom', bg: st.color, border: st.color, color: '#ffffff', size: 12, ignoreEvent: false, bounding }),
    ];
  });

  reg('tvImageStamp', 2, 1, ({ overlay }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const p = c[0];
    const W = 148;
    const H = 104;
    const area = { x: p.x + 6, y: p.y + 6, width: W - 12, height: H - 32 };
    const src = typeof st.ext.imageSrc === 'string' ? st.ext.imageSrc : '';
    const figs = [{ type: 'rect', attrs: { x: p.x, y: p.y, width: W, height: H }, styles: { style: 'stroke_fill', color: '#ffffff', borderColor: st.color, borderSize: 1, borderStyle: 'solid', borderDashedValue: [2, 2], borderRadius: 4 } }];
    const rec = src ? loadImage(src) : null;
    figs.push({ type: 'rect', ignoreEvent: true, attrs: area, styles: fillOnly('#f0f3fa') });
    if (rec && rec.ok) figs.push({ type: 'csImage', ignoreEvent: true, attrs: { ...area, src } });
    else figs.push(textFig(area.x + area.width / 2, area.y + area.height / 2, !src ? '双击添加图片' : rec?.failed ? '图片加载失败' : '加载中…', labelStyle('#787b86', 'transparent', { size: 11, weight: '500', px: 0, py: 0 }), { align: 'center' }));
    const title = String(st.ext.imageTitle || '').trim() || '图片';
    figs.push(textFig(p.x + 8, p.y + H - 13, title.slice(0, 20), labelStyle('#131722', 'transparent', { size: 12, weight: '600', px: 0, py: 0 }), { ignoreEvent: false }));
    return figs;
  });

  reg('tvPostCard', 2, 1, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, '#131722');
    const p = c[0];
    const title = String(st.ext.title || '').trim() || '帖子标题';
    const lines = [
      { text: title.slice(0, 40), weight: '700', size: 13 },
      ...wrapText(extText(st, '双击编辑帖子内容'), 210, 12, 5).map((t) => ({ text: t, weight: '400', color: '#434651' })),
    ];
    const cf = card(p.x, p.y, lines, { anchorY: 'top', border: '#d1d4dc', size: 12, minWidth: 160, padX: 10, padY: 7, ignoreEvent: false, bounding });
    return [
      ...cf,
      { type: 'rect', ignoreEvent: true, attrs: { x: cf.box.x, y: cf.box.y, width: 3, height: cf.box.height }, styles: fillOnly(st.color) },
    ];
  });

  const IDEA_TAGS = { long: ['看多', UP_COLOR], short: ['看空', DOWN_COLOR], neutral: ['中性', '#787b86'] };
  reg('tvIdeaCard', 2, 1, ({ overlay, bounding }, c) => {
    const st = resolveStyle(overlay, '#2962ff');
    const p = c[0];
    const [tagText, tagColor] = IDEA_TAGS[st.ext.direction] || IDEA_TAGS.long;
    const lines = [
      { text: `【${tagText}】 观点`, color: tagColor, weight: '700' },
      ...wrapText(extText(st, '双击编辑观点摘要'), 210, 12, 5).map((t) => ({ text: t, weight: '400' })),
    ];
    const cf = card(p.x, p.y, lines, { anchorY: 'top', border: tagColor, size: 12, minWidth: 150, padX: 10, padY: 7, ignoreEvent: false, bounding });
    return [
      ...cf,
      { type: 'rect', ignoreEvent: true, attrs: { x: cf.box.x, y: cf.box.y, width: 4, height: cf.box.height }, styles: fillOnly(tagColor) },
    ];
  });

  /* ---------------- tool catalog & crisp inline SVGs ---------------- */


  const TOOL_SVGS = {
    mtfSync: '<path d="M3 7a6 6 0 0 1 10-3l2 2m0-4v4h-4M15 11a6 6 0 0 1-10 3l-2-2m0 4v-4h4M9 6v3l2 1"/>',
    cursor_crosshair: '<circle cx="9" cy="9" r="3.5"/><path d="M9 1.5v3.5M9 13v3.5M1.5 9H5M13 9h3.5"/>',
    cursor_dot: '<circle cx="9" cy="9" r="2.2" fill="currentColor"/>',
    cursor_arrow: '<path d="M4 2.5 14 9.5l-4.5 1.2L12 15.5l-1.8.8-2.5-4.8L4 14Z"/>',

    segment: '<path d="M3 14 15 4"/><circle cx="3" cy="14" r="1.6" fill="#ffffff"/><circle cx="15" cy="4" r="1.6" fill="#ffffff"/>',
    rayLine: '<path d="M3.5 13.5 15.5 3.5"/><circle cx="3.5" cy="13.5" r="1.7" fill="#ffffff"/><path d="M12 3.5h3.5V7"/>',
    straightLine: '<path d="M2 15 16 3"/><circle cx="6.5" cy="11.1" r="1.5" fill="#ffffff"/><circle cx="11.5" cy="6.9" r="1.5" fill="#ffffff"/>',
    horizontalStraightLine: '<path d="M1.5 9h15"/><circle cx="9" cy="9" r="1.7" fill="#ffffff"/>',
    horizontalRayLine: '<path d="M4 9h12.5"/><circle cx="4" cy="9" r="1.8" fill="#ffffff"/>',
    horizontalSegment: '<path d="M3 9h12"/><circle cx="3" cy="9" r="1.6" fill="#ffffff"/><circle cx="15" cy="9" r="1.6" fill="#ffffff"/>',
    verticalStraightLine: '<path d="M9 1.5v15"/><circle cx="9" cy="9" r="1.7" fill="#ffffff"/>',
    parallelStraightLine: '<path d="M2.5 12 13.5 4M4.5 15 15.5 7"/><circle cx="5.5" cy="9.8" r="1.4" fill="#ffffff"/><circle cx="12.5" cy="9.2" r="1.4" fill="#ffffff"/>',
    priceLine: '<path d="M1.5 10h10.5"/><rect x="12" y="7" width="4.5" height="6" rx="1"/><circle cx="4" cy="10" r="1.5" fill="#ffffff"/>',

    tvFibRetracement: '<path d="M2 3.5h14M2 7h14M2 10.5h14M2 14.5h14"/><circle cx="4" cy="3.5" r="1.3" fill="#ffffff"/><circle cx="14" cy="14.5" r="1.3" fill="#ffffff"/>',
    tvFibExtension: '<path d="M2 12.5 6.5 5 10 9.5"/><path d="M8.5 3.5h7.5M8.5 7.5h7.5M8.5 11.5h7.5M8.5 15h7.5" stroke-dasharray="2.5 1.5"/>',
    tvPriceRange: '<path d="M4 3h10M4 15h10M9 3v12M6.5 5.5 9 3l2.5 2.5M6.5 12.5 9 15l2.5-2.5"/>',
    tvTrendAngle: '<path d="M3 13.5h12M3 13.5 13 4.5"/><path d="M8.5 13.5a5.5 5.5 0 0 0-1.6-3.9"/>',
    tvLongPosition: '<rect x="3" y="2.5" width="12" height="13" rx=".6"/><path d="M3 10.5h12M9 8V4.5M7 6.5l2-2 2 2M6 13h6"/>',
    tvShortPosition: '<rect x="3" y="2.5" width="12" height="13" rx=".6"/><path d="M3 7.5h12M9 10v3.5M7 11.5l2 2 2-2M6 5h6"/>',

    tvRect: '<rect x="3" y="4" width="12" height="10" rx=".8"/><circle cx="3" cy="4" r="1.4" fill="#ffffff"/><circle cx="15" cy="14" r="1.4" fill="#ffffff"/>',
    tvTriangle: '<path d="M9 3.5 15.5 14.5h-13Z"/><circle cx="9" cy="3.5" r="1.3" fill="#ffffff"/>',
    tvCircle: '<circle cx="9" cy="9" r="5.5"/><circle cx="9" cy="9" r="1.2" fill="#ffffff"/>',
    tvCurve: '<path d="M2.5 13.5Q9 2.5 15.5 11.5"/><circle cx="2.5" cy="13.5" r="1.3" fill="#ffffff"/><circle cx="15.5" cy="11.5" r="1.3" fill="#ffffff"/>',
    tvBrush: '<path d="m7.5 9.5 6.7-6.7a1.4 1.4 0 0 1 2 2l-6.7 6.7ZM7.5 9.5c-2-.5-3.5.7-3.5 2.5 0 1.5-.7 2.5-2 3 2.8 1 6 .3 7-2 .3-.7.5-1 .5-1.5"/>',

    tvPath: '<path d="M2.5 13.5 7 6.5l4 4 4.5-6.5"/><path d="M12.5 4h3v3"/><circle cx="2.5" cy="13.5" r="1.2" fill="#ffffff"/><circle cx="7" cy="6.5" r="1.2" fill="#ffffff"/><circle cx="11" cy="10.5" r="1.2" fill="#ffffff"/>',
    tvElliottWave: '<path d="M2 13 5 6l2.5 4.5L11 3.5 13.5 12 16 7.5"/><path d="M4.5 3.5h1M10.5 1.5h1" stroke-width="1.6"/>',
    tvHeadShoulders: '<path d="M1.5 13.5 4.5 7.5 6.5 11 9 3.5l2.5 7.5 2-3.5 3 6"/><path d="M3 11h12" stroke-dasharray="2 2"/>',

    tvCallout: '<path d="M3 4.5h12v7H8.5L5.5 14.5v-3H3Z"/><path d="M6 8h6"/>',
    tvText: '<path d="M4 4h10M9 4v10M6.5 14h5"/>',
    tvFlagMark: '<path d="M5 15.5v-13M5 3l9 3.2L5 9.5"/>',

    /* B2 cursor tools */
    cursor_spotlight: '<circle cx="9" cy="9" r="7"/><path d="M6.6 5.4 12.6 9l-2.7.7 1.5 2.7-1.2.6-1.5-2.7-2.1 1.6Z"/>',
    cursor_eraser: '<path d="M7.5 15.5h8M3.3 11.4 10.6 4.1a1.6 1.6 0 0 1 2.3 0l2.1 2.1a1.6 1.6 0 0 1 0 2.3L8.6 15H6.5l-3.2-3.1a.4.4 0 0 1 0-.5Z"/><path d="m6.6 8 4.4 4.4"/>',

    /* B2 trend */
    tvInfoLine: '<path d="M2.5 12 10.5 4"/><circle cx="2.5" cy="12" r="1.4" fill="#ffffff"/><circle cx="10.5" cy="4" r="1.4" fill="#ffffff"/><rect x="9.5" y="10" width="6.5" height="5" rx="1.6"/>',
    tvCrossLine: '<path d="M1.5 9h15M9 1.5v15"/><circle cx="9" cy="9" r="1.8" fill="#ffffff"/>',
    tvRegressionTrend: '<path d="M2 8 16 2.5M2 15.5 16 10"/><path d="M2 11.8 16 6.2" stroke-dasharray="2.4 1.6"/><circle cx="4" cy="11" r="1.2" fill="#ffffff"/><circle cx="14" cy="7" r="1.2" fill="#ffffff"/>',
    tvFlatChannel: '<path d="M2 14h14M2 9.5 16 3"/><circle cx="2" cy="9.5" r="1.3" fill="#ffffff"/><circle cx="16" cy="3" r="1.3" fill="#ffffff"/><circle cx="9" cy="14" r="1.3" fill="#ffffff"/>',
    tvDisjointChannel: '<path d="M2 7.5 16 3M2 10.5 16 15"/><circle cx="2" cy="7.5" r="1.3" fill="#ffffff"/><circle cx="16" cy="3" r="1.3" fill="#ffffff"/><circle cx="2" cy="10.5" r="1.3" fill="#ffffff"/>',
    tvPitchfork: '<path d="M2 15 7.5 9.5M7.5 9.5 16 9.5M5.5 4.5 16 4.5M9.5 14.5h6.5M5.5 4.5 9.5 14.5"/><circle cx="2" cy="15" r="1.3" fill="#ffffff"/>',
    tvSchiffPitchfork: '<path d="M2 15 4.5 10" stroke-dasharray="1.6 1.4"/><path d="M4.5 10 16 9.5M5.5 4.5 16 4.5M9.5 14.5h6.5M5.5 4.5 9.5 14.5"/><circle cx="2" cy="15" r="1.3" fill="#ffffff"/>',

    /* B2 fib & gann */
    tvFibChannel: '<path d="M2 6.5 14 2.5M2 10 14 6M3 13.5 15 9.5M4 16.5 16 12.5"/><circle cx="2" cy="6.5" r="1.2" fill="#ffffff"/>',
    tvFibTimeZone: '<path d="M2.5 2v14M5 2v14M8.5 2v14M15 2v14"/><circle cx="2.5" cy="9" r="1.2" fill="#ffffff"/>',
    tvFibSpeedFan: '<path d="M2.5 15.5 15.5 2.5M2.5 15.5 15.5 7M2.5 15.5 15.5 11M2.5 15.5 7 2.5M2.5 15.5 11 2.5"/><path d="M2.5 2.5h13v13" stroke-dasharray="1.6 1.6"/>',
    tvFibTrendTime: '<path d="M2 14 5 5l3 6"/><path d="M10.5 2v14M13 2v14M15.5 2v14"/><circle cx="2" cy="14" r="1.2" fill="#ffffff"/>',
    tvFibCircles: '<circle cx="9" cy="9" r="7"/><circle cx="9" cy="9" r="4.4"/><circle cx="9" cy="9" r="2"/>',
    tvFibSpiral: '<path d="M9.5 9a1.3 1.3 0 0 1-2.2-.9 2.5 2.5 0 0 1 2.7-2.5 3.9 3.9 0 0 1 3.7 4.1A5.8 5.8 0 0 1 7.6 15 7.5 7.5 0 0 1 1.8 7.6"/><path d="M9 9l6.5-6.5"/>',
    tvFibSpeedArc: '<path d="M2 15.5h14M3.5 15.5a5.5 5.5 0 0 1 11 0M5.8 15.5a3.2 3.2 0 0 1 6.4 0M1.5 15.5a7.5 7.5 0 0 1 15 0"/>',
    tvFibWedge: '<path d="M2.5 15.5 15.5 15.5M2.5 15.5 12 4"/><path d="M8 15.5a5.5 5.5 0 0 0-1.9-4.2M12 15.5a9.5 9.5 0 0 0-3.4-7.3"/>',
    tvPitchfan: '<path d="M2 15 15 3M2 15l14-6M2 15l14-1.5M2 15 9.5 2.5"/><circle cx="2" cy="15" r="1.3" fill="#ffffff"/>',
    tvGannBox: '<rect x="2.5" y="2.5" width="13" height="13" rx=".6"/><path d="M6.8 2.5v13M11.2 2.5v13M2.5 6.8h13M2.5 11.2h13"/>',
    tvGannSquareFixed: '<rect x="2.5" y="2.5" width="13" height="13" rx=".6"/><path d="M2.5 15.5 15.5 2.5M2.5 2.5l13 13M2.5 9a6.5 6.5 0 0 1 6.5 6.5"/>',
    tvGannSquare: '<rect x="2.5" y="2.5" width="13" height="13" rx=".6"/><path d="M2.5 15.5 15.5 2.5M2.5 15.5 15.5 9M2.5 15.5 9 2.5M9 2.5v13M2.5 9h13"/>',
    tvGannFan: '<path d="M2.5 15.5 6 2.5M2.5 15.5 10 2.5M2.5 15.5 15.5 2.5M2.5 15.5 15.5 8M2.5 15.5 15.5 12"/><circle cx="2.5" cy="15.5" r="1.2" fill="#ffffff"/>',

    /* B2 patterns, elliott, cycles */
    tvXabcd: '<path d="M2 14 5 4l3.5 6L12 2.5 16 13"/><path d="M2 14 8.5 10 16 13" stroke-dasharray="1.6 1.4"/><circle cx="2" cy="14" r="1.1" fill="#ffffff"/><circle cx="16" cy="13" r="1.1" fill="#ffffff"/>',
    tvCypher: '<path d="M2 14 5.5 3.5 8 9l4-6.5L16 12"/><path d="M2 14 12 2.5" stroke-dasharray="1.6 1.4"/><circle cx="2" cy="14" r="1.1" fill="#ffffff"/>',
    tvAbcd: '<path d="M2 14 6.5 4 11 10.5 16 2.5"/><path d="M2 14 11 10.5M6.5 4 16 2.5" stroke-dasharray="1.6 1.4"/>',
    tvPatternTriangle: '<path d="M2 3 6 14l4-8.5 3.5 5.5"/><path d="M2 3 16 9.5M6 14l10-4.5" stroke-dasharray="1.6 1.4"/>',
    tvThreeDrives: '<path d="M1.5 15 4 8l2 3 3-6.5 2 3 3.5-6 2.5 4"/><circle cx="4" cy="8" r="1" fill="#ffffff"/><circle cx="9" cy="4.5" r="1" fill="#ffffff"/><circle cx="14.5" cy="1.5" r="1" fill="#ffffff"/>',
    tvElliottABC: '<path d="M2 4 7 12l3.5-4.5L16 15"/><path d="M6.5 2.5h1M10 2h1M15 6.5h1" stroke-width="1.6"/>',
    tvElliottTriangle: '<path d="M1.5 3 4 14l3-9 2.5 7 2.5-5 2 4 2-2.5"/><path d="M4 14 16 11M4 3l12 5" stroke-dasharray="1.6 1.4"/>',
    tvElliottWXY: '<path d="M2 3 7 12.5l3.5-4.5L16 15"/><path d="M6.5 15.5h1M10 5h1M15 11.5h1" stroke-width="1.6"/>',
    tvElliottWXYXZ: '<path d="M1.5 3 4.5 11 7 7l3 7 2.5-4 4 6"/><path d="M4 14h1M12 7h1" stroke-width="1.6"/>',
    tvCyclicLines: '<path d="M3 2v14M7 2v14M11 2v14M15 2v14"/><circle cx="3" cy="9" r="1.3" fill="#ffffff"/><circle cx="7" cy="9" r="1.3" fill="#ffffff"/>',
    tvTimeCycles: '<path d="M1.5 12.5a3.7 3.7 0 0 1 7.5 0 3.7 3.7 0 0 1 7.5 0"/><circle cx="1.5" cy="12.5" r="1.2" fill="#ffffff"/><circle cx="9" cy="12.5" r="1.2" fill="#ffffff"/>',
    tvSineLine: '<path d="M1.5 9c1.8-6 4.2-6 6 0s4.2 6 6 0c.9-3 1.9-4.2 3-4.4"/>',

    /* B2 forecasting, volume based, measure */
    tvForecast: '<path d="M2.5 14 12 5" stroke-dasharray="2 1.6"/><path d="M9 5h3.5v3.5"/><circle cx="2.5" cy="14" r="1.4" fill="#ffffff"/><path d="M11 2.5h5M11 15.5h5M13.5 11v4.5"/>',
    tvBarsPattern: '<path d="M3 3v12M7 5v8M11 2.5v10M15 6v9"/><rect x="2" y="6" width="2" height="5"/><rect x="6" y="7" width="2" height="3"/><rect x="10" y="4" width="2" height="5"/><rect x="14" y="8" width="2" height="4"/>',
    tvGhostFeed: '<path d="M1.5 14 5 10l3 1.5 3.5-5 5-3"/><path d="M5 7v6M8.5 9v5M12 4v6M15.5 2v5" stroke-dasharray="1.4 1.2"/>',
    tvProjection: '<path d="M2.5 15.5 9 2.5M2.5 15.5 15.5 9"/><path d="M9 2.5a9.5 9.5 0 0 1 6.5 6.5"/><circle cx="2.5" cy="15.5" r="1.3" fill="#ffffff"/>',
    tvAnchoredVwap: '<path d="M4 3v12M9 5v9M14 2.5v10"/><rect x="3" y="6" width="2" height="5"/><rect x="8" y="7" width="2" height="4"/><rect x="13" y="4" width="2" height="5"/><path d="M1.5 12c4-1 8-5 15-6"/>',
    tvFixedRangeVP: '<path d="M3 2.5v13M15 2.5v13"/><path d="M3 4.5h5M3 7h8M3 9.5h10M3 12h6M3 14.5h3"/>',
    tvAnchoredVP: '<circle cx="2.5" cy="9" r="1.4" fill="#ffffff"/><path d="M4 9h3M7 3v12"/><path d="M7 4.5h6M7 7h9M7 9.5h7M7 12h5M7 14.5h3"/>',
    tvDateRange: '<path d="M3 3v12M15 3v12M3 9h12"/><path d="M12.5 6.5 15 9l-2.5 2.5"/>',
    tvDatePriceRange: '<rect x="2.5" y="2.5" width="13" height="13" rx=".8"/><path d="M2.5 9h13M9 2.5v13M12.8 7 15.3 9.2 12.8 11.4M6.8 5.2 9 2.8 11.2 5.2"/>',

    /* B2 brushes, arrows, shapes */
    tvHighlighter: '<path d="M4 16.5h10"/><path d="M5 13.5 4 11l7.5-8.5 3.5 3L8 13Z"/><path d="M5 13.5 3.5 15h3L8 13"/>',
    tvArrowMarker: '<path d="M3 15 11.5 6.5 10 5l6-2.5-2.5 6-1.5-1.5L4 16Z"/>',
    tvArrowLine: '<path d="M3 15 14 4"/><path d="M8.5 4H14v5.5"/><circle cx="3" cy="15" r="1.2" fill="#ffffff"/>',
    tvArrowUp: '<path d="M9 2.5 15 9h-3.5v6.5h-5V9H3Z"/>',
    tvArrowDown: '<path d="M9 15.5 3 9h3.5V2.5h5V9H15Z"/>',
    tvRotatedRect: '<path d="M2.5 10 8 3.5l7.5 4.5L10 14.5Z"/><circle cx="2.5" cy="10" r="1.2" fill="#ffffff"/><circle cx="8" cy="3.5" r="1.2" fill="#ffffff"/><circle cx="15.5" cy="8" r="1.2" fill="#ffffff"/>',
    tvEllipse: '<ellipse cx="9" cy="9" rx="7" ry="4.5"/><circle cx="2" cy="9" r="1.2" fill="#ffffff"/><circle cx="16" cy="9" r="1.2" fill="#ffffff"/><circle cx="9" cy="4.5" r="1.2" fill="#ffffff"/>',
    tvPolyline: '<path d="M2.5 14 6 5.5 10 12l5.5-8"/><circle cx="2.5" cy="14" r="1.2" fill="#ffffff"/><circle cx="6" cy="5.5" r="1.2" fill="#ffffff"/><circle cx="10" cy="12" r="1.2" fill="#ffffff"/><circle cx="15.5" cy="4" r="1.2" fill="#ffffff"/>',
    tvArc: '<path d="M2.5 14.5A9 9 0 0 1 15.5 4"/><path d="M2.5 14.5 15.5 4" stroke-dasharray="1.6 1.4"/><circle cx="2.5" cy="14.5" r="1.2" fill="#ffffff"/><circle cx="15.5" cy="4" r="1.2" fill="#ffffff"/>',

    /* B2 text & content */
    tvNote: '<path d="M3 2.5h12v8.5l-4 4.5H3Z"/><path d="M11 15.5V11h4M6 6h6M6 9h4"/>',
    tvPriceNote: '<path d="M3 2.5h12v9.5H8l-3 3.5v-3.5H3Z"/><path d="M9 4v6.5M10.8 5.3H8.3a1.2 1.2 0 0 0 0 2.4h1.4a1.2 1.2 0 0 1 0 2.4H7.2"/>',
    tvPin: '<path d="M9 16.5S3.5 10.8 3.5 7.2a5.5 5.5 0 0 1 11 0C14.5 10.8 9 16.5 9 16.5Z"/><circle cx="9" cy="7.2" r="2"/>',
    tvTable: '<rect x="2" y="3" width="14" height="12" rx="1"/><path d="M2 7h14M2 11h14M7 3v12"/>',
    tvComment: '<path d="M5 3.5h8a3.5 3.5 0 0 1 0 7H7.5L4 14v-3.6A3.5 3.5 0 0 1 5 3.5Z"/>',
    tvPriceLabel: '<path d="M3 3h12v8H8l-3 3.5V11H3Z"/><path d="M6 7h6"/>',
    tvSignpost: '<path d="M9 9.5v7"/><circle cx="9" cy="5.5" r="4"/><path d="m9 3.6.6 1.3 1.4.2-1 1 .2 1.4L9 6.8l-1.2.7.2-1.4-1-1 1.4-.2Z"/>',
    tvImageStamp: '<rect x="2" y="3" width="14" height="12" rx="1.2"/><circle cx="6" cy="7" r="1.4"/><path d="m2.5 13.5 4-4 3 3 2-2 4 3.5"/>',
    tvPostCard: '<path d="M3 3l12 12M15 3 3 15"/>',
    tvIdeaCard: '<path d="M6.5 12.5a5 5 0 1 1 5 0V14h-5Z"/><path d="M7 16.2h4M9 9v3"/>',

    ruler: '<path d="M2.5 12.5 12.5 2.5l3 3-10 10Z"/><path d="M6.5 8.5l1.6 1.6M9 6l1.6 1.6M11.5 3.5l1.6 1.6"/>',
    zoomIn: '<circle cx="8" cy="8" r="5.2"/><path d="M12 12l4 4M8 5.5v5M5.5 8h5"/>',
    zoomReset: '<circle cx="8" cy="8" r="5.2"/><path d="M12 12l4 4M5.8 8h4.4"/>',
    magnet: '<path d="M4.5 3.5v5.8a4.5 4.5 0 0 0 9 0V3.5M4.5 6h2.8M10.7 6h2.8"/>',
    stayDrawing: '<path d="M3.5 13.5 11 6l2 2-7.5 5.5H3.5Z"/><rect x="11.5" y="10.5" width="4.5" height="4" rx=".8"/><path d="M12.5 10.5V9.2a1.2 1.2 0 0 1 2.5 0v1.3"/>',
    lockClosed: '<rect x="3.5" y="8" width="11" height="7" rx="1.2"/><path d="M5.5 8V5.5a3.5 3.5 0 0 1 7 0V8"/>',
    lockOpen: '<rect x="3.5" y="8" width="11" height="7" rx="1.2"/><path d="M5.5 8V5.5a3.5 3.5 0 0 1 6.7-1.4"/>',
    eye: '<path d="M1.5 9c3.5-5.5 11.5-5.5 15 0-3.5 5.5-11.5 5.5-15 0Z"/><circle cx="9" cy="9" r="2.2"/>',
    eyeOff: '<path d="M2.5 2.5 15.5 15.5M5 5.5C7.2 4 11 4.2 16.5 9l-2 2.5M12.8 13.3C10.5 14 7 13.8 1.5 9l2.4-2.8"/>',
    trash: '<path d="M3 4.5h12M7 4.5v-2h4v2M5 4.5l.8 10.5h6.4L13 4.5M7.5 7.2v5.3M10.5 7.2v5.3"/>',
    star: '<path d="M9 2l2.1 4.4 4.9.7-3.5 3.4.8 4.8L9 13l-4.3 2.3.8-4.8L2 7.1l4.9-.7Z"/>',
    grip: '<circle cx="6.5" cy="5" r="1.1" fill="currentColor" stroke="none"/><circle cx="11.5" cy="5" r="1.1" fill="currentColor" stroke="none"/><circle cx="6.5" cy="9" r="1.1" fill="currentColor" stroke="none"/><circle cx="11.5" cy="9" r="1.1" fill="currentColor" stroke="none"/><circle cx="6.5" cy="13" r="1.1" fill="currentColor" stroke="none"/><circle cx="11.5" cy="13" r="1.1" fill="currentColor" stroke="none"/>',
    lineSolid: '<path d="M2 9h14"/>',
    lineDashed: '<path d="M2 9h3.5M7.5 9h3.5M13 9h3"/>',
    lineDotted: '<path d="M2.5 9h1.2M6.2 9h1.2M9.9 9h1.2M13.6 9h1.2"/>',
    template: '<rect x="2.5" y="2.5" width="5" height="5" rx="1"/><rect x="10.5" y="2.5" width="5" height="5" rx="1"/><rect x="2.5" y="10.5" width="5" height="5" rx="1"/><path d="M13 10.5v5M10.5 13h5"/>',
    edit: '<path d="M11.8 3.2 14.8 6.2 6.4 14.6H3.4v-3z"/><path d="M10 5l3 3"/>',
    settings: '<path d="M9 2.2 14.9 5.6v6.8L9 15.8 3.1 12.4V5.6Z"/><circle cx="9" cy="9" r="2.2"/>',
    alert: '<circle cx="9" cy="9.5" r="5.5"/><path d="M9 6.5v3l2 1.5M5 3.5 3 5.5M13 3.5l2 2M13.5 13v3M12 14.5h3"/>',
    more: '<circle cx="4.5" cy="9" r="1.2" fill="currentColor" stroke="none"/><circle cx="9" cy="9" r="1.2" fill="currentColor" stroke="none"/><circle cx="13.5" cy="9" r="1.2" fill="currentColor" stroke="none"/>',
    editText: '<path d="M3 13.5h12M4.5 10.5 11.5 3.5l2.5 2.5-7 7H4.5Z"/>',
    chevronDown: '<path d="m4.5 7 4.5 4.5L13.5 7"/>',
    chevronUp: '<path d="m4.5 11 4.5-4.5 4.5 4.5"/>',
  };

  function iconSvg(name, size = 20) {
    const body = TOOL_SVGS[name] || TOOL_SVGS.segment;
    return `<svg width="${size}" height="${size}" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  // `pts` = user clicks needed (KLineChart totalStep - 1, multi-point tools report their max);
  // `data` marks tools that read bars from ChartSite.getDisplayBars().
  const M = (key, label, defaultColor, pts, extra = {}) => ({ key, label, defaultColor, pts, ...extra });
  const TOOLS_META = {
    /* legacy 26 keys: never rename, only the display label is aligned with TradingView */
    segment: M('segment', '趋势线', '#2962ff', 2, { hotkey: 'Alt + T' }),
    rayLine: M('rayLine', '射线', '#2962ff', 2),
    straightLine: M('straightLine', '延长线', '#2962ff', 2),
    tvTrendAngle: M('tvTrendAngle', '趋势角度', '#2962ff', 2),
    horizontalStraightLine: M('horizontalStraightLine', '水平线', '#f23645', 1, { hotkey: 'Alt + H' }),
    horizontalRayLine: M('horizontalRayLine', '水平射线', '#2962ff', 1, { hotkey: 'Alt + J' }),
    horizontalSegment: M('horizontalSegment', '水平线段', '#2962ff', 2),
    verticalStraightLine: M('verticalStraightLine', '垂直线', '#787b86', 1, { hotkey: 'Alt + V' }),
    parallelStraightLine: M('parallelStraightLine', '平行通道', '#2962ff', 3),
    priceLine: M('priceLine', '价格线', '#2962ff', 1),
    tvFibRetracement: M('tvFibRetracement', '斐波那契回撤', '#787b86', 2, { hotkey: 'Alt + F' }),
    tvFibExtension: M('tvFibExtension', '斐波那契趋势扩展', '#787b86', 3),
    tvPath: M('tvPath', '路径', '#2962ff', 49),
    tvElliottWave: M('tvElliottWave', '艾略特脉冲波（1·2·3·4·5）', '#1e88e5', 6),
    tvHeadShoulders: M('tvHeadShoulders', '头肩形态', '#7e57c2', 7),
    tvLongPosition: M('tvLongPosition', '多头仓位', '#089981', 3),
    tvShortPosition: M('tvShortPosition', '空头仓位', '#f23645', 3),
    tvPriceRange: M('tvPriceRange', '价格范围', '#2962ff', 2),
    tvRect: M('tvRect', '矩形', '#2962ff', 2, { hotkey: 'Alt + Shift + R' }),
    tvTriangle: M('tvTriangle', '三角形', '#2962ff', 3),
    tvCircle: M('tvCircle', '圆', '#2962ff', 2),
    tvCurve: M('tvCurve', '曲线', '#2962ff', 3),
    tvBrush: M('tvBrush', '笔刷', '#2962ff', 0, { freehand: true }),
    tvCallout: M('tvCallout', '标注', '#7e57c2', 2),
    tvText: M('tvText', '文字', '#131722', 1),
    tvFlagMark: M('tvFlagMark', '旗标', '#f23645', 1),

    /* B2 trend */
    tvInfoLine: M('tvInfoLine', '信息线', '#2962ff', 2),
    tvCrossLine: M('tvCrossLine', '横线', '#2962ff', 1, { hotkey: 'Alt + C' }),
    tvRegressionTrend: M('tvRegressionTrend', '回归趋势', '#2962ff', 2, { data: true }),
    tvFlatChannel: M('tvFlatChannel', '平顶/平底', '#2962ff', 3),
    tvDisjointChannel: M('tvDisjointChannel', '不相交通道', '#2962ff', 3),
    tvPitchfork: M('tvPitchfork', '分叉线', '#2962ff', 3),
    tvSchiffPitchfork: M('tvSchiffPitchfork', '希夫干草叉', '#2962ff', 3),
    /* B2 fib & gann */
    tvFibChannel: M('tvFibChannel', '斐波那契通道', '#787b86', 3),
    tvFibTimeZone: M('tvFibTimeZone', '斐波那契时区', '#2962ff', 2),
    tvFibSpeedFan: M('tvFibSpeedFan', '斐波那契速度阻力扇', '#787b86', 2),
    tvFibTrendTime: M('tvFibTrendTime', '斐波那契趋势时间', '#787b86', 3),
    tvFibCircles: M('tvFibCircles', '斐波那契圈', '#787b86', 2),
    tvFibSpiral: M('tvFibSpiral', '斐波那契螺旋', '#2962ff', 2),
    tvFibSpeedArc: M('tvFibSpeedArc', '斐波那契速度阻力弧', '#787b86', 2),
    tvFibWedge: M('tvFibWedge', '斐波那契楔形', '#787b86', 3),
    tvPitchfan: M('tvPitchfan', '倾斜扇形', '#787b86', 3),
    tvGannBox: M('tvGannBox', '江恩箱', '#787b86', 2),
    tvGannSquareFixed: M('tvGannSquareFixed', '固定江恩正方', '#787b86', 2),
    tvGannSquare: M('tvGannSquare', '江恩正方', '#787b86', 2),
    tvGannFan: M('tvGannFan', '江恩扇', '#787b86', 2),
    /* B2 patterns / elliott / cycles */
    tvXabcd: M('tvXabcd', 'XABCD形态', '#2962ff', 5),
    tvCypher: M('tvCypher', '赛福形态', '#7e57c2', 5),
    tvAbcd: M('tvAbcd', 'ABCD形态', '#089981', 4),
    tvPatternTriangle: M('tvPatternTriangle', '三角形态', '#ff9800', 4),
    tvThreeDrives: M('tvThreeDrives', '三驱形态', '#e91e63', 6),
    tvElliottABC: M('tvElliottABC', '艾略特修正浪（A·B·C）', '#f57c00', 4),
    tvElliottTriangle: M('tvElliottTriangle', '艾略特三角波（A·B·C·D·E）', '#00897b', 6),
    tvElliottWXY: M('tvElliottWXY', '艾略特双重组合浪（W·X·Y）', '#8e24aa', 4),
    tvElliottWXYXZ: M('tvElliottWXYXZ', '艾略特三重组合浪（W·X·Y·X·Z）', '#6d4c41', 6),
    tvCyclicLines: M('tvCyclicLines', '循环线', '#2962ff', 2),
    tvTimeCycles: M('tvTimeCycles', '时间循环', '#2962ff', 2),
    tvSineLine: M('tvSineLine', '正弦线', '#2962ff', 2),
    /* B2 forecasting / volume / measure */
    tvForecast: M('tvForecast', '仓位预测', '#2962ff', 2, { data: true }),
    tvBarsPattern: M('tvBarsPattern', 'K线形态', '#2962ff', 3, { data: true }),
    tvGhostFeed: M('tvGhostFeed', '模拟K线', '#787b86', 2),
    tvProjection: M('tvProjection', '扇形', '#2962ff', 3),
    tvAnchoredVwap: M('tvAnchoredVwap', '锚定VWAP', '#ff9800', 1, { data: true }),
    tvFixedRangeVP: M('tvFixedRangeVP', '固定范围成交量分布图', '#2962ff', 2, { data: true }),
    tvAnchoredVP: M('tvAnchoredVP', '锚定成交量分布图', '#2962ff', 1, { data: true }),
    tvDateRange: M('tvDateRange', '日期范围', '#2962ff', 2, { data: true }),
    tvDatePriceRange: M('tvDatePriceRange', '日期和价格范围', '#2962ff', 2, { data: true }),
    /* B2 brushes / arrows / shapes */
    tvHighlighter: M('tvHighlighter', '荧光笔', '#f9a825', 0, { freehand: true }),
    tvArrowMarker: M('tvArrowMarker', '箭头标记', '#2962ff', 2),
    tvArrowLine: M('tvArrowLine', '箭头', '#2962ff', 2),
    tvArrowUp: M('tvArrowUp', '向上箭头', '#089981', 1),
    tvArrowDown: M('tvArrowDown', '向下箭头', '#f23645', 1),
    tvRotatedRect: M('tvRotatedRect', '旋转矩形', '#2962ff', 3),
    tvEllipse: M('tvEllipse', '椭圆', '#2962ff', 3),
    tvPolyline: M('tvPolyline', '折线', '#2962ff', 49),
    tvArc: M('tvArc', '弧形', '#2962ff', 3),
    /* B2 text & content */
    tvNote: M('tvNote', '笔记', '#2962ff', 1, { editable: true }),
    tvPriceNote: M('tvPriceNote', '价格笔记', '#2962ff', 2, { editable: true }),
    tvPin: M('tvPin', '置顶', '#f23645', 1, { editable: true }),
    tvTable: M('tvTable', '表格', '#2962ff', 1, { editable: true }),
    tvComment: M('tvComment', '评论', '#2962ff', 1, { editable: true }),
    tvPriceLabel: M('tvPriceLabel', '价格标签', '#2962ff', 1, { editable: true }),
    tvSignpost: M('tvSignpost', '指示牌', '#2962ff', 1, { editable: true }),
    tvImageStamp: M('tvImageStamp', '图片', '#2962ff', 1, { editable: true }),
    tvPostCard: M('tvPostCard', '帖子', '#131722', 1, { editable: true }),
    tvIdeaCard: M('tvIdeaCard', '观点', '#2962ff', 1, { editable: true }),
  };
  TOOLS_META.tvCallout.editable = true;
  TOOLS_META.tvText.editable = true;
  TOOLS_META.tvArrowUp.editable = true;
  TOOLS_META.tvArrowDown.editable = true;

  const LEGACY_KEYS = [
    'segment', 'rayLine', 'straightLine', 'tvTrendAngle', 'horizontalStraightLine', 'horizontalRayLine', 'horizontalSegment',
    'verticalStraightLine', 'parallelStraightLine', 'priceLine', 'tvFibRetracement', 'tvFibExtension', 'tvPath', 'tvElliottWave',
    'tvHeadShoulders', 'tvLongPosition', 'tvShortPosition', 'tvPriceRange', 'tvRect', 'tvTriangle', 'tvCircle', 'tvCurve',
    'tvBrush', 'tvCallout', 'tvText', 'tvFlagMark',
  ];

  /* Cursor flyout (not drawing overlays). Sections without title render as separators. */
  const CURSOR_TOOLS = {
    crosshair: { key: 'crosshair', label: '十字线', icon: 'cursor_crosshair' },
    dot: { key: 'dot', label: '圆点', icon: 'cursor_dot' },
    arrow: { key: 'arrow', label: '箭头', icon: 'cursor_arrow' },
    spotlight: { key: 'spotlight', label: '荧光笔', icon: 'cursor_spotlight' },
    eraser: { key: 'eraser', label: '橡皮擦', icon: 'cursor_eraser' },
  };
  const CURSOR_GROUP = {
    id: 'cursor',
    label: '光标',
    sections: [
      { title: '', items: ['crosshair', 'dot', 'arrow', 'spotlight'] },
      { title: '', items: ['eraser'] },
    ],
  };

  const GROUP_DEFS = [
    {
      id: 'trend', label: '趋势工具', defaultTool: 'segment',
      sections: [
        { title: '线', items: ['segment', 'rayLine', 'tvInfoLine', 'straightLine', 'tvTrendAngle', 'horizontalStraightLine', 'horizontalRayLine', 'verticalStraightLine', 'tvCrossLine'] },
        { title: '通道', items: ['parallelStraightLine', 'tvRegressionTrend', 'tvFlatChannel', 'tvDisjointChannel'] },
        { title: '分叉线', items: ['tvPitchfork', 'tvSchiffPitchfork'] },
      ],
      // still armable (favourites bar / remembered group tool) but not listed in the flyout
      legacyItems: ['horizontalSegment', 'priceLine'],
    },
    {
      id: 'fib', label: '斐波那契与江恩', defaultTool: 'tvFibRetracement',
      sections: [
        { title: '斐波那契', items: ['tvFibRetracement', 'tvFibExtension', 'tvFibChannel', 'tvFibTimeZone', 'tvFibSpeedFan', 'tvFibTrendTime', 'tvFibCircles', 'tvFibSpiral', 'tvFibSpeedArc', 'tvFibWedge', 'tvPitchfan'] },
        { title: '江恩', items: ['tvGannBox', 'tvGannSquareFixed', 'tvGannSquare', 'tvGannFan'] },
      ],
    },
    {
      id: 'pattern', label: '形态', defaultTool: 'tvHeadShoulders',
      sections: [
        { title: '图表形态', items: ['tvXabcd', 'tvCypher', 'tvHeadShoulders', 'tvAbcd', 'tvPatternTriangle', 'tvThreeDrives'] },
        { title: '艾略特波浪', items: ['tvElliottWave', 'tvElliottABC', 'tvElliottTriangle', 'tvElliottWXY', 'tvElliottWXYXZ'] },
        { title: '循环', items: ['tvCyclicLines', 'tvTimeCycles', 'tvSineLine'] },
      ],
    },
    {
      id: 'forecast', label: '预测和测量工具', defaultTool: 'tvLongPosition',
      sections: [
        { title: '预测', items: ['tvLongPosition', 'tvShortPosition', 'tvForecast', 'tvBarsPattern', 'tvGhostFeed', 'tvProjection'] },
        { title: '基于成交量', items: ['tvAnchoredVwap', 'tvFixedRangeVP', 'tvAnchoredVP'] },
        { title: '测量', items: ['tvPriceRange', 'tvDateRange', 'tvDatePriceRange'] },
      ],
    },
    {
      id: 'geom', label: '几何形状', defaultTool: 'tvRect',
      sections: [
        { title: '笔刷', items: ['tvBrush', 'tvHighlighter'] },
        { title: '箭头', items: ['tvArrowMarker', 'tvArrowLine', 'tvArrowUp', 'tvArrowDown'] },
        { title: '形状', items: ['tvRect', 'tvRotatedRect', 'tvPath', 'tvCircle', 'tvEllipse', 'tvPolyline', 'tvTriangle', 'tvArc', 'tvCurve'] },
      ],
    },
    {
      id: 'text', label: '文本与笔记', defaultTool: 'tvCallout',
      sections: [
        { title: '文本和笔记', items: ['tvText', 'tvNote', 'tvPriceNote', 'tvPin', 'tvTable', 'tvCallout', 'tvComment', 'tvPriceLabel', 'tvSignpost', 'tvFlagMark'] },
        { title: '内容', items: ['tvImageStamp', 'tvPostCard', 'tvIdeaCard'] },
      ],
    },
  ];
  // `items` stays a flat list so pre-B2 code paths (`grp.items.includes`) keep working.
  const DRAWING_GROUPS = GROUP_DEFS.map((g) => ({
    ...g,
    items: [...g.sections.flatMap((s) => s.items), ...(g.legacyItems || [])],
  }));

  // Matches the user's TradingView floating favorites bar order
  const DEFAULT_FAV_TOOLS = [
    'tvRect',
    'tvFibRetracement',
    'rayLine',
    'horizontalRayLine',
    'parallelStraightLine',
    'tvPriceRange',
    'tvTrendAngle',
    'tvLongPosition',
    'tvFibExtension',
    'tvCurve',
    'tvFlagMark',
    'tvHeadShoulders',
    'tvCallout',
    'tvElliottWave',
    'horizontalSegment',
    'tvPath',
    'tvBrush',
    'tvCircle',
  ];

  /* ===== C3a: Enhanced overlay registrations & sticker tool group ===== */

  // --- Utility: extend a line to chart bounds ---
  function clampedLineCoords(c0, c1, bnd, extLeft, extRight) {
    const dx = c1.x - c0.x, dy = c1.y - c0.y;
    let start = { x: c0.x, y: c0.y }, end = { x: c1.x, y: c1.y };
    if (Math.abs(dx) < 0.001) {
      if (extLeft)  start = { x: c0.x, y: 0 };
      if (extRight) end   = { x: c1.x, y: bnd.height };
    } else {
      if (extLeft)  { const x = Math.min(0, c0.x, c1.x); const t = (x - c0.x) / dx; start = { x, y: c0.y + t * dy }; }
      if (extRight) { const x = Math.max(bnd.width, c0.x, c1.x); const t = (x - c0.x) / dx; end = { x, y: c0.y + t * dy }; }
    }
    return [start, end];
  }

  // --- Utility: arrowhead polygon figure ---
  function arrowFig(tip, base, sz, color) {
    const dx = tip.x - base.x, dy = tip.y - base.y;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / len, uy = dy / len, perp = sz * 3.5, back = sz * 7;
    return {
      type: 'polygon', ignoreEvent: true,
      attrs: { coordinates: [
        tip,
        { x: tip.x - ux * back - uy * perp, y: tip.y - uy * back + ux * perp },
        { x: tip.x - ux * back + uy * perp, y: tip.y - uy * back - ux * perp },
      ] },
      styles: { style: 'fill', color },
    };
  }

  // --- Utility: inline text figure with warm-cream background ---
  function inlineText(x, y, text, color, size, weight, alignH, alignV) {
    return {
      type: 'text', ignoreEvent: true,
      attrs: { x, y, text: String(text), align: alignH || 'left', baseline: alignV || 'bottom' },
      styles: {
        style: 'fill', color: color || '#131722', size: size || 11, weight: weight || '500',
        backgroundColor: 'rgba(255,253,234,0.85)', borderRadius: 3,
        paddingLeft: 3, paddingRight: 3, paddingTop: 1, paddingBottom: 1,
      },
    };
  }

  // --- ENHANCED LINE TOOLS (override built-ins to support extendData) ---
  ;(function overrideLineTools() {
    const configs = {
      segment:                { totalStep: 3, twoPoints: true  },
      rayLine:                { totalStep: 3, twoPoints: true  },
      straightLine:           { totalStep: 3, twoPoints: true  },
      horizontalStraightLine: { totalStep: 2, twoPoints: false },
      horizontalRayLine:      { totalStep: 2, twoPoints: false },
      horizontalSegment:      { totalStep: 3, twoPoints: true  },
      verticalStraightLine:   { totalStep: 2, twoPoints: false },
      priceLine:              { totalStep: 2, twoPoints: false },
    };
    for (const [name, cfg] of Object.entries(configs)) {
      registerOverlay({
        name,
        totalStep: cfg.totalStep,
        needDefaultPointFigure: true,
        needDefaultXAxisFigure: true,
        needDefaultYAxisFigure: true,
        createPointFigures({ coordinates, bounding, overlay }) {
          if (!coordinates.length) return [];
          const st  = resolveStyle(overlay);
          const ext = st.ext;
          const pts = overlay.points || [];
          const c0  = coordinates[0];
          const c1  = cfg.twoPoints ? (coordinates[1] || c0) : c0;
          if (cfg.twoPoints && coordinates.length < 2) return [];
          let start, end;
          if (name === 'verticalStraightLine') {
            start = { x: c0.x, y: 0 }; end = { x: c0.x, y: bounding.height };
          } else if (name === 'priceLine') {
            start = { x: 0, y: c0.y }; end = { x: bounding.width, y: c0.y };
          } else if (name === 'horizontalStraightLine') {
            start = { x: 0, y: c0.y }; end = { x: bounding.width, y: c0.y };
          } else if (name === 'horizontalRayLine') {
            start = { x: c0.x, y: c0.y }; end = { x: Math.max(c0.x, bounding.width), y: c0.y };
          } else if (name === 'horizontalSegment') {
            start = { x: c0.x, y: c0.y }; end = { x: c1.x, y: c0.y };
          } else {
            const defExtLeft  = name === 'straightLine';
            const defExtRight = name === 'rayLine' || name === 'straightLine';
            const extLeft  = ext.extendLeft  != null ? Boolean(ext.extendLeft)  : defExtLeft;
            const extRight = ext.extendRight != null ? Boolean(ext.extendRight) : defExtRight;
            [start, end] = clampedLineCoords(c0, c1, bounding, extLeft, extRight);
          }
          const figs = [{ type: 'line', attrs: { coordinates: [start, end] }, styles: lineStyleObj(st) }];
          if (cfg.twoPoints) {
            if ((ext.leftEnd  || 'normal') === 'arrow') figs.push(arrowFig(start, end, st.lineWidth, st.color));
            if ((ext.rightEnd || 'normal') === 'arrow') figs.push(arrowFig(end, start, st.lineWidth, st.color));
          }
          const rawText  = ext.text;
          const labelStr = typeof rawText === 'object' ? rawText?.content : (typeof rawText === 'string' ? rawText : null);
          if (labelStr) {
            const mx = (start.x + end.x) / 2, my = (start.y + end.y) / 2;
            figs.push(inlineText(mx, my - 4, labelStr, ext.textColor || rawText?.color || st.color, ext.fontSize || rawText?.size || 11, ext.bold || rawText?.bold ? '700' : '500', ext.textAlignH || 'center', ext.textAlignV || 'bottom'));
          }
          if (ext.showStats && cfg.twoPoints && Number.isFinite(pts[0]?.value) && Number.isFinite(pts[1]?.value)) {
            const sm = measureSummary(overlay);
            if (sm) {
              const sign = sm.diff >= 0 ? '+' : '';
              const str  = `${sign}${sm.diff.toFixed(2)} (${sign}${sm.pct.toFixed(2)}%)` + (sm.bars != null ? ` ${sm.bars}根` : '');
              figs.push(inlineText((c0.x + c1.x) / 2, Math.min(c0.y, c1.y) - 6, str, '#131722', 11, '600', 'center', 'bottom'));
            }
          }
          return figs;
        },
      });
    }
  })();

  // --- ENHANCED parallelStraightLine (3-point perpendicular-offset channel) ---
  registerOverlay({
    name: 'parallelStraightLine',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures({ coordinates, bounding, overlay }) {
      if (coordinates.length < 2) return [];
      const st  = resolveStyle(overlay);
      const ext = st.ext;
      const extDir  = ext.extend || 'both';
      const extLeft = extDir === 'left' || extDir === 'both';
      const extRight= extDir === 'right'|| extDir === 'both';
      const c0 = coordinates[0], c1 = coordinates[1];
      const c2 = coordinates[2] || { x: c0.x, y: c0.y - (Math.abs(c1.y - c0.y) || 50) };
      const dx = c1.x - c0.x, dy = c1.y - c0.y;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const offset = (c2.x - c0.x) * nx + (c2.y - c0.y) * ny;
      const channelLevels = Array.isArray(ext.channelLevels) ? ext.channelLevels : DEFAULT_CHANNEL_LEVELS;
      const useSingle = Boolean(ext.useSingleColor);
      const singleCol = normalizeHex(ext.singleColor, st.color);
      const showBg  = ext.showBackground !== false;
      const bgAlpha = Number.isFinite(Number(ext.fillAlpha)) ? Number(ext.fillAlpha) : 10;
      const figs = [];
      if (showBg && coordinates.length >= 3) {
        const p0b = { x: c0.x + nx * offset, y: c0.y + ny * offset };
        const p1b = { x: c1.x + nx * offset, y: c1.y + ny * offset };
        const [ls0, le0] = clampedLineCoords(c0, c1, bounding, extLeft, extRight);
        const [ls1, le1] = clampedLineCoords(p0b, p1b, bounding, extLeft, extRight);
        figs.push({ type: 'polygon', ignoreEvent: true, attrs: { coordinates: [ls0, le0, le1, ls1] }, styles: { style: 'fill', color: hexToRgba(useSingle ? singleCol : st.color, bgAlpha) } });
      }
      channelLevels.forEach((lv) => {
        if (lv.enabled === false) return;
        const col     = useSingle ? singleCol : normalizeHex(lv.color, st.color);
        const lvStyle = lv.style || (lv.r === 0 || lv.r === 1 ? 'solid' : 'dashed');
        const lvWidth = (lv.r === 0 || lv.r === 1) ? Math.max(1.2, st.lineWidth) : 1;
        const shift   = offset * lv.r;
        const p0s = { x: c0.x + nx * shift, y: c0.y + ny * shift };
        const p1s = { x: c1.x + nx * shift, y: c1.y + ny * shift };
        const [ls, le] = clampedLineCoords(p0s, p1s, bounding, extLeft, extRight);
        figs.push({ type: 'line', attrs: { coordinates: [ls, le] }, styles: { style: lvStyle === 'solid' ? 'solid' : 'dashed', size: lvWidth, color: col, dashedValue: lvStyle === 'dotted' ? [2, 3] : [6, 4] } });
        if (ext.showLabels !== false) figs.push(inlineText(le.x - 4, le.y - 2, String(lv.r), col, 10, '500', 'right', 'bottom'));
      });
      const rawText = ext.text;
      const labelStr = typeof rawText === 'object' ? rawText?.content : (typeof rawText === 'string' ? rawText : null);
      if (labelStr) {
        const mx = (c0.x + c1.x) / 2, my = (c0.y + c1.y) / 2;
        figs.push(inlineText(mx, my - 4, labelStr, ext.textColor || rawText?.color || st.color, ext.fontSize || rawText?.size || 11, ext.bold || rawText?.bold ? '700' : '500', ext.textAlignH, ext.textAlignV));
      }
      return figs;
    },
  });

  // --- ENHANCED tvFibRetracement (overrides existing registration) ---
  registerOverlay({
    name: 'tvFibRetracement',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures({ coordinates, bounding, overlay, yAxis, precision }) {
      if (coordinates.length < 2) return [];
      const pts = overlay.points || [];
      if (!Number.isFinite(pts[0]?.value) || !Number.isFinite(pts[1]?.value)) return [];
      const st  = resolveStyle(overlay, '#787b86');
      const ext = st.ext;
      const v0 = pts[0].value, v1 = pts[1].value, span = v0 - v1;
      const reversed   = Boolean(ext.reverse);
      const extDir     = ext.extend || 'right';
      const extLeft    = extDir === 'left'  || extDir === 'both';
      const extRight   = extDir === 'right' || extDir === 'both';
      const showTrend  = ext.showTrendLine !== false;
      const trendColor = normalizeHex(ext.trendLineColor, '#787b86');
      const showBg     = ext.showBackground !== false;
      const bgAlpha    = ext.fillAlpha == null ? 8 : st.fillAlpha;
      const useSingle  = Boolean(ext.useSingleColor);
      const singleCol  = normalizeHex(ext.singleColor, st.color);
      const showPrice  = ext.showPrice !== false;
      const levelFmt   = ext.levelFormat || 'value';
      const labelH     = ext.labelAlignH || 'left';
      const labelV     = ext.labelAlignV || 'bottom';
      const c0 = coordinates[0], c1 = coordinates[1];
      const rawLevels  = Array.isArray(ext.levels) ? ext.levels : DEFAULT_FIB_RET_LEVELS;
      const activeLevels = rawLevels.filter((lv) => lv.enabled !== false);
      const x1 = extLeft ? Math.min(0, c0.x, c1.x) : Math.min(c0.x, c1.x);
      const x2 = extRight ? Math.max(bounding.width, c0.x, c1.x) : Math.max(c0.x, c1.x, Math.min(bounding.width - 12, x1 + 220));
      const textX    = labelH === 'right' ? x2 - 4 : x1 + 4;
      const textAlig = labelH === 'right' ? 'right' : 'left';
      const figs = [];
      if (showTrend) figs.push({ type: 'line', attrs: { coordinates: [c0, c1] }, styles: { style: 'dashed', size: 1, color: trendColor, dashedValue: [4, 4] } });
      let prevY = null;
      activeLevels.forEach((lv) => {
        const r   = reversed ? (1 - lv.r) : lv.r;
        const val = v1 + span * r;
        const y   = levelY(yAxis, val, c1.y + (c0.y - c1.y) * r);
        const col = useSingle ? singleCol : normalizeHex(lv.color, '#787b86');
        if (showBg && prevY !== null) figs.push({ type: 'rect', ignoreEvent: true, attrs: normRect(x1, prevY, x2, y), styles: { style: 'fill', color: hexToRgba(col, bgAlpha) } });
        prevY = y;
        figs.push({ type: 'line', attrs: { coordinates: [{ x: x1, y }, { x: x2, y }] }, styles: lineStyleObj(st, { color: col, size: (lv.r === 0 || lv.r === 1) ? Math.max(1.2, st.lineWidth) : 1 }) });
        if (showPrice) {
          const priceLbl = levelFmt === 'percent' ? `${(lv.r * 100).toFixed(1)}%` : `${lv.r} (${formatPrice(val, precision)})`;
          const baseline = labelV === 'top' ? 'top' : 'bottom';
          const ly = labelV === 'top' ? y + 2 : y - 2;
          figs.push({ type: 'text', ignoreEvent: true, attrs: { x: textX, y: ly, text: priceLbl, align: textAlig, baseline }, styles: { style: 'fill', color: col, backgroundColor: 'rgba(255,253,234,0.82)', size: 11, weight: '500', paddingLeft: 3, paddingRight: 3, paddingTop: 1, paddingBottom: 1 } });
        }
      });
      return figs;
    },
  });

  // --- ENHANCED tvFibExtension (overrides existing registration) ---
  registerOverlay({
    name: 'tvFibExtension',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures({ coordinates, bounding, overlay, yAxis, precision }) {
      if (coordinates.length < 2) return [];
      const st  = resolveStyle(overlay, '#787b86');
      const ext = st.ext;
      const pts = overlay.points || [];
      const figs = [];
      const trendLen = Math.min(3, coordinates.length);
      const trendStyle = ext.trendLineStyle || 'dashed';
      if (ext.showTrendLine !== false) figs.push({ type: 'line', attrs: { coordinates: coordinates.slice(0, trendLen) }, styles: { style: trendStyle === 'solid' ? 'solid' : 'dashed', size: 1, color: normalizeHex(ext.trendLineColor, '#787b86'), dashedValue: trendStyle === 'dotted' ? [2, 3] : [4, 4] } });
      if (coordinates.length < 3 || !Number.isFinite(pts[0]?.value) || !Number.isFinite(pts[1]?.value) || !Number.isFinite(pts[2]?.value)) return figs;
      const c2 = coordinates[2];
      const baseMove = pts[1].value - pts[0].value;
      const yMove    = coordinates[1].y - coordinates[0].y;
      const extDir = ext.extend || 'right';
      const extLeft = extDir === 'left' || extDir === 'both';
      const extRight = extDir === 'right' || extDir === 'both';
      const x1 = extLeft ? Math.min(0, c2.x) : c2.x;
      const x2 = extRight ? Math.max(bounding.width, c2.x) : (extLeft ? c2.x : Math.max(c2.x, Math.min(bounding.width - 10, c2.x + 180)));
      const showBg    = ext.showBackground !== false;
      const bgAlpha   = ext.fillAlpha == null ? 8 : st.fillAlpha;
      const useSingle = Boolean(ext.useSingleColor);
      const singleCol = normalizeHex(ext.singleColor, st.color);
      const showPrice = ext.showPrice !== false;
      const levelFmt  = ext.levelFormat || 'value';
      const labelH    = ext.labelAlignH || 'left';
      const labelV    = ext.labelAlignV || 'bottom';
      const rawLevels = Array.isArray(ext.levels) ? ext.levels : DEFAULT_FIB_EXT_LEVELS;
      const activeLevels = rawLevels.filter((lv) => lv.enabled !== false);
      let prevY = null;
      activeLevels.forEach((lv) => {
        const r   = ext.reverse ? -lv.r : lv.r;
        const val = pts[2].value + baseMove * r;
        const y   = levelY(yAxis, val, c2.y + yMove * r);
        const col = useSingle ? singleCol : normalizeHex(lv.color, '#787b86');
        if (showBg && prevY !== null) figs.push({ type: 'rect', ignoreEvent: true, attrs: normRect(x1, prevY, x2, y), styles: { style: 'fill', color: hexToRgba(col, bgAlpha) } });
        prevY = y;
        figs.push({ type: 'line', attrs: { coordinates: [{ x: x1, y }, { x: x2, y }] }, styles: lineStyleObj(st, { color: col, size: (lv.r === 1 || lv.r === 1.618) ? Math.max(1.2, st.lineWidth) : 1 }) });
        if (showPrice) {
          const priceLbl = levelFmt === 'percent' ? `${(lv.r * 100).toFixed(1)}%` : `${lv.r} (${formatPrice(val, precision)})`;
          const labelX   = labelH === 'left' ? x1 + 4 : labelH === 'right' ? x2 - 4 : (x1 + x2) / 2;
          const tAlign   = labelH === 'left' ? 'left' : labelH === 'right' ? 'right' : 'center';
          const baseline = labelV === 'top' ? 'top' : labelV === 'middle' ? 'middle' : 'bottom';
          const labelY = baseline === 'top' ? y + 2 : baseline === 'middle' ? y : y - 2;
          figs.push({ type: 'text', ignoreEvent: true, attrs: { x: labelX, y: labelY, text: priceLbl, align: tAlign, baseline }, styles: { style: 'fill', color: col, backgroundColor: 'rgba(255,253,234,0.86)', size: 11, weight: '500', paddingLeft: 4, paddingRight: 4, paddingTop: 1, paddingBottom: 1 } });
        }
      });
      return figs;
    },
  });

  // --- tvFibChannel (new registration) ---
  registerOverlay({
    name: 'tvFibChannel',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures({ coordinates, bounding, overlay, yAxis, precision }) {
      if (coordinates.length < 2) return [];
      const st  = resolveStyle(overlay, '#787b86');
      const ext = st.ext;
      const pts = overlay.points || [];
      if (!Number.isFinite(pts[0]?.value) || !Number.isFinite(pts[1]?.value)) return [];
      const extDir   = ext.extend || 'right';
      const extLeft  = extDir === 'left'  || extDir === 'both';
      const extRight = extDir === 'right' || extDir === 'both';
      const showBg   = ext.showBackground !== false;
      const bgAlpha  = ext.fillAlpha == null ? 8 : st.fillAlpha;
      const useSingle= Boolean(ext.useSingleColor);
      const singleCol= normalizeHex(ext.singleColor, st.color);
      const showPrice= ext.showPrice !== false;
      const c0 = coordinates[0], c1 = coordinates[1];
      const c2 = coordinates[2] || { x: c0.x, y: c0.y - 50 };
      const v0 = pts[0].value, v1 = pts[1].value, v2 = pts[2]?.value;
      const rawLevels = Array.isArray(ext.levels) ? ext.levels : DEFAULT_CHANNEL_LEVELS;
      const activeLevels = rawLevels.filter((lv) => lv.enabled !== false);
      const figs = [];
      let prevCoords = null;
      activeLevels.forEach((lv) => {
        const col     = useSingle ? singleCol : normalizeHex(lv.color, st.color);
        const lvStyle = lv.style || (lv.r === 0 || lv.r === 1 ? 'solid' : 'dashed');
        const lvWidth = (lv.r === 0 || lv.r === 1) ? Math.max(1.2, st.lineWidth) : 1;
        const r       = ext.reverse ? -lv.r : lv.r;
        const shiftY0 = (c2.y - c0.y) * r;
        const val1    = Number.isFinite(v2) ? v1 + (v2 - v0) * r : v1;
        const y1      = levelY(yAxis, val1, c1.y + (c2.y - c0.y) * r);
        const p0s = { x: c0.x, y: c0.y + shiftY0 };
        const p1s = { x: c1.x, y: y1 };
        const [ls, le] = clampedLineCoords(p0s, p1s, bounding, extLeft, extRight);
        if (showBg && prevCoords) figs.push({ type: 'polygon', ignoreEvent: true, attrs: { coordinates: [prevCoords[0], prevCoords[1], le, ls] }, styles: { style: 'fill', color: hexToRgba(col, bgAlpha) } });
        prevCoords = [ls, le];
        figs.push({ type: 'line', attrs: { coordinates: [ls, le] }, styles: { style: lvStyle === 'solid' ? 'solid' : 'dashed', size: lvWidth, color: col, dashedValue: [6, 4] } });
        if (showPrice && Number.isFinite(val1)) figs.push({ type: 'text', ignoreEvent: true, attrs: { x: le.x - 4, y: le.y - 2, text: `${lv.r} (${formatPrice(val1, precision)})`, align: 'right', baseline: 'bottom' }, styles: { style: 'fill', color: col, backgroundColor: 'rgba(255,253,234,0.82)', size: 11, weight: '500', paddingLeft: 3, paddingRight: 3, paddingTop: 1, paddingBottom: 1 } });
      });
      return figs;
    },
  });

  // --- stickerGlyph custom figure (canvas vector drawing) ---
  if (typeof klinecharts.registerFigure === 'function') {
    function csRoundRect(ctx, x, y, w, h, r) {
      ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
    }
    klinecharts.registerFigure({
      name: 'stickerGlyph',
      draw(ctx, attrs, styles) {
        const { x, y, stickerId, sz } = attrs;
        const c = styles.color || '#2962ff';
        ctx.save();
        ctx.strokeStyle = c; ctx.fillStyle = c;
        ctx.lineWidth = Math.max(1, (sz || 28) / 10);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.translate(x, y);
        ctx.scale((sz || 28) / 18, (sz || 28) / 18);
        const s = 7;
        switch (stickerId) {
          case 'arrowUp':
            ctx.beginPath(); ctx.moveTo(0, -s + 1); ctx.lineTo(s - 1, s - 1); ctx.lineTo(-(s - 1), s - 1); ctx.closePath(); ctx.fill(); break;
          case 'arrowDown':
            ctx.beginPath(); ctx.moveTo(0, s - 1); ctx.lineTo(s - 1, -(s - 1)); ctx.lineTo(-(s - 1), -(s - 1)); ctx.closePath(); ctx.fill(); break;
          case 'star': {
            ctx.beginPath();
            for (let i = 0; i < 10; i++) {
              const r2 = i % 2 === 0 ? s : s * 0.4, a = (i * Math.PI * 2) / 10 - Math.PI / 2;
              i === 0 ? ctx.moveTo(r2 * Math.cos(a), r2 * Math.sin(a)) : ctx.lineTo(r2 * Math.cos(a), r2 * Math.sin(a));
            }
            ctx.closePath(); ctx.fill(); break;
          }
          case 'check':
            ctx.lineWidth = Math.max(1.5, (sz || 28) / 7);
            ctx.beginPath(); ctx.moveTo(-s + 1, 0); ctx.lineTo(-s / 3, s - 1); ctx.lineTo(s - 1, -(s - 1)); ctx.stroke(); break;
          case 'cross':
            ctx.lineWidth = Math.max(1.5, (sz || 28) / 7);
            ctx.beginPath(); ctx.moveTo(-(s-1), -(s-1)); ctx.lineTo(s-1, s-1); ctx.moveTo(s-1, -(s-1)); ctx.lineTo(-(s-1), s-1); ctx.stroke(); break;
          case 'warning':
            ctx.beginPath(); ctx.moveTo(0, -(s-0.5)); ctx.lineTo(s-0.5, s-0.5); ctx.lineTo(-(s-0.5), s-0.5); ctx.closePath(); ctx.stroke();
            ctx.lineWidth = Math.max(1.5, (sz || 28) / 8);
            ctx.beginPath(); ctx.moveTo(0, -(s / 2)); ctx.lineTo(0, s / 4); ctx.stroke();
            ctx.beginPath(); ctx.arc(0, s * 0.68, 0.7, 0, Math.PI * 2); ctx.fill(); break;
          case 'flag':
            ctx.beginPath(); ctx.moveTo(-s+2, s-1); ctx.lineTo(-s+2, -(s-1)); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(-s+2, -(s-1)); ctx.lineTo(s-1, -(s/2)); ctx.lineTo(-s+2, 0); ctx.closePath(); ctx.fill(); break;
          case 'flame':
            ctx.beginPath(); ctx.moveTo(0, s-0.5);
            ctx.bezierCurveTo(-(s-0.5), s/2, -(s-0.5), 0, 0, -(s/2));
            ctx.bezierCurveTo(0.5, 0.5, s/2, 0.5, 0.5, -(s-0.5));
            ctx.bezierCurveTo(s, -(s/2-0.5), s, s/2, 0, s-0.5); ctx.fill(); break;
          case 'target':
            ctx.beginPath(); ctx.arc(0, 0, s-0.5, 0, Math.PI*2); ctx.stroke();
            ctx.beginPath(); ctx.arc(0, 0, (s-0.5)/2, 0, Math.PI*2); ctx.stroke();
            ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI*2); ctx.fill(); break;
          case 'crown': {
            const cr = [[-s+0.5,s-0.5],[-s+0.5,-(s/2)],[0,s/3],[s-0.5,-(s/2)],[s-0.5,s-0.5]];
            ctx.beginPath(); cr.forEach(([px,py],i) => i===0 ? ctx.moveTo(px,py) : ctx.lineTo(px,py)); ctx.closePath(); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(-(s-0.5), s-0.5); ctx.lineTo(s-0.5, s-0.5); ctx.stroke(); break;
          }
          case 'buyBadge':
            ctx.fillStyle = '#089981'; ctx.beginPath(); csRoundRect(ctx, -(s-0.5), -(s/2-0.5), (s-0.5)*2, s-1, 2); ctx.fill();
            ctx.fillStyle = '#ffffff'; ctx.font = `bold ${(sz||28)*0.36}px sans-serif`;
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('BUY', 0, 0.5); break;
          case 'sellBadge':
            ctx.fillStyle = '#f23645'; ctx.beginPath(); csRoundRect(ctx, -(s-0.5), -(s/2-0.5), (s-0.5)*2, s-1, 2); ctx.fill();
            ctx.fillStyle = '#ffffff'; ctx.font = `bold ${(sz||28)*0.3}px sans-serif`;
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('SELL', 0, 0.5); break;
          default:
            ctx.beginPath(); ctx.arc(0, 0, s-0.5, 0, Math.PI*2); ctx.stroke(); break;
        }
        ctx.restore();
      },
      checkEventOn(coord, attrs) {
        const h = (attrs.sz || 28) / 2;
        return Math.abs(coord.x - attrs.x) <= h && Math.abs(coord.y - attrs.y) <= h;
      },
    });
  }

  // --- tvSticker overlay ---
  registerOverlay({
    name: 'tvSticker',
    totalStep: 2,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures({ coordinates, overlay }) {
      if (!coordinates.length) return [];
      const ext = overlay.extendData || {};
      const color    = normalizeHex(ext.color || overlay.styles?.line?.color, '#2962ff');
      const stickerId = ext.stickerId || 'star';
      const sz       = Math.max(16, Math.min(48, Number(ext.stickerSize) || 28));
      const { x, y } = coordinates[0];
      if (typeof klinecharts.registerFigure !== 'function') {
        const symbols = { arrowUp:'▲', arrowDown:'▼', star:'★', check:'✓', cross:'✗', warning:'⚠', flag:'⚑', target:'◎', crown:'♛', flame:'🔥', buyBadge:'B', sellBadge:'S' };
        return [{ type: 'text', attrs: { x, y, text: symbols[stickerId] || '★', align: 'center', baseline: 'middle' }, styles: { style: 'fill', color, size: sz, weight: '700' } }];
      }
      return [{ type: 'stickerGlyph', attrs: { x, y, stickerId, sz }, styles: { color } }];
    },
  });

  // --- Sticker SVGs for toolbar ---
  Object.assign(TOOL_SVGS, {
    tvSticker_arrowUp:   '<path d="M9 2.5 15.5 14H2.5Z" fill="currentColor" stroke="none"/>',
    tvSticker_arrowDown: '<path d="M9 15.5 2.5 4h13Z" fill="currentColor" stroke="none"/>',
    tvSticker_star:      '<path d="M9 2l2 4.5 5 .5-3.5 3.3 1 4.7L9 12.5l-4.5 2.5 1-4.7L2 7l5-.5Z" fill="currentColor" stroke="none"/>',
    tvSticker_check:     '<path d="M2.5 9.5 7.5 14 15.5 4" stroke-width="2.4"/>',
    tvSticker_cross:     '<path d="M3.5 3.5 14.5 14.5M14.5 3.5 3.5 14.5" stroke-width="2.4"/>',
    tvSticker_warning:   '<path d="M9 2.5 16.5 15.5H1.5Z"/><path d="M9 7v4" stroke-width="2"/><circle cx="9" cy="13.5" r=".9" fill="currentColor" stroke="none"/>',
    tvSticker_flag:      '<path d="M5.5 2v14M5.5 2 15 5.5 5.5 9Z" fill="currentColor" stroke="currentColor"/>',
    tvSticker_flame:     '<path d="M9 16.5c-3.5 0-5.5-2.5-4-5 1-2 .5-3.5.5-3.5s1.5 1.5 2-.5c.5-2 2-4.5 2-4.5s.5 2.5 2 2c0 0-1.5 2 .5 3.5 2 1.5 2.5 2-.5 4S9.5 16.5 9 16.5Z"/>',
    tvSticker_target:    '<circle cx="9" cy="9" r="6.5"/><circle cx="9" cy="9" r="3.5"/><circle cx="9" cy="9" r="1.2" fill="currentColor" stroke="none"/>',
    tvSticker_crown:     '<path d="M2.5 14.5h13M2.5 14.5 4.5 5.5l4.5 5 4.5-8 2.5 8"/>',
    tvSticker_buyBadge:  '<rect x="2" y="4.5" width="14" height="9" rx="2"/><path d="M9 12V6M6 9l3-3 3 3"/>',
    tvSticker_sellBadge: '<rect x="2" y="4.5" width="14" height="9" rx="2"/><path d="M9 6v6M6 9l3 3 3-3"/>',
  });

  // --- Sticker TOOLS_META entries ---
  STICKER_DEFS.forEach(({ id, label }) => {
    TOOLS_META[`tvSticker_${id}`] = M(`tvSticker_${id}`, label, '#2962ff', 1, { baseTool: 'tvSticker', stickerId: id });
  });

  // --- Add stickers group to GROUP_DEFS & DRAWING_GROUPS ---
  const _stickerItems = STICKER_DEFS.map((d) => `tvSticker_${d.id}`);
  const _stickerGroupDef = {
    id: 'stickers', label: '图标 / 贴纸', defaultTool: 'tvSticker_star',
    sections: [{ title: '贴纸', items: _stickerItems }],
  };
  GROUP_DEFS.push(_stickerGroupDef);
  DRAWING_GROUPS.push({ ..._stickerGroupDef, items: _stickerItems.slice() });

  /* ===== C3a additions end ===== */

  window.ChartSiteDrawings = {
    DEFAULT_STYLE,
    DEFAULT_FIB_RET_LEVELS,
    DEFAULT_FIB_EXT_LEVELS,
    DEFAULT_CHANNEL_LEVELS,
    PATH_MARKERS,
    STICKER_DEFS,
    TOOLS_META,
    DRAWING_GROUPS,
    DEFAULT_FAV_TOOLS,
    LEGACY_KEYS,
    NEW_OVERLAYS,
    CURSOR_TOOLS,
    CURSOR_GROUP,
    diagnostics: B2,
    TOOL_SVGS,
    iconSvg,
    normalizeHex,
    hexToRgba,
    resolveStyle,
  };
})();
