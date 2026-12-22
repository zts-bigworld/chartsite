/* Small round symbol icons: flags for currencies and indices, glyphs for commodities and crypto. */
(() => {
  'use strict';
  const rect = (x, y, w, h, fill) => `<path fill="${fill}" d="M${x} ${y}h${w}v${h}h-${w}z"/>`;
  const star = (x, y, r, fill) => {
    const points = Array.from({ length: 10 }, (_, i) => {
      const angle = Math.PI * (i / 5 - 0.5), radius = i % 2 ? r * 0.4 : r;
      return (x + radius * Math.cos(angle)).toFixed(1) + ' ' + (y + radius * Math.sin(angle)).toFixed(1);
    });
    return `<path fill="${fill}" d="M${points.join('L')}z"/>`;
  };
  const union = '<path stroke="#fff" stroke-width="4" d="M0 0l20 20M20 0L0 20"/><path stroke="#c8102e" stroke-width="1.6" d="M0 0l20 20M20 0L0 20"/>' +
    '<path stroke="#fff" stroke-width="6.5" d="M10 0v20M0 10h20"/><path stroke="#c8102e" stroke-width="3.6" d="M10 0v20M0 10h20"/>';
  const stripes = (colors, vertical) => colors.map((c, i) => {
    const size = 20 / colors.length;
    return vertical ? rect(i * size, 0, size + 0.1, 20, c) : rect(0, i * size, 20, size + 0.1, c);
  }).join('');
  const southern = rect(0, 0, 20, 20, '#012169') + `<g transform="scale(.5)">${union}</g>`;
  const FLAGS = {
    US: stripes(['#b22234', '#fff', '#b22234', '#fff', '#b22234', '#fff', '#b22234']) + rect(0, 0, 11, 11.4, '#3c3b6e') + star(5.6, 5.8, 3.4, '#fff'),
    EU: rect(0, 0, 20, 20, '#003399') + Array.from({ length: 8 }, (_, i) =>
      `<circle fill="#ffcc00" r="1.2" cx="${(10 + 5.8 * Math.cos(i * Math.PI / 4)).toFixed(1)}" cy="${(10 + 5.8 * Math.sin(i * Math.PI / 4)).toFixed(1)}"/>`).join(''),
    JP: rect(0, 0, 20, 20, '#fff') + '<circle cx="10" cy="10" r="5" fill="#bc002d"/>',
    GB: rect(0, 0, 20, 20, '#012169') + union,
    CN: rect(0, 0, 20, 20, '#de2910') + star(8, 9.5, 4.6, '#ffde00') + star(14.6, 6, 1.6, '#ffde00') + star(15.4, 11, 1.6, '#ffde00'),
    HK: rect(0, 0, 20, 20, '#de2910') + Array.from({ length: 5 }, (_, i) =>
      `<ellipse cx="10" cy="6.4" rx="1.9" ry="3.2" fill="#fff" transform="rotate(${i * 72} 10 10)"/>`).join(''),
    TW: rect(0, 0, 20, 20, '#fe0000') + rect(0, 0, 11, 11, '#000095') + '<circle cx="6" cy="6" r="2.8" fill="#fff"/>',
    CH: rect(0, 0, 20, 20, '#da291c') + rect(8.2, 4.5, 3.6, 11, '#fff') + rect(4.5, 8.2, 11, 3.6, '#fff'),
    CA: rect(0, 0, 20, 20, '#fff') + rect(0, 0, 5, 20, '#d80621') + rect(15, 0, 5, 20, '#d80621') + '<path fill="#d80621" d="M10 4l1.4 2.6 1.6-.6-.4 3 2 .4-2.8 3h-1.4V16h-.8v-3.6H8.200l-2.800-3 2-.4-.4-3 1.600.600z"/>',
    AU: southern + star(6, 15, 2.2, '#fff') + star(14.6, 5, 1.5, '#fff') + star(14.6, 14.6, 1.5, '#fff') + star(17.6, 9.6, 1.3, '#fff'),
    NZ: southern + star(14.6, 5, 1.7, '#cc142b') + star(14.6, 15, 1.7, '#cc142b') + star(12, 10, 1.5, '#cc142b') + star(17.4, 9.4, 1.5, '#cc142b'),
    DE: stripes(['#000', '#dd0000', '#ffce00']), FR: stripes(['#0055a4', '#fff', '#ef4135'], true),
    IT: stripes(['#009246', '#fff', '#ce2b37'], true), IN: stripes(['#ff9933', '#fff', '#138808']) + '<circle cx="10" cy="10" r="2" fill="none" stroke="#000080"/>',
    KR: rect(0, 0, 20, 20, '#fff') + '<path fill="#cd2e3a" d="M5 10a5 5 0 0 1 10 0z"/><path fill="#0047a0" d="M5 10a5 5 0 0 0 10 0z"/>',
  };
  const disc = (bg, body) => rect(0, 0, 20, 20, bg) + body;
  const ingot = color => disc(color, '<path fill="#fff" fill-opacity=".92" d="M7.300 6.500h5.400l2.500 7H4.800z"/>');
  const drop = color => disc(color, '<path fill="#fff" d="M10 3.800c2.700 3.500 4 5.700 4 7.700a4 4 0 0 1-8 0c0-2 1.300-4.200 4-7.700z"/>');
  const letter = (color, text) => disc(color, `<text x="10" y="14.400" text-anchor="middle" fill="#fff" font-size="12.500" font-weight="700" font-family="Arial,sans-serif">${text}</text>`);
  const GLYPHS = {
    gold: ingot('#c9971c'), silver: ingot('#8b95a1'), platinum: ingot('#6d7f8f'), copper: ingot('#b8693a'),
    oil: drop('#23262d'), gas: disc('#2f7fb5', '<path fill="#fff" d="M10.500 3.500c.4 2.600 3.800 4.200 3.800 8a4.300 4.300 0 0 1-8.600 0c0-1.800.9-3 1.900-4 .2 1 .6 1.600 1.200 1.900-.1-2.300.4-4.300 1.700-5.900z"/>'),
    grain: disc('#a9841f', '<path fill="none" stroke="#fff" stroke-width="1.500" d="M10 16V5M10 8 7 5.500M10 8l3-2.500M10 11.500 7 9m3 2.500L13 9M10 15l-3-2.500m3 2.500 3-2.500"/>'),
    btc: letter('#f7931a', '₿'), eth: disc('#627eea', '<path fill="#fff" d="m10 3 4.300 7.200L10 12.700l-4.300-2.500zM5.700 11.400 10 17l4.300-5.600L10 14z"/>'),
  };
  const CURRENCY = { USD: 'US', EUR: 'EU', JPY: 'JP', GBP: 'GB', CNY: 'CN', CNH: 'CN', HKD: 'HK', TWD: 'TW', CHF: 'CH', CAD: 'CA', AUD: 'AU', NZD: 'NZ', INR: 'IN', KRW: 'KR' };
  const GLYPH_RULES = [
    [/XAU|^GC\b|^AU0$|^US:GLD$/, 'gold'], [/XAG|^SI\b|^AG0$|^US:SLV$/, 'silver'], [/^(?:PL|PA)$/, 'platinum'], [/^(?:HG|CU0)$/, 'copper'],
    [/USOUSD|BRENT|WTI|^CL$|^SC0$|^(?:RBOB|HO)$/, 'oil'], [/^NG$|HH_NG/, 'gas'], [/CORN|WHEAT|SOY/, 'grain'], [/^BTCUSD/, 'btc'], [/^ETHUSD/, 'eth'],
  ];
  const INDEX_RULES = [
    [/^(?:DXY|SPX|DJI|NDX|RUT|VIX|IXIC|SOX|US\d)/, 'US'], [/^(?:N225|NI225|NKY|TOPIX|JP\d)/, 'JP'], [/^(?:HSI|HSTECH|HSCEI)/, 'HK'],
    [/^(?:DAX|GDAXI|DE\d)/, 'DE'], [/^(?:CAC|FCHI)/, 'FR'], [/^(?:FTSE|UKX|GB\d)/, 'GB'], [/^(?:STOXX|SX5E|EU\d)/, 'EU'],
    [/^(?:KOSPI|KS11)/, 'KR'], [/^(?:NIFTY|SENSEX)/, 'IN'], [/^(?:TWII|TAIEX)/, 'TW'], [/^(?:CSI|CN\d)/, 'CN'],
  ];
  const svg = body => `<svg viewBox="0 0 20 20" aria-hidden="true">${body}</svg>`;

  // Returns inner markup, or an empty string when plain letters say more (single stocks).
  function icon(symbol) {
    const value = String(symbol || ''), split = value.indexOf(':');
    const prefix = split < 0 ? '' : value.slice(0, split), code = value.slice(split + 1);
    if (prefix === 'FORMULA') return '';
    if (prefix === 'FX') {
      const [, base, quote] = /^([A-Z]{3})\/?([A-Z]{3})/.exec(code) || [];
      const pair = [FLAGS[CURRENCY[base]], FLAGS[CURRENCY[quote]]];
      return pair[0] && pair[1] ? `<span class="wl-pair">${svg(pair[0])}${svg(pair[1])}</span>` : '';
    }
    if (prefix === 'INDEX' || prefix === 'YIELD') {
      const country = INDEX_RULES.find(([rule]) => rule.test(code));
      if (country) return svg(FLAGS[country[1]]);
    }
    if (/^(?:sh\.000|sz\.399)/.test(value)) return svg(FLAGS.CN);
    const glyph = (!prefix || prefix === 'CMDTY' || prefix === 'MACRO' || prefix === 'INDEX')
      ? GLYPH_RULES.find(([rule]) => rule.test(code)) : GLYPH_RULES.find(([rule]) => rule.test(value));
    return glyph ? svg(GLYPHS[glyph[1]]) : '';
  }
  function letters(code) {
    const text = String(code).replace(/^[^:]+:/, '').replace(/[^a-zA-Z0-9\u3400-\u9fff]/g, '').toUpperCase();
    // Sector ETFs all start with XL; the rest of the ticker tells them apart.
    return (/^XL[A-Z]/.test(text) ? text.slice(2) : text).slice(0, 2);
  }
  window.SymbolIcons = { icon, letters };
})();
