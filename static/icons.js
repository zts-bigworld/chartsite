/* ChartSite unified vector icon library — C1 */
(function () {
  'use strict';

  const PATHS = {
    keyboard: '<rect x="2" y="4.5" width="16" height="11" rx="1.5"/><path d="M5 8h1M8 8h1M11 8h1M14 8h1M5 11h1M14 11h1M7.5 12.5h5"/>',
    search: '<circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 4 4"/>',
    close: '<path d="m4 4 12 12M16 4 4 16"/>',
    pin: '<path d="M7 2.5h6M8 2.5v5L5 11v1h10v-1l-3-3.5v-5M10 12v5.5"/>',
    pinOff: '<path d="m2.5 2.5 15 15M9 2.5h4M12 2.5v5l3 3.5v1h-2M7 7.5 5 11v1h4M10 14v3.5"/>',
    chevron: '<path d="m4 7 6 6 6-6"/>',
    chevronUp: '<path d="m4 13 6-6 6 6"/>',
    chevronDown: '<path d="m4 7 6 6 6-6"/>',
    chevronRight: '<path d="m7 4 6 6-6 6"/>',
    chevronLeft: '<path d="m13 4-6 6 6 6"/>',
    plusCircle: '<circle cx="10" cy="10" r="7"/><path d="M10 6v8M6 10h8"/>',
    plus: '<path d="M10 3v14M3 10h14"/>',
    star: '<path d="m10 1.5 2.5 5.5 5.5.75-4 4 1 5.75-5-2.75-5 2.75 1-5.75-4-4 5.5-.75Z"/>',
    candles: '<path d="M5 2v4m0 8v4M15 2v2m0 8v6"/><rect x="2.5" y="6" width="5" height="8" rx=".5"/><rect x="12.5" y="4" width="5" height="8" rx=".5"/>',
    indicator: '<path d="M2 17V3m0 14h16M5.5 12l3.5-6 4 4 5-8"/>',
    alert: '<path d="M7 16h6M8.5 18h3M4.5 14.5c2.5-2.5 1.5-6 2.5-7.5a3 3 0 0 1 6 0c1 1.5 0 5 2.5 7.5ZM10 1v-1"/>',
    replay: '<path d="M5 5a7 7 0 1 1-1.5 8M2 5h4V1"/><path d="m8.5 7 5 3-5 3Z"/>',
    undo: '<path d="M5.5 4 1.5 8l4 4M2 8h8.5a5 5 0 0 1 5 5"/>',
    redo: '<path d="m14.5 4 4 4-4 4M18 8H9.5a5 5 0 0 0-5 5"/>',
    external: '<path d="M11 2.5h6.5V9M17.5 2.5 9 11M7 4H3v13h13v-5"/>',
    sidebar: '<rect x="2" y="2.5" width="16" height="15" rx="1.5"/><path d="M12.5 2.5v15m2.5-11h2m-2 4h2m-2 4h2"/>',
    trash: '<path d="M2.5 5.5h15M8 5.5V3h4v2.5M5 5.5l1.5 11h7L15 5.5M8.5 8v6M11.5 8v6"/>',
    crosshair: '<circle cx="10" cy="10" r="4.5"/><path d="M10 1v5m0 8v5M1 10h5m8 0h5"/>',
    eye: '<path d="M2 10c5-8 11-8 16 0-5 8-11 8-16 0Z"/><circle cx="10" cy="10" r="2.5"/>',
    eyeOff: '<path d="m2.5 2.5 15 15M7 5C4.5 6.5 2.5 8 2 10c2 3.5 5 6 8 7M13 15.5c3-1.5 5-4 6-5-1.5-3-4-6-7-6.5"/>',
    settings: '<path d="m7 2 .75-1.5h4.5L13 2l3 1.5 1.5 3-1.5 2v4l1.5 2-1.5 3L13 18l-.75 1.5h-4.5L7 18l-3-1.5-1.5-3 1.5-2V8l-1.5-2 1.5-3Z"/><circle cx="10" cy="10" r="3"/>',
    screener: '<path d="M2.5 4.5h15L12 10.8v5l-4 2v-7Z"/>',
    news: '<path d="M3 4h11a1 1 0 0 1 1 1v9a2 2 0 0 1-4 0V7H3V4z"/><path d="M6 8h6M6 11h6M6 14h4"/>',
    research: '<path d="M5 2.5h7l3.5 3.5v11.5H5z"/><path d="M12 2.5V6h3.5M7.5 10h5M7.5 13h5M7.5 15.5h3"/>',
    camera: '<path d="M2 7a1 1 0 0 1 1-1h1.5L7 4h6l2.5 2H17a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z"/><circle cx="10" cy="11" r="3"/>',
    objectTree: '<rect x="1.5" y="2" width="5" height="4" rx=".5"/><rect x="1.5" y="9" width="5" height="4" rx=".5"/><rect x="1.5" y="15.5" width="5" height="3" rx=".5"/><path d="M6.5 4H10a1 1 0 0 1 1 1v6"/><path d="M6.5 11H10"/><rect x="13.5" y="2.5" width="5" height="3.5" rx=".5"/><rect x="13.5" y="9" width="5" height="4" rx=".5"/><path d="M11 5.5H13.5M11 11H13.5"/>',
    clock: '<circle cx="10" cy="10" r="8"/><path d="M10 5.5V10l3.5 3"/>',
    timezone: '<circle cx="10" cy="10" r="8"/><path d="M10 2c-2.5 2.5-4 5.5-4 8s1.5 5.5 4 8M10 2c2.5 2.5 4 5.5 4 8s-1.5 5.5-4 8M2 10h16"/>',
    reset: '<path d="M17.5 10a7.5 7.5 0 1 0-1.5 4.5M18 2v5h-5"/>',
    check: '<path d="m3 10 5 5.5L17 5"/>',
    bell: '<path d="M7.5 17.5h5M5 15c3-3 2-7.5 3-9a2 2 0 0 1 4 0c1 1.5 0 6 3 9Z"/><path d="M10 2v-1"/>',
    refresh: '<path d="M17.5 10A7.5 7.5 0 1 0 16 14.5M18 2v5h-5"/>',
    list: '<path d="M7.5 5h9M7.5 10h9M7.5 15h9M3.5 5h1M3.5 10h1M3.5 15h1"/>',
    edit: '<path d="m4.5 15.5 11.5-11.5 4 4-11.5 11.5H4.5z"/>',
    flag: '<path d="M6 19V4c5.5-4.5 8 4 14 0v9c-6 4.5-8.5-4-14 0"/>',
    group: '<path d="M2.5 4h8l3 3h9v11H2.5z"/><path d="M14 11v5M11.5 13.5h5"/>',
    more: '<circle cx="4.5" cy="10" r="1.5" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="1.5" fill="currentColor" stroke="none"/><circle cx="15.5" cy="10" r="1.5" fill="currentColor" stroke="none"/>',
    scissors: '<circle cx="5.5" cy="5.5" r="2.5"/><circle cx="5.5" cy="14.5" r="2.5"/><path d="M7.6 6.9 16 15M7.6 13.1 16 5"/>',
    play: '<path d="m6 3.5 10 6.5-10 6.5Z" fill="currentColor" stroke="none"/>',
    pause: '<rect x="4.5" y="3.5" width="4" height="13" rx="1" fill="currentColor" stroke="none"/><rect x="11.5" y="3.5" width="4" height="13" rx="1" fill="currentColor" stroke="none"/>',
    step: '<path d="m5 3.5 8 6.5-8 6.5Z" fill="currentColor" stroke="none"/><path d="M15 3.5v13" stroke-width="2"/>',
    grip: '<circle cx="7" cy="5" r="1.2" fill="currentColor" stroke="none"/><circle cx="13" cy="5" r="1.2" fill="currentColor" stroke="none"/><circle cx="7" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="13" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="7" cy="15" r="1.2" fill="currentColor" stroke="none"/><circle cx="13" cy="15" r="1.2" fill="currentColor" stroke="none"/>',
    stickers: '<rect x="2.5" y="2.5" width="15" height="15" rx="2"/><path d="M12 2.5v7h8"/>',
    segment: '<path d="m4.5 15.5 11-11"/><circle cx="4.5" cy="15.5" r="2"/><circle cx="15.5" cy="4.5" r="2"/>',
    horizontalStraightLine: '<path d="M1.5 10h17"/><circle cx="10" cy="10" r="2.5"/>',
    verticalStraightLine: '<path d="M10 1.5v17"/><circle cx="10" cy="10" r="2.5"/>',
    fibonacciLine: '<path d="M2 3h16M2 7.5h16M2 11h16M2 14h16M2 17h16"/>',
    rect: '<rect x="3" y="4" width="14" height="12" rx=".5"/><rect x="1.5" y="2.5" width="3" height="3" rx=".5"/><rect x="15.5" y="14.5" width="3" height="3" rx=".5"/>',
    layoutGrid: '<rect x="2" y="2" width="7" height="7" rx=".5"/><rect x="11" y="2" width="7" height="7" rx=".5"/><rect x="2" y="11" width="7" height="7" rx=".5"/><rect x="11" y="11" width="7" height="7" rx=".5"/>',
    command: '<path d="M4 6l4 4-4 4m5 0h6"/>',
    zen: '<path d="M2 7V2h5m6 0h5v5m0 6v5h-5m-6 0H2v-5"/>',
    quantHub: '<path d="M2 10h2.5l2-6 3 12 2.5-9 2 6H18"/>',
    backtest: '<path d="M3 15 7 11 11 13 17 5"/><circle cx="7" cy="11" r="1.5" fill="currentColor" stroke="none"/><circle cx="11" cy="13" r="1.5" fill="currentColor" stroke="none"/>',
    radar: '<circle cx="10" cy="10" r="8"/><circle cx="10" cy="10" r="5.5"/><circle cx="10" cy="10" r="2.5"/>',
    heatmap: '<rect x="2" y="2" width="9" height="8" rx=".5"/><rect x="13" y="2" width="5" height="8" rx=".5"/><rect x="2" y="12" width="5" height="6" rx=".5"/><rect x="9" y="12" width="9" height="6" rx=".5"/>',
    rrg: '<path d="M10 2v16M2 10h16"/><circle cx="6" cy="7" r="1.5" fill="currentColor" stroke="none"/><circle cx="14" cy="6" r="1.5" fill="currentColor" stroke="none"/><circle cx="13" cy="13" r="1.5" fill="currentColor" stroke="none"/><circle cx="6" cy="14" r="1.5" fill="currentColor" stroke="none"/><path d="M6 14 14 6" stroke-dasharray="2 2"/>',
    macro: '<path d="M2 17h16M5 17V9m4 8V5m4 8V3m4 14V7"/>',
    portfolio: '<rect x="2" y="6" width="16" height="12" rx="1.5"/><path d="M7 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M2 10h16"/>',
    journal: '<rect x="5" y="2" width="11" height="16" rx="1"/><path d="M4 2a2 2 0 0 0 0 16"/><path d="M9 7h4M9 10h4M9 13h2"/>',
    backup: '<path d="M5.5 15a4 4 0 0 1-.5-8 5 5 0 0 1 10 0 3.5 3.5 0 0 1-.5 7"/><path d="M10 11v6m-3-3 3 3 3-3"/>',
    layout1: '<rect x="2.5" y="2.5" width="15" height="15" rx="1.5"/>',
    layout2h: '<rect x="2.5" y="2.5" width="6.5" height="15" rx="1.5"/><rect x="11" y="2.5" width="6.5" height="15" rx="1.5"/>',
    layout2v: '<rect x="2.5" y="2.5" width="15" height="6.5" rx="1.5"/><rect x="2.5" y="11" width="15" height="6.5" rx="1.5"/>',
    layout4: '<rect x="2.5" y="2.5" width="6.5" height="6.5" rx="1"/><rect x="11" y="2.5" width="6.5" height="6.5" rx="1"/><rect x="2.5" y="11" width="6.5" height="6.5" rx="1"/><rect x="11" y="11" width="6.5" height="6.5" rx="1"/>',
    layout6: '<rect x="2" y="2.5" width="4.7" height="6.5" rx="1"/><rect x="7.65" y="2.5" width="4.7" height="6.5" rx="1"/><rect x="13.3" y="2.5" width="4.7" height="6.5" rx="1"/><rect x="2" y="11" width="4.7" height="6.5" rx="1"/><rect x="7.65" y="11" width="4.7" height="6.5" rx="1"/><rect x="13.3" y="11" width="4.7" height="6.5" rx="1"/>',
    arrowLeft: '<path d="m10 17-7-7 7-7M3 10h14"/>',
    pathMarker: '<polyline points="2 15 7 7 12 11 17 4"/><polygon points="17 4 13 3 15 7" fill="currentColor" stroke="none"/>',
  };

  /**
   * Generate a crisp SVG icon.
   * @param {string} name  - Icon name from PATHS
   * @param {number} [size=18] - Width & height in px
   * @param {string} [cls='']  - Optional CSS class
   */
  function svg(name, size, cls) {
    if (size === undefined) size = 18;
    if (cls === undefined) cls = '';
    const clsAttr = cls ? (' class="' + cls + '"') : '';
    const path = PATHS[name] || PATHS.more;
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' + clsAttr + '>' + path + '</svg>';
  }

  window.ChartSiteIcons = { svg: svg, PATHS: PATHS };
})();
