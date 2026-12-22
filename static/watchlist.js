/* Persistent watchlists and instrument details. */
(() => {
  'use strict';
  const FLAGS = ['', 'red', 'orange', 'green', 'blue', 'purple'];
  const MARKET = {crypto:'加密货币',crypto_perp:'永续合约',cn:'A 股',cn_futures:'国内期货',twse:'台股上市',tpex:'台股上柜',us:'美股',eu:'欧股',hk:'港股',jp:'日股',asia:'亚太股市',americas:'美洲股市',index:'全球指数',fx:'外汇',yield:'国债收益率',macro:'宏观流动性',commodity:'国际期货',yf:'全球扩展',formula:'合成公式'};
  const PATH = {plus:'M12 5v14M5 12h14',close:'m6 6 12 12M18 6 6 18',more:'M5 12h.01M12 12h.01M19 12h.01',down:'m7 10 5 5 5-5',right:'m10 7 5 5-5 5',up:'m7 14 5-5 5 5',trash:'M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 10v7M14 10v7',flag:'M6 21V4c5-4 7 4 13 0v9c-6 4-8-4-13 0',check:'m5 12 4 4L19 6',copy:'M8 8h12v12H8zM16 4H4v12',bell:'M6 9a6 6 0 0 1 12 0c0 7 3 7 3 9H3c0-2 3-2 3-9M10 21h4',refresh:'M20 7v5h-5M19 12a7 7 0 1 0-2 6',list:'M7 6h14M7 12h14M7 18h14M3 6h.01M3 12h.01M3 18h.01',edit:'m4 16 12-12 4 4L8 20H4z'};
  const svg = (key) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="${key==='group'?'M3 5h7l2 3h9v12H3zM12 11v6M9 14h6':PATH[key] || PATH.more}"/></svg>`;
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const uid = () => 'wl-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2,8);
  const copy = value => JSON.parse(JSON.stringify(value));
  const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
  const num = (value, digits) => finite(value) ? Number(value).toLocaleString('en-US',{minimumFractionDigits:digits ?? (Math.abs(value)<1?4:2),maximumFractionDigits:digits ?? (Math.abs(value)<1?6:2)}) : '暂无';
  const signed = (value, pct, digits=2) => finite(value) ? (Number(value)>0?'+':'') + num(value,pct?2:digits) + (pct?'%':'') : '暂无';
  const precision = (item,price) => item.market==='fx'?(Math.abs(Number(price)||0)<20?5:3):['yield','commodity','cn_futures'].includes(item.market)?3:Math.abs(Number(price)||0)<1?6:2;
  const tone = value => finite(value) ? (Number(value)>=0?'wl-up':'wl-down') : '';
  const DETAIL_DEFAULT = 250;
  const overviewCache = new Map(), overviewRequests = new Set();
  let previousDetailHeight = DETAIL_DEFAULT;
  const WL_DETAIL_HEIGHT_KEY = 'chartsite.wlDetailHeight.v1';
  const WL_WIDTH_KEY = 'chartsite.wlWidth.v1';
  const WL_COL_WIDTHS_KEY = 'chartsite.wlColWidths.v1';
  const COLUMNS = [
    ['symbol', 'symbol', '商品', 64],
    ['price', 'price', '最新价', 56],
    ['change', 'change', '涨跌', 48],
    ['pct', 'changePct', '涨跌%', 48],
  ];
  let columnWidths, scrollSizeObserver;
  let profileCache = new Map(), profileFilter = '', profileChartMode = 'quarters', profileHoverIdx = null;
  let detailHeight = (() => { try { const v = Number(localStorage.getItem(WL_DETAIL_HEIGHT_KEY)); return v >= 38 && v <= 2400 ? v : DETAIL_DEFAULT; } catch(_) { return DETAIL_DEFAULT; } })();
  function saveDetailHeight(h) { try { localStorage.setItem(WL_DETAIL_HEIGHT_KEY, h); } catch(_) {} }

  let C, panel, wlResizerEl, model, protectedIds = new Set(), quotes = {}, filter = '', sort = {key:'',dir:0};
  let ready = false, loading = false, saving = false, revision = 0, savedRevision = 0, quoteBusy = false, quoteAgain = false, drag = null, popup = null, retryTimer;
  const VIEW_KEY = 'chartsite.watchlistView.v1';
  let view = {mode:'self',categoryId:'cn_hk',groupId:'',search:''};
  try { const saved=JSON.parse(localStorage.getItem(VIEW_KEY)||'null'); if(saved) view={...view,...saved,mode:saved.mode==='preset'?'preset':'self'}; } catch(_) {}
  if(view.sort&&['symbol','price','change','changePct'].includes(view.sort.key)&&[-1,0,1].includes(view.sort.dir))sort={...view.sort};
  let presetIndex=null, presetIndexRequest, presetIndexBusy=false, presetError='', scrollTimer, quoteSortScrollUntil=0;
  const PRESET_RENDER_BATCH = 160;
  let presetRenderLimit = PRESET_RENDER_BATCH;
  let presetMutationBusy = false, presetNoticeTimer, presetNoticeText = '';
  let inlinePresetRename = null, lastPresetClick = null;
  const groupCache=new Map(), groupRequests=new Map(), catalog=new Map();
  const state = () => C.getState();
  const currentSymbol = () => C.getActiveSymbol?.() ?? state().symbol;
  const canonicalSymbol = symbol => C.resolveSymbolAlias?.(symbol) || symbol;
  const quoteFor = symbol => quotes[canonicalSymbol(symbol)] || quotes[symbol];
  const syncCatalog = (items=state().symbols) => { for(const item of items||[]) catalog.set(item.symbol,item); };
  const saveView = () => {try {localStorage.setItem(VIEW_KEY,JSON.stringify(view));}catch(_) {}};
  const presetGroup = () => presetIndex?.groups.find(group=>group.id===view.groupId);
  const active = () => model?.lists.find(list => list.id === model.activeListId) || model?.lists[0];
  const catalogItem = symbol => catalog.get(canonicalSymbol(symbol)) || {symbol,code:symbol,name:symbol};
  const code = item => C.shortCode?.(item) || String(item.symbol || item.code || '').replace(/^[^:]+:/,'');
  const notice = message => {
    if (!message && presetNoticeText) return;
    const el = panel?.querySelector('.wl-notice');
    if (el) { el.textContent = message; el.hidden = !message; }
  };
  const symbols = () => new Set(model?.lists.flatMap(list => list.sections.flatMap(section => section.items.map(item=>canonicalSymbol(item.symbol)))) || []);
  const containsSymbol = (list, symbol) => Boolean(list?.sections.some(section =>
    section.items.some(item => canonicalSymbol(item.symbol) === canonicalSymbol(symbol))));
  const emit = (name,payload) => C.emitEvent?.(name,payload);
  function defaults() {
    const section = (id,name,items) => ({id,name,collapsed:false,items:items.map(symbol=>({symbol}))});
    const result={activeListId:'wl_default',lists:[{id:'wl_default',name:'观察清单',sections:[section('sec_macro','SECTION 3',['INDEX:DXY','FX:USD/JPY','FX:EUR/USD','CMDTY:USOUSD','CMDTY:XAUUSD','CMDTY:XAGUSD','BTCUSDT']),section('sec_us','2',['INDEX:SPX','INDEX:DJI','INDEX:NDX','INDEX:RUT'])]},{id:'wl_asia_crypto',name:'A股与台股',sections:[section('sec_asia','重点关注',['sh.000001','sh.600519','sz.300750','TWSE:2330','TPEX:6488','ETHUSDT','SOLUSDT'])]},{id:'wl_us_sector_etf',name:'美股11大行业ETF',sections:[section('sec_us_sectors','11大行业 ETF',['US:XLK','US:XLF','US:XLV','US:XLE','US:XLI','US:XLY','US:XLP','US:XLC','US:XLU','US:XLB','US:XLRE'])]}]};
    result.lists[0].sections[0].items.find(item=>item.symbol==='CMDTY:XAGUSD').flag='red';
    return result;
  }
  function changed(refresh=true) {
    if (!ready) return;
    revision++;
    emit('watchlistChanged',{symbols:[...symbols()],watchlists:copy(model)});
    render();
    persist();
    if(refresh) refreshQuotes();
  }
  async function persist() {
    if(saving || !ready || savedRevision===revision) return;
    saving=true;
    clearTimeout(retryTimer);
    try {
      while(savedRevision<revision) {
        const version=revision, snapshot=copy(model);
        await C.api('/api/watchlists',{method:'PUT',body:JSON.stringify(snapshot)});
        savedRevision=version;
      }
      notice('');
    } catch(error) {
      notice('清单尚未保存，正在等待重试');
      retryTimer=setTimeout(persist,5000);
    } finally {saving=false;}
  }
  async function load() {
    if(loading) return;
    loading=true;
    try {
      const data=await C.api('/api/watchlists');
      if(!Array.isArray(data.lists)||!data.lists.length) throw Error('empty watchlist');
      model=data;
      if(!model.lists.some(list=>list.id===model.activeListId)) model.activeListId=model.lists[0].id;
      let seededUsSectorEtf=false;
      try {seededUsSectorEtf=!!localStorage.getItem('chartsite.seededUsSectorEtf.v1');} catch(_) {}
      if(!model.lists.some(list=>list.id==='wl_us_sector_etf')&&!seededUsSectorEtf) {
        model.lists.push(defaults().lists.find(list=>list.id==='wl_us_sector_etf'));
        try {localStorage.setItem('chartsite.seededUsSectorEtf.v1','1');} catch(_) {}
        revision++;
      }
      protectedIds=new Set(['wl_default','wl_asia_crypto']);
      await C.ensureSymbols?.([...symbols()]);
      syncCatalog();
      ready=true;
      persist();
      render();
      emit('watchlistChanged',{symbols:[...symbols()],watchlists:copy(model)});
      refreshQuotes();
      if(view.mode==='preset') loadPresetIndex();
    } catch(error) {panel.innerHTML=`<div class="wl-load-error">观察清单加载失败<button type="button" data-action="retry">重试</button></div>`;}
    finally {loading=false;}
  }
  function visibleItems(section,ignoreFilter=false) {
    let items=section.items.filter(item=>ignoreFilter || !filter || (filter==='none'?!item.flag:item.flag===filter));
    if(sort.dir) items=items.map((item,i)=>({item,i})).sort((a,b)=>{
      const av=sort.key==='symbol'?code(catalogItem(a.item.symbol)):quoteFor(a.item.symbol)?.[sort.key];
      const bv=sort.key==='symbol'?code(catalogItem(b.item.symbol)):quoteFor(b.item.symbol)?.[sort.key];
      if(av==null&&bv==null) return a.i-b.i;
      if(av==null) return 1; if(bv==null) return -1;
      return (typeof av==='string'?av.localeCompare(bv):av-bv)*sort.dir || a.i-b.i;
    }).map(v=>v.item);
    return items;
  }
  const PRESET_API = '/api/preset-groups';
  const presetPath = id => PRESET_API + '/' + encodeURIComponent(id);
  const presetWrite = (path, method, body) => C.api(path, {
    method, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  function fetchPresetIndex(force = false) {
    if (!force && presetIndex) return Promise.resolve(presetIndex);
    if (presetIndexRequest) return presetIndexRequest;
    const request = C.api(PRESET_API).then(data => {
      if (!Array.isArray(data.categories) || !Array.isArray(data.groups)) throw Error('分组数据格式错误');
      if (presetIndexRequest === request) presetIndex = data;
      return data;
    }).finally(() => { if (presetIndexRequest === request) presetIndexRequest = null; });
    return presetIndexRequest = request;
  }

  function registerPresetDetail(group) {
    groupCache.set(group.id, group);
    C.registerSymbolsBatch(group.items);
    syncCatalog(group.items);
  }

  function fetchPresetDetail(id) {
    if (groupCache.has(id)) return Promise.resolve(groupCache.get(id));
    if (groupRequests.has(id)) return groupRequests.get(id);
    const request = C.api(presetPath(id)).then(data => {
      if (!Array.isArray(data.items)) throw Error('分组成分数据格式错误');
      if (groupRequests.get(id) === request) registerPresetDetail(data);
      return data;
    }).finally(() => { if (groupRequests.get(id) === request) groupRequests.delete(id); });
    groupRequests.set(id, request);
    return request;
  }

  async function invalidatePresetCache(groupId = null, preferredId = null) {
    const previous = presetIndex?.groups || [];
    const oldId = view.groupId;
    const neighbors = previous.filter(group => group.categoryId === view.categoryId);
    const oldIndex = neighbors.findIndex(group => group.id === oldId);
    const adjacent = oldIndex < 0 ? [] : [...neighbors.slice(oldIndex + 1), ...neighbors.slice(0, oldIndex).reverse()];
    presetIndex = null;
    presetIndexRequest = null;
    if (groupId === null) {
      groupCache.clear();
      groupRequests.clear();
    } else {
      groupCache.delete(groupId);
      groupRequests.delete(groupId);
    }
    const data = await fetchPresetIndex(true);
    if (view.mode !== 'preset') return;
    const target = [preferredId, view.groupId, ...adjacent.map(group => group.id)]
      .map(id => data.groups.find(group => group.id === id)).find(Boolean) || data.groups[0];
    if (!target) view.categoryId = data.categories[0]?.id || '';
    await selectPresetGroup(target?.id || '', false);
  }

  async function loadPresetIndex() {
    if(presetIndexBusy)return;
    presetIndexBusy=true;presetError='';render();
    try {
      const data=await fetchPresetIndex();
      if(view.mode!=='preset')return;
      if(!data.categories.some(category=>category.id===view.categoryId))view.categoryId=data.categories[0]?.id||'';
      const group=data.groups.find(group=>group.id===view.groupId&&group.categoryId===view.categoryId)
        ||data.groups.find(group=>group.categoryId===view.categoryId)||data.groups[0];
      await selectPresetGroup(group?.id||'',false);
    } catch(error){presetError='常见分组加载失败';}
    finally {presetIndexBusy=false;render();}
  }

  async function selectPresetGroup(id,resetSearch=true) {
    presetRenderLimit = PRESET_RENDER_BATCH;
    view.groupId=id;if(resetSearch)view.search='';presetError='';
    const group=presetGroup();if(group)view.categoryId=group.categoryId;
    saveView();
    render();
    if(!id)return;
    if(groupCache.has(id)){refreshQuotes(false);return;}
    try {
      await fetchPresetDetail(id);
    }catch(error){if(view.groupId===id)presetError='分组内容加载失败';}
    finally {if(view.groupId===id){render();refreshQuotes(false);}}
  }
  const isETF = () => {
    const group = presetGroup();
    const benchmark = catalog.get(group?.benchmarkSymbol);
    return group?.categoryId === 'us_etf' || benchmark?.kind === 'etf' || benchmark?.assetType === 'etf';
  };
  function presetItems() {
    const needle=view.search.trim().toLowerCase();
    return visibleItems({items:(groupCache.get(view.groupId)?.items||[]).filter(item=>!needle||[item.symbol,item.code,item.name,item.label,item.englishName,item.nameEn].some(value=>String(value||'').toLowerCase().includes(needle))).map(item=>({symbol:item.symbol,weight:item.weight}))},true);
  }
  function displayItems() {
    return view.mode==='preset'?presetItems():active().sections.filter(section=>!section.collapsed).flatMap(section=>visibleItems(section));
  }
  function presetControls() {
    if(!presetIndex)return `<div class="wl-preset-status" role="status">${presetError?`${esc(presetError)} <button data-action="presetRetry">重试</button>`:'正在加载常见分组…'}</div>`;
    const group=presetGroup(), groups=presetIndex.groups.filter(group=>group.categoryId===view.categoryId);
    return `<div class="wl-preset-categories" aria-label="分组类别">${presetIndex.categories.map(category=>`<button data-category="${esc(category.id)}" title="双击可重命名分类" class="${category.id===view.categoryId?'active':''}" aria-pressed="${category.id===view.categoryId}">${esc(presetCategoryLabel(category))}</button>`).join('')}</div>
      <div class="wl-preset-groups" aria-label="常见分组">${groups.map(entry=>`<button data-group="${esc(entry.id)}" title="双击可重命名分组" class="${entry.id===view.groupId?'active':''}" aria-pressed="${entry.id===view.groupId}">${esc(entry.shortName||entry.name)} <small>${entry.count}</small></button>`).join('')}</div>
      <div class="wl-preset-manage"><button data-action="newPresetGroup">+ 新建分组</button>${presetIndex.hasCustomChanges?'<button data-action="resetPresetGroups">恢复默认</button>':''}</div>
      ${group?`<div class="wl-preset-heading"><strong data-preset-heading="${esc(group.id)}" tabindex="0" title="双击可重命名分组">${esc(group.name)}</strong><small>${group.count||0} 个品种</small>
        <div class="wl-preset-heading-actions">
          ${group.benchmarkSymbol?`<button data-action="benchmark" title="${esc(group.benchmarkSymbol)}">查看${isETF()?'ETF':'指数'}</button>`:''}
          ${group.canEdit?'<button data-action="addPresetItem" title="向当前分组添加 ETF 或个股">+ 品种/ETF</button><button data-action="editPresetGroup" title="重命名、编辑分组及成分股">编辑</button>':''}
          ${group.canDelete?'<button class="danger" data-action="deletePresetGroup" title="删除当前分组">删除</button>':''}
        </div></div>`:''}
      <div class="wl-preset-search"><label for="wlPresetSearch">组内搜索</label><input id="wlPresetSearch" type="search" aria-label="搜索分组内品种" placeholder="代码 / 中文 / English" value="${esc(view.search)}"><button data-action="clearPresetSearch" aria-label="清空分组搜索">${svg('close')}</button></div>`;
  }
  function presetCategoryLabel(category) {
    const labels={cn_hk:'中国/港股',apac:'亚太',europe:'欧洲',us_index:'美股指数',us_etf:'美股10大ETF',us_sector_etf:'美股11大行业ETF'};
    return category.isModified ? category.label : (labels[category.id] || category.label);
  }

  function presetRenameTarget(node) {
    const host = node.closest('[data-preset-heading],.wl-preset-groups [data-group],.wl-preset-categories [data-category]');
    if (!host) return null;
    const type = host.dataset.presetHeading ? 'heading' : host.dataset.group ? 'group' : 'category';
    return { type, id: host.dataset.presetHeading || host.dataset.group || host.dataset.category, host };
  }

  function findPresetRenameHost(type, id) {
    const key = type === 'heading' ? 'presetHeading' : type;
    return [...panel.querySelectorAll(type === 'heading' ? '[data-preset-heading]' : '[data-' + type + ']')]
      .find(node => node.dataset[key] === id);
  }

  function restorePresetRenameFocus(type, id) {
    findPresetRenameHost(type, id)?.focus({ preventScroll: true });
  }

  function beginPresetRename(target) {
    if (!target || presetMutationBusy) return;
    if (inlinePresetRename) { inlinePresetRename.input.focus(); return; }
    const { type, id } = target;
    const item = (type === 'category' ? presetIndex?.categories : presetIndex?.groups)?.find(entry => entry.id === id);
    const host = findPresetRenameHost(type, id);
    if (!item || !host) return;
    const original = type === 'category' ? presetCategoryLabel(item) : type === 'heading' ? item.name : item.shortName || item.name;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'wl-preset-inline-rename' + (type === 'heading' ? ' wl-preset-inline-rename-title' : '');
    input.value = original;
    input.setAttribute('aria-label', type === 'category' ? '重命名分类' : '重命名分组');
    const editor = { type, id, input, host, committed: false };
    inlinePresetRename = editor;
    lastPresetClick = null;
    const cancel = () => {
      if (editor.committed) return;
      editor.committed = true;
      inlinePresetRename = null;
      input.replaceWith(editor.host);
      restorePresetRenameFocus(type, id);
    };
    const save = async () => {
      if (editor.committed) return;
      const next = input.value.trim();
      if (!next || next === original) { cancel(); return; }
      if (presetMutationBusy) { cancel(); return; }
      editor.committed = true;
      presetMutationBusy = true;
      input.disabled = true;
      const syncNames = !item.shortName || item.shortName === item.name;
      const body = type === 'category' ? { label: next } : type === 'heading'
        ? { name: next, ...(syncNames ? { shortName: next } : {}) }
        : { shortName: next, ...(syncNames ? { name: next } : {}) };
      try {
        await presetWrite(type === 'category' ? PRESET_API + '/categories/' + encodeURIComponent(id) : presetPath(id), 'PUT', body);
        inlinePresetRename = null;
        try {
          await invalidatePresetCache(type === 'category' ? null : id);
          presetNotice('已重命名为「' + next + '」');
        } catch (error) {
          presetError = '常见分组刷新失败';
          render();
          presetNotice('已重命名为「' + next + '」，列表刷新失败，请重试');
        }
      } catch (error) {
        inlinePresetRename = null;
        input.replaceWith(editor.host);
        presetNotice('重命名失败：' + error.message);
      } finally {
        presetMutationBusy = false;
        restorePresetRenameFocus(type, id);
      }
    };
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === 'Escape') cancel(); else save();
    });
    input.addEventListener('blur', () => { if (input.isConnected) save(); });
    host.replaceWith(input);
    input.focus();
    input.select();
  }
  function presetRows() {
    if(presetError)return `<div class="wl-preset-status" role="status">${esc(presetError)} <button data-action="presetGroupRetry">重试</button></div>`;
    if(!view.groupId)return '<div class="wl-preset-status">此分类暂无分组</div>';
    if(!groupCache.has(view.groupId))return '<div class="wl-preset-status" role="status">正在加载分组…</div>';
    const all = presetItems();
    const slice = all.slice(0, presetRenderLimit);
    if (!slice.length) return '<div class="wl-preset-status">没有匹配的品种</div>';
    return renderPresetBatch(slice) + (all.length > slice.length
      ? `<div class="wl-preset-more"><button type="button" data-action="loadMorePreset">${presetMoreLabel(slice.length, all.length)}</button></div>`
      : '');
  }
  function renderPresetBatch(items) {
    return items.map(item => row(item, { id: 'preset' }, true)).join('');
  }
  function presetMoreLabel(shown, total) {
    return `加载更多（已显示 ${shown} / 共 ${total} 个品种）`;
  }
  function loadMorePreset(scroll) {
    const footer = scroll?.querySelector('.wl-preset-more');
    if (!footer || view.mode !== 'preset') return;
    const all = presetItems();
    const next = all.slice(presetRenderLimit, presetRenderLimit + PRESET_RENDER_BATCH);
    if (!next.length) return;
    const scrollTop = scroll.scrollTop;
    const button = footer.firstElementChild;
    const lastVisible = footer.previousElementSibling;
    presetRenderLimit += PRESET_RENDER_BATCH;
    footer.insertAdjacentHTML('beforebegin', renderPresetBatch(next));
    if (document.activeElement === button) lastVisible.nextElementSibling.focus({ preventScroll: true });
    if (presetRenderLimit < all.length) {
      button.textContent = presetMoreLabel(presetRenderLimit, all.length);
    } else {
      footer.remove();
    }
    scroll.scrollTop = scrollTop;
  }
  function addPresetSymbol(symbol) {
    const list=active();
    if(containsSymbol(list,symbol)){notice('该品种已在「'+list.name+'」中');return;}
    let section=list.sections[0];
    if(!section){section={id:uid(),name:'自选品种',items:[]};list.sections.push(section);}
    section.items.push({symbol});changed(false);notice('已加入「'+list.name+'」');
  }
  function badge(item,large=false) {
    const mark=window.SymbolIcons.icon(item.symbol);
    if (mark) return `<span class="wl-badge has-icon${large?' wl-badge-large':''}">${mark}</span>`;
    const text=window.SymbolIcons.letters(code(item));
    let hue=0; for(const c of item.symbol) hue=(hue*31+c.charCodeAt(0))%360;
    return `<span class="wl-badge${large?' wl-badge-large':''}" style="--wl-hue:${hue}">${esc(text)}</span>`;
  }
  function row(item,section,preset=false) {
    const meta=catalogItem(item.symbol), q=quoteFor(item.symbol) || {}, selected=currentSymbol()===canonicalSymbol(item.symbol), digits=precision(meta,q.price);
    return `<div class="wl-row${preset?' wl-preset-row':''}${selected?' wl-selected':''}" draggable="${!preset}" tabindex="0" role="button" aria-label="查看 ${esc(meta.name)}" aria-current="${selected}" data-symbol="${esc(item.symbol)}" data-section="${esc(section.id)}">
      ${preset?`<button class="wl-add" data-action="addPreset" title="加入当前自选清单" aria-label="加入 ${esc(code(meta))} 到当前自选清单">${svg('plus')}</button>${presetGroup()?.canEdit?`<button class="wl-preset-remove" data-action="removePresetItem" title="从当前分组移除" aria-label="从当前分组移除 ${esc(code(meta))}">×</button>`:''}`:`<button class="wl-flag ${item.flag?'wl-flag-'+item.flag:''}" data-action="flag" title="切换彩旗；右键筛选" aria-label="切换彩旗">${svg('flag')}</button>`}
      <span class="wl-symbol" title="${esc(meta.name)}">${badge(meta)}<span><span class="wl-code">${esc(code(meta))}</span>${preset&&isETF()&&item.weight!=null?`<small class="wl-weight">${esc(item.weight)}</small>`:''}</span></span>
      <span class="wl-value">${num(q.price,digits)}</span><span class="wl-value wl-col-change ${tone(q.change)}">${signed(q.change,false,digits)}</span><span class="wl-value ${tone(q.changePct)}">${signed(q.changePct,true)}</span>
      ${preset?'':`<button class="wl-remove" data-action="remove" title="移除品种" aria-label="移除 ${esc(code(meta))}">${svg('close')}</button>`}</div>`;
  }

  function renderColumns() {
    return COLUMNS.map(([col, key, label]) => `<div class="wl-column" data-col="${col}">
      <button data-sort="${key}" aria-label="${label}：${sort.key===key&&sort.dir?(sort.dir===1?'升序':'降序'):'默认顺序'}，点击切换排序">${label}${sort.key===key&&sort.dir?svg(sort.dir===1?'up':'down'):''}</button>
      ${col === 'pct' ? '' : `<span class="wl-col-resizer" data-col-resize="${col}" title="拖动调整列宽；双击重置"></span>`}</div>`).join('');
  }

  function applyColumnWidths(widths) {
    columnWidths = widths;
    for (const [key] of COLUMNS) {
      if (widths) panel.style.setProperty('--wl-col-' + key, widths[key] + 'px');
      else panel.style.removeProperty('--wl-col-' + key);
    }
    if (widths) {
      const total = COLUMNS.reduce((sum, [key]) => sum + widths[key], 0);
      panel.style.setProperty('--wl-row-min-w', `calc(${total}px + var(--wl-row-padding) + var(--wl-col-gaps))`);
    } else panel.style.removeProperty('--wl-row-min-w');
  }

  function revealPresetElement(scroll, element) {
    const bounds = scroll.getBoundingClientRect(), rect = element.getBoundingClientRect();
    const top = bounds.top + (element.matches('.wl-row') ? scroll.querySelector('.wl-columns').offsetHeight : 0);
    if (rect.top < top) scroll.scrollTop += rect.top - top;
    else if (rect.bottom > bounds.bottom) scroll.scrollTop += rect.bottom - bounds.bottom;
  }
  function syncColumnScrollSize(scroll) {
    panel.style.setProperty('--wl-scrollbar-w', (scroll.offsetWidth - scroll.clientWidth) + 'px');
    panel.querySelector('.wl-columns').scrollLeft = scroll.scrollLeft;
  }

  function render(keepPopup=false) {
    if(!model) return;
    const list=active(), previousScroll=panel.querySelector('.wl-scroll');
    const scrollTop = previousScroll?.scrollTop || 0, scrollLeft = previousScroll?.scrollLeft || 0;
    const previousDetail = panel.querySelector('.wl-detail');
    const detailScroll = previousDetail?.scrollTop || 0;
    const etfScroll = previousDetail?.querySelector('.wl-etf-list')?.scrollTop || 0;
    const focus=document.activeElement, detailFocused = previousDetail?.contains(focus), focusKey=panel.contains(focus)?['mode','category','group','sort','action'].find(key=>focus.dataset[key]):null, focusValue=focusKey?focus.dataset[focusKey]:'';
    const renameFocused = inlinePresetRename?.input === focus;
    const renameSelection = renameFocused ? [focus.selectionStart, focus.selectionEnd] : null;
    if(!keepPopup) closePopup();
    panel.innerHTML=`<div class="wl-list-area"><div class="wl-toolbar"><button class="wl-list-picker" data-action="lists" title="切换观察清单" aria-expanded="false"><span>${esc(list.name)}</span>${svg('down')}</button><button class="wl-icon" data-action="add" title="添加品种" aria-label="添加品种">${svg('plus')}</button><button class="wl-icon" data-action="group" title="添加分组" aria-label="添加分组">${svg('group')}</button><button class="wl-icon" data-action="menu" title="清单菜单" aria-label="清单菜单">${svg('more')}</button><button class="wl-icon wl-mobile-close" data-action="closeDrawer" title="关闭观察清单" aria-label="关闭观察清单">${svg('close')}</button></div>
      <div class="wl-mode-tabs" role="tablist" aria-label="清单视图"><button role="tab" data-mode="self" aria-selected="${view.mode==='self'}" class="${view.mode==='self'?'active':''}">自选清单</button><button role="tab" data-mode="preset" aria-selected="${view.mode==='preset'}" class="${view.mode==='preset'?'active':''}">常见分组</button></div>
      ${view.mode==='preset'?`<div class="wl-scroll wl-preset-scroll">${presetControls()}`:''}
      <div class="wl-notice" role="status" ${presetNoticeText?'':'hidden'}>${esc(presetNoticeText)}</div>
      ${filter&&view.mode==='self'?`<button class="wl-filter-active" data-action="filter">彩旗筛选：${esc({red:'红色',orange:'橙色',green:'绿色',blue:'蓝色',purple:'紫色',none:'无彩旗'}[filter])}<span>清除</span></button>`:''}
      <div class="wl-columns"><div class="wl-column-grid">${renderColumns()}</div></div>
      ${view.mode==='preset'?`<div class="wl-preset-rows">${presetRows()}</div></div>`:`<div class="wl-scroll">${list.sections.map(section=>`<section class="wl-section" data-section="${esc(section.id)}"><div class="wl-section-head"><button class="wl-section-toggle" data-action="collapse" aria-expanded="${!section.collapsed}">${svg(section.collapsed?'right':'down')}<span>${esc(section.name)}</span><small>${section.items.length}</small></button><button class="wl-section-more" data-action="sectionMenu" title="分组菜单" aria-label="${esc(section.name)}分组菜单">${svg('more')}</button></div>${section.collapsed?'':visibleItems(section).map(item=>row(item,section)).join('')}${!section.collapsed&&!section.items.length?'<div class="wl-empty-group">拖入品种或点击上方添加</div>':''}</section>`).join('')}${!list.sections.length?'<div class="wl-empty">清单还没有分组<button data-action="group">添加分组</button></div>':''}</div>`}
      </div><div class="wl-detail-resizer" role="separator" aria-orientation="horizontal" tabindex="0" title="上下拖动调整详情面板高度"><div class="wl-detail-resizer-bar"><div class="wl-detail-resizer-handle"></div></div><button class="wl-detail-resizer-toggle" type="button" title="折叠/展开详情" aria-label="折叠/展开详情面板">${window.ChartSiteIcons ? window.ChartSiteIcons.svg(detailHeight <= 52 ? 'chevronUp' : 'chevronDown', 13) : (detailHeight <= 52 ? '↑' : '↓')}</button></div>
      <div class="wl-detail${detailHeight <= 52 ? ' wl-detail-compact' : ''}" style="height:${detailHeight}px"></div>`;
    if (previousDetail) panel.querySelector('.wl-detail').replaceWith(previousDetail);
    applyDetailHeight();
    const detail = panel.querySelector('.wl-detail');
    detail.scrollTop = detailScroll;
    const etfList = detail.querySelector('.wl-etf-list');
    if (etfList) etfList.scrollTop = etfScroll;
    if (wlResizerEl) panel.prepend(wlResizerEl);
    const scroll = panel.querySelector('.wl-scroll');
    const activeGroup = scroll.querySelector('.wl-preset-groups .active');
    const previousGroup = previousScroll?.querySelector('.wl-preset-groups .active');
    if (previousScroll?.matches('.wl-preset-scroll') === (view.mode === 'preset')) {
      scroll.scrollTop = scrollTop;
      scroll.scrollLeft = scrollLeft;
    }
    syncColumnScrollSize(scroll);
    scrollSizeObserver.disconnect();
    scrollSizeObserver.observe(scroll);
    if (activeGroup && activeGroup.dataset.group !== previousGroup?.dataset.group) {
      revealPresetElement(scroll, activeGroup);
    }
    renderDetail();
    // Wire scroll listener for sticky heading cue
    const detailEl = panel.querySelector('.wl-detail');
    if (detailEl && !detailEl._scrollWired) {
      detailEl._scrollWired = true;
      detailEl.addEventListener('scroll', function() { updateDetailScrollClasses(detailEl); }, { passive: true });
    }
    // A group detail request may finish while its new name is being entered.
    // Move the same editor into the refreshed controls so draft text and handlers survive.
    if (inlinePresetRename) {
      const editor = inlinePresetRename, host = findPresetRenameHost(editor.type, editor.id);
      if (host && view.mode === 'preset') {
        editor.host = host;
        host.replaceWith(editor.input);
        if (renameFocused && !editor.input.disabled) {
          editor.input.focus({preventScroll:true});
          editor.input.setSelectionRange(...renameSelection);
        }
      } else inlinePresetRename = null;
    }
    if (!(renameFocused && inlinePresetRename)) {
      if (detailFocused && focus.isConnected) focus.focus({preventScroll:true});
      else if(focusKey)Array.from(panel.querySelectorAll('[data-'+focusKey+']')).find(el=>el.dataset[focusKey]===focusValue)?.focus({preventScroll:true});
    }
    scheduleQuotes();
  }
  function renderDetail() {
    const detail=panel.querySelector('.wl-detail'); if(!detail) return;
    const symbol=currentSymbol() || '', item=catalogItem(symbol), cached=quotes[symbol], bar=cached?null:state().bars?.at(-1);
    const q=cached || (bar?{price:bar.close,open:bar.open,high:bar.high,low:bar.low}:{}), digits=precision(item,q.price);
    const position=finite(q.high)&&finite(q.low)&&finite(q.price)&&q.high>q.low?Math.max(0,Math.min(100,(q.price-q.low)/(q.high-q.low)*100)):50;

    if (detail.dataset.profileSymbol !== symbol) {
      profileFilter = '';
      profileHoverIdx = null;
      detail.dataset.profileSymbol = symbol;
      detail.innerHTML = '<div class="wl-detail-heading"></div><div class="wl-detail-quote"></div>' +
        '<div class="wl-detail-research"></div><div class="wl-detail-overview"></div><div class="wl-detail-profile"></div>';
      const profile = detail.querySelector('.wl-detail-profile');
      profile.dataset.symbol = symbol;
      profile.innerHTML = profileHtml(symbol);
      detail.scrollTop = 0;
    }
    const listed = containsSymbol(active(), symbol);
    const listLabel = listed ? '从当前清单移除' : '加入当前清单';
    const heading = detail.querySelector('.wl-detail-heading');
    const headingHtml = badge(item,true)+'<strong title="'+esc(symbol)+'">'+esc(code(item))+'</strong>' +
      '<button type="button" class="wl-icon" data-action="toggleDetailSymbol" title="'+listLabel+'" aria-label="'+listLabel+'" aria-pressed="'+listed+'">'+svg(listed?'check':'plus')+'</button>' +
      '<button type="button" class="wl-icon" data-action="copyDetailSymbol" title="复制品种代码" aria-label="复制品种代码">'+svg('copy')+'</button>' +
      '<button type="button" class="wl-icon" data-action="alert" title="创建价格提醒" aria-label="创建价格提醒">'+svg('bell')+'</button>';
    updateDetailBlock(heading, headingHtml);
    const quoteHtml = '<div class="wl-detail-name">'+esc(item.name||item.label||'请选择品种')+'</div><div class="wl-detail-meta"><span>'+esc(MARKET[item.market]||item.market||'市场待确认')+'</span><span>'+esc(q.source||item.source||'数据源待确认')+'</span></div>' +
      '<div class="wl-detail-price">'+num(q.price,digits)+'<small>'+esc(item.unit||'')+'</small></div><div class="wl-detail-change '+tone(q.change)+'">'+signed(q.change,false,digits)+' <span>'+signed(q.changePct,true)+'</span></div>' +
      '<div class="wl-detail-session"><span class="wl-session-dot"></span>'+(!finite(q.price)?'暂无行情':q.stale?'延迟行情':cached?'最新报价':'图表收盘价')+'<button class="wl-refresh" data-action="refresh" title="刷新报价" aria-label="刷新报价">'+svg('refresh')+'</button></div>' +
      '<div class="wl-range-label"><span>'+num(q.low,digits)+'</span><span>'+num(q.high,digits)+'</span></div><div class="wl-range"><i style="left:'+position+'%"></i></div><div class="wl-range-caption"><span>当日最低</span><span>当日最高</span></div>' +

      '<div class="wl-detail-stats"><span>开盘 <b>'+num(q.open,digits)+'</b></span><span>昨收 <b>'+num(q.prevClose,digits)+'</b></span></div>';
    updateDetailBlock(detail.querySelector('.wl-detail-quote'), quoteHtml);
    renderResearch(symbol);
    renderOverview(symbol);
    if (!profileCache.has(symbol) && symbol) loadSymbolProfile(symbol);
  }

  function updateDetailBlock(block, html) {
    if (block.renderedHtml === html) return;
    const focused = document.activeElement;
    const action = block.contains(focused) ? focused.dataset.action : '';
    block.innerHTML = block.renderedHtml = html;
    if (action) [...block.querySelectorAll('[data-action]')].find(el => el.dataset.action === action && el.dataset.year === focused.dataset.year)?.focus({preventScroll:true});
  }


  const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));
  const compactNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
  const relativeTime = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' });

  function overviewTime(ts) {
    const minutes = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (!minutes) return '刚刚';
    if (minutes < 60) return relativeTime.format(-minutes, 'minute');
    if (minutes < 1440) return relativeTime.format(-Math.floor(minutes / 60), 'hour');
    return relativeTime.format(-Math.floor(minutes / 1440), 'day');
  }

  function seasonalityHtml(years) {
    const series = (years || []).slice(0, 3).map(year => ({
      ...year, points: (year.points || []).filter(point => finite(point.x) && finite(point.pct)),
    })).filter(year => year.points.length);
    if (!series.length) return '';
    const values = series.flatMap(year => year.points.map(point => Number(point.pct)));
    const low = Math.min(0, ...values), high = Math.max(0, ...values);
    const x = ratio => 8 + clamp(ratio, 0, 1) * 264;
    const y = pct => high === low ? 46 : 8 + (high - pct) / (high - low) * 76;
    const pastColors = ['#089981', '#FF9800'];
    const lines = series.map(year => ({ ...year, color: year.isCurrent ? '#2962FF' : pastColors.shift() || '#787b86' }));
    const months = [[0, '1月'], [120 / 365, '5月'], [243 / 365, '9月']];
    const grids = months.map(([ratio, label]) =>
      '<path class="wl-season-grid" d="M'+x(ratio)+' 8V84"/><text x="'+x(ratio)+'" y="100">'+label+'</text>').join('');
    const paths = lines.map(year => {
      const last = year.points[year.points.length - 1];
      const points = year.points.map(point => x(point.x).toFixed(2)+','+y(point.pct).toFixed(2)).join(' ');
      return '<g data-year-line="'+esc(year.year)+'"><title>'+esc(year.year)+'年 '+signed(last.pct,true)+'</title>' +
        '<polyline points="'+points+'" style="stroke:'+year.color+';stroke-width:'+(year.isCurrent?2.8:1.5)+'"/>' +
        (year.isCurrent || year.points.length === 1 ? '<circle cx="'+x(last.x)+'" cy="'+y(last.pct)+'" r="3" style="fill:'+year.color+'"/>' : '')+'</g>';
    }).join('');
    const legend = lines.map(year => '<button type="button" data-action="seasonYear" data-year="'+esc(year.year)+'" aria-pressed="true"><i style="background:'+year.color+'"></i>'+esc(year.year)+'</button>').join('');
    return '<section class="wl-overview-module"><h3>季节性</h3><svg class="wl-overview-svg wl-seasonality" viewBox="0 0 280 106" role="img" aria-label="各年累计收益率">' +
      grids+'<path class="wl-season-zero" d="M8 '+y(0)+'H272"/>'+paths+'</svg><div class="wl-season-legend">'+legend+'</div></section>';
  }

  function technicalsHtml(technicals) {
    if (!technicals || !finite(technicals.score)) return '';
    const score = clamp(technicals.score, -1, 1);
    const labels = ['强烈卖出', '卖出', '中性', '买入', '强烈买入'];
    const colors = ['#d92c42', '#f27d85', '#b2b5be', '#54b9a8', '#089981'];
    const ratingIndex = labels.indexOf(technicals.rating);
    const rating = ratingIndex >= 0 ? ratingIndex : score >= 0.5 ? 4 : score >= 0.1 ? 3 : score > -0.1 ? 2 : score > -0.5 ? 1 : 0;
    const point = (fraction, radius = 65) => {
      const angle = Math.PI * (1 - fraction);
      return [90 + radius * Math.cos(angle), 76 - radius * Math.sin(angle)];
    };
    const boundaries = [0, 0.25, 0.45, 0.55, 0.75, 1];
    const arcs = colors.map((color, index) => '<path d="M'+point(boundaries[index] + 0.012).join(' ')+
      ' A65 65 0 0 1 '+point(boundaries[index + 1] - 0.012).join(' ')+'" style="stroke:'+color+'"/>').join('');
    const needle = point((score + 1) / 2, 56);
    const counters = ['sell', 'neutral', 'buy'].map((key, index) =>
      '<span><strong>'+num(technicals[key],0)+'</strong>'+labels[index + 1]+'</span>').join('');
    return '<section class="wl-overview-module"><h3>技术指标</h3><svg class="wl-overview-svg wl-technicals" viewBox="0 0 180 84" role="img" aria-label="技术指标 '+labels[rating]+'">' +
      arcs+'<path class="wl-gauge-needle" d="M90 76L'+needle.join(' ')+'"/><circle cx="90" cy="76" r="4"/></svg>' +
      '<div class="wl-gauge-labels"><span>强烈卖出</span><strong>'+labels[rating]+'</strong><span>强烈买入</span></div>' +
      '<div class="wl-gauge-counts">'+counters+'</div></section>';
  }

  function overviewHtml(data, symbol) {
    const volume = data.volumeStats, range = data.range52w;
    const ratio = volume ? Number(volume.ratio) || 0 : 0;
    const volumeShare = clamp(100 * ratio / (1 + ratio), 0, 100);
    const stats = volume || range ? '<section class="wl-overview-module">' +
      (volume ? '<div class="wl-overview-pair"><span>成交量 <b>'+compactNumber.format(volume.latest)+'</b></span>' +
        '<span>平均成交量 (30天) <b>'+compactNumber.format(volume.avg30)+'</b></span></div>' +
        '<div class="wl-volume-ratio"><i style="width:'+volumeShare+'%"></i></div>' : '') +
      (range ? '<h3>52周区间</h3><div class="wl-overview-pair"><span>'+num(range.low)+'</span><span>'+num(range.high)+'</span></div>' +
        '<div class="wl-range"><i style="left:'+clamp(range.positionPct,0,100)+'%"></i></div>' +
        '<div class="wl-range-caption"><span>52周最低</span><span>52周最高</span></div>' : '')+'</section>' : '';
    const news = data.latestNews?.[0];
    const card = news ? '<section class="wl-overview-module"><button type="button" class="wl-overview-news" data-action="overviewNews" data-symbol="'+esc(symbol)+'">' +
      '<small>新闻'+(finite(news.publishedTs)?' · '+overviewTime(news.publishedTs):'')+'</small><strong>'+esc(news.title || news.titleEn)+'</strong><span>更多事件 ›</span></button></section>' : '';
    const returns = new Map((data.performance || []).map(point => [point.key, point.pct]));
    const performance = returns.size ? '<section class="wl-overview-module"><h3>表现</h3><div class="wl-performance-grid">' +
      ['1W','1M','3M','6M','YTD','1Y'].map(key => {
        const pct = returns.get(key);
        return '<div class="'+(Number(pct) === 0 ? '' : tone(pct))+'"><strong>'+signed(pct,true)+'</strong><span>'+key+'</span></div>';
      }).join('')+'</div></section>' : '';
    return stats + card + performance + seasonalityHtml(data.seasonality?.years) + technicalsHtml(data.technicals);
  }

  /* Latest research for the open symbol, next to its price. */
  const researchCache = new Map();
  function researchTitle(title) {
    return String(title || '').replace(/\s*-\s*\d{6}\s*$/, '').replace(/[（(][^\u3400-\u9fff]{20,}[）)]\s*$/, '').trim();
  }
  function renderResearch(symbol) {
    if (!symbol || symbol.startsWith('FORMULA:')) return;
    const block = panel.querySelector('.wl-detail-research');
    const entry = researchCache.get(symbol);
    if (!entry || entry.expires <= Date.now()) loadResearch(symbol);
    if (!block || !entry) return;
    const reports = entry.reports;
    updateDetailBlock(block, reports.length ? '<section class="wl-overview-module"><h3>研报 <small>'+num(entry.total,0)+' 篇</small></h3>' +
      reports.map(report => '<a class="wl-report" href="/research/?doc='+encodeURIComponent(report.id)+'"><strong>'+esc(researchTitle(report.title))+'</strong><small>'+
        esc([report.org_name,report.date,report.rating_raw].filter(Boolean).join(' · '))+'</small></a>').join('') +
      '<a class="wl-report-more" href="/research/?stock='+encodeURIComponent(symbol)+'">全部研报 ›</a></section>' : '');
  }
  async function loadResearch(symbol) {
    const previous = researchCache.get(symbol) || { reports: [], total: 0 };
    // Claimed before the request so repeated renders do not send it again.
    researchCache.set(symbol, { ...previous, expires: Date.now() + 600000 });
    try {
      const response = await fetch('/research/api/stocks/' + encodeURIComponent(symbol) + '?limit=4');
      if (response.ok) {
        const data = await response.json();
        researchCache.set(symbol, { reports: data.reports || [], total: data.total_reports || 0, expires: Date.now() + 600000 });
      } else if (response.status !== 404) throw new Error(response.status);
    } catch (_) {
      researchCache.set(symbol, { ...previous, expires: Date.now() + 30000 });
    }
    if (currentSymbol() === symbol) renderResearch(symbol);
  }

  function renderOverview(symbol) {
    if (!symbol) return;
    const detail = panel.querySelector('.wl-detail');
    if (detail?.dataset.profileSymbol !== symbol) return;
    const overview = detail.querySelector('.wl-detail-overview');
    const entry = overviewCache.get(symbol);
    if (overview.overviewData !== entry?.data) {
      overview.overviewData = entry?.data;
      const mutedYears = [...overview.querySelectorAll('[data-year-line].is-muted')].map(line => line.dataset.yearLine);
      updateDetailBlock(overview, entry?.data?.ok ? overviewHtml(entry.data, symbol) : '');
      for (const line of overview.querySelectorAll('[data-year-line]')) {
        line.classList.toggle('is-muted', mutedYears.includes(line.dataset.yearLine));
      }
      for (const button of overview.querySelectorAll('[data-year]')) {
        button.setAttribute('aria-pressed', String(!mutedYears.includes(button.dataset.year)));
      }
    }
    if ((!entry || entry.expires <= Date.now()) && !overviewRequests.has(symbol)) loadOverview(symbol);
  }

  async function loadOverview(symbol) {
    overviewRequests.add(symbol);
    try {
      const data = await C.api('/api/symbol-overview?symbol=' + encodeURIComponent(symbol));
      overviewCache.delete(symbol);
      overviewCache.set(symbol, { data, expires: Date.now() + 120000 });
    } catch (error) {
      overviewCache.set(symbol, { data: overviewCache.get(symbol)?.data, expires: Date.now() + 15000 });
    } finally {
      overviewRequests.delete(symbol);
      if (overviewCache.size > 200) overviewCache.delete(overviewCache.keys().next().value);
      if (currentSymbol() === symbol) renderOverview(symbol);
    }
  }

  /* ── Profile helpers ─────────────────────────────────────────────── */
  function fmtFinAmt(v, cur) {
    if (!finite(v)) return '—';
    const a = Math.abs(v);
    if ((cur || '').toUpperCase() === 'CNY') {
      if (a >= 1e8) return (v / 1e8).toFixed(2) + '亿';
      if (a >= 1e4) return (v / 1e4).toFixed(2) + '万';
      return v.toFixed(0);
    }
    if (a >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    return '$' + v.toFixed(0);
  }
  function fmtPeriod(p) {
    if (!p) return '';
    return String(p).replace(/^20(\d{2})(Q\d)?$/, '$1$2');
  }
  function earnHoverText(profile, idx) {
    const isAnnual = profileChartMode === 'annuals';
    const data = isAnnual ? (profile.annuals || []) : (profile.quarters || []);
    const items = data.slice(-12);
    const useIdx = (idx === null || idx === undefined) ? items.length - 1 : idx;
    const d = items[useIdx];
    if (!d) return '';
    const cur = profile.currency || 'CNY';
    const parts = [esc(fmtPeriod(String(d.label || d.period || '')))];
    if (profileChartMode !== 'eps') {
      if (finite(d.revenue)) parts.push('营收 ' + fmtFinAmt(d.revenue, cur));
      if (finite(d.netIncome)) parts.push('净利 ' + fmtFinAmt(d.netIncome, cur));
    }
    if (finite(d.eps)) parts.push('EPS ' + (d.eps >= 0 ? '+' : '') + d.eps.toFixed(2));
    return parts.join(' · ');
  }
  function earnSvg(profile) {
    const isEps = profileChartMode === 'eps';
    const isAnnual = profileChartMode === 'annuals';
    const rawData = isAnnual ? (profile.annuals || []) : (profile.quarters || []);
    if (!rawData.length) return '<div class="wl-earn-empty">暂无财务数据</div>';
    const data = rawData.slice(-12);
    const n = data.length;
    if (!n) return '<div class="wl-earn-empty">暂无财务数据</div>';
    const W = 296, H = 156, ml = 36, mr = 8, mt = 20, mb = 28;
    const cw = W - ml - mr, ch = H - mt - mb;
    let vmin = 0, vmax = 0;
    for (const d of data) {
      if (isEps) { if (finite(d.eps)) { vmin = Math.min(vmin, d.eps); vmax = Math.max(vmax, d.eps); } }
      else {
        if (finite(d.revenue) && d.revenue > 0) vmax = Math.max(vmax, d.revenue);
        if (finite(d.netIncome)) { vmax = Math.max(vmax, d.netIncome); vmin = Math.min(vmin, d.netIncome); }
      }
    }
    if (vmax === 0 && vmin === 0) return '<div class="wl-earn-empty">暂无财务数据</div>';
    if (vmax === 0) vmax = Math.abs(vmin) * 0.01 || 1;
    const rMax = vmax + Math.abs(vmax) * 0.08;
    const rMin = vmin < 0 ? vmin - Math.abs(vmin) * 0.08 : 0;
    const range = rMax - rMin;
    if (!range) return '<div class="wl-earn-empty">暂无财务数据</div>';
    const toY = v => mt + ch - ((v - rMin) / range) * ch;
    const zeroY = toY(0);
    const lines = [];
    for (let i = 0; i <= 4; i++) {
      const v = rMin + (range / 4) * i;
      const y = toY(v);
      if (y < mt - 2 || y > mt + ch + 2) continue;
      lines.push('<line x1="' + ml + '" y1="' + y.toFixed(1) + '" x2="' + (W - mr) + '" y2="' + y.toFixed(1) + '" stroke="#E0E3EB" stroke-width="1" stroke-dasharray="3 2"/>');
    }
    let zeroLine = '';
    if (vmin < 0 && zeroY > mt && zeroY < mt + ch)
      zeroLine = '<line x1="' + ml + '" y1="' + zeroY.toFixed(1) + '" x2="' + (W - mr) + '" y2="' + zeroY.toFixed(1) + '" stroke="#B2B5BE" stroke-width="1"/>';
    const cur = profile.currency || 'CNY';
    const maxLabel = '<text x="2" y="' + (mt - 5).toFixed(1) + '" font-size="9" fill="#787B86">' + esc(fmtFinAmt(rMax, cur)) + '</text>';
    const slotW = cw / n;
    const bars = [], xLabels = [], hoverRects = [];
    for (let i = 0; i < n; i++) {
      const d = data[i];
      const slotX = ml + i * slotW;
      const cx = slotX + slotW / 2;
      if (isEps) {
        if (finite(d.eps)) {
          const v = d.eps;
          const bw = Math.max(4, slotW * 0.55);
          const y1 = toY(Math.max(0, v)), y2 = toY(Math.min(0, v));
          bars.push('<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(2, Math.abs(y2 - y1)).toFixed(1) + '" fill="' + (v >= 0 ? '#089981' : '#F23645') + '" rx="1"/>');
        }
      } else {
        const rw = Math.max(3, slotW * 0.26), nw = Math.max(3, slotW * 0.26), gap = 1.5;
        const sx = cx - (rw + gap + nw) / 2;
        if (finite(d.revenue) && d.revenue > 0) {
          const v = d.revenue, y1 = toY(v), bh = Math.max(2, Math.abs(toY(0) - y1));
          bars.push('<rect x="' + sx.toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + rw.toFixed(1) + '" height="' + bh.toFixed(1) + '" fill="#2962FF" rx="1" opacity="0.85"/>');
        }
        if (finite(d.netIncome)) {
          const v = d.netIncome, y1 = toY(Math.max(0, v)), bh = Math.max(2, Math.abs(toY(Math.min(0, v)) - y1));
          bars.push('<rect x="' + (sx + rw + gap).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + nw.toFixed(1) + '" height="' + bh.toFixed(1) + '" fill="' + (v >= 0 ? '#089981' : '#F23645') + '" rx="1"/>');
        }
      }
      hoverRects.push('<rect class="wl-earn-col" data-earn-idx="' + i + '" x="' + slotX.toFixed(1) + '" y="' + mt + '" width="' + slotW.toFixed(1) + '" height="' + ch + '" fill="transparent" style="cursor:pointer"/>');
      const lbl = fmtPeriod(String(d.label || d.period || ''));
      xLabels.push('<text x="' + cx.toFixed(1) + '" y="' + (H - 5).toFixed(1) + '" font-size="9" fill="#787B86" text-anchor="end" transform="rotate(-38,' + cx.toFixed(1) + ',' + (H - 5).toFixed(1) + ')">' + esc(lbl) + '</text>');
    }
    return '<div class="wl-earn-chart-wrap"><svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" class="wl-earn-svg" aria-hidden="true">' + lines.join('') + zeroLine + maxLabel + bars.join('') + hoverRects.join('') + xLabels.join('') + '</svg></div>';
  }
  function metricsHtml(profile) {
    const m = profile.metrics || {}, cur = profile.currency || 'CNY';
    const fp = v => finite(v) ? v.toFixed(2) + '%' : '—';
    const fn = v => finite(v) ? v.toFixed(2) : '—';
    const gt = v => finite(v) ? (Number(v) >= 0 ? 'wl-up' : 'wl-down') : '';
    const rows = [
      ['总市值', fmtFinAmt(m.marketCap, cur), ''], ['市盈率 (PE)', fn(m.pe), ''], ['市净率 (PB)', fn(m.pb), ''],
      ['ROE', fp(m.roe), gt(m.roe)], ['毛利率', fp(m.grossMargin), gt(m.grossMargin)],
      ['净利率', fp(m.netMargin), gt(m.netMargin)], ['营收同比', fp(m.revGrowth), gt(m.revGrowth)],
      ['盈利同比', fp(m.epsGrowth), gt(m.epsGrowth)], ['股息率', fp(m.divYield), ''],
      ['资产负债比', fp(m.debtRatio), ''], ['流动比率', fn(m.currentRatio), ''],
    ];
    return '<div class="wl-metrics-title">核心财务指标</div><div class="wl-metrics-grid">' +
      rows.map(([label, value, t]) => '<div class="wl-metric-item"><span class="wl-metric-label">' + esc(label) + '</span><span class="wl-metric-value ' + t + '">' + esc(value) + '</span></div>').join('') + '</div>';
  }
  function etfRows(profile) {
    const needle = profileFilter.trim().toLowerCase();
    const all = profile.holdings || [];
    const filtered = needle ? all.filter(h =>
      String(h.symbol || '').toLowerCase().includes(needle) ||
      String(h.name || '').toLowerCase().includes(needle) ||
      String(h.code || '').toLowerCase().includes(needle)) : all;
    const maxW = all[0]?.weight || 1;
    return filtered.map((h, i) => {
      const hCode = h.code || String(h.symbol || '').replace(/^[^:]+:/, '');
      const hItem = {symbol: h.symbol || h.code || '', code: hCode};
      const barPct = Math.min(100, Math.round((h.weight || 0) / maxW * 100));
      return '<button class="wl-etf-item" data-etf-symbol="' + esc(h.symbol || h.code || '') + '" title="' + esc(h.name || hCode) + '">' +
        '<span class="wl-etf-rank">#' + (i + 1) + '</span>' + badge(hItem) +
        '<span class="wl-etf-name">' + esc(hCode) + '</span>' +
        '<span class="wl-etf-fname">' + esc(h.name || '') + '</span>' +
        '<span class="wl-etf-bar-wrap"><span class="wl-etf-bar" style="width:' + barPct + '%"></span></span>' +
        '<span class="wl-etf-weight">' + (finite(h.weight) ? h.weight.toFixed(2) + '%' : '—') + '</span></button>';
    }).join('') +
      (!filtered.length ? '<div class="wl-profile-empty">无匹配成分股</div>' : '');
  }
  function etfHtml(profile) {
    const all = profile.holdings || [];
    return '<div class="wl-etf-header"><span class="wl-etf-title">ETF 全部成分股</span>' +
      '<span class="wl-etf-badge">共 ' + esc(String(profile.totalHoldings != null ? profile.totalHoldings : all.length)) + ' 只</span>' +
      '<span class="wl-etf-source">' + esc(profile.source || '') + '</span></div>' +
      '<input class="wl-etf-filter" id="wlProfileFilter" placeholder="筛选成分股代码或名称…" value="' + esc(profileFilter) + '" autocomplete="off" spellcheck="false" aria-label="筛选成分股">' +
      '<div class="wl-etf-list">' +
      etfRows(profile) + '</div>';
  }
  function stockHtml(profile) {
    const tabs = ['quarters', 'eps', 'annuals'], labels = ['季度', 'EPS', '年度'];
    const tabHtml = tabs.map((t, i) =>
      '<button data-chart-mode="' + t + '" class="' + (profileChartMode === t ? 'on' : '') + '" role="tab" aria-selected="' + (profileChartMode === t) + '">' + labels[i] + '</button>').join('');
    const hoverText = earnHoverText(profile, profileHoverIdx);
    return '<div class="wl-earn-card">' +
      '<div class="wl-earn-header"><span class="wl-earn-title">营收与净利润</span>' +
      '<div class="wl-earn-tabs" role="tablist" aria-label="图表模式">' + tabHtml + '</div></div>' +
      '<div class="wl-earn-hover-bar" aria-live="polite">' + hoverText + '</div>' +
      earnSvg(profile) + '</div>' + metricsHtml(profile);
  }
  function profileHtml(symbol) {
    if (!symbol) return '';
    const p = profileCache.get(symbol);
    if (!p) return '<div class="wl-profile-loading">正在加载资料…</div>';
    if (p.pending) return '<div class="wl-profile-loading">正在加载资料…</div>';
    if (p.error) return '<div class="wl-profile-error">资料加载失败 <button data-action="retryProfile" style="color:var(--accent);border:0;background:0;cursor:pointer;font:inherit;padding:0 2px">重试</button></div>';
    if (p.kind === 'etf' && p.holdings && p.holdings.length) return etfHtml(p);
    if (p.kind === 'stock') return stockHtml(p);
    return '';
  }
  async function loadSymbolProfile(symbol) {
    profileCache.set(symbol, {pending: true});
    try {
      const data = await C.api('/api/symbol-profile?symbol=' + encodeURIComponent(symbol));
      profileCache.set(symbol, data);
    } catch(e) {
      profileCache.set(symbol, {error: true});
    }
    // Update in-place without touching quote section
    const detail = panel.querySelector('.wl-detail');
    if (!detail) return;
    const profileDiv = detail.querySelector('.wl-detail-profile');
    if (profileDiv && profileDiv.dataset.symbol === symbol) {
      const fEl = profileDiv.querySelector('#wlProfileFilter');
      if (fEl) profileFilter = fEl.value;
      const listEl = profileDiv.querySelector('.wl-etf-list');
      const savedScroll = listEl ? listEl.scrollTop : 0;
      profileDiv.innerHTML = profileHtml(symbol);
      const newList = profileDiv.querySelector('.wl-etf-list');
      if (newList && savedScroll) newList.scrollTop = savedScroll;
    }
  }
  function updateProfileHoverBar() {
    const detail = panel.querySelector('.wl-detail');
    if (!detail) return;
    const hoverBar = detail.querySelector('.wl-earn-hover-bar');
    if (!hoverBar) return;
    const symbol = currentSymbol();
    const profile = profileCache.get(symbol);
    if (!profile || profile.pending || profile.error || profile.kind !== 'stock') return;
    hoverBar.textContent = profileHoverIdx !== null ? earnHoverText(profile, profileHoverIdx) : '';
  }

  function scheduleQuotes() {
    clearTimeout(scrollTimer);
    scrollTimer=setTimeout(()=>refreshQuotes(false),220);
  }
  function viewportSymbols() {
    const scroll = panel.querySelector('.wl-scroll');
    const rows = scroll?.querySelectorAll('.wl-preset-row');
    const main = currentSymbol();
    if (!scroll?.clientHeight || !rows?.length) return [main].filter(Boolean);
    const bounds = scroll.getBoundingClientRect();
    const firstRow = rows[0].getBoundingClientRect();
    if (!firstRow.height) return [main].filter(Boolean);
    const first = Math.max(0, Math.floor((bounds.top + scroll.querySelector('.wl-columns').offsetHeight - firstRow.top) / firstRow.height));
    const last = Math.min(rows.length, Math.ceil((bounds.top + scroll.clientHeight - firstRow.top) / firstRow.height));
    const begin = Math.max(0, first - 8), end = Math.min(last + 8, begin + 36, rows.length);
    const ids = [main];
    for (let i = begin; i < end; i++) ids.push(rows[i].dataset.symbol);
    return [...new Set(ids.filter(Boolean))];
  }
  function updateQuoteRows(updated) {
    for(const rowEl of panel.querySelectorAll('.wl-row')) {
      const symbol=canonicalSymbol(rowEl.dataset.symbol);
      if(!updated.has(symbol))continue;
      const q=quotes[symbol]||{},digits=precision(catalogItem(symbol),q.price);
      const cells=rowEl.querySelectorAll('.wl-value');
      if(cells.length!==3)continue;
      cells[0].textContent=num(q.price,digits);cells[1].textContent=signed(q.change,false,digits);cells[2].textContent=signed(q.changePct,true);
      cells[1].className='wl-value wl-col-change '+tone(q.change);cells[2].className='wl-value '+tone(q.changePct);
    }
    if(sort.dir&&sort.key!=='symbol')reorderQuoteRows();
    renderDetail();
  }
  function reorderQuoteRows() {
    const scroll=panel.querySelector('.wl-scroll');if(!scroll)return;
    const scrollTop=scroll.scrollTop, focus=document.activeElement;
    const reorder=(container,items)=>{
      const rows=Array.from(container.querySelectorAll('.wl-row'));
      const bySymbol=new Map(rows.map(row=>[row.dataset.symbol,row]));
      const ordered=items.map(item=>bySymbol.get(item.symbol)).filter(Boolean);
      if(ordered.every((row,index)=>row===rows[index]))return;
      // Reuse rows to keep controls and restore focus without rendering or requesting quotes.
      quoteSortScrollUntil=performance.now()+100;
      for(const row of ordered)container.appendChild(row);
    };
    if(view.mode==='preset') {
      const items = presetItems().slice(0, presetRenderLimit);
      const rows = Array.from(scroll.querySelectorAll('.wl-preset-row'));
      if (!rows.length || (items.length === rows.length && items.every((item, i) => item.symbol === rows[i].dataset.symbol))) return;
      const focusedRow = focus?.closest('.wl-preset-row');
      quoteSortScrollUntil = performance.now() + 100;
      scroll.querySelector('.wl-preset-rows').innerHTML = presetRows();
      if (focusedRow && rows.includes(focusedRow)) {
        const replacement = Array.from(scroll.querySelectorAll('.wl-preset-row'))
          .find(el => el.dataset.symbol === focusedRow.dataset.symbol);
        (replacement?.querySelector(`[data-action="${focus.dataset.action}"]`) || replacement)?.focus({ preventScroll: true });
      } else if (focus?.dataset.action === 'loadMorePreset') {
        scroll.querySelector('[data-action="loadMorePreset"]')?.focus({ preventScroll: true });
      }
    } else for(const section of active().sections){
      const container=Array.from(scroll.querySelectorAll('.wl-section')).find(el=>el.dataset.section===section.id);
      if(container&&!section.collapsed)reorder(container,visibleItems(section));
    }
    scroll.scrollTop=scrollTop;
    if(focus&&panel.contains(focus)&&document.activeElement!==focus)focus.focus({preventScroll:true});
  }
  async function refreshQuotes(force=true) {
    if(!ready || document.hidden) return;
    if(quoteBusy) {quoteAgain=true;return;}
    const wanted=[...new Set((view.mode==='preset'?viewportSymbols():[currentSymbol(),...active().sections.flatMap(section=>section.items.map(item=>item.symbol))]).filter(Boolean).map(canonicalSymbol))];
    const ids=wanted.filter(symbol=>force||!quotes[symbol]);
    if(!ids.length)return;
    quoteBusy=true;
    const updated = new Set();
    try {
      for(let start=0;start<ids.length;start+=60) {
        const data=await C.api('/api/quotes',{method:'POST',body:JSON.stringify({symbols:ids.slice(start,start+60)})});
        const updatedQuotes = {};
        for(const [symbol,q] of Object.entries(data.quotes||{})) {
          // An unavailable provider must not replace a useful cached quote.
          if(finite(q?.price)||!quotes[symbol]) { quotes[symbol]=q; updated.add(symbol); updatedQuotes[symbol]=q; }
        }
        emit('quotesUpdated',{quotes:copy(quotes),updatedQuotes,ts:data.ts});
      }
      updateQuoteRows(updated);
      if(savedRevision===revision) notice('');
    } catch(error) {notice('报价更新失败，保留上次行情');}
    finally {quoteBusy=false;if(quoteAgain){quoteAgain=false;refreshQuotes(false);}}
  }
  let popupAnchor;
  function closePopup(restore = false) {
    if (!popup) return;
    popup.remove();
    popup = null;
    if (popupAnchor?.classList.contains('wl-list-picker')) popupAnchor.setAttribute('aria-expanded','false');
    if (restore && popupAnchor?.isConnected) popupAnchor.focus({ preventScroll: true });
    popupAnchor = null;
  }
  function showPopup(anchor) {
    closePopup();
    popup = document.createElement('div');
    popup.className = 'wl-popup';
    document.body.appendChild(popup);
    popupAnchor = anchor;
    if (anchor.classList.contains('wl-list-picker')) anchor.setAttribute('aria-expanded', 'true');
    return popup;
  }
  function positionMenu(el, anchor) {
    const bounds = anchor.getBoundingClientRect();
    el.style.top = Math.min(bounds.bottom + 4, Math.max(8, innerHeight - el.offsetHeight - 8)) + 'px';
    el.style.left = Math.min(Math.max(8, bounds.right - el.offsetWidth), innerWidth - el.offsetWidth - 8) + 'px';
  }
  function menu(anchor, entries) {
    const el = showPopup(anchor);
    el.setAttribute('aria-label', anchor.title || anchor.getAttribute('aria-label') || '观察清单菜单');
    el.setAttribute('role', 'group');
    function update(next) {
      entries = next;
      const focused = el.contains(document.activeElement) ? document.activeElement.dataset.entry : null;
      el.replaceChildren();
      for (const [i, entry] of entries.entries()) {
        const item = document.createElement(entry.separator ? 'hr' : entry.heading ? 'div' : 'button');
        if (entry.separator) item.className = 'wl-popup-separator';
        else if (entry.heading) {
          item.className = 'wl-preset-shortcuts';
          item.textContent = entry.label;
        } else {
          item.type = 'button';
          item.dataset.entry = i;
          item.disabled = Boolean(entry.disabled);
          item.textContent = entry.label;
        }
        el.append(item);
      }
      positionMenu(el, anchor);
      if (focused != null) el.querySelector('[data-entry="' + focused + '"]')?.focus();
    }
    el.onclick = event => {
      const target = event.target.closest('[data-entry]');
      if (!target) return;
      const action = entries[Number(target.dataset.entry)].run;
      closePopup(true);
      action?.();
    };
    el.onkeydown = event => {
      const controls = Array.from(el.querySelectorAll('button:not(:disabled)'));
      const index = controls.indexOf(document.activeElement);
      let next;
      if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = controls.length - 1;
      else if (event.key === 'ArrowDown') next = (index + 1) % controls.length;
      else if (event.key === 'ArrowUp') next = (index + controls.length - 1) % controls.length;
      if (next != null && controls.length) {
        event.preventDefault();
        controls[next]?.focus();
      }
    };
    update(entries);
    el.querySelector('button:not(:disabled)')?.focus();
    return { el, update };
  }

  function openLists(anchor, list) {
    if (popupAnchor === anchor) { closePopup(true); return; }
    const entries = model.lists.map(entry => ({
      label: (entry.id === list.id ? '当前：' : '') + entry.name,
      run() {
        model.activeListId = entry.id;
        view.mode = 'self'; saveView(); filter = '';
        changed();
      },
    }));
    entries.push({
      label: '新建清单',
      run() {
        editName('新建清单', '新观察清单', name => {
          const entry = { id: uid(), name, sections: [{ id: uid(), name: '自选品种', items: [] }] };
          model.lists.push(entry);
          model.activeListId = entry.id;
          view.mode = 'self'; saveView();
          changed();
        });
      },
    }, { separator: true }, { heading: true, label: '常见分组快捷入口' });
    const groups = data => data.groups.map(group => ({
      label: (group.shortName || group.name) + ' · ' + group.count,
      run() {
        view.mode = 'preset';
        view.categoryId = group.categoryId;
        selectPresetGroup(group.id);
      },
    }));
    const shown = menu(anchor, [...entries, ...(presetIndex ? groups(presetIndex) : [{ heading: true, label: '正在加载…' }])]);
    if (!presetIndex) {
      fetchPresetIndex().then(data => {
        if (popup === shown.el) shown.update([...entries, ...groups(data)]);
      }).catch(() => {
        if (popup === shown.el) shown.update([...entries, { label: '重新加载常见分组', run: () => openLists(anchor, list) }]);
      });
    }
  }
  function editName(title,value,done) {
    closePopup(); const dialog=document.createElement('dialog');dialog.className='wl-dialog';
    dialog.innerHTML=`<form><h3>${esc(title)}</h3><label>名称<input name="name" maxlength="40" value="${esc(value)}" autocomplete="off" required></label><div><button type="button" data-cancel>取消</button><button type="submit">保存</button></div></form>`;
    document.body.appendChild(dialog);dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();
    dialog.onclose=()=>dialog.remove();dialog.querySelector('form').onsubmit=ev=>{ev.preventDefault();const name=dialog.querySelector('input').value.trim();if(!name)return;dialog.close();done(name);};
    dialog.showModal();dialog.querySelector('input').select();
  }
  function addSymbol(sectionId) {
    C.openSymbolSearch({title:'添加品种到观察清单',mode:'watchlist',onSelect(item){
      const list=active();
      let section=list.sections.find(section=>section.id===sectionId)||list.sections[0];
      if(!section) {section={id:uid(),name:'自选品种',items:[]};list.sections.push(section);}
      if(list.sections.some(group=>group.items.some(entry=>entry.symbol===item.symbol))) {notice('该品种已在此清单中');return;}
      section.items.push({symbol:item.symbol});section.collapsed=false;changed();
    }});
  }
  const tickerTokens = text => text.trim().split(/[,，\s]+/u).filter(Boolean);
  const PRESET_ETF_LIMIT = 25;

  function resolveConstituents(symbol) {
    return C.api(PRESET_API + '/resolve-constituents?' + new URLSearchParams({
      symbol, limit: String(PRESET_ETF_LIMIT),
    }));
  }

  function presetNotice(message) {
    clearTimeout(presetNoticeTimer);
    presetNoticeText = message;
    notice(message);
    presetNoticeTimer = setTimeout(() => {
      presetNoticeText = '';
      if (panel.querySelector('.wl-notice')?.textContent === message) notice('');
    }, 4400);
  }

  function updatePresetAfterWrite(group) {
    registerPresetDetail(group);
    const summary = presetIndex?.groups.find(entry => entry.id === group.id);
    if (summary) {
      const { items, ...fields } = group;
      Object.assign(summary, fields);
    }
    render();
    refreshQuotes(false);
  }

  function presetDialog(title, content, submit, confirm = false) {
    const dlg = document.createElement('dialog');
    dlg.className = 'wl-dialog ' + (confirm ? 'wl-confirm-dialog' : 'wl-preset-dialog');
    dlg.setAttribute('aria-labelledby', 'wlPresetDialogTitle');
    dlg.innerHTML = `<h3 id="wlPresetDialogTitle">${esc(title)}</h3>
      <form><section class="wl-preset-fields">${content}</section>
      <p class="wl-preset-feedback" role="status" hidden></p>
      <div class="wl-preset-dialog-actions"><button type="button" data-preset-cancel>取消</button>
      <button type="submit" class="${confirm?'wl-btn-danger':''}">${esc(submit)}</button></div></form>`;
    dlg.addEventListener('close', () => {
      const search = dlg.querySelector('#symbolSearchBackdrop');
      if (search) {
        if (!search.hidden) search.querySelector('.search-close')?.click();
        document.body.append(search);
      }
      dlg.remove();
    }, { once: true });
    dlg.querySelector('[data-preset-cancel]').onclick = () => dlg.close();
    document.body.append(dlg);
    dlg.showModal();
    return dlg;
  }

  function pickPresetSymbol(dlg, title, onSelect) {
    C.openSymbolSearch({ mode: 'watchlist', title, onSelect });
    const search = document.getElementById('symbolSearchBackdrop');
    if (!search || search.hidden) return;
    dlg.append(search);
    search.querySelector('input')?.focus();
  }

  async function mutatePreset(dlg, run) {
    if (presetMutationBusy) return;
    presetMutationBusy = true;
    const feedback = dlg?.querySelector('.wl-preset-feedback');
    const fields = dlg ? [...dlg.querySelector('form').elements].filter(el => !el.disabled) : [];
    fields.forEach(el => { el.disabled = true; });
    const preventCancel = ev => ev.preventDefault();
    dlg?.addEventListener('cancel', preventCancel);
    if (feedback) { feedback.textContent = '正在保存…'; feedback.hidden = false; }
    try {
      const { message, group, refresh, preferredId } = await run();
      if (group) updatePresetAfterWrite(group);
      dlg?.close();
      try {
        await invalidatePresetCache(refresh, preferredId);
        presetNotice(message);
      } catch (error) {
        presetError = '常见分组刷新失败';
        render();
        presetNotice(message + '，列表刷新失败，请重试');
      }
    } catch (error) {
      if (feedback) feedback.textContent = error.message;
      else presetNotice(error.message);
    } finally {
      presetMutationBusy = false;
      fields.forEach(el => { el.disabled = false; });
      dlg?.removeEventListener('cancel', preventCancel);
    }
  }

  function presetItemLabel(item) {
    const ticker = item.code || code(item);
    return `<strong>${esc(ticker)}</strong><span>${esc(item.name === ticker ? '' : item.name)}</span>
      ${item.weight == null ? '' : `<small>${esc(item.weight)}</small>`}`;
  }

  function draftEntry(entry) {
    if (typeof entry !== 'string') return entry;
    const match = catalog.get(entry) || catalog.get(entry.toUpperCase()) || catalog.get('US:' + entry.toUpperCase().replace('.', '-'));
    return match || { symbol: entry };
  }

  async function openPresetGroupDialog(mode, group) {
    const create = mode === 'create';
    if (!create) {
      try { group = await fetchPresetDetail(group.id); }
      catch (error) { presetNotice('无法加载分组：' + error.message); return; }
    }
    if (document.querySelector('.wl-preset-dialog[open],.wl-confirm-dialog[open]')) return;
    const categoryId = create ? view.categoryId : group.categoryId;
    const options = (presetIndex?.categories || []).map(category =>
      `<option value="${esc(category.id)}" ${category.id===categoryId?'selected':''}>${esc(category.label)}</option>`).join('');
    const dlg = presetDialog(create ? '新建常见分组' : '编辑常见分组', `
      <div class="wl-preset-field-row">
        <label>分组名称<input name="name" value="${esc(group?.name)}" required></label>
        <label>短标签（可选）<input name="shortName" value="${esc(group?.shortName)}"></label>
      </div>
      <label>所属分类<select name="categoryId">${options}<option value="__new__">＋ 新建分类…</option></select></label>
      <label data-new-category hidden>新分类名称<input name="newCategoryLabel" disabled></label>
      <label for="wlPresetBenchmark">关联 ETF / 指数（可选，支持自动填补成分股）</label>
      <div class="wl-preset-inline"><input id="wlPresetBenchmark" name="benchmarkSymbol" placeholder="US:SOXX / XLK / QQQ" value="${esc(group?.benchmarkSymbol)}">
        <button type="button" data-preset-pick-benchmark>选品种</button><button type="button" data-preset-fill>自动填补成分股</button></div>
      <label class="wl-preset-checkbox"><input name="autoFill" type="checkbox" ${create?'checked':''}>选择或输入 ETF 后自动填补主要成分股</label>
      <p id="wlAutoFillStatus" role="status"></p>
      <h4>成分股与品种</h4>
      <div class="wl-preset-inline"><button type="button" data-preset-pick-item>搜索添加</button>
        <input name="quickItems" aria-label="输入品种代码" placeholder="NVDA, AVGO, TSM">
        <button type="button" data-preset-quick-add>添加</button><button type="button" data-preset-expand>按ETF展开</button></div>
      <div class="wl-preset-inline wl-preset-list-heading"><span data-preset-count aria-live="polite"></span><button type="button" data-preset-clear>清空</button></div>
      <ul class="wl-preset-draft-list"></ul>`, '保存分组');
    const form = dlg.querySelector('form'), fields = form.elements;
    const control = selector => form.querySelector(selector);
    const benchmark = fields.benchmarkSymbol, quick = fields.quickItems;
    const draftItems = new Map();
    const list = control('.wl-preset-draft-list'), status = control('#wlAutoFillStatus');
    let fillRequest = 0, fillPending, previewedBenchmark = '';
    const keyFor = symbol => /^[a-z][a-z0-9.-]*$/i.test(symbol)
      ? 'US:' + symbol.toUpperCase().replace('.', '-') : symbol.toUpperCase();
    const renderDraft = () => {
      control('[data-preset-count]').textContent = '共 ' + draftItems.size + ' 个品种';
      list.innerHTML = [...draftItems].map(([key, item]) => `<li><span>${presetItemLabel(item)}</span><button type="button"
        aria-label="移除 ${esc(item.code || item.symbol)}" data-remove-draft="${esc(key)}">×</button></li>`).join('');
    };
    function merge(entries) {
      for (const raw of entries) {
        const item = draftEntry(raw), key = keyFor(item.symbol);
        draftItems.set(key, { ...draftItems.get(key), ...item });
      }
      renderDraft();
    }
    async function fill(symbol, input) {
      if (!symbol) { status.textContent = '请先输入 ETF 代码'; input.focus(); return; }
      const request = ++fillRequest;
      status.textContent = '正在查询主要成分股…';
      const run = async () => {
        try {
          const result = await resolveConstituents(symbol);
          if (!dlg.open || request !== fillRequest || input.value.trim() !== symbol) return;
          if (input === benchmark) previewedBenchmark = symbol;
          if (create && input === benchmark && result.suggestedGroupName) {
            const name = fields.name.value.trim();
            const ticker = result.ticker || '';
            if (!name || name.toUpperCase() === ticker.toUpperCase()) {
              fields.name.value = result.suggestedGroupName;
              if (!fields.shortName.value.trim()) fields.shortName.value = ticker;
            }
          }
          if (result.ok && result.items?.length) {
            merge(result.items);
            status.textContent = `已自动填补 ${result.items.length} 只主要成分股（来源：${result.source}）`;
          } else status.textContent = '未找到可自动解析的成分股，可手动添加';
        } catch (error) {
          if (request === fillRequest) status.textContent = '查询成分股失败：' + error.message;
        }
      };
      const pending = fillPending = run();
      await pending;
      if (fillPending === pending) fillPending = null;
    }
    const toggleCategory = () => {
      const show = fields.categoryId.value === '__new__';
      control('[data-new-category]').hidden = !show;
      fields.newCategoryLabel.disabled = !show;
      fields.newCategoryLabel.required = show;
    };
    fields.categoryId.onchange = toggleCategory;
    toggleCategory();
    merge(group?.items || []);
    const fillBenchmark = () => fill(benchmark.value.trim(), benchmark);
    benchmark.addEventListener('input', () => {
      fillRequest++;
      status.textContent = '';
      previewedBenchmark = '';
    });
    benchmark.onchange = () => { if (fields.autoFill.checked && benchmark.value.trim()) fillBenchmark(); };
    control('[data-preset-pick-benchmark]').onclick = () => pickPresetSymbol(dlg, '选择关联 ETF / 指数', item => {
      benchmark.value = item.symbol;
      fillRequest++;
      previewedBenchmark = '';
      status.textContent = '';
      if (fields.autoFill.checked) fillBenchmark();
    });
    control('[data-preset-fill]').onclick = fillBenchmark;
    control('[data-preset-pick-item]').onclick = () => pickPresetSymbol(dlg, '搜索添加分组成分', item => {
      merge([item]);
      quick.value = item.symbol;
    });
    const quickAdd = () => {
      const entries = tickerTokens(quick.value);
      merge(entries);
      quick.value = '';
      if (entries.length === 1) control('[data-preset-expand]').dataset.symbol = entries[0];
      else delete control('[data-preset-expand]').dataset.symbol;
    };
    control('[data-preset-quick-add]').onclick = quickAdd;
    quick.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); quickAdd(); } };
    control('[data-preset-expand]').onclick = () => {
      const symbols = tickerTokens(quick.value || control('[data-preset-expand]').dataset.symbol || '');
      if (symbols.length === 1) { quick.value = symbols[0]; fill(symbols[0], quick); }
      else { status.textContent = '请输入一个 ETF 代码以展开成分股'; quick.focus(); }
    };
    control('[data-preset-clear]').onclick = () => { fillRequest++; draftItems.clear(); renderDraft(); status.textContent = ''; previewedBenchmark = benchmark.value.trim(); };
    list.onclick = ev => {
      const btn = ev.target.closest('[data-remove-draft]');
      if (btn) { draftItems.delete(btn.dataset.removeDraft); renderDraft(); }
    };
    form.onsubmit = async ev => {
      ev.preventDefault();
      if (fillPending) await fillPending;
      if (!dlg.open) return;
      const name = fields.name.value.trim();
      if (!name) { fields.name.focus(); return; }
      if (fields.categoryId.value === '__new__' && !fields.newCategoryLabel.value.trim()) {
        fields.newCategoryLabel.focus();
        return;
      }
      const body = {
        name, shortName: fields.shortName.value.trim(),
        categoryId: fields.categoryId.value === '__new__' ? '' : fields.categoryId.value,
        newCategoryLabel: fields.categoryId.value === '__new__' ? fields.newCategoryLabel.value.trim() : '',
        benchmarkSymbol: benchmark.value.trim(), items: [...draftItems.values()],
      };
      if (create) Object.assign(body, {
        autoFillConstituents: fields.autoFill.checked && body.benchmarkSymbol !== previewedBenchmark,
        limit: PRESET_ETF_LIMIT,
      });
      mutatePreset(dlg, async () => {
        const saved = await presetWrite(create ? PRESET_API : presetPath(group.id), create ? 'POST' : 'PUT', body);
        return { group: saved, refresh: saved.id, preferredId: saved.id, message: (create ? '已创建分组「' : '已保存分组「') + saved.name + '」' };
      });
    };
  }

  function openAddPresetItemDialog(group) {
    const dlg = presetDialog('添加品种到「' + group.name + '」', `
      <label>品种代码或 ETF<input name="symbols" placeholder="US:SOXX / SOXX / AAPL, MSFT" required></label>
      <div class="wl-preset-inline"><button type="button" data-preset-pick>选品种</button>
        <button type="button" data-preset-detect>检测 ETF 成分股</button></div>
      <p data-preset-detect-status role="status"></p>
      <section class="wl-etf-preview" hidden></section>
      <label>额外添加代码（可选）<input name="extra" placeholder="AAPL, MSFT"></label>`, '添加品种');
    const form = dlg.querySelector('form'), input = form.elements.symbols;
    const preview = form.querySelector('.wl-etf-preview'), status = form.querySelector('[data-preset-detect-status]');
    let resolved, request = 0, pending, attempted = '';
    function clearPreview() {
      request++;
      pending = null;
      attempted = '';
      resolved = null;
      preview.hidden = true;
      preview.replaceChildren();
      status.textContent = '';
    }
    function detect() {
      clearPreview();
      const tickers = tickerTokens(input.value);
      if (tickers.length !== 1) return;
      const symbol = tickers[0], id = request;
      status.textContent = '正在查询主要成分股…';
      pending = resolveConstituents(symbol).then(result => {
        if (!dlg.open || id !== request) return;
        attempted = symbol;
        if (!result.ok || !result.items?.length) {
          status.textContent = '未找到可自动解析的成分股，可直接添加代码';
          return;
        }
        resolved = result;
        status.textContent = '';
        preview.hidden = false;
        preview.innerHTML = `<h4>自动填补主要成分股</h4>
          <p>检测到 ${esc(result.ticker)} 主要成分股（共 ${esc(result.count)} 只，来源：${esc(result.source)}）</p>
          <label>添加方式<select name="etfMode">
            <option value="add_both">添加该 ETF 并自动填补选中成分股</option>
            <option value="append_constituents">仅填补选中成分股</option>
            <option value="add_symbol">仅添加该 ETF 本身</option>
          </select></label>
          <div data-etf-members><div class="wl-preset-inline">
            <button type="button" data-etf-select="all">全选</button><button type="button" data-etf-select="invert">反选</button></div>
          <div class="wl-preset-draft-list">${result.items.map((item, index) =>
            `<label class="wl-preset-checkbox"><input type="checkbox" value="${index}" checked data-etf-member>${presetItemLabel(item)}</label>`).join('')}</div></div>`;
      }).catch(error => {
        if (id === request) status.textContent = '查询成分股失败：' + error.message;
      });
    }
    input.addEventListener('input', clearPreview);
    input.addEventListener('change', detect);
    form.querySelector('[data-preset-detect]').onclick = () => {
      if (tickerTokens(input.value).length === 1) detect();
      else { status.textContent = '请输入一个 ETF 代码以检测成分股'; input.focus(); }
    };
    form.querySelector('[data-preset-pick]').onclick = () => pickPresetSymbol(dlg, '选择 ETF 或个股', item => {
      input.value = item.symbol;
      detect();
    });
    preview.onchange = ev => {
      if (ev.target.name === 'etfMode') preview.querySelector('[data-etf-members]').hidden = ev.target.value === 'add_symbol';
    };
    preview.onclick = ev => {
      const action = ev.target.closest('[data-etf-select]')?.dataset.etfSelect;
      if (action) preview.querySelectorAll('[data-etf-member]').forEach(box => { box.checked = action === 'all' || !box.checked; });
    };
    form.onsubmit = async ev => {
      ev.preventDefault();
      if (pending && !resolved) {
        await pending;
        if (resolved) { form.elements.etfMode.focus(); return; }
      }
      if (!dlg.open) return;
      const symbols = tickerTokens(input.value);
      const extra = tickerTokens(form.elements.extra.value);
      let autoFillEtf = false;
      // The preview is authoritative, including constituents the user unchecked.
      if (resolved) {
        const mode = form.elements.etfMode.value;
        symbols.splice(0, symbols.length);
        if (mode !== 'append_constituents') symbols.push(resolved.symbol);
        if (mode !== 'add_symbol') {
          for (const box of preview.querySelectorAll('[data-etf-member]:checked')) symbols.push(resolved.items[Number(box.value)]);
        }
      } else {
        autoFillEtf = symbols.length === 1 && !attempted && !extra.length;
      }
      symbols.push(...extra);
      if (!symbols.length) { status.textContent = '请选择至少一个要添加的品种'; return; }
      mutatePreset(dlg, async () => {
        const result = await presetWrite(presetPath(group.id) + '/items', 'POST', {
          symbols, autoFillEtf, mode: autoFillEtf ? 'add_both' : 'add_symbol', limit: PRESET_ETF_LIMIT,
        });
        return { group: result.group, refresh: group.id, message: '已添加 ' + result.addedCount + ' 个品种' };
      });
    };
  }

  function confirmDeletePresetGroup(group) {
    const dlg = presetDialog('删除常见分组', `
      <p>确定要删除分组「${esc(group.name)}」（共 ${esc(group.count || 0)} 个品种）吗？</p>
      <p>${group.isCustom ? '自定义分组删除后将无法恢复。' : '内置分组删除后可随时通过“恢复默认”重新找回。'}</p>`, '确认删除', true);
    dlg.querySelector('form').onsubmit = ev => {
      ev.preventDefault();
      mutatePreset(dlg, async () => {
        await presetWrite(presetPath(group.id), 'DELETE');
        return { refresh: group.id, message: '已删除分组「' + group.name + '」' };
      });
    };
  }

  function confirmResetPresetGroups(group = null) {
    const dlg = presetDialog('恢复默认分组', group
      ? `<p>恢复「${esc(group.name)}」的内置名称、分类和成分股？</p>`
      : `<p>恢复内置常见分组。你可以选择是否保留自定义分组。</p>
        <label class="wl-preset-checkbox"><input name="keepCustom" type="checkbox" checked>保留自定义分组</label>`, '确认恢复');
    const form = dlg.querySelector('form');
    form.onsubmit = ev => {
      ev.preventDefault();
      const keepCustom = form.elements.keepCustom?.checked ?? true;
      mutatePreset(dlg, async () => {
        await presetWrite(PRESET_API + '/reset', 'POST', { groupId: group?.id ?? null, keepCustom });
        return { refresh: group?.id ?? null, message: '已恢复默认分组' };
      });
    };
  }

  function presetGroupMenu(btn, group) {
    const edit = () => openPresetGroupDialog('edit', group);
    menu(btn, [
      { label: '重命名分组', run: edit, disabled: !group.canEdit },
      { label: '编辑分组与成分股', run: edit, disabled: !group.canEdit },
      { label: '添加 ETF / 个股', run: () => openAddPresetItemDialog(group), disabled: !group.canEdit },
      ...(group.isModified && !group.isCustom ? [{ label: '恢复内置默认', run: () => confirmResetPresetGroups(group) }] : []),
      { label: '删除分组', run: () => confirmDeletePresetGroup(group), disabled: !group.canDelete },
    ]);
  }

  function handleClick(ev) {
    if (ev.target.closest('.wl-preset-inline-rename')) return;
    const button=ev.target.closest('button'), rowEl=ev.target.closest('.wl-row'), sectionId=ev.target.closest('[data-section]')?.dataset.section;
    if(button?.dataset.mode) {view.mode=button.dataset.mode;saveView();render();if(view.mode==='preset')loadPresetIndex();else refreshQuotes(false);return;}
    if(button?.dataset.category || button?.dataset.group) {
      const type = button.dataset.group ? 'group' : 'category', id = button.dataset[type], at = performance.now();
      const rapid = ev.detail > 0 && lastPresetClick?.type === type && lastPresetClick.id === id
        && lastPresetClick.btn === ev.button && at - lastPresetClick.at <= 450;
      lastPresetClick = ev.detail > 0 ? { type, id, at, btn: ev.button } : null;
      if (rapid) { ev.preventDefault(); beginPresetRename({ type, id }); return; }
      if (type === 'category') {
        if (view.categoryId === id) return;
        view.categoryId=id;selectPresetGroup(presetIndex?.groups.find(group=>group.categoryId===id)?.id||'');
      } else if (view.groupId !== id || !groupCache.has(id) || presetError) selectPresetGroup(id);
      return;
    }
    if(button?.dataset.sort) {const key=button.dataset.sort;sort=sort.key===key?{key,dir:sort.dir===1?-1:sort.dir===-1?0:1}:{key,dir:1};presetRenderLimit=PRESET_RENDER_BATCH;view.sort=sort;saveView();render();if(view.mode==='preset')scheduleQuotes();return;}
    const action=button?.dataset.action, list=active(), section=list?.sections.find(section=>section.id===sectionId);
    if(action==='retry'){load();return;}
    if(!ready)return;
    if(action==='presetRetry')loadPresetIndex();
    else if(action==='presetGroupRetry')selectPresetGroup(view.groupId);
    else if(action==='addPreset')addPresetSymbol(rowEl.dataset.symbol);
    else if(action==='newPresetGroup')openPresetGroupDialog('create');
    else if(action==='resetPresetGroups')confirmResetPresetGroups();
    else if(action==='editPresetGroup' && presetGroup()?.canEdit)openPresetGroupDialog('edit', presetGroup());
    else if(action==='addPresetItem' && presetGroup()?.canEdit)openAddPresetItemDialog(presetGroup());
    else if(action==='deletePresetGroup' && presetGroup()?.canDelete)confirmDeletePresetGroup(presetGroup());
    else if(action==='removePresetItem' && presetGroup()?.canEdit) {
      const id = view.groupId, symbol = rowEl.dataset.symbol;
      mutatePreset(null, async () => {
        const group = await presetWrite(presetPath(id) + '/items/remove', 'POST', { symbol });
        return { group, refresh: id, message: '已从分组移除 ' + code(catalogItem(symbol)) };
      });
    }
    else if(action==='closeDrawer')C.setWatchlistCollapsed?.(true,{persist:false});
    else if(action==='benchmark'&&presetGroup()?.benchmarkSymbol){C.chooseSymbol(presetGroup().benchmarkSymbol);if(C.isMobileViewport?.())C.setWatchlistCollapsed?.(true,{persist:false});}
    else if(action==='loadMorePreset')loadMorePreset(panel.querySelector('.wl-scroll'));
    else if(action==='clearPresetSearch'){view.search='';presetRenderLimit=PRESET_RENDER_BATCH;saveView();render();panel.querySelector('.wl-preset-search input')?.focus();}
    else if(action==='flag') {const item=section.items.find(item=>item.symbol===rowEl.dataset.symbol),next=FLAGS[(FLAGS.indexOf(item.flag||'')+1)%FLAGS.length];if(next)item.flag=next;else delete item.flag;changed(false);}
    else if(action==='remove'){section.items=section.items.filter(item=>item.symbol!==rowEl.dataset.symbol);changed(false);}
    else if(action==='collapse'){section.collapsed=!section.collapsed;changed(false);}
    else if(action==='filter'){filter='';render();}
    else if(action==='refresh')refreshQuotes();

    else if (action === 'toggleDetailSymbol') {
      const symbol = currentSymbol();
      if (!symbol) return;
      if (containsSymbol(list, symbol)) {
        for (const section of list.sections) section.items = section.items.filter(item => canonicalSymbol(item.symbol) !== symbol);
        changed(false);
      } else addPresetSymbol(symbol);
    }
    else if (action === 'copyDetailSymbol' && currentSymbol()) copyDetailSymbol(button, code(catalogItem(currentSymbol())));
    else if (action === 'overviewNews') C.openNewsForSymbol?.(button.dataset.symbol);
    else if (action === 'seasonYear') {
      const shown = button.getAttribute('aria-pressed') === 'true';
      button.setAttribute('aria-pressed', String(!shown));
      const line = [...button.closest('.wl-overview-module').querySelectorAll('[data-year-line]')]
        .find(el => el.dataset.yearLine === button.dataset.year);
      line?.classList.toggle('is-muted', shown);
    }
    else if(action==='alert')C.runTopAction('alert');
    else if(action==='retryProfile'){const sym=currentSymbol();profileCache.delete(sym);loadSymbolProfile(sym);}
    else if(action==='add')addSymbol();
    else if(action==='group')newGroup();
    else if(action==='lists')openLists(button,list);
    else if(action==='menu')menu(button,[{label:'添加分组',run:newGroup},{label:'重命名清单',run(){editName('重命名清单',list.name,name=>{list.name=name;changed(false);});}},{label:'彩旗筛选',run(){flagMenu(button);}},{label:'重置为默认清单',run(){if(confirm('重置全部清单？自定义清单和分组将被移除。')){model=defaults();protectedIds=new Set(model.lists.map(list=>list.id));filter='';sort={key:'',dir:0};changed();}}},{label:'删除此清单',disabled:protectedIds.has(list.id),run(){if(confirm('删除此观察清单？')){model.lists=model.lists.filter(entry=>entry.id!==list.id);model.activeListId=model.lists[0].id;changed();}}}]);
    else if(action==='sectionMenu')menu(button,[{label:'添加品种',run(){addSymbol(section.id);}},{label:'重命名分组',run(){editName('重命名分组',section.name,name=>{section.name=name;changed(false);});}},{label:'删除分组',run(){if(confirm('删除分组及其中的品种？')){list.sections=list.sections.filter(entry=>entry.id!==section.id);changed();}}}]);
    else if(!button&&rowEl){C.chooseSymbol(rowEl.dataset.symbol);if(C.isMobileViewport?.())C.setWatchlistCollapsed?.(true,{persist:false});}
    // Profile: chart mode tab click
    if(button?.dataset.chartMode){profileChartMode=button.dataset.chartMode;profileHoverIdx=null;const sym=currentSymbol();const pd=panel.querySelector('.wl-detail-profile');if(pd&&pd.dataset.symbol===sym){pd.innerHTML=profileHtml(sym);}return;}
    // Profile: ETF holding click
    if(button?.dataset.etfSymbol){const sym=button.dataset.etfSymbol;if(sym){const item=catalogItem(sym);C.registerSymbolsBatch([{symbol:sym,code:item.code||sym,name:item.name||sym,market:item.market}]);C.chooseSymbol(sym);if(C.isMobileViewport?.())C.setWatchlistCollapsed?.(true,{persist:false});}return;}
  }
  function newGroup() {editName('添加分组','新分组',name=>{active().sections.push({id:uid(),name,items:[]});changed(false);});}
  function flagMenu(anchor) {menu(anchor,[{label:'全部彩旗',run(){filter='';render();}},...FLAGS.map((flag,i)=>({label:['无彩旗','红色','橙色','绿色','蓝色','紫色'][i],run(){filter=flag||'none';render();}}))]);}

  async function copyDetailSymbol(button, value) {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
      else {
        const input = document.createElement('textarea');
        input.value = value;
        input.className = 'wl-copy-field';
        document.body.append(input);
        try {
          input.select();
          if (!document.execCommand('copy')) throw new Error('Clipboard unavailable');
        } finally {
          input.remove();
          button.focus({preventScroll:true});
        }
      }
      notice('已复制 ' + value);
    } catch (error) { notice('复制失败'); }
  }

  function clampDetailHeight(height) {
    return Math.max(38, Math.min(Math.max(120, panel.clientHeight - 56), height));
  }

  function applyDetailHeight(height = detailHeight) {
    const detail = panel.querySelector('.wl-detail');
    if (!detail || !panel.clientHeight) return;
    detailHeight = clampDetailHeight(height);
    detail.style.height = detailHeight + 'px';
    detail.classList.toggle('wl-detail-compact', detailHeight <= 52);
    updateDetailScrollClasses(detail);
    // Update resizer toggle icon dynamically
    const toggleBtn = panel.querySelector('.wl-detail-resizer-toggle');
    if (toggleBtn && window.ChartSiteIcons) {
      toggleBtn.innerHTML = window.ChartSiteIcons.svg(detailHeight <= 52 ? 'chevronUp' : 'chevronDown', 13);
    }
  }

  function updateDetailScrollClasses(detail) {
    if (!detail) return;
    detail.classList.toggle('is-scrolled', detail.scrollTop > 4);
    detail.classList.toggle('has-overflow-bottom', detail.scrollTop + detail.clientHeight < detail.scrollHeight - 6);
  }

  function onPanelWheel(event) {
    event.stopPropagation();
    if (event.ctrlKey) return;
    if (event.target.closest('.wl-columns,.wl-scroll') &&
        (Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey)) return;
    const dy = event.deltaY * (event.deltaMode === 1 ? 28 : event.deltaMode === 2 ? panel.clientHeight * 0.85 : 1);
    if (!dy) return;
    const canScroll = el => el && el.scrollHeight - el.clientHeight > 1 &&
      (dy < 0 ? el.scrollTop > 0 : el.scrollTop < el.scrollHeight - el.clientHeight - 1);
    const target = event.target.closest('.wl-etf-list,.wl-detail,.wl-scroll');
    if (canScroll(target)) return;
    const fallback = event.target.closest('.wl-detail,.wl-detail-resizer')
      ? panel.querySelector('.wl-detail')
      : event.target.closest('.wl-list-area') ? panel.querySelector('.wl-scroll') : null;
    event.preventDefault();
    if (canScroll(fallback)) fallback.scrollTop += dy;
  }

  function bindColumnControls() {
    try {
      const saved = JSON.parse(localStorage.getItem(WL_COL_WIDTHS_KEY));
      if (saved && COLUMNS.every(([key]) => Number.isFinite(saved[key]) && saved[key] > 0)) {
        applyColumnWidths(saved);
      }
    } catch (_) {}
    scrollSizeObserver = new ResizeObserver(([entry]) => {
      if (entry.target.isConnected) syncColumnScrollSize(entry.target);
    });

    let activeDrag, suppressClick = false;
    panel.addEventListener('click', ev => {
      if (!suppressClick || ev.detail === 0 || !ev.target.closest('.wl-columns')) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      suppressClick = false;
    }, true);
    panel.addEventListener('dblclick', ev => {
      if (!ev.target.closest('.wl-col-resizer')) return;
      applyColumnWidths(null);
      try { localStorage.removeItem(WL_COL_WIDTHS_KEY); } catch (_) {}
    });
    panel.addEventListener('pointerdown', ev => {
      if (activeDrag || ev.button !== 0 || !ev.isPrimary) return;
      suppressClick = false;
      const header = ev.target.closest('.wl-columns');
      if (!header) return;
      const handle = ev.target.closest('.wl-col-resizer');
      const key = handle?.dataset.colResize;
      const scroll = panel.querySelector('.wl-scroll');
      const startX = ev.clientX, startScrollLeft = header.scrollLeft;
      const widths = handle ? Object.fromEntries([...header.querySelectorAll('[data-col]')]
        .map(el => [el.dataset.col, Math.round(el.getBoundingClientRect().width)])) : null;
      const min = COLUMNS.find(([col]) => col === key)?.[3];
      const events = new AbortController(), { signal } = events;
      const target = handle || header, className = handle ? 'is-dragging' : 'is-sliding';
      let moved = false;
      activeDrag = events;
      const finish = () => {
        events.abort();
        activeDrag = null;
        target.classList.remove(className);
        if (target.hasPointerCapture(ev.pointerId)) target.releasePointerCapture(ev.pointerId);
        if (moved && handle) {
          try { localStorage.setItem(WL_COL_WIDTHS_KEY, JSON.stringify(columnWidths)); } catch (_) {}
        }
      };
      window.addEventListener('pointermove', move => {
        if (move.pointerId !== ev.pointerId) return;
        if (!header.isConnected) { finish(); return; }
        const dx = move.clientX - startX;
        if (!moved) {
          if (Math.abs(dx) <= (handle ? 0 : 5)) return;
          moved = true;
          suppressClick = true;
          target.classList.add(className);
          target.setPointerCapture(ev.pointerId);
        }
        move.preventDefault();
        if (handle) {
          applyColumnWidths({ ...widths, [key]: Math.max(min, widths[key] + dx) });
        } else {
          header.scrollLeft = startScrollLeft - dx;
          scroll.scrollLeft = header.scrollLeft;
        }
      }, { signal, passive: false });
      const stop = event => { if (event.pointerId === ev.pointerId) finish(); };
      window.addEventListener('pointerup', stop, { signal });
      window.addEventListener('pointercancel', stop, { signal });
      window.addEventListener('blur', finish, { signal });
    });
  }

  function bind() {
    C=window.ChartSite;panel=document.getElementById('watchlistPanel');if(!C||!panel)return;
    syncCatalog();
    C.getWatchlistSymbols=symbols;
    panel.classList.add('wl-panel');panel.innerHTML='<div class="wl-load-error">正在加载观察清单</div>';
    bindColumnControls();
    panel.addEventListener('click',handleClick);
    panel.addEventListener('dblclick', event => {
      if (event.target.closest('.wl-preset-inline-rename')) return;
      const target = presetRenameTarget(event.target);
      if (target) { event.preventDefault(); beginPresetRename(target); }
    });
    panel.addEventListener('keydown', event => {
      if (event.key !== 'F2' || event.target.closest('.wl-preset-inline-rename')) return;
      const target = presetRenameTarget(event.target);
      if (target) { event.preventDefault(); event.stopPropagation(); beginPresetRename(target); }
    });
    panel.addEventListener('wheel', onPanelWheel, { passive: false });
    panel.addEventListener('scroll', ev => {
      const scroll = ev.target;
      if (scroll.matches('.wl-columns')) {
        panel.querySelector('.wl-scroll').scrollLeft = scroll.scrollLeft;
        return;
      }
      if (!scroll.matches('.wl-scroll')) return;
      panel.querySelector('.wl-columns').scrollLeft = scroll.scrollLeft;
      if (popup && scroll.matches('.wl-preset-scroll') && scroll.contains(popupAnchor)) {
        const anchor = popupAnchor.getBoundingClientRect(), bounds = scroll.getBoundingClientRect();
        if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom) closePopup();
        else positionMenu(popup, popupAnchor);
      }
      if (scroll.matches('.wl-preset-scroll') && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 240) {
        loadMorePreset(scroll);
      }
      if (performance.now() >= quoteSortScrollUntil) scheduleQuotes();
    }, true);
    panel.addEventListener('input',ev=>{

      if (ev.target.id === 'wlProfileFilter') {
        profileFilter = ev.target.value;
        const profile = profileCache.get(currentSymbol());
        const list = ev.target.closest('.wl-detail-profile')?.querySelector('.wl-etf-list');
        if (list && profile?.kind === 'etf') {
          const scroll = list.scrollTop;
          list.innerHTML = etfRows(profile);
          list.scrollTop = scroll;
        }
        return;
      }
      if(!ev.target.matches('.wl-preset-search input'))return;
      view.search=ev.target.value;presetRenderLimit=PRESET_RENDER_BATCH;saveView();
      const scroll = panel.querySelector('.wl-preset-scroll');
      scroll.querySelector('.wl-preset-rows').innerHTML = presetRows();
      revealPresetElement(scroll, ev.target);
      scheduleQuotes();
    });
    panel.addEventListener('contextmenu', ev => {
      const btn = ev.target.closest('.wl-preset-groups [data-group]');
      const group = btn && presetIndex?.groups.find(entry => entry.id === btn.dataset.group);
      if (group) { ev.preventDefault(); presetGroupMenu(btn, group); return; }
      const flag = ev.target.closest('.wl-flag');
      if (flag) { ev.preventDefault(); flagMenu(flag); }
    });
    panel.addEventListener('keydown',ev=>{const row=ev.target.closest('.wl-row');if(row&&!ev.target.closest('button')&&(ev.key==='Enter'||ev.key===' ')){ev.preventDefault();C.chooseSymbol(row.dataset.symbol);if(C.isMobileViewport?.())C.setWatchlistCollapsed?.(true,{persist:false});}});
    panel.addEventListener('dragstart',ev=>{const row=ev.target.closest('.wl-row');if(view.mode==='preset'||!row||ev.target.closest('button')){ev.preventDefault();return;}drag={symbol:row.dataset.symbol,section:row.dataset.section};ev.dataTransfer.effectAllowed='move';ev.dataTransfer.setData('text/plain',drag.symbol);row.classList.add('wl-dragging');});
    panel.addEventListener('dragover',ev=>{if(!drag)return;const section=ev.target.closest('.wl-section');if(section){ev.preventDefault();ev.dataTransfer.dropEffect='move';panel.querySelectorAll('.wl-drop-target').forEach(el=>el.classList.remove('wl-drop-target'));section.classList.add('wl-drop-target');}});
    panel.addEventListener('dragend',()=>{drag=null;panel.querySelectorAll('.wl-drop-target,.wl-dragging').forEach(el=>el.classList.remove('wl-drop-target','wl-dragging'));});
    panel.addEventListener('drop',ev=>{const target=ev.target.closest('.wl-section');if(!drag||!target)return;ev.preventDefault();const list=active(),from=list.sections.find(section=>section.id===drag.section),to=list.sections.find(section=>section.id===target.dataset.section),item=from?.items.find(entry=>entry.symbol===drag.symbol),row=ev.target.closest('.wl-row');if(!item||!to)return;if(row?.dataset.symbol===item.symbol)return;from.items=from.items.filter(entry=>entry!==item);const index=row?to.items.findIndex(entry=>entry.symbol===row.dataset.symbol):-1;to.items.splice(index<0?to.items.length:index,0,item);to.collapsed=false;drag=null;sort={key:'',dir:0};changed(false);});
    document.addEventListener('pointerdown',ev=>{if(popup&&!popup.contains(ev.target)&&!popupAnchor?.contains(ev.target))closePopup();});
    document.addEventListener('keydown',ev=>{
      if(ev.key==='Escape'){closePopup(true);return;}
      if(!ready||popup||ev.defaultPrevented||ev.ctrlKey||ev.metaKey||ev.altKey||!['ArrowUp','ArrowDown'].includes(ev.key)||document.querySelector('dialog[open]')||Array.from(document.querySelectorAll('.symbol-search-modal,[role="dialog"],#intervalPopover,.workspace-popover')).some(el=>el.getClientRects().length)||ev.target.closest('input,textarea,select,[contenteditable="true"]'))return;
      const items=displayItems();
      if(!items.length)return;ev.preventDefault();const index=items.findIndex(item=>canonicalSymbol(item.symbol)===currentSymbol()),next=index<0?0:Math.max(0,Math.min(items.length-1,index+(ev.key==='ArrowDown'?1:-1)));
      if (view.mode === 'preset' && next >= presetRenderLimit) {
        presetRenderLimit = Math.ceil((next + 1) / PRESET_RENDER_BATCH) * PRESET_RENDER_BATCH;
        const rows = panel.querySelector('.wl-preset-rows');
        const focused = rows.contains(document.activeElement);
        rows.innerHTML = presetRows();
        if (focused) rows.children[next]?.focus({ preventScroll: true });
      }
      C.chooseSymbol(items[next].symbol);
    });
    C.onEvent('catalogLoaded',event=>{syncCatalog(event?.symbols);if(!ready)load();else render();});
    C.onEvent('symbolChanged',()=>{if(ready){
      const item=C.getCurrentSymbol?.();if(item)catalog.set(item.symbol,item);
      const focused=!!document.activeElement?.closest('.wl-row');
      for(const row of panel.querySelectorAll('.wl-row')){const selected=canonicalSymbol(row.dataset.symbol)===currentSymbol();row.classList.toggle('wl-selected',selected);row.setAttribute('aria-current',String(selected));}
      const selected=panel.querySelector('.wl-selected');
      if (selected && view.mode === 'preset') revealPresetElement(panel.querySelector('.wl-scroll'), selected);
      else selected?.scrollIntoView({block:'nearest'});
      if(focused)selected?.focus({preventScroll:true});renderDetail();refreshQuotes(false);
    }});
    C.onEvent('barsLoaded',renderDetail);
    C.onEvent('realtimeQuotes', items => {
      if (!ready || !Array.isArray(items)) return;
      const updated = new Set();
      for (const q of items) {
        if (!q || !q.symbol) continue;
        const price = q.price ?? q.last ?? null;
        if (price == null) continue;
        quotes[q.symbol] = { ...(quotes[q.symbol] || {}), ...q, price, stale: false };
        updated.add(q.symbol);
      }
      if (updated.size) updateQuoteRows(updated);
    });
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshQuotes();});
    window.addEventListener('online',()=>{persist();refreshQuotes();});
    setInterval(refreshQuotes,15000);

    // Profile SVG hover
    panel.addEventListener('mouseover',ev=>{
      const col=ev.target.closest('[data-earn-idx]');
      if(col&&col.closest('.wl-earn-chart-wrap')){const idx=Number(col.dataset.earnIdx);if(idx!==profileHoverIdx){profileHoverIdx=idx;updateProfileHoverBar();}return;}
      if(profileHoverIdx!==null&&!ev.target.closest('.wl-earn-chart-wrap')){profileHoverIdx=null;updateProfileHoverBar();}
    });


    window.addEventListener('resize', () => applyDetailHeight());
    panel.addEventListener('dblclick', ev => {
      if (!ev.target.closest('.wl-detail-resizer') || ev.target.closest('.wl-detail-resizer-toggle')) return;
      const expanded = clampDetailHeight(Math.floor(panel.clientHeight * 0.68));
      applyDetailHeight(detailHeight === expanded ? DETAIL_DEFAULT : expanded);
      saveDetailHeight(detailHeight);
    });
    panel.addEventListener('pointerdown', ev => {
      const resizer = ev.target.closest('.wl-detail-resizer');
      if (!resizer || ev.button !== 0 || !ev.isPrimary || ev.target.closest('.wl-detail-resizer-toggle')) return;
      ev.preventDefault();
      try { resizer.setPointerCapture(ev.pointerId); } catch (_) {}
      resizer.classList.add('is-dragging');
      const startY = ev.clientY, startH = detailHeight;
      const move = event => {
        if (event.pointerId === ev.pointerId) applyDetailHeight(startH + startY - event.clientY);
      };
      const finish = event => {
        if (event.pointerId !== ev.pointerId) return;
        resizer.classList.remove('is-dragging');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        resizer.removeEventListener('lostpointercapture', finish);
        saveDetailHeight(detailHeight);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
      resizer.addEventListener('lostpointercapture', finish);
    });
    panel.addEventListener('click', ev => {
      if (!ev.target.closest('.wl-detail-resizer-toggle')) return;
      if (detailHeight > 52) {
        previousDetailHeight = detailHeight;
        applyDetailHeight(38);
      } else applyDetailHeight(previousDetailHeight);
      saveDetailHeight(detailHeight);
    });

    // Panel width left-edge resizer
    const initWlResizer = () => {
      let width = (() => { try { return Number(localStorage.getItem(WL_WIDTH_KEY)) || null; } catch (_) { return null; } })();
      const clampWidth = value => Math.max(200, Math.min(value, Math.max(480, Math.min(720, Math.floor(window.innerWidth * 0.65)))));
      const applyWidth = () => {
        if (width === null) return;
        const style = document.documentElement.style;
        const value = clampWidth(width) + 'px';
        if (style.getPropertyValue('--wl-width') === value) return;
        style.setProperty('--wl-width', value);
        C.getChart?.()?.resize?.();
      };
      applyWidth();
      window.addEventListener('resize', applyWidth);
      const resizerEl = document.createElement('div');
      resizerEl.id = 'watchlistResizer';
      resizerEl.className = 'wl-panel-resizer';
      resizerEl.title = '左右拖动调整面板宽度；双击重置';
      wlResizerEl = resizerEl;
      panel.prepend(resizerEl);
      resizerEl.addEventListener('dblclick', () => {
        width = 332;
        applyWidth();
        try { localStorage.removeItem(WL_WIDTH_KEY); } catch (_) {}
      });
      resizerEl.addEventListener('pointerdown', ev => {
        if (ev.button !== 0 || !ev.isPrimary) return;
        ev.preventDefault();
        resizerEl.setPointerCapture(ev.pointerId);
        resizerEl.classList.add('is-dragging');
        const startX = ev.clientX, startW = panel.getBoundingClientRect().width;
        const events = new AbortController(), { signal } = events;
        let moved = false;
        const onMove = move => {
          if (move.pointerId !== ev.pointerId || (!moved && move.clientX === startX)) return;
          moved = true;
          width = clampWidth(startW + startX - move.clientX);
          applyWidth();
        };
        const finish = event => {
          if (event.pointerId !== undefined && event.pointerId !== ev.pointerId) return;
          events.abort();
          resizerEl.classList.remove('is-dragging');
          if (resizerEl.hasPointerCapture(ev.pointerId)) resizerEl.releasePointerCapture(ev.pointerId);
          if (moved) {
            try { localStorage.setItem(WL_WIDTH_KEY, String(width)); } catch (_) {}
          }
        };
        window.addEventListener('pointermove', onMove, { signal });
        window.addEventListener('pointerup', finish, { signal });
        window.addEventListener('pointercancel', finish, { signal });
        window.addEventListener('blur', finish, { signal });
      });
    };
    initWlResizer();
    if(state().symbols?.length)load();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
})();
