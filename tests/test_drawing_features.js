/* Focused behavior checks, no browser, build, network or persistent app storage. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = name => fs.readFileSync(path.join(root, 'static', name), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
}
function context(extra = {}) {
  const listeners = {}, timers = new Map();
  let nextTimer = 0;
  const ctx = vm.createContext({
    console, URLSearchParams, Headers, localStorage: storage(),
    document: { addEventListener() {}, getElementById() { return null; } },
    setTimeout(fn) { timers.set(++nextTimer, fn); return nextTimer; },
    clearTimeout(id) { timers.delete(id); },
    ...extra,
  });
  ctx.window = ctx;
  ctx.addEventListener = (name, fn) => { (listeners[name] ||= []).push(fn); };
  ctx.dispatchStorage = key => (listeners.storage || []).forEach(fn => fn({ key }));
  ctx.flushTimers = () => { const jobs = [...timers.values()]; timers.clear(); jobs.forEach(fn => fn()); };
  return ctx;
}
function load(ctx, name, exports = '') {
  let code = source(name);
  if (exports) code = code.replace(/\}\)\(\);\s*$/, exports + '\n})();');
  vm.runInContext(code, ctx, { filename: name });
}
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

async function anchorsAndRestore() {
  const ctx = context();
  load(ctx, 'app.js', 'window.testHooks={strip,restoreOverlays,state};');
  const CS = ctx.ChartSite, state = ctx.testHooks.state;
  const day = 86400000, hour = 3600000;
  const bars = [0, 1, 2, 5, 6, 7].map(n => ({ timestamp: n * day }));
  state.bars = bars;
  assert.equal(ctx.testHooks.strip({ id: 'future', points: [{ dataIndex: 7, value: 10 }] }, true).points[0].timestamp, 9 * day);
  assert.equal(ctx.testHooks.strip({ id: 'past', points: [{ dataIndex: -2, value: 10 }] }, true).points[0].timestamp, -2 * day);
  const mapped = (ts, ref, iv) => CS.mapOverlayPointsForBars([{ timestamp: ts, value: 10 }], ref, iv)[0];
  assert.equal(mapped(4 * day, bars).timestamp, 5 * day, 'choose nearer candle across historical gaps');
  const hourly = Array.from({ length: 48 }, (_, i) => ({ timestamp: i * hour }));
  assert.equal(mapped(13.25 * hour, hourly, '1d').timestamp, 14 * hour, 'first finer candle inside source window');
  assert.equal(mapped(13.25 * hour, hourly).timestamp, 13 * hour);
  for (const iv of ['1m', '1h', '1d', '1w', '1M', '1y']) {
    assert.ok(Number.isFinite(mapped(13.25 * hour, hourly, iv).timestamp));
  }
  const tradingDays = Array.from({ length: 40 }, (_, i) => ({ timestamp: (i + Math.floor(i / 5) * 2) * day }));
  assert.equal(mapped(tradingDays.at(-1).timestamp + 3 * day, tradingDays).dataIndex, 42, 'nearby future uses bar step');
  const far = tradingDays.at(-1).timestamp + 20 * day;
  const calendarStep = tradingDays.at(-1).timestamp / 39;
  assert.equal(mapped(far, tradingDays).dataIndex, 39 + Math.round(20 * day / calendarStep));
  assert.equal(mapped(1e20, tradingDays).dataIndex, tradingDays.length + 50000);
  assert.equal(mapped(-1e20, tradingDays).dataIndex, -50000);

  const recentDay = Date.UTC(2026, 11, 4);
  const daily = Array.from({ length: 6000 }, (_, i) => ({ timestamp: recentDay - (5999 - i) * day }));
  const legacy = CS.mapOverlayPointsForBars([{ dataIndex: 2006, value: 10 }], daily, '4h', '1d', 'overlay_1796282413988_1')[0];
  assert.notEqual(legacy.dataIndex, 2006, 'legacy source index cannot be reused on another timeframe');
  assert.ok(legacy.timestamp >= daily.at(-10).timestamp || legacy.dataIndex >= daily.length - 10,
    'legacy point stays near the recent right edge');
  const invalidCreated = CS.mapOverlayPointsForBars([{ dataIndex: 2006, value: 10 }], daily, '4h', '1d', 'overlay_1000000000000_1')[0];
  assert.ok(invalidCreated.timestamp >= recentDay || invalidCreated.dataIndex >= daily.length - 1,
    'creation dates outside the chart range fall back to its right edge');
  assert.deepEqual(plain(CS.mapOverlayPointsForBars([{ dataIndex: 2006, value: 10 }], daily, '4h', '4h')[0]),
    { dataIndex: 2006, value: 10 }, 'same timeframe keeps legacy indices until healing');
  for (const dailyTs of [daily.at(-2).timestamp, recentDay]) {
    for (const offset of [16, 20]) {
      assert.equal(CS.mapOverlayPointsForBars([{ timestamp: dailyTs + offset * hour, value: 10 }], daily, '4h', '1d')[0].timestamp,
        dailyTs, 'afternoon 4h candle belongs to the same daily candle, including today');
    }
  }
  assert.equal(CS.mapOverlayPointsForBars([{ timestamp: recentDay + day, value: 10 }], daily, '4h', '1d')[0].dataIndex,
    daily.length, 'the next daily boundary is future whitespace');
  assert.equal(CS.mapOverlayPointsForBars([{ timestamp: 7 * hour, value: 10 }],
    [0, 4, 8].map(n => ({ timestamp: n * hour })), '1h', '4h')[0].timestamp, 4 * hour);
  assert.equal(CS.mapOverlayPointsForBars([{ timestamp: 6 * day, value: 10 }],
    [0, 7, 14].map(n => ({ timestamp: n * day })), '1d', '1w')[0].timestamp, 0);

  const original = [{ timestamp: -2 * day, value: 10 }, { timestamp: 10 * day, value: 12 }, { timestamp: 13.25 * hour, value: 11 }];
  state.overlays = [{ id: 'path', name: 'tvPath', points: plain(original), extendData: { sourceInterval: '1d' } }];
  let instances, completed = 0;
  const chart = {
    createOverlay(spec) {
      // Exercise the fallback for chart builds that reject offscreen dataIndex.
      if (spec.points.some(p => Number.isFinite(p.dataIndex))) throw Error('offscreen points unsupported');
      instances = { ...spec, isDrawing: () => true, forceComplete: () => { completed++; } };
      return spec.id;
    },
    getOverlayById: () => instances,
    getChartStore: () => ({ getOverlayStore: () => ({ progressInstanceComplete: () => { completed++; } }) }),
  };
  ctx.testHooks.restoreOverlays(chart, bars);
  assert.equal(completed, 2, 'restored multipoint drawing and store both complete');
  assert.deepEqual(plain(ctx.testHooks.strip(instances, true).points), original, 'fallback never overwrites original anchors');
  assert.deepEqual(plain(state.overlays[0].points), original);
  ctx.testHooks.restoreOverlays(chart, hourly);
  assert.deepEqual(plain(ctx.testHooks.strip(instances, true).points), original, 'anchors survive successive interval changes');

  const previousInterval = state.interval;
  const short4hLast = 1796371200000;
  const short4h = Array.from({ length: 1250 }, (_, i) => ({ timestamp: short4hLast - (1249 - i) * 4 * hour }));
  state.interval = '4h';
  state.overlays = [{ id: 'overlay_1796282413988_1', name: 'segment',
    points: [{ timestamp: 1795564800000, value: 3435 }, { dataIndex: 2006, value: 3694 }], extendData: { sourceInterval: '4h' } }];
  ctx.testHooks.restoreOverlays(chart, short4h);
  const healedTimestamp = state.overlays[0].points[1].timestamp;
  assert.equal(healedTimestamp, 1796282413988 + 7 * 4 * hour, 'shortened history heals relative to the legacy right edge');
  assert.ok(healedTimestamp >= short4hLast - 30 * 4 * hour && healedTimestamp <= short4hLast + 15 * 4 * hour,
    'healed legacy point stays near the current right edge');
  assert.equal(state.overlays[0].points[0].timestamp, 1795564800000, 'healing preserves existing timestamps');

  const short4hPoint = CS.mapOverlayPointsForBars([{ dataIndex: 2006, value: 3694 }], short4h, '4h', '4h', 'overlay_1796282413988_1')[0];
  assert.ok(short4hPoint.dataIndex >= short4h.length - 30 && short4hPoint.dataIndex <= short4h.length + 15,
    'same-timeframe mapping places a shortened-history legacy index near the right edge');
  const shortDaily = Array.from({ length: 6000 }, (_, i) => ({ timestamp: short4hLast - (5999 - i) * day }));
  const shortDailyPoint = CS.mapOverlayPointsForBars([{ dataIndex: 2006, value: 3694 }], shortDaily, '4h', '1d', 'overlay_1796282413988_1')[0];
  const shortDailyIndex = Number.isFinite(shortDailyPoint.dataIndex) ? shortDailyPoint.dataIndex
    : shortDaily.findIndex(bar => bar.timestamp === shortDailyPoint.timestamp);
  assert.ok(shortDailyIndex >= shortDaily.length - 12 && shortDailyIndex <= shortDaily.length + 12,
    'daily mapping keeps the shortened-history legacy point near the right edge');

  state.overlays = [{ id: 'overlay_bad', name: 'segment', points: [{ dataIndex: 99999, value: 3000 }], extendData: { sourceInterval: '4h' } }];
  ctx.testHooks.restoreOverlays(chart, short4h);
  assert.deepEqual(plain(state.overlays[0].points), [{ dataIndex: 99999, value: 3000 }],
    'outlandish legacy indices never persist a guessed future timestamp');
  state.interval = previousInterval;
  await CS.setDrawingMtfSync(false, { fromPrefsSync: true });
  assert.equal(CS.getDrawingMtfSync(), false, 'server preference can apply before catalog loads');
}

function legacyHealing() {
  const ctx = context();
  load(ctx, 'app.js', 'window.testHooks={strip,restoreOverlays,state,setSaveHook:fn=>{scheduleSave=fn;}};');
  const { state, restoreOverlays, strip, setSaveHook } = ctx.testHooks;
  const hour = 3600000, bars = Array.from({ length: 8 }, (_, i) => ({ timestamp: i * 4 * hour }));
  state.symbol = 'CMDTY:XAUUSD'; state.interval = '4h'; state.bars = bars;
  let saves = 0;
  setSaveHook(() => { saves++; });
  const instances = new Map();
  const chart = { createOverlay(spec) { instances.set(spec.id, spec); return spec.id; }, getOverlayById: id => instances.get(id) };
  const makeOverlay = (id, sourceInterval) => ({ id, name: 'segment', extendData: { sourceInterval },
    points: [{ dataIndex: 2, value: 10 }, { dataIndex: 10, value: 12 }, { dataIndex: -1, value: 11 }] });
  state.overlays = [makeOverlay('legacy', '4h'), makeOverlay('missing-interval'), makeOverlay('other-interval', '1d')];
  restoreOverlays(chart, bars);
  const expected = [{ timestamp: 8 * hour, value: 10 }, { timestamp: 40 * hour, value: 12 }, { timestamp: -4 * hour, value: 11 }];
  assert.deepEqual(plain(state.overlays[0].points), expected, 'source timeframe heals historical and extrapolated indices');
  assert.deepEqual(plain(state.overlays[1].points), expected, 'missing source timeframe can heal on its current chart');
  assert.equal(state.overlays[2].points[0].dataIndex, 2, 'another source timeframe is not permanently guessed');
  assert.deepEqual(plain(strip(instances.get('legacy'), true).points), expected, 'healed anchors survive a chart save');
  ctx.flushTimers();
  assert.equal(saves, 0, 'not-ready unit/chart context never saves');
  state.ready = true;
  state.overlays = [makeOverlay('ready-a', '4h'), makeOverlay('ready-b', '4h')];
  restoreOverlays(chart, bars);
  assert.equal(saves, 0, 'healing waits until the chart becomes ready');
  ctx.flushTimers();
  assert.equal(saves, 1, 'multiple healed rows schedule one debounced save');
  state.overlays = [makeOverlay('switch', '4h')];
  restoreOverlays(chart, bars);
  state.interval = '1d';
  ctx.flushTimers();
  assert.equal(saves, 1, 'a timeframe switch cancels the stale healing save');
}

async function legacySymbolAliases() {
  let requests = 0;
  const ctx = context({ fetch() { requests++; throw Error('unexpected request'); } });
  load(ctx, 'app.js', 'window.testState=state;');
  const CS = ctx.ChartSite;
  ctx.testState.symbols = [{ symbol: 'CMDTY:XAUUSD', code: 'XAU/USD', name: '伦敦金', market: 'commodity' },
    { symbol: 'CMDTY:XAGUSD', code: 'XAG', name: '伦敦银', market: 'commodity' }];
  for (const metal of ['XAU', 'XAG']) {
    ctx.testState.symbol = 'CMDTY:' + metal + 'USD';
    const alias = 'CMDTY:' + metal + '_SPOT';
    assert.equal(CS.resolveSymbolAlias(alias), ctx.testState.symbol);
    await CS.ensureSymbols([alias]);
    await CS.chooseSymbol(alias);
  }
  assert.equal(requests, 0, 'legacy watchlist IDs resolve to already-loaded canonical instruments');
  ctx.document.readyState = 'loading';
  load(ctx, 'watchlist.js', 'window.testWatchlist={init:cs=>{C=cs;},syncCatalog,catalogItem,quoteFor,row,symbols,containsSymbol,addPresetSymbol,setModel:value=>{model=value;},setQuotes:value=>{quotes=value;}};');
  const watchlist = ctx.testWatchlist;
  watchlist.init(CS); watchlist.syncCatalog();
  ctx.testState.symbol = 'CMDTY:XAUUSD';
  watchlist.setQuotes({ 'CMDTY:XAUUSD': { price: 4200 } });
  const item = { symbol: 'CMDTY:XAU_SPOT' };
  assert.equal(watchlist.catalogItem(item.symbol).name, '伦敦金');
  assert.equal(watchlist.quoteFor(item.symbol).price, 4200);
  const html = watchlist.row(item, { id: 'legacy-section' });
  assert.ok(html.includes('wl-selected') && html.includes('4,200.000'), 'legacy row shows canonical selection and price');
  const list = { id: 'test', name: 'Test', sections: [{ id: 'legacy-section', items: [item] }] };
  watchlist.setModel({ activeListId: 'test', lists: [list] });
  assert.deepEqual([...watchlist.symbols()], ['CMDTY:XAUUSD'], 'search watchlist membership uses canonical IDs');
  assert.equal(watchlist.containsSymbol(list, 'CMDTY:XAUUSD'), true, 'detail action recognizes existing legacy gold');
  watchlist.addPresetSymbol('CMDTY:XAUUSD');
  assert.equal(list.sections[0].items.length, 1, 'canonical gold cannot duplicate an existing legacy entry');
  assert.equal(item.symbol, 'CMDTY:XAU_SPOT', 'lookup preserves the stored watchlist entry');
}

function geometry() {
  const overlays = new Map();
  const ctx = context({ klinecharts: { registerOverlay: def => overlays.set(def.name, def), registerFigure() {} } });
  load(ctx, 'drawings_overlays.js');
  const bounding = { width: 800, height: 400 };
  const points = [{ value: 100 }, { value: 120 }, { value: 105 }, { value: 110 }];
  const args = coordinates => ({ bounding, coordinates, overlay: { points, extendData: {} }, precision: { price: 2 },
    yAxis: { convertToPixel: value => 400 - value, convertFromPixel: y => 400 - y }, xAxis: { convertToPixel: index => index * 3 } });
  const tools = ['tvFibRetracement', 'tvFibExtension', 'tvFibChannel', 'tvRect', 'tvCircle', 'tvTriangle', 'tvCurve', 'tvPath', 'tvPolyline', 'tvLongPosition', 'tvShortPosition'];
  for (const name of tools) {
    const build = overlays.get(name).createPointFigures;
    assert.deepEqual(plain(build(args([{ x: NaN, y: 100 }, { x: 200, y: 50 }]))), [], name + ' rejects NaN');
    assert.deepEqual(plain(build(args([{ x: 10, y: Infinity }, { x: 200, y: 50 }]))), [], name + ' rejects Infinity');
    const figures = build(args([{ x: -1e7, y: 100 }, { x: 100, y: 50 }, { x: 1e7, y: 150 }]));
    assert.ok(figures.length, name + ' still renders valid visible figures');
    for (const figure of figures) for (const attrs of Array.isArray(figure.attrs) ? figure.attrs : [figure.attrs]) {
      for (const pt of attrs.coordinates || []) {
        assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y), name + ' finite geometry');
        assert.ok(pt.x >= -1600 && pt.x <= 2400, name + ' bounded geometry');
      }
      if (figure.type === 'rect') assert.ok(attrs.x >= -1600 && attrs.x + attrs.width <= 2400, name + ' bounded rect');
    }
  }
  assert.ok(overlays.get('tvSticker').createPointFigures(args([{ x: 100, y: 100 }])).length, 'custom sticker figures survive sanitization');
  const line = overlays.get('segment').createPointFigures(args([{ x: -10000, y: 0 }, { x: 10000, y: 200 }]));
  const clipped = line.find(f => f.type === 'line').attrs.coordinates;
  assert.equal(clipped[0].x, -1600);
  assert.equal(clipped[0].y, 84, 'clipping retains line slope');
  assert.equal(clipped[1].x, 2400);
  assert.equal(clipped[1].y, 124);
}

function initialPriceRange() {
  const ctx = context({ ChartSite: {}, klinecharts: { registerYAxis() {} } });
  ctx.document.readyState = 'loading';
  ctx.document.documentElement = { style: { setProperty() {} } };
  load(ctx, 'price_axis_menu.js', `window.testApply=(nextChart, patch, applied)=>{
    chart=nextChart; Object.assign(settings,patch);
    installed.set(chart,{axis:axis(),nativeRange:()=>{},applied,mode:settings.mode});
    apply(); return {lockedSpan,lockedSpace};
  };`);
  function chart(initialRange) {
    let range = { from: initialRange, to: initialRange + 10, range: 10 }, auto = true;
    const calls = [];
    const axis = { getRange: () => range, setRange(value) { range = value; calls.push('restore'); },
      setAutoCalcTickFlag(value) { auto = value; calls.push('auto:' + value); } };
    return { calls, axis, getDrawPaneById: () => ({ getAxisComponent: () => axis }),
      setPaneOptions() {}, setStyles() {}, setOffsetRightDistance() {}, getBarSpace: () => 7,
      adjustPaneViewport() { calls.push('viewport'); if (auto) range = { from: 1000, to: 1200, range: 200 }; } };
  }
  for (const settings of [{ auto: false, lock: true }, { auto: false, lock: false }]) {
    const fresh = chart(0);
    const result = ctx.testApply(fresh, settings, false);
    assert.equal(fresh.axis.getRange().from, 1000, 'fresh chart calculates price range before manual/lock');
    assert.ok(fresh.calls.indexOf('viewport') < fresh.calls.indexOf('auto:false'));
    if (settings.lock) assert.deepEqual(plain(result), { lockedSpan: 200, lockedSpace: 7 });
    assert.ok(!fresh.calls.includes('restore'), 'fresh chart never restores uncalculated range');
  }
  const existing = chart(250);
  ctx.testApply(existing, { auto: false, lock: false }, true);
  assert.equal(existing.axis.getRange().from, 250, 'already-applied chart preserves manual range');
  assert.ok(existing.calls.includes('restore'));
}

async function preferences() {
  const defaultsKey = 'chartsite.drawingDefaults.v1', metaKey = 'chartsite.drawingPrefsMeta.v1';
  let mtf = true, server = { toolDefaults: {}, templates: {}, mtfSync: true, updatedAt: 0 };
  const writes = [], alignments = [];
  const overlay = { name: 'tvSticker', extendData: { stickerId: 'flag', color: '#123456', title: 'instance', sourceInterval: '1d' } };
  const ctx = context({ ChartSiteDrawings: {}, ChartSite: {
    getDrawingMtfSync: () => mtf,
    async setDrawingMtfSync(enabled, opts) { mtf = enabled; alignments.push([enabled, opts]); },
    getChart: () => ({ getOverlayById: () => overlay }),
    api: async (_url, opts) => { if (opts) { const payload = JSON.parse(opts.body); writes.push(payload); server = payload; return payload; } return plain(server); },
  } });
  load(ctx, 'drawing_settings_modal.js', 'window.testHooks={_okClose,resetToolDefault,setId:id=>{_ovId=id;}};');
  await settle();
  const prefs = ctx.ChartSiteDrawingSettings;
  const ext = { color: '#abcdef', levels: [{ r: 0.5, color: '#123456' }], visibility: { h: false }, levelFormat: 'percent',
    id: 'id', text: 'text', title: 'title', sourceInterval: '1w', imageSrc: 'image', price: 1, timestamp: 2 };
  prefs.saveToolDefault('tvFibRetracement', ext);
  ext.levels[0].r = 99;
  assert.deepEqual(plain(prefs.getToolDefault('tvFibRetracement')), { color: '#abcdef', levels: [{ r: 0.5, color: '#123456' }], visibility: { h: false }, levelFormat: 'percent' });
  prefs.saveTemplate('tvFibRetracement', 'demo', ext);
  ctx.testHooks.setId('sticker');
  ctx.testHooks._okClose();
  assert.equal(prefs.getToolDefault('tvSticker').stickerId, 'flag', 'confirm remembers sticker identifier');
  ctx.flushTimers(); await settle();
  assert.equal(writes.length, 1, 'preference mutations debounce');
  assert.ok(writes[0].updatedAt > 0);
  assert.equal(writes[0].toolDefaults.tvSticker.title, undefined);
  ctx.testHooks.setId('sticker');
  ctx.testHooks.resetToolDefault('tvSticker');
  ctx.testHooks._okClose();
  assert.equal(prefs.getToolDefault('tvSticker'), null, 'confirm preserves explicit factory reset');
  ctx.flushTimers(); await settle();
  server = { toolDefaults: { tvPath: { color: '#654321', text: 'strip' } }, templates: {}, mtfSync: false, updatedAt: writes.at(-1).updatedAt + 100 };
  await prefs.syncFromServer();
  assert.equal(mtf, false);
  assert.equal(alignments.at(-1)[1].fromPrefsSync, true);
  assert.deepEqual(plain(prefs.getToolDefault('tvPath')), { color: '#654321' });

  // Another tab updates localStorage before its debounced request reaches the server.
  mtf = true;
  ctx.localStorage.setItem('chartsite.drawingMtfSync.v1', 'false');
  ctx.localStorage.setItem(defaultsKey, JSON.stringify({ tvPath: { color: '#fedcba' } }));
  ctx.localStorage.setItem(metaKey, JSON.stringify({ updatedAt: server.updatedAt + 100 }));
  ctx.dispatchStorage('chartsite.drawingMtfSync.v1');
  ctx.dispatchStorage(defaultsKey);
  await settle(); ctx.flushTimers(); await settle();
  assert.equal(mtf, false, 'storage updates align per-tab chart state');
  assert.equal(writes.at(-1).mtfSync, false, 'cross-tab preference push preserves the shared flag');
  assert.equal(writes.at(-1).toolDefaults.tvPath.color, '#fedcba');

  const legacy = context({ ChartSiteDrawings: {}, ChartSite: {
    getDrawingMtfSync: () => true, api: async () => ({ toolDefaults: { tvPath: { color: '#222222' } }, templates: {}, mtfSync: true, updatedAt: 100 }),
  } });
  legacy.localStorage.setItem(defaultsKey, JSON.stringify({ tvPath: { color: '#111111' } }));
  load(legacy, 'drawing_settings_modal.js');
  await settle();
  assert.equal(legacy.ChartSiteDrawingSettings.getToolDefault('tvPath').color, '#222222', 'untimestamped legacy preferences do not replace newer server preferences');
}

(async () => {
  await anchorsAndRestore();
  legacyHealing();
  await legacySymbolAliases();
  geometry();
  initialPriceRange();
  await preferences();
  console.log('Drawing feature behavior checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
