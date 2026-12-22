/* Price-axis controls + 4-Tab Chart Settings (C3a). KLineCharts 9.8.12 instance-scoped. */
(() => {
  'use strict';
  const CS  = window.ChartSite;
  const applyAppChartSettings = CS.applyChartSettings;
  const KEY = 'chartsite.chartSettings.v1';
  const OLD_KEY = 'chartsite.priceAxisSettings.v1';
  const DEFAULTS = {
    // Tab 1: 商品/K线
    upColor: '#66bb6a', downColor: '#f7525f',
    upBorderColor: '#000000', downBorderColor: '#000000',
    upWickColor: '#000000', downWickColor: '#000000',
    lastLineColor: '#ba263c', lastLineShow: true, showCountdown: true,
    // Tab 2: 状态行
    showTitle: true, showOHLC: true, showVolume: true, showIndicatorValue: true, legendCollapsed: false,
    // Tab 3: 坐标与线条
    auto: true, lock: false, priceOnly: false, reverse: false, mode: 'normal', position: 'right', axisWidth: 'auto',
    lastLabel: true, highLow: false, indicatorLabel: false, crosshairLabel: true,
    lastLine: true, grid: false, crosshairLine: true, plus: true,
    top: 10, bottom: 8, rightBars: 10, textSize: 13,
    // Tab 4: 画布与水印
    bgCanvas: '#FFFDEA', watermark: true, watermarkText: '@Trader-D.Aren',
    watermarkSize: 28, watermarkAlpha: 8, watermarkColor: '#364152', bottomStamp: true,
  };
  let settings = { ...DEFAULTS };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (!Object.keys(saved).length) {
      // Migrate from old key
      const old = JSON.parse(localStorage.getItem(OLD_KEY) || '{}');
      Object.keys(DEFAULTS).forEach((k) => { if (k in old) saved[k] = old[k]; });
      if (old.watermark !== undefined) saved.watermark = old.watermark;
      if (old.bottomStamp !== undefined) saved.bottomStamp = old.bottomStamp;
    }
    settings = { ...DEFAULTS, ...saved };
  } catch (_) { /* storage unavailable */ }
  const clampWidth = width => Math.max(40, Math.min(200, Math.round(width)));
  settings.axisWidth = Number.isFinite(settings.axisWidth) ? clampWidth(settings.axisWidth) : 'auto';
  const modes = ['normal', 'percentage', 'indexed100', 'log'];
  if (!modes.includes(settings.mode)) settings.mode = 'normal';
  if (!['left', 'right'].includes(settings.position)) settings.position = 'right';
  for (const [k, mn, mx] of [['top',0,90],['bottom',0,90],['rightBars',0,100],['textSize',12,16],['watermarkSize',16,64],['watermarkAlpha',5,80]]) {
    settings[k] = Math.min(mx, Math.max(mn, Number.isFinite(Number(settings[k])) ? Number(settings[k]) : DEFAULTS[k]));
  }
  let hideTimer;
  let chart, menu, submenu, menuTrigger, plus, capturedPrice, lockedSpan, lockedSpace;
  const installed = new WeakMap();
  const pane  = () => chart?.getDrawPaneById('candle_pane');
  const axis  = () => pane()?.getAxisComponent();
  const save  = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (_) {} };
  const refresh = () => { chart?.adjustPaneViewport(false,true,true,true,true); CS.updateChartLayout?.(); };
  const visible = () => chart?.getChartStore().getVisibleDataList().map(v=>v.data).filter(Boolean) || [];
  const baseClose = () => chart?.getChartStore().getVisibleFirstData()?.close || 1;
  const priceText = price => Number(price).toFixed(CS.getPriceDecimals?.() ?? 2);
  function positiveData() { return !visible().some(d => !(d.low > 0) || !(d.close > 0)); }
  function setMode(mode) {
    if (mode === 'log' && !positiveData()) { CS.setStatus('当前品种包含非正数值，无法启用对数坐标',true); return false; }
    settings.mode = mode; settings.auto = true; settings.lock = false; save(); apply(); return true;
  }
  function applyCrosshair(target = chart) {
    if (!target) return;
    const show = CS.getCrosshairMode?.() !== 'arrow';
    target.setStyles({ crosshair: {
      horizontal: { show, line: { show: settings.crosshairLine }, text: { show: settings.crosshairLabel } },
      vertical:   { show, line: { show: settings.crosshairLine } },
    } });
  }
  function priceRange(a) {
    const area   = chart.getStyles().candle;
    const values = visible().flatMap(d => area.type==='area' ? [d[area.area.value]] : [d.low, d.high]).filter(Number.isFinite);
    if (!values.length) return null;
    let lo = Math.min(...values), hi = Math.max(...values);
    const type = a.getType();
    if (type === 'log') { const p = values.filter(v=>v>0); if (!p.length) return null; lo = Math.log10(Math.min(...p)); hi = Math.log10(Math.max(...p)); }
    else if (type === 'percentage') { const b = baseClose(); lo = (lo/b-1)*100; hi = (hi/b-1)*100; }
    const unit = type==='percentage' ? .01 : type==='log' ? .00001 : 10**(-(CS.getPriceDecimals?.()??2));
    if (hi-lo < unit) { lo -= unit*4; hi += unit*4; }
    const span = hi-lo, gap = pane().getOptions().gap;
    lo -= span*gap.bottom; hi += span*gap.top;
    const realFrom = type==='log' ? 10**lo : lo, realTo = type==='log' ? 10**hi : hi;
    return { from:lo, to:hi, range:hi-lo, realFrom, realTo, realRange:realTo-realFrom };
  }
  function patchAxis() {
    const a = axis(), record = installed.get(chart);
    if (!a || record.axis === a) return;
    record.axis = a;
    const nativeRange = a.calcRange;
    record.nativeRange = nativeRange;
    record.rangeWrapper = function() {
      if (settings.priceOnly) return priceRange(this) || nativeRange.call(this);
      const r = nativeRange.call(this);
      return Object.values(r).every(Number.isFinite) ? r : priceRange(this) || r;
    };
    a.calcRange = settings.priceOnly || settings.mode==='log' ? record.rangeWrapper : nativeRange;
    const widget = pane().getYAxisWidget();
    const cross  = widget._crosshairHorizontalLabelView;
    if (cross && !record.crossPatched) {
      const original = cross.getText;
      cross.getText = function(point, store, scale) {
        return settings.mode==='indexed100' ? (100*scale.convertFromPixel(point.y)/baseClose()).toFixed(2) : original.call(this,point,store,scale);
      };
      const last = widget._candleLastPriceLabelView;
      const originalFigure = last.createFigure;
      last.createFigure = function(spec) {
        if (settings.mode==='indexed100' && spec.name==='text') {
          const data = chart.getDataList();
          spec = { ...spec, attrs: { ...spec.attrs, text: (100*data.at(-1).close/baseClose()).toFixed(2) } };
        }
        return originalFigure.call(this,spec);
      };
      record.crossPatched = true;
      const crosshair = pane().getYAxisWidget()._crosshairHorizontalLabelView;
      const origText  = crosshair.getText;
      crosshair.getText = function(point, store, component) {
        return settings.mode==='indexed100' ? (component.convertFromPixel(point.y)/baseClose()*100).toFixed(2) : origText.call(this,point,store,component);
      };
    }
  }
  function applyCanvas() {
    const bg = settings.bgCanvas || '#FFFDEA';
    document.documentElement.style.setProperty('--bg-canvas', bg);
    const stageEl = document.getElementById('chartStage');
    if (stageEl) stageEl.style.background = bg;
  }
  function applyKLine() {
    if (!chart) return;
    chart.setStyles({ candle: {
      bar: {
        upColor: settings.upColor, downColor: settings.downColor,
        upBorderColor: settings.upBorderColor, downBorderColor: settings.downBorderColor,
        upWickColor: settings.upWickColor, downWickColor: settings.downWickColor,
      },
      priceMark: { last: { line: { show: Boolean(settings.lastLineShow) } } },
    } });
  }
  function applyWatermark() {
    const wmEl = document.getElementById('chartWatermark');
    if (!wmEl) return;
    wmEl.hidden = !settings.watermark;
    wmEl.style.color = settings.watermarkColor || '#364152';
    wmEl.style.opacity = String((settings.watermarkAlpha ?? 8) / 100);
    wmEl.style.fontSize = (settings.watermarkSize || 28) + 'px';
    const wmTxt = wmEl.querySelector('#watermarkTitle, .watermark-title, .wm-text, [data-wm-text], span');
    if (wmTxt) wmTxt.textContent = settings.watermarkText || '@Trader-D.Aren';
  }
  function apply() {
    applyAppChartSettings?.(settings);
    applyWatermark();
    CS.updateBottomStamp?.();
    if (!chart) return;
    const prevRange = { ...axis().getRange() }, record = installed.get(chart);
    const preserveRange = record.applied && record.mode === settings.mode;
    if (settings.mode==='log' && !positiveData()) { settings.mode='normal'; save(); CS.setStatus('当前品种包含非正数值，无法启用对数坐标',true); }
    const targetName = settings.mode==='indexed100' ? 'tv_indexed100' : 'tv_price';
    chart.setPaneOptions({ id:'candle_pane', gap:{ top:settings.top/100, bottom:settings.bottom/100 }, axisOptions:{ name:targetName, scrollZoomEnabled:!settings.lock } });
    patchAxis();
    const a = axis(), rec = installed.get(chart);
    a.calcRange = settings.priceOnly || settings.mode==='log' ? rec.rangeWrapper : rec.nativeRange;
    chart.setStyles({
      yAxis: { size:settings.axisWidth, type: settings.mode==='indexed100'?'normal':settings.mode, reverse:settings.reverse, position:settings.position, tickText:{ size:settings.textSize } },
      candle: { priceMark: { show:true, last:{ show:true, text:{ show:settings.lastLabel }, line:{ show:settings.lastLine } }, high:{ show:settings.highLow }, low:{ show:settings.highLow } } },
      indicator: { lastValueMark:{ show:settings.indicatorLabel } },
      grid: { show:settings.grid, horizontal:{ show:settings.grid, color:'#e6e8ef' }, vertical:{ show:settings.grid, color:'#e6e8ef' } },
    });
    applyCrosshair(); applyCanvas(); applyKLine();
    if (!record.applied) {
      a.setAutoCalcTickFlag(true);
      chart.adjustPaneViewport(false, true, true, true, true);
    }
    if (preserveRange && (!settings.auto || settings.lock) && prevRange.range > 0) a.setRange(prevRange);
    if (settings.lock || (!settings.auto && preserveRange)) { lockedSpan = a.getRange().range; lockedSpace = chart.getBarSpace(); }
    a.setAutoCalcTickFlag(settings.auto && !settings.lock);
    if (!record.applied || record.rightBars!==settings.rightBars) chart.setOffsetRightDistance(settings.rightBars * chart.getBarSpace());
    document.getElementById('chartStage')?.classList.toggle('y-axis-left', settings.position==='left');
    if (plus && !settings.plus) plus.hidden = true;
    const watermark = document.getElementById('chartWatermark');
    if (watermark) watermark.hidden = !settings.watermark;
    const stamp = document.getElementById('chartBottomStamp');
    if (stamp) stamp.hidden = !settings.bottomStamp;
    refresh();
    record.applied = true; record.mode = settings.mode; record.rightBars = settings.rightBars;
  }
  function reset() { settings.lock=false; settings.auto=true; settings.top=10; settings.bottom=8; axis()?.setAutoCalcTickFlag(true); save(); apply(); chart?.scrollToRealTime(); }
  function toggle(key) {
    if (key==='auto') settings.auto = !axis().getAutoCalcTickFlag(); else settings[key] = !settings[key];
    if (key==='lock') settings.auto = !settings.lock;
    if (key==='auto') settings.lock = false;
    save(); apply();
  }
  function fit(el,x,y) {
    el.style.position='fixed'; el.style.maxHeight='calc(100vh - 16px)'; el.style.overflowY='auto';
    el.style.left=Math.max(8,Math.min(x,innerWidth-el.offsetWidth-8))+'px';
    el.style.top =Math.max(8,Math.min(y,innerHeight-el.offsetHeight-8))+'px';
  }
  function dismiss(restore=false) {
    menu?.querySelectorAll('[aria-expanded]').forEach(el=>el.setAttribute('aria-expanded','false'));
    menu?.remove(); submenu?.remove(); menu=submenu=null;
    if (restore && menuTrigger?.isConnected) menuTrigger.focus({ preventScroll:true });
  }
  function makeMenu(label) {
    const el = document.createElement('div'); el.className='tv-axis-menu';
    el.setAttribute('role','menu'); el.setAttribute('aria-label',label);
    el.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation();});
    el.addEventListener('keydown',e=>{
      const items=[...el.querySelectorAll('button:enabled')], at=items.indexOf(document.activeElement);
      if (['ArrowDown','ArrowUp','Home','End'].includes(e.key)) { e.preventDefault(); const nxt=e.key==='Home'?0:e.key==='End'?items.length-1:(at+(e.key==='ArrowDown'?1:-1)+items.length)%items.length; items[nxt]?.focus(); }
      else if (e.key==='Escape') { e.preventDefault(); dismiss(true); }
      else if (e.key==='Tab') dismiss();
      else if (e.key==='ArrowLeft' && el===submenu) { e.preventDefault(); const tr=submenu._trigger; tr?.setAttribute('aria-expanded','false'); submenu.remove(); submenu=null; tr?.focus(); }
      else if (e.key==='ArrowRight' && document.activeElement?._openSub) { e.preventDefault(); document.activeElement._openSub(); }
    });
    document.body.append(el); return el;
  }
  function row(el,label,action,checked,shortcut,radio=false) {
    const b=document.createElement('button'); b.type='button'; b.className='tv-axis-menu-item';
    b.setAttribute('role',checked===undefined?'menuitem':radio?'menuitemradio':'menuitemcheckbox');
    if (checked!==undefined) b.setAttribute('aria-checked',String(checked));
    const checkHtml=checked?(window.ChartSiteIcons?window.ChartSiteIcons.svg('check',12):'✓'):'';
    for (const [cls,text] of [['check',''],['label',label],['shortcut',shortcut||'']]) {
      const s=document.createElement('span'); s.className='tv-axis-menu-'+cls;
      if (cls==='check') s.innerHTML=checkHtml; else s.textContent=text; b.append(s);
    }
    b.addEventListener('click',()=>{dismiss(true);action(b);}); el.append(b); return b;
  }
  function separator(el) { const d=document.createElement('div'); d.className='tv-axis-menu-separator'; d.setAttribute('role','separator'); el.append(d); }
  function subRow(el,label,fill) {
    const arrowHtml=window.ChartSiteIcons?window.ChartSiteIcons.svg('chevronRight',12):'›';
    const b=row(el,label,()=>{},undefined,'');
    b.setAttribute('aria-haspopup','menu'); b.setAttribute('aria-expanded','false');
    const shortcutSpan=b.querySelector('.tv-axis-menu-shortcut'); if (shortcutSpan) shortcutSpan.innerHTML=arrowHtml;
    const replacement=b.cloneNode(true); b.replaceWith(replacement);
    const open=(focus=true)=>{
      submenu?._trigger?.setAttribute('aria-expanded','false'); submenu?.remove();
      submenu=makeMenu(label); submenu.classList.add('tv-axis-submenu'); submenu._trigger=replacement;
      fill(submenu); const rect=replacement.getBoundingClientRect();
      fit(submenu,rect.right+submenu.offsetWidth>innerWidth-8?rect.left-submenu.offsetWidth:rect.right,rect.top);
      replacement.setAttribute('aria-expanded','true'); if (focus) submenu.querySelector('button')?.focus();
    };
    replacement._openSub=open; replacement.addEventListener('click',()=>open()); replacement.addEventListener('pointerenter',()=>open(false));
  }
  function openPriceMenu(x,y,price,trigger) {
    clearPlusHide();
    dismiss(); menuTrigger=trigger||plus; capturedPrice=price;
    menu=makeMenu('价格操作'); const text=priceText(price), timestamp=chart.getDataList().at(-1)?.timestamp;
    row(menu,`在价格 ${text} 绘制水平线`,()=>CS.addOverlayProgrammatic({name:'horizontalStraightLine',points:[{timestamp,value:price}]}));
    row(menu,`在价格 ${text} 创建警报`,()=>CS.openAlertWithPrice?.(price,trigger));
    fit(menu,x,y); menu.querySelector('button')?.focus();
  }
  function openMenu(x,y,trigger) {
    clearPlusHide();
    dismiss(); menuTrigger=trigger||chart.getDom('candle_pane','yAxis');
    menu=makeMenu('价格坐标设置');
    row(menu,'重置价格坐标',reset,undefined,'Alt+0');
    row(menu,'重置价格轴宽度',resetWidth).disabled = settings.axisWidth === 'auto';
    separator(menu);
    row(menu,'自动(调整数据适于屏幕)',()=>toggle('auto'),axis().getAutoCalcTickFlag());
    row(menu,'锁定价格对K线比例',()=>toggle('lock'),settings.lock);
    row(menu,'仅缩放价格图表',()=>toggle('priceOnly'),settings.priceOnly);
    row(menu,'翻转价格坐标',()=>toggle('reverse'),settings.reverse,'Alt+I'); separator(menu);
    for (const [name,label,shortcut] of [['normal','常规',''],['percentage','百分比','Alt+P'],['indexed100','基准100',''],['log','对数','Alt+L']]) row(menu,label,()=>setMode(name),settings.mode===name,shortcut,true);
    separator(menu); row(menu,settings.position==='right'?'将坐标移至左侧':'将坐标移至右侧',()=>{settings.position=settings.position==='right'?'left':'right';save();apply();}); separator(menu);
    subRow(menu,'标签',el=>{for (const [key,label] of [['lastLabel','商品最新价标签'],['highLow','商品最高价和最低价标签'],['indicatorLabel','指标最新值标签'],['crosshairLabel','十字线坐标标签']]) row(el,label,()=>toggle(key),settings[key]);});
    subRow(menu,'线条',el=>{for (const [key,label] of [['lastLine','最新价格线'],['grid','图表网格线'],['crosshairLine','十字准线']]) row(el,label,()=>toggle(key),settings[key]);});
    row(menu,'加号按钮',()=>toggle('plus'),settings.plus);
    row(menu,'底部时间印记',()=>toggle('bottomStamp'),settings.bottomStamp);
    separator(menu); row(menu,'更多设置…',()=>openChartSettings());
    fit(menu,x,y); menu.querySelector('button')?.focus();
  }

  /* ---- 4-Tab 图表设置弹窗 ---- */
  function openChartSettings(triggerEl, initialTab) {
    dismiss();
    const backdrop = document.createElement('div'); backdrop.className='tv-modal-backdrop';
    const modal    = document.createElement('div'); modal.className='tv-modal tv-chart-settings';
    modal.setAttribute('role','dialog'); modal.setAttribute('aria-modal','true'); modal.setAttribute('aria-labelledby','csTitle');

    const tabs = [
      { id:'candle',    label:'商品 / K线' },
      { id:'statusbar', label:'状态行'      },
      { id:'axis',      label:'坐标与线条'  },
      { id:'canvas',    label:'画布与水印'  },
    ];
    const activeTab = (typeof initialTab === 'string' && tabs.some(t => t.id === initialTab)) ? initialTab : tabs[0].id;

    modal.innerHTML = `
      <div class="tv-cs-header">
        <h2 id="csTitle" class="tv-cs-title">图表设置</h2>
        <div class="tv-cs-tabs" role="tablist" aria-label="图表设置分类">
          ${tabs.map(t=>`<button type="button" role="tab" class="tv-cs-tab" data-tab="${t.id}" aria-selected="${t.id===activeTab}" aria-controls="csPanel_${t.id}">${t.label}</button>`).join('')}
        </div>
        <button type="button" class="tv-cs-close" aria-label="关闭">×</button>
      </div>
      <div class="tv-cs-body">
        ${tabs.map(t=>`<div id="csPanel_${t.id}" role="tabpanel" class="tv-cs-panel" data-tab="${t.id}" ${t.id!==activeTab?'hidden':''}></div>`).join('')}
      </div>
      <div class="tv-modal-actions">
        <button type="button" data-action="defaults">恢复默认</button>
        <button type="button" data-action="cancel">取消</button>
        <button type="button" data-action="apply" class="primary">确认</button>
      </div>`;

    // Local working copy of settings
    let draft = JSON.parse(JSON.stringify(settings));

    function getPanel(id) { return modal.querySelector(`#csPanel_${id}`); }

    function colorRow(panel, label, key) {
      const row2 = document.createElement('label'); row2.className='tv-cs-row';
      row2.innerHTML=`<span class="tv-cs-label">${label}</span>`;
      const inp = document.createElement('input'); inp.type='color'; inp.className='tv-cs-color'; inp.value=draft[key]||'#000000';
      inp.addEventListener('input',()=>{ draft[key]=inp.value; });
      row2.append(inp); panel.append(row2);
    }
    function checkRow(panel, label, key) {
      const row2 = document.createElement('label'); row2.className='tv-cs-row tv-cs-row-check';
      const inp  = document.createElement('input'); inp.type='checkbox'; inp.checked=Boolean(draft[key]);
      inp.addEventListener('change',()=>{ draft[key]=inp.checked; });
      row2.append(inp); row2.append(document.createTextNode(label)); panel.append(row2);
    }
    function numRow(panel, label, key, mn, mx, step) {
      const row2 = document.createElement('label'); row2.className='tv-cs-row';
      row2.innerHTML=`<span class="tv-cs-label">${label}</span>`;
      const inp = document.createElement('input'); inp.type='number'; inp.className='tv-cs-num'; inp.min=mn; inp.max=mx; inp.step=step||1; inp.value=draft[key];
      inp.addEventListener('input',()=>{ draft[key]=Math.min(mx,Math.max(mn,Number(inp.value)||mn)); });
      row2.append(inp); panel.append(row2);
    }
    function selectRow(panel, label, key, options) {
      const row2 = document.createElement('label'); row2.className='tv-cs-row';
      row2.innerHTML=`<span class="tv-cs-label">${label}</span>`;
      const sel = document.createElement('select'); sel.className='tv-cs-sel';
      options.forEach(([v,t])=>{ const o=document.createElement('option'); o.value=v; o.textContent=t; if(v===draft[key]) o.selected=true; sel.append(o); });
      sel.addEventListener('change',()=>{ draft[key]=sel.value; });
      row2.append(sel); panel.append(row2);
    }
    function heading(panel, text) {
      const h = document.createElement('div'); h.className='tv-cs-heading'; h.textContent=text; panel.append(h);
    }

    // ---- Tab 1: 商品/K线 ----
    const pCandle = getPanel('candle');
    heading(pCandle,'一键配色');
    const presets = document.createElement('div'); presets.className='tv-cs-presets';
    [['国际·绿涨红跌','#66bb6a','#f7525f'],['A股·红涨绿跌','#f23645','#26a69a']].forEach(([lbl,up,dn])=>{
      const btn=document.createElement('button'); btn.type='button'; btn.className='tv-cs-preset-btn'; btn.textContent=lbl;
      btn.addEventListener('click',()=>{
        draft.upColor=up; draft.downColor=dn;
        draft.upBorderColor=up; draft.downBorderColor=dn;
        draft.upWickColor=up; draft.downWickColor=dn;
        pCandle.querySelectorAll('input[type=color]').forEach(inp=>{
          if(inp.dataset.key) inp.value=draft[inp.dataset.key];
        });
      });
      presets.append(btn);
    });
    pCandle.append(presets);
    heading(pCandle,'阳线'); colorRow(pCandle,'实体色','upColor'); colorRow(pCandle,'边框色','upBorderColor'); colorRow(pCandle,'影线色','upWickColor');
    heading(pCandle,'阴线'); colorRow(pCandle,'实体色','downColor'); colorRow(pCandle,'边框色','downBorderColor'); colorRow(pCandle,'影线色','downWickColor');
    heading(pCandle,'最新价线'); colorRow(pCandle,'虚线颜色','lastLineColor'); checkRow(pCandle,'显示最新价虚线','lastLineShow');
    heading(pCandle,'其他'); checkRow(pCandle,'显示K线收盘倒计时','showCountdown');
    // Link color inputs to keys for preset update
    pCandle.querySelectorAll('input[type=color]').forEach((inp,i)=>{
      const keys=['upColor','upBorderColor','upWickColor','downColor','downBorderColor','downWickColor','lastLineColor'];
      inp.dataset.key=keys[i]||'';
    });

    // ---- Tab 2: 状态行 ----
    const pStatus = getPanel('statusbar');
    heading(pStatus,'状态行内容');
    checkRow(pStatus,'品种标题','showTitle');
    checkRow(pStatus,'OHLC 数值','showOHLC');
    checkRow(pStatus,'成交量','showVolume');
    checkRow(pStatus,'主图指标数值','showIndicatorValue');
    checkRow(pStatus,'默认折叠左上角','legendCollapsed');

    // ---- Tab 3: 坐标与线条 ----
    const pAxis = getPanel('axis');
    heading(pAxis,'坐标轴');
    selectRow(pAxis,'位置','position',[['right','右侧'],['left','左侧']]);
    selectRow(pAxis,'模式','mode',[['normal','常规'],['percentage','百分比'],['indexed100','基准100'],['log','对数']]);
    checkRow(pAxis,'自动调整范围','auto');
    checkRow(pAxis,'锁定价格比例','lock');
    checkRow(pAxis,'翻转','reverse');
    numRow(pAxis,'顶部间距 (%)','top',0,90,1);
    numRow(pAxis,'底部间距 (%)','bottom',0,90,1);
    numRow(pAxis,'右侧留白 (K线数)','rightBars',0,100,1);
    numRow(pAxis,'刻度字号','textSize',12,16,1);
    heading(pAxis,'线条与网格');
    checkRow(pAxis,'最新价格线','lastLine');
    checkRow(pAxis,'图表网格线','grid');
    checkRow(pAxis,'十字准线','crosshairLine');
    checkRow(pAxis,'加号按钮','plus');
    heading(pAxis,'价格标签');
    checkRow(pAxis,'最新价标签','lastLabel');
    checkRow(pAxis,'最高/最低价标签','highLow');
    checkRow(pAxis,'指标最新值标签','indicatorLabel');
    checkRow(pAxis,'十字线坐标标签','crosshairLabel');

    // ---- Tab 4: 画布与水印 ----
    const pCanvas = getPanel('canvas');
    heading(pCanvas,'画布背景色');
    const bgPresets = document.createElement('div'); bgPresets.className='tv-cs-bg-presets';
    const BG_OPTS = [['#FFFDEA','经典暖米'],['#FFFFFF','纯白'],['#F5F6FA','清爽灰白']];
    let bgColorInput;
    BG_OPTS.forEach(([bg, lbl])=>{
      const btn=document.createElement('button'); btn.type='button'; btn.className='tv-cs-bg-btn'; btn.title=lbl;
      btn.style.background=bg; btn.setAttribute('aria-label',lbl);
      if (bg===draft.bgCanvas) btn.classList.add('active');
      btn.addEventListener('click',()=>{
        draft.bgCanvas=bg;
        bgPresets.querySelectorAll('.tv-cs-bg-btn').forEach(b=>b.classList.remove('active'));
        btn.classList.add('active');
        if (bgColorInput) bgColorInput.value=bg;
      });
      bgPresets.append(btn);
    });
    // Custom color input
    const bgCustomRow = document.createElement('label'); bgCustomRow.className='tv-cs-row';
    bgCustomRow.innerHTML='<span class="tv-cs-label">自定义</span>';
    bgColorInput = document.createElement('input'); bgColorInput.type='color'; bgColorInput.className='tv-cs-color'; bgColorInput.value=draft.bgCanvas||'#FFFDEA';
    bgColorInput.addEventListener('input',()=>{
      draft.bgCanvas=bgColorInput.value;
      bgPresets.querySelectorAll('.tv-cs-bg-btn').forEach(b=>b.classList.remove('active'));
    });
    bgCustomRow.append(bgColorInput);
    pCanvas.append(bgPresets); pCanvas.append(bgCustomRow);

    heading(pCanvas,'水印');
    checkRow(pCanvas,'显示水印','watermark');
    const wmTextRow=document.createElement('label'); wmTextRow.className='tv-cs-row';
    wmTextRow.innerHTML='<span class="tv-cs-label">水印文字</span>';
    const wmInp=document.createElement('input'); wmInp.type='text'; wmInp.className='tv-cs-text'; wmInp.value=draft.watermarkText||'@Trader-D.Aren'; wmInp.maxLength=80;
    wmInp.addEventListener('input',()=>{ draft.watermarkText=wmInp.value; });
    wmTextRow.append(wmInp); pCanvas.append(wmTextRow);
    numRow(pCanvas,'字号 (16–64)','watermarkSize',16,64,1);
    colorRow(pCanvas, '水印颜色', 'watermarkColor');
    numRow(pCanvas,'透明度 (5–80%)','watermarkAlpha',5,80,1);

    heading(pCanvas,'底部印记');
    checkRow(pCanvas,'显示品种/周期印记','bottomStamp');

    // ---- Tab switching ----
    function switchTab(id) {
      modal.querySelectorAll('.tv-cs-tab').forEach(b=>{ b.setAttribute('aria-selected', String(b.dataset.tab===id)); });
      modal.querySelectorAll('.tv-cs-panel').forEach(p=>{ p.hidden = p.dataset.tab!==id; });
    }
    modal.querySelectorAll('.tv-cs-tab').forEach(btn=>{
      btn.addEventListener('click',()=>switchTab(btn.dataset.tab));
      btn.addEventListener('keydown',e=>{
        if (e.key==='ArrowRight'||e.key==='ArrowLeft') {
          e.preventDefault();
          const all=[...modal.querySelectorAll('.tv-cs-tab')];
          const idx=all.indexOf(btn);
          const nxt=(idx+(e.key==='ArrowRight'?1:-1)+all.length)%all.length;
          all[nxt].click(); all[nxt].focus();
        }
      });
    });

    // ---- Actions ----
    modal.querySelector('[data-action="cancel"]').onclick  = close;
    modal.querySelector('[data-action="defaults"]').onclick= ()=>{
      draft = JSON.parse(JSON.stringify(DEFAULTS));
      // Rebuild panels by closing and reopening
      backdrop.remove(); release?.();
      openChartSettings(triggerEl, modal.querySelector('.tv-cs-tab[aria-selected="true"]')?.dataset.tab);
    };
    modal.querySelector('[data-action="apply"]').onclick = ()=>{
      if (draft.mode==='log' && !positiveData()) { CS.setStatus('当前品种包含非正数值，无法启用对数坐标',true); return; }
      CS.applyChartSettings(draft);
      close();
    };
    modal.querySelector('.tv-cs-close').onclick = close;
    backdrop.addEventListener('click',e=>{ if (e.target===backdrop) close(); });

    function close() { backdrop.remove(); release?.(); }
    backdrop.append(modal); document.body.append(backdrop);
    let release;
    release = CS.focusModal?.(backdrop, close, triggerEl?.isConnected ? triggerEl : menuTrigger);
    modal.querySelector('.tv-cs-tab[aria-selected="true"]')?.focus();
  }

function axisRect() {
    if (!chart || document.getElementById('chart')?.hidden) return null;
    return chart.getDom('candle_pane','yAxis')?.getBoundingClientRect();
  }
  const inRect = (e, r, pad = 0) => r && e.clientX >= r.left - pad && e.clientX <= r.right + pad
    && e.clientY >= r.top - pad && e.clientY <= r.bottom + pad;

  function hitAxis(e) { return inRect(e, axisRect()); }

  function hitAxisOrPlus(e, r) {
    if (!r) return false;
    if (inRect(e, r)) return true;
    if (plus.hidden) return false;
    const p = plus.getBoundingClientRect();
    const bridge = settings.position === 'right'
      ? { left: Math.min(p.right, r.left), right: Math.max(p.right, r.left), top: p.top, bottom: p.bottom }
      : { left: Math.min(r.right, p.left), right: Math.max(r.right, p.left), top: p.top, bottom: p.bottom };
    return plus.contains(e.target) || inRect(e, p, 8) || inRect(e, bridge);
  }

  function clearPlusHide() {
    clearTimeout(hideTimer);
    hideTimer = undefined;
  }
  function schedulePlusHide() {
    if (hideTimer !== undefined || plus.hidden) return;
    hideTimer = setTimeout(() => {
      hideTimer = undefined;
      if (!menu) plus.hidden = true;
    }, 180);
  }
  function yAxisDom(targetChart, pane) {
    return targetChart.getDom?.(pane.getId(), 'yAxis') || pane.getYAxisWidget?.()?.getContainer?.();
  }

  function findHitYAxisPane(targetChart, e) {
    if (!targetChart || e.target?.closest?.('.tv-axis-plus-btn')) return null;
    const panes = targetChart.getAllDrawPanes?.() || [];
    for (const p of panes) {
      if (!p || p.getId?.() === 'xAxis' || !p.getYAxisWidget?.()) continue;
      const dom = yAxisDom(targetChart, p);
      const rect = dom?.getBoundingClientRect?.();
      if (!rect || rect.width <= 0 || rect.height <= 0) continue;
      if (inRect(e, rect)) return { pane: p, rect, dom, axis: p.getAxisComponent?.() };
    }
    return null;
  }

  const mainDragInstalled = new WeakSet();
  function attachMainVerticalDrag(targetChart) {
    const container = targetChart?.getDom?.() || targetChart?.getContainer?.();
    if (!container || mainDragInstalled.has(targetChart)) return;
    mainDragInstalled.add(targetChart);

    let drag;
    container.addEventListener('pointerdown', e => {
      if (drag || e.pointerType !== 'mouse' || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      if (CS.isDrawingPointerBusy?.() || e.target.closest?.('.tv-fav-bar,.tv-style-bar,.tv-axis-menu,.tv-fav-ctx-menu,#chartHeaderOverlay,button,input,select,a')) return;
      const rect = targetChart.getDom('candle_pane', 'main')?.getBoundingClientRect();
      if (!rect?.height || !inRect(e, rect) || findHitYAxisPane(targetChart, e)) return;
      const axis = targetChart.getDrawPaneById('candle_pane')?.getAxisComponent();
      const range = axis?.getRange();
      if (!range || !Number.isFinite(range.from) || !Number.isFinite(range.to) || !Number.isFinite(range.range) || range.range <= 0) return;

      const events = new AbortController();
      const { signal } = events;
      const pointerId = e.pointerId;
      const startY = e.clientY;
      const initial = { ...range };
      const direction = axis.isReverse?.() ? -1 : 1;
      const isLog = axis.getType?.() === 'log';
      const wasAuto = axis.getAutoCalcTickFlag();
      let active = false, dy = 0, frame = 0;
      drag = events;

      const busy = () => !container.isConnected || CS.isDrawingPointerBusy?.() ||
        targetChart.getChartStore?.()?.getOverlayStore?.()?.getPressedInstanceInfo?.()?.instance;
      function stop() {
        cancelAnimationFrame(frame);
        events.abort();
        drag = null;
      }
      function applyDrag() {
        frame = 0;
        if (busy()) { stop(); return; }
        // KLineCharts pans on the compatibility mousemove. Apply our range after it.
        let shift = active ? direction * dy / rect.height * initial.range : 0;
        if (isLog && active) {
          if (initial.to - initial.from > 24) return;
          shift = Math.max(-12 - initial.from, Math.min(12 - initial.to, shift));
        }
        const from = initial.from + shift, to = initial.to + shift;
        const realFrom = axis.convertToRealValue(from), realTo = axis.convertToRealValue(to);
        if (!Number.isFinite(realFrom) || !Number.isFinite(realTo) || realTo <= realFrom) return;
        axis.setRange({ from, to, range: to - from, realFrom, realTo, realRange: realTo - realFrom });
        targetChart.adjustPaneViewport(false, true, true, true);
      }
      window.addEventListener('pointermove', move => {
        if (move.pointerId !== pointerId) return;
        if (busy() || !(move.buttons & 1)) { stop(); return; }
        dy = move.clientY - startY;
        if (Math.abs(dy) >= 5) active = true;
        if ((active || !wasAuto) && !frame) frame = requestAnimationFrame(applyDrag);
      }, { signal });
      window.addEventListener('pointerup', up => {
        if (up.pointerId !== pointerId) return;
        if (frame) {
          cancelAnimationFrame(frame);
          applyDrag();
        }
        stop();
      }, { signal });
      window.addEventListener('pointercancel', cancel => {
        if (cancel.pointerId === pointerId) stop();
      }, { signal });
      window.addEventListener('blur', stop, { signal });
    });
  }

  function attachYAxisDrag(targetChart) {
    const container = targetChart?.getDom?.() || targetChart?.getContainer?.();
    if (!container) return;
    const syncTouchAction = () => {
      for (const pane of targetChart.getAllDrawPanes?.() || []) {
        const dom = yAxisDom(targetChart, pane);
        if (dom) dom.style.touchAction = 'none';
      }
    };
    syncTouchAction();
    // Indicator panes can be added after the chart is attached.
    new MutationObserver(syncTouchAction).observe(container, { childList: true });

    container.addEventListener('mousedown', e => {
      if (e.button === 0 && findHitYAxisPane(targetChart, e)) {
        // Block KLineChart's own mouse scaling while leaving native dblclick intact.
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    container.addEventListener('touchstart', e => {
      const touch = e.changedTouches[0];
      if (!e.target.closest?.('.tv-axis-plus-btn') && touch && findHitYAxisPane(targetChart, touch)) e.stopPropagation();
    }, { passive: true, capture: true });

    let drag;
    container.addEventListener('pointerdown', e => {
      if (drag || !e.isPrimary || e.button !== 0) return;
      const hit = findHitYAxisPane(targetChart, e);
      if (!hit?.axis) return;
      const { axis, pane, rect, dom } = hit;
      const canDrag = () => axis.getScrollZoomEnabled?.() !== false &&
        !(pane.getId() === 'candle_pane' && settings.lock);
      if (!canDrag()) return;
      const range = axis.getRange?.();
      if (!range || !Number.isFinite(range.from) || !Number.isFinite(range.to) || !Number.isFinite(range.range) || range.range <= 0) return;
      const initial = { ...range }, startY = e.clientY, pointerId = e.pointerId;
      const center = (initial.from + initial.to) / 2;
      const isLog = axis.getType?.() === 'log';
      const dir = axis.isReverse?.() ? -1 : 1;
      const events = new AbortController(), { signal } = events;
      let active = false;
      drag = events;

      const stop = () => {
        events.abort();
        drag = null;
        if (dom.hasPointerCapture(pointerId)) dom.releasePointerCapture(pointerId);
      };
      window.addEventListener('pointermove', move => {
        if (move.pointerId !== pointerId) return;
        if (!dom.isConnected || !canDrag() || (move.pointerType === 'mouse' && !(move.buttons & 1))) { stop(); return; }
        const dy = move.clientY - startY;
        if (!active) {
          if (Math.abs(dy) < 3) return;
          active = true;
          dom.setPointerCapture(pointerId);
        }
        move.preventDefault();
        move.stopPropagation();
        let from, to;
        if (move.shiftKey) {
          let shift = dir * dy / rect.height * initial.range;
          if (isLog) {
            if (initial.range > 24) return;
            shift = Math.max(-12 - initial.from, Math.min(12 - initial.to, shift));
          }
          from = initial.from + shift;
          to = initial.to + shift;
        } else {
          const minRange = isLog ? 1e-5 : Math.max(1e-9, Math.abs(center) * 1e-7);
          const span = Math.max(minRange, Math.min(isLog ? 24 : 1e12, initial.range * Math.exp(dy * 0.0055)));
          from = isLog ? Math.max(-12, Math.min(12 - span, center - span / 2)) : center - span / 2;
          to = from + span;
        }
        const realFrom = axis.convertToRealValue(from), realTo = axis.convertToRealValue(to);
        if (!Number.isFinite(realFrom) || !Number.isFinite(realTo) || realTo <= realFrom) return;
        axis.setRange({ from, to, range: to - from, realFrom, realTo, realRange: realTo - realFrom });
        targetChart.adjustPaneViewport(false, true, true, true);
        if (targetChart === chart) CS.updateChartLayout?.();
      }, { signal, capture: true, passive: false });
      const finish = event => { if (event.pointerId === pointerId) stop(); };
      window.addEventListener('pointerup', finish, { signal, capture: true });
      window.addEventListener('pointercancel', finish, { signal, capture: true });
      window.addEventListener('blur', stop, { signal });
    }, true);
  }

  const wheelInstalled = new WeakSet();
  function attachYAxisWheel(targetChart) {
    attachMainVerticalDrag(targetChart);
    if (!targetChart || wheelInstalled.has(targetChart)) return;
    const container = targetChart.getContainer?.();
    if (!container) return;
    wheelInstalled.add(targetChart);
    attachYAxisDrag(targetChart);
    container.addEventListener('wheel', e => {
      if (e.ctrlKey || e.metaKey) return;
      const hit = findHitYAxisPane(targetChart, e);
      if (!hit || !hit.axis) return;
      if (!e.shiftKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) && e.deltaY === 0) return;
      e.preventDefault(); e.stopPropagation();
      if (typeof hit.axis.getScrollZoomEnabled === 'function' && !hit.axis.getScrollZoomEnabled()) return;
      const cur = hit.axis.getRange?.();
      if (!(cur && Number.isFinite(cur.from) && Number.isFinite(cur.to) && Number.isFinite(cur.range) && cur.range > 0)) return;
      let rawDelta = e.shiftKey
        ? (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX)
        : e.deltaY;
      if (e.deltaMode === 1) rawDelta *= 32;
      else if (e.deltaMode === 2) rawDelta *= 120;
      if (!Number.isFinite(rawDelta) || rawDelta === 0) return;
      const norm = Math.max(-3, Math.min(3, rawDelta / 100));
      const isLog = hit.axis.getType?.() === 'log';
      let from, to, nextRange;
      if (e.shiftKey) {
        const dir = hit.axis.isReverse?.() ? 1 : -1;
        let shift = dir * norm * cur.range * 0.08;
        from = cur.from + shift; to = cur.to + shift;
        if (isLog) {
          if (from < -12) { shift += (-12 - from); from = cur.from + shift; to = cur.to + shift; }
          if (to > 12) { shift -= (to - 12); from = cur.from + shift; to = cur.to + shift; }
          if (from < -12 || to > 12) return;
        }
        nextRange = to - from;
      } else {
        const factor = Math.pow(1.12, norm);
        const center = (cur.from + cur.to) / 2;
        const minRange = isLog ? 1e-5 : Math.max(1e-9, Math.abs(center) * 1e-7);
        const maxRange = isLog ? 16 : 1e12;
        nextRange = Math.min(maxRange, Math.max(minRange, cur.range * factor));
        from = center - nextRange / 2; to = center + nextRange / 2;
        if (isLog) { from = Math.max(-12, from); to = Math.min(12, to); nextRange = to - from; }
      }
      if (!(Number.isFinite(from) && Number.isFinite(to) && nextRange > 0)) return;
      const realFrom = typeof hit.axis.convertToRealValue === 'function' ? hit.axis.convertToRealValue(from) : from;
      const realTo = typeof hit.axis.convertToRealValue === 'function' ? hit.axis.convertToRealValue(to) : to;
      if (!(Number.isFinite(realFrom) && Number.isFinite(realTo) && (realTo - realFrom) > 0)) return;
      hit.axis.setRange({ from, to, range: nextRange, realFrom, realTo, realRange: realTo - realFrom });
      targetChart.adjustPaneViewport(false, true, true, true);
      if (targetChart === chart) {
        CS.updateChartLayout?.();
        if (hit.pane.getId?.() === 'candle_pane' && plus && !plus.hidden) {
          capturedPrice = hit.axis.convertFromPixel(e.clientY - hit.rect.top);
          plus.title = '价格 ' + priceText(capturedPrice);
          plus.setAttribute('aria-label', plus.title + ' 操作');
        }
      }
    }, { passive: false, capture: true });
    container.addEventListener('dblclick', e => {
      const hit = findHitYAxisPane(targetChart, e);
      if (!hit || !hit.axis) return;
      if (targetChart === chart && hit.pane.getId?.() === 'candle_pane') reset();
      else { hit.axis.setAutoCalcTickFlag?.(true); targetChart.adjustPaneViewport(false, true, true, true); }
    }, true);
  }
  function resetWidth() {
    settings.axisWidth = 'auto';
    chart.setStyles({ yAxis: { size:'auto' } });
    save();
  }

  // A sibling of #chart keeps the chart's capture handlers outside the event path.
  let handle, dragWidth;
  function layoutHandle() {
    if (!handle || !chart) return;
    const rect = axisRect();
    handle.hidden = !rect?.width || !rect.height;
    if (handle.hidden) return;
    const stage = handle.parentElement.getBoundingClientRect();
    const edge = settings.position === 'right' ? rect.left : rect.right;
    const bottom = chart.getDom('x_axis_pane').getBoundingClientRect().top;
    handle.style.left = (edge - stage.left - 3) + 'px';
    handle.style.top = (rect.top - stage.top) + 'px';
    handle.style.height = Math.max(0, bottom - rect.top) + 'px';
  }
  function mountHandle() {
    if (handle) return;
    handle = document.createElement('div');
    handle.className = 'tv-axis-resize';
    handle.title = '拖动调整价格轴宽度，双击恢复自动宽度';
    document.getElementById('chartStage').append(handle);
    handle.addEventListener('pointerenter', schedulePlusHide);
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary || dragWidth) return;
      dismiss();
      if (plus) plus.hidden = true;
      handle.setPointerCapture(e.pointerId);
      dragWidth = { id:e.pointerId, x:e.clientX, width:axisRect().width };
      handle.classList.add('active');
    });
    handle.addEventListener('pointermove', e => {
      if (dragWidth?.id !== e.pointerId) return;
      const delta = (e.clientX - dragWidth.x) * (settings.position === 'left' ? 1 : -1);
      if (!delta && !dragWidth.changed) return;
      const size = clampWidth(dragWidth.width + delta);
      if (size === settings.axisWidth) return;
      dragWidth.changed = true;
      settings.axisWidth = size;
      chart.setStyles({ yAxis: { size } });
    });
    handle.addEventListener('lostpointercapture', e => {
      if (dragWidth?.id !== e.pointerId) return;
      if (dragWidth.changed) save();
      dragWidth = null;
      handle.classList.remove('active');
    });
    handle.addEventListener('dblclick', resetWidth);
    handle.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); });
    handle.addEventListener('wheel', e => e.preventDefault(), { passive:false });
  }

  function attach(target) {
    if (chart !== target && dragWidth) {
      if (dragWidth.changed) save();
      handle.releasePointerCapture(dragWidth.id);
      dragWidth = null;
      handle.classList.remove('active');
    }
    chart = target; dismiss();
    mountHandle();
    attachYAxisWheel(target);
    clearPlusHide();
    if (plus) plus.hidden = true;
    if (!installed.has(target)) {
      installed.set(target, {});
      target.subscribeAction('onDataReady', scheduleBadge);
      target.subscribeAction('onZoom',()=>{
        if (chart!==target || !settings.lock) return;
        const a=axis(), range=a.getRange(), space=target.getBarSpace();
        const span=lockedSpan*lockedSpace/space, center=(range.from+range.to)/2;
        const from=center-span/2, to=center+span/2;
        const realFrom=a.getType()==='log'?10**from:from, realTo=a.getType()==='log'?10**to:to;
        a.setRange({from,to,range:span,realFrom,realTo,realRange:realTo-realFrom}); refresh();
      });
    }
    apply();
  }
  // Match the library's clamped last-price label, including off-screen prices.
  function labelLayout() {
    const close = chart?.getDataList().at(-1)?.close;
    if (!Number.isFinite(close)) return null;
    const y = axis().convertToNicePixel(close);
    const height = chart.getSize('candle_pane','yAxis').height;
    const text = chart.getStyles().candle.priceMark.last.text;
    const half = Math.ceil((text.size + text.paddingTop + text.paddingBottom) / 2);
    const badgeHeight = installed.get(chart).badgeHeight || 22;
    // Move above the price if there is no space below it.
    const badgeTop = y + 22 + badgeHeight <= height ? y + 22 : Math.max(0, y - half - badgeHeight);
    return { y, half, badgeTop };
  }
  function coveredTicks(ticks, record) {
    const pos = labelLayout();
    if (!pos || (!settings.lastLabel && !record.badgeHeight)) return [];
    let top = settings.lastLabel ? pos.y - pos.half : pos.badgeTop;
    let bottom = settings.lastLabel ? pos.y + pos.half : pos.badgeTop;
    if (record.badgeHeight) {
      top = Math.min(top, pos.badgeTop);
      bottom = Math.max(bottom, pos.badgeTop + record.badgeHeight);
    }
    // Tick coordinates are text centres. Include glyph height to avoid partial digits.
    const pad = 2 + Math.ceil(settings.textSize / 2);
    return ticks.filter(t => t.coord >= top - pad && t.coord <= bottom + pad);
  }
  let badgeFrame;
  function createTicks({defaultTicks}) {
    const record = installed.get(chart);
    record.ticks = defaultTicks;
    record.covered = coveredTicks(defaultTicks, record);
    scheduleBadge();
    return defaultTicks.filter(t => !record.covered.includes(t));
  }
  function scheduleBadge() {
    if (!badgeFrame) badgeFrame = requestAnimationFrame(() => {
      badgeFrame = 0;
      CS.updateCountdownBadge?.();
    });
  }
  function syncCountdown(target, height) {
    if (!target || target !== chart) return;
    const record = installed.get(target);
    record.badgeHeight = height;
    if (!record.ticks) return;
    const next = coveredTicks(record.ticks, record);
    if (next.length === record.covered.length && next.every((t,i) => t === record.covered[i])) return;
    axis().buildTicks(true);
    chart.updatePane(4, 'candle_pane');
  }
  klinecharts.registerYAxis({ name:'tv_price', createTicks });
  klinecharts.registerYAxis({ name:'tv_indexed100', createTicks:args=>createTicks(args).map(t=>({...t,text:(Number(t.value)/baseClose()*100).toFixed(2)})) });
  CS.priceAxis = { layoutHandle, labelLayout, syncCountdown, attach, attachWheel: attachYAxisWheel, applyCrosshair, showWatermark:()=>settings.watermark, showBottomStamp:()=>settings.bottomStamp };
  CS.getChartSettings  = () => ({ ...settings });
  CS.openChartSettings = (tab) => openChartSettings(null, tab);
  // Override app.js applyChartSettings with the full version
  CS.applyChartSettings = (cfg) => { if (cfg) Object.assign(settings, cfg); save(); apply(); };

  const init = () => {
    plus = document.createElement('button'); plus.type='button'; plus.className='tv-axis-plus-btn';
    plus.innerHTML=window.ChartSiteIcons?window.ChartSiteIcons.svg('plus',11):'+';
    plus.hidden=true; plus.setAttribute('aria-label','价格操作'); plus.setAttribute('aria-haspopup','menu'); document.body.append(plus);
    plus.addEventListener('click',e=>{ e.stopPropagation(); const r=plus.getBoundingClientRect(); if (Number.isFinite(capturedPrice)) openPriceMenu(r.left,r.bottom,capturedPrice,plus); });
    const stage = document.getElementById('chartStage') || document.getElementById('chart');
    stage?.addEventListener('contextmenu',e=>{ if (e.target === handle || e.target.closest('.tv-fav-bar') || !hitAxis(e)) return; e.preventDefault(); e.stopPropagation(); openMenu(e.clientX,e.clientY); },true);
    document.addEventListener('pointermove', e => {
      if (e.target === handle || dragWidth) return;
      if (menu || submenu) { clearPlusHide(); return; }
      const r = axisRect();
      if (!settings.plus || !hitAxisOrPlus(e, r)) { schedulePlusHide(); return; }
      clearPlusHide();
      if (plus.contains(e.target) || (!plus.hidden && inRect(e, plus.getBoundingClientRect())) || !inRect(e, r)) return;
      capturedPrice = axis().convertFromPixel(e.clientY - r.top);
      plus.hidden = false;
      const plusW = plus.offsetWidth || 22;
      const plusL = settings.position === 'right' ? r.left - plusW - 3 : r.right + 3;
      plus.style.left = plusL + 'px';
      plus.style.top = Math.max(r.top, Math.min(e.clientY - plus.offsetHeight / 2, r.bottom - plus.offsetHeight)) + 'px';
      plus.title = '价格 ' + priceText(capturedPrice);
      plus.setAttribute('aria-label', plus.title + ' 操作');
    });
    document.addEventListener('pointerdown', e => {
      if (plus.contains(e.target) || e.target.closest('.tv-axis-menu')) { clearPlusHide(); return; }
      if (menu) dismiss();
      schedulePlusHide();
    });
    document.addEventListener('pointerout', e => { if (!e.relatedTarget && !menu) schedulePlusHide(); });
    document.addEventListener('keydown',e=>{
      if (e.key==='Escape'&&menu) { dismiss(true); return; }
      if (!chart||!e.altKey||e.shiftKey||e.ctrlKey||e.metaKey||e.target.closest('input,textarea,select,[contenteditable="true"],.tv-modal,[role="dialog"]')||[...document.querySelectorAll('[role="dialog"],dialog[open]')].some(el=>el.getClientRects().length)) return;
      const key=e.key.toLowerCase(); if (!['0','i','p','l'].includes(key)) return;
      e.preventDefault(); dismiss();
      if (key==='0') reset(); else if (key==='i') toggle('reverse'); else if (key==='p') setMode(settings.mode==='percentage'?'normal':'percentage'); else setMode(settings.mode==='log'?'normal':'log');
    },true);
    window.addEventListener('resize',()=>{ dismiss(); clearPlusHide(); plus.hidden=true; });
    // Register as top action for chartSettingsTrigger
    CS.registerTopAction?.('chartSettings',(arg)=>openChartSettings(document.getElementById('chartSettingsTrigger'), typeof arg==='string' ? arg : undefined));
  };
  if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',init); else init();
})();
