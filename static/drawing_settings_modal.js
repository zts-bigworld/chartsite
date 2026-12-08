/* Drawing Settings Modal — C3b
 * window.ChartSiteDrawingSettings = { open, getToolDefault, listTemplates, applyTemplate, saveTemplate, saveToolDefault }
 */
(() => {
  'use strict';
  const CS = window.ChartSite;
  const D  = window.ChartSiteDrawings;
  if (!CS || !D) return;

  const TEMPLATES_KEY = 'chartsite.drawingTemplates.v1';
  const DEFAULTS_KEY  = 'chartsite.drawingDefaults.v1';
  const PREFS_META_KEY = 'chartsite.drawingPrefsMeta.v1';
  const MTF_SYNC_KEY = 'chartsite.drawingMtfSync.v1';
  const DEFAULT_FIELDS = new Set(('color lineWidth lineStyle fillColor bgColor fillAlpha bgAlpha showBackground textColor fontSize bold italic startMarker endMarker markerSize nodeMarker extend extendLeft extendRight reverse levels channelLevels useSingleColor singleColor showPrices showValues valuesFormat labelAlignH labelAlignV showPrice showStats showMidline midlineColor midlineStyle stickerId stickerSize entryColor profitColor stopColor compactLabels vpRows vaPct pocColor upColor downColor showBands visibility textAlignH textAlignV showTrendLine trendLineColor trendLineStyle highlightAlpha levelFormat showLabels leftEnd rightEnd direction').split(' '));

  function sanitizeToolDefault(ext) {
    return JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(ext || {}).filter(([key]) => DEFAULT_FIELDS.has(key)))));
  }
  function cleanDefaults(data) {
    return Object.fromEntries(Object.entries(data || {}).filter(([, value]) => value && typeof value === 'object' && !Array.isArray(value))
      .map(([tool, value]) => [tool, sanitizeToolDefault(value)]));
  }
  function cleanTemplates(data) {
    return Object.fromEntries(Object.entries(data || {}).filter(([, value]) => value && typeof value === 'object' && !Array.isArray(value))
      .map(([tool, value]) => [tool, cleanDefaults(value)]));
  }

  const FIB_TOOLS     = new Set(['tvFibRetracement','tvFibExtension','tvFibChannel']);
  const CHANNEL_TOOLS = new Set(['parallelStraightLine','tvFlatChannel','tvDisjointChannel','tvRegressionTrend','tvPitchfork','tvSchiffPitchfork']);
  const POSITION_TOOLS= new Set(['tvLongPosition','tvShortPosition','tvForecast','tvPriceMeasure','tvDateRangeMeasure','tvDateAndPriceMeasure']);
  const VOLUME_TOOLS  = new Set(['tvVolumeProfile','tvAnchoredVWAP','tvFixedRangeVolumeProfile']);
  const SHAPE_TOOLS   = new Set(['tvRect','tvCircle','tvEllipse','tvTriangle','tvArc','tvArrow','tvCallout','tvPath','tvPolyline','tvWave']);
  const PATH_TOOLS    = new Set(['tvPath','tvPolyline']);
  const STICKER_TOOLS = new Set(['tvSticker']);
  const TEXT_TOOLS    = new Set(['tvText','tvNote','tvBalloon','tvGhostFeed','tvCallout']);
  const HIDE_TEXT_TAB = new Set(['tvBrush','tvHighlighter','tvSticker','tvPriceLabel']);

  /* ---- localStorage helpers ---- */
  function rdTpl() { try { return cleanTemplates(JSON.parse(localStorage.getItem(TEMPLATES_KEY)||'{}')); } catch(_) { return {}; } }
  function svTpl(d) { try { localStorage.setItem(TEMPLATES_KEY,JSON.stringify(cleanTemplates(d))); } catch(_) {} bumpPrefs(); }
  function rdDef() { try { return cleanDefaults(JSON.parse(localStorage.getItem(DEFAULTS_KEY)||'{}')); } catch(_) { return {}; } }
  function svDef(d) { try { localStorage.setItem(DEFAULTS_KEY,JSON.stringify(cleanDefaults(d))); } catch(_) {} bumpPrefs(); }

  let prefsTimer = null;
  let prefsWrites = Promise.resolve();
  let prefsReadRequest = 0;
  let mtfSyncPref = CS.getDrawingMtfSync?.() ?? true;
  let prefsUpdatedAt = readPrefsUpdatedAt();
  function readPrefsUpdatedAt() {
    try { return Number(JSON.parse(localStorage.getItem(PREFS_META_KEY) || '{}').updatedAt) || 0; } catch (_) { return 0; }
  }
  function writePrefsMeta(updatedAt) {
    prefsUpdatedAt = updatedAt;
    try { localStorage.setItem(PREFS_META_KEY, JSON.stringify({ updatedAt })); } catch (_) {}
  }
  function bumpPrefs() {
    writePrefsMeta(Math.max(Date.now(), readPrefsUpdatedAt() + 1, prefsUpdatedAt + 1));
    syncPrefsToServer();
  }
  function syncPrefsToServer() {
    clearTimeout(prefsTimer);
    prefsTimer = setTimeout(() => {
      const payload = { toolDefaults: rdDef(), templates: rdTpl(), mtfSync: mtfSyncPref, updatedAt: Math.max(prefsUpdatedAt, readPrefsUpdatedAt()) };
      prefsWrites = prefsWrites.catch(() => {}).then(() => CS.api('/api/drawing-prefs', { method: 'PUT', body: JSON.stringify(payload) }))
        .catch(error => console.warn('Drawing preferences could not be saved', error));
    }, 300);
  }
  async function syncPrefsFromServer() {
    const request = ++prefsReadRequest;
    try {
      const server = await CS.api('/api/drawing-prefs');
      if (request !== prefsReadRequest) return;
      const localUpdatedAt = Math.max(prefsUpdatedAt, readPrefsUpdatedAt());
      const serverUpdatedAt = Number(server.updatedAt) || 0;
      if (serverUpdatedAt > localUpdatedAt) {
        clearTimeout(prefsTimer);
        localStorage.setItem(DEFAULTS_KEY, JSON.stringify(cleanDefaults(server.toolDefaults)));
        localStorage.setItem(TEMPLATES_KEY, JSON.stringify(cleanTemplates(server.templates)));
        writePrefsMeta(serverUpdatedAt);
        mtfSyncPref = server.mtfSync;
        if (typeof server.mtfSync === 'boolean' && server.mtfSync !== CS.getDrawingMtfSync?.()) {
          await CS.setDrawingMtfSync(server.mtfSync, { fromPrefsSync: true });
        }
      } else if (localUpdatedAt > serverUpdatedAt) {
        syncPrefsToServer();
      } else if (!localUpdatedAt && (Object.keys(rdDef()).length || Object.keys(rdTpl()).length || mtfSyncPref === false)) {
        // Timestamp legacy local preferences only when the server has no newer state.
        bumpPrefs();
      }
    } catch (error) { console.warn('Drawing preferences could not be loaded', error); }
  }
  function updateMtfSyncPref(enabled) {
    mtfSyncPref = Boolean(enabled);
    bumpPrefs();
  }

  /* ---- state ---- */
  let _dlg = null;
  let _ovId = null;
  let _snap = null;
  let _tab  = 'styles';
  let _prevFocus = null;
  let _resetDefaultFor = null;

  /* ---- timestamp ↔ datetime-local ---- */
  function _tsToInput(ts) {
    const tz = CS.getResolvedTimezone?.();
    try {
      const str = new Intl.DateTimeFormat('sv-SE',{ timeZone:tz||undefined,
        year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit' })
        .format(new Date(ts));
      return str.slice(0,16).replace(' ','T');
    } catch(_) {
      const d=new Date(ts), pad=n=>String(n).padStart(2,'0');
      return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
  }
  function _inputToTs(val) {
    const tz = CS.getResolvedTimezone?.();
    if (!tz) return new Date(val).getTime();
    try {
      const [dp, tp='00:00'] = val.split('T');
      const [Y,M,D2] = dp.split('-').map(Number);
      const [h,m] = tp.split(':').map(Number);
      let ts = Date.UTC(Y,M-1,D2,h,m);
      const fmtParts = new Intl.DateTimeFormat('en-US',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',
        hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(new Date(ts));
      const p={}; for(const {type,value} of fmtParts) p[type]=+value;
      const gotMin = p.day*1440+(p.hour%24)*60+p.minute;
      const wantMin = D2*1440+h*60+m;
      return ts - (gotMin-wantMin)*60000;
    } catch(_) { return new Date(val).getTime(); }
  }

  /* ================================================================= open() ================================================================= */
  function open(overlayId, initialTab='styles') {
    const chart=CS.getChart();
    if (!chart||!overlayId) return;
    const ov=chart.getOverlayById(overlayId);
    if (!ov) return;
    _ovId=overlayId;
    _resetDefaultFor=null;
    _snap={ extendData:JSON.parse(JSON.stringify(ov.extendData||{})), styles:JSON.parse(JSON.stringify(ov.styles||{})) };
    _tab=initialTab;
    _prevFocus = document.activeElement;
    if (!_dlg) {
      _dlg=document.createElement('dialog'); _dlg.className='tv-ds-dialog';
      _dlg.setAttribute('role','dialog');
      _dlg.setAttribute('aria-modal','true');
      _dlg.setAttribute('aria-labelledby','tvDsDialogTitle');
      _dlg.addEventListener('keydown',e=>{
        if(e.key==='Escape'){e.preventDefault();_cancelClose();return;}
        if(e.key==='Tab'){
          const focusable=[..._dlg.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')];
          if(!focusable.length) return;
          const first=focusable[0], last=focusable[focusable.length-1];
          if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
          else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
        }
      });
      _dlg.addEventListener('click',e=>{ if(e.target===_dlg) _cancelClose(); });
      document.body.append(_dlg);
    }
    _render(ov);
    if (!_dlg.open) _dlg.showModal();
    // Focus first focusable control
    const firstFocusable=_dlg.querySelector('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])');
    if(firstFocusable) setTimeout(()=>firstFocusable.focus({preventScroll:true}),30);
  }

  function _cancelClose() {
    if (_ovId&&_snap) {
      const cur=CS.getChart()?.getOverlayById(_ovId);
      // KLineChart merges styles, so remove live-added fields before restoring the snapshot.
      if(cur) cur.styles=JSON.parse(JSON.stringify(_snap.styles));
      CS.updateOverlay(_ovId,{extendData:_snap.extendData,styles:_snap.styles});
    }
    _dlg?.close(); _ovId=null; _snap=null;
    if(_prevFocus?.isConnected) try{_prevFocus.focus({preventScroll:true});}catch(_){}
    _prevFocus=null;
  }
  function _okClose() {
    const cur = CS.getChart()?.getOverlayById(_ovId);
    if (cur?.extendData && _resetDefaultFor !== cur.name) saveToolDefault(cur.name, cur.extendData);
    _dlg?.close(); _ovId=null; _snap=null;
    if(_prevFocus?.isConnected) try{_prevFocus.focus({preventScroll:true});}catch(_){}
    _prevFocus=null;
  }

  /* ================================================================= Render ================================================================= */
  function _render(ov) {
    _dlg.replaceChildren();
    const box=_el('div','tv-ds-modal');

    /* Header */
    const hdr=_el('div','tv-ds-header');
    const titleSpan=_el('span','tv-ds-title');
    titleSpan.id='tvDsDialogTitle';
    titleSpan.textContent=ov.extendData?.title||D.TOOLS_META[ov.name]?.label||ov.name;
    const renameBtn=_btn('tv-ds-rename-btn','重命名'); renameBtn.innerHTML=window.ChartSiteIcons?.svg('edit',13)||D.iconSvg('editText',13)||'<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M11 2.5 13.5 5 5.5 13H3v-2.5z"/></svg>';
    renameBtn.onclick=()=>_inlineRename(ov,titleSpan,renameBtn);
    renameBtn.setAttribute('aria-label','重命名');
    for(const svg of renameBtn.querySelectorAll('svg')) svg.setAttribute('aria-hidden','true');
    const closeBtn=_btn('tv-ds-close','关闭'); closeBtn.textContent='×'; closeBtn.onclick=_cancelClose;
    closeBtn.setAttribute('aria-label','关闭弹窗');
    hdr.append(titleSpan,renameBtn,closeBtn);

    /* Tabs */
    const tabs=[
      {id:'styles',label:'样式'},{id:'text',label:'文本',hide:HIDE_TEXT_TAB.has(ov.name)},
      {id:'coords',label:'坐标'},{id:'visibility',label:'可见范围'},
    ].filter(t=>!t.hide);
    if(!tabs.some(t=>t.id===_tab)) _tab=tabs[0].id;
    const tabBar=_el('div','tv-ds-tabs');
    tabBar.setAttribute('role','tablist');
    tabBar.setAttribute('aria-label','绘图设置分类');
    const bodyEl=_el('div','tv-ds-body');
    for (const t of tabs) {
      const btn=_btn('tv-ds-tab'+(t.id===_tab?' active':''));
      btn.textContent=t.label; btn.dataset.tab=t.id;
      btn.setAttribute('role','tab');
      btn.setAttribute('aria-selected',String(t.id===_tab));
      btn.tabIndex=t.id===_tab?0:-1;
      btn.onclick=()=>{
        _tab=t.id;
        for(const b of tabBar.querySelectorAll('.tv-ds-tab')){const on=b.dataset.tab===_tab;b.classList.toggle('active',on);b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;}
        _renderBody(ov,bodyEl);
      };
      btn.onkeydown=event=>{
        const controls=[...tabBar.querySelectorAll('.tv-ds-tab')];
        const i=controls.indexOf(btn);
        const next={ArrowLeft:(i+controls.length-1)%controls.length,ArrowRight:(i+1)%controls.length,Home:0,End:controls.length-1}[event.key];
        if(next!==undefined){event.preventDefault();controls[next].click();controls[next].focus();}
      };
      tabBar.append(btn);
    }
    _renderBody(ov,bodyEl);

    /* Footer */
    const foot=_el('div','tv-ds-footer');
    const tplBtn=_btn('tv-ds-tpl-btn'); tplBtn.innerHTML='模板 <svg class="tv-ds-caret" width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2.5 4.5 3.5 3.5 3.5-3.5"/></svg>';
    tplBtn.onclick=e=>_tplMenu(e,ov,bodyEl);
    const sp=_el('span'); sp.style.flex='1';
    const cancelBtn=_btn('tv-ds-action-btn'); cancelBtn.textContent='取消'; cancelBtn.onclick=_cancelClose;
    const okBtn=_btn('tv-ds-action-btn tv-ds-ok'); okBtn.textContent='确认'; okBtn.onclick=_okClose;
    foot.append(tplBtn,sp,cancelBtn,okBtn);

    box.append(hdr,tabBar,bodyEl,foot);
    _dlg.append(box);
  }

  function _renderBody(ov,el) {
    ov=CS.getChart()?.getOverlayById(_ovId)||ov;
    el.replaceChildren();
    const p=_el('div','tv-ds-panel');
    switch(_tab){
      case 'styles':     _stylesTab(ov,p);     break;
      case 'text':       _textTab(ov,p);       break;
      case 'coords':     _coordsTab(ov,p);     break;
      case 'visibility': _visibilityTab(ov,p); break;
    }
    el.append(p);
  }

  function _live(extPatch) {
    const chart=CS.getChart(); if(!chart||!_ovId) return;
    const cur=chart.getOverlayById(_ovId); if(!cur) return;
    _resetDefaultFor=null;
    CS.updateOverlay(_ovId,_stylePatch(cur,extPatch));
  }
  function _stylePatch(ov,extPatch) {
    const extendData={...(ov.extendData||{}),...extPatch};
    const st=D.resolveStyle({extendData,styles:ov.styles});
    const styles=ov.styles||{};
    const border={
      style:extendData.showBackground!==false?'stroke_fill':'stroke',
      borderColor:st.color,borderSize:st.lineWidth,
      borderStyle:st.kfStyle,borderDashedValue:st.dashedValue,color:st.fillColor,
    };
    return {extendData,styles:{
      ...styles,
      line:{...(styles.line||{}),color:st.color,size:st.lineWidth,style:st.kfStyle,dashedValue:st.dashedValue},
      text:{...(styles.text||{}),color:D.normalizeHex(extendData.textColor,st.color)},
      rect:{...(styles.rect||{}),...border},
      polygon:{...(styles.polygon||{}),...border},
    }};
  }
  function _fillOpacity(ext,fallback=0.14) {
    const value=Number(ext.fillAlpha);
    if(!Number.isFinite(value)) return fallback;
    return Math.max(0,Math.min(1,value>0&&value<=1?value:value/100));
  }
  /* ================================================================= Styles Tab ================================================================= */
  function _stylesTab(ov,p) {
    const n=ov.name;
    if(FIB_TOOLS.has(n))      { _fibStyles(ov,p);      return; }
    if(CHANNEL_TOOLS.has(n))  { _channelStyles(ov,p);  return; }
    if(POSITION_TOOLS.has(n)) { _positionStyles(ov,p); return; }
    if(VOLUME_TOOLS.has(n))   { _volumeStyles(ov,p);   return; }
    if(STICKER_TOOLS.has(n))  { _stickerStyles(ov,p);  return; }
    if(PATH_TOOLS.has(n))     { _pathStyles(ov,p);     return; }
    if(n==='tvRect')         { _rectStyles(ov,p);     return; }
    _defaultStyles(ov,p);
  }

  /* ---- Rectangle ---- */
  function _rectStyles(ov,p) {
    const E=JSON.parse(JSON.stringify(ov.extendData||{}));
    const st=D.resolveStyle(ov);
    function patch(x){Object.assign(E,x);_live(x);}
    p.append(_row('延伸',_sel([['none','不要扩大'],['left','向左延伸'],['right','向右延伸'],['both','双向延伸']],E.extend||'none',v=>patch({extend:v}))));
    p.append(_row('边框',_swatch(st.color,c=>patch({color:c})),
      _wSel(st.lineWidth,w=>patch({lineWidth:w})),_lsSel(st.lineStyle,v=>patch({lineStyle:v}))));
    p.append(_row('中线',_checkbox(!!E.showMidline,v=>patch({showMidline:v})),
      _swatch(E.midlineColor||st.color,c=>patch({midlineColor:c})),_lsSel(E.midlineStyle||'dashed',v=>patch({midlineStyle:v}))));
    p.append(_row('背景',_checkbox(E.showBackground!==false,v=>patch({showBackground:v})),
      _swatch(E.fillColor||E.bgColor||st.color,c=>patch({fillColor:c})),
      _alphaSlider(_fillOpacity(E),v=>patch({fillAlpha:Math.round(v*100)}))));
  }

  /* ---- Fib ---- */
  /* ---- Fib ---- */
  function _fibStyles(ov,p) {
    const ext=ov.extendData||{};
    const isFibExt=ov.name==='tvFibExtension';
    const rawLv=Array.isArray(ext.levels)?ext.levels:(isFibExt?D.DEFAULT_FIB_EXT_LEVELS:D.DEFAULT_FIB_RET_LEVELS)||[];
    const levels=JSON.parse(JSON.stringify(rawLv)).map(lv=>({
      r:Number(lv.r??lv.value??0),
      enabled:lv.enabled!==undefined?lv.enabled!==false:lv.visible!==false,
      color:lv.color||'#787b86',
    }));
    let E=JSON.parse(JSON.stringify(ext));
    function patch(x){Object.assign(E,x);_live(E);}

    // Trend line row
    const tr=_el('div','tv-ds-inline-row');
    const tCb=_checkbox(E.showTrendLine!==false,v=>patch({showTrendLine:v}));
    const tLbl=_el('span','tv-ds-label'); tLbl.textContent='趋势线';
    tr.append(tCb,tLbl,_swatch(E.trendLineColor||E.color||'#787b86',c=>patch({trendLineColor:c})),_lsSel(E.trendLineStyle||'dashed',v=>patch({trendLineStyle:v})));
    p.append(tr);

    // Horizontal line row (controls lineWidth / lineStyle via resolveStyle)
    const hr=_el('div','tv-ds-inline-row');
    const hLbl=_el('span','tv-ds-label'); hLbl.textContent='水平线';
    hr.append(hLbl,_wSel(E.lineWidth||1,w=>patch({lineWidth:w})),_lsSel(E.lineStyle||'solid',v=>patch({lineStyle:v})));
    p.append(hr);

    // Extension
    p.append(_row('延伸',_sel([['none','不延长'],['right','向右延长线'],['left','向左延长线'],['both','双向延长线']],E.extend||'right',v=>patch({extend:v}))));

    // 2-column fib level grid
    const grid=_el('div','tv-ds-fib-grid');
    for(let i=0;i<levels.length;i++){
      const lv=levels[i];
      const cell=_el('div','tv-ds-fib-cell');
      const nI=_el('input'); nI.type='number'; nI.className='tv-ds-fib-num'; nI.value=lv.r; nI.step='0.001';
      if(!lv.enabled) nI.disabled=true;
      nI.oninput=()=>{levels[i].r=Number(nI.value);patch({levels:levels});};
      const cb=_checkbox(!!lv.enabled,v=>{levels[i].enabled=v;nI.disabled=!v;patch({levels:levels});});
      const sw=_swatch(lv.color||'#787b86',c=>{levels[i].color=c;patch({levels:levels});});
      cell.append(cb,nI,sw);
      grid.append(cell);
    }
    p.append(grid);

    // Use one color + single color swatch
    const ocR=_el('div','tv-ds-inline-row');
    const ocCb=_checkbox(!!E.useSingleColor,v=>patch({useSingleColor:v}));
    const ocL=_el('span','tv-ds-label'); ocL.textContent='使用一种颜色';
    const ocSw=_swatch(E.singleColor||E.color||'#2962ff',c=>patch({singleColor:c,useSingleColor:true}));
    ocR.append(ocCb,ocL,ocSw); p.append(ocR);

    // Background + alpha (0..100 integer in drawings_overlays)
    const bgR=_el('div','tv-ds-inline-row');
    const bgCb=_checkbox(E.showBackground!==false,v=>{patch({showBackground:v});bgA.style.visibility=v?'':'hidden';});
    const bgL=_el('span','tv-ds-label'); bgL.textContent='背景';
    const curAlpha=_fillOpacity(E,0.12);
    const bgA=_alphaSlider(curAlpha,v=>patch({fillAlpha:Math.round(v*100)}));
    if(E.showBackground===false) bgA.style.visibility='hidden';
    bgR.append(bgCb,bgL,bgA); p.append(bgR);

    p.append(_checkRow('反手',!!E.reverse,v=>patch({reverse:v})));
    p.append(_checkRow('价格',E.showPrice!==false,v=>patch({showPrice:v})));

    // Level format
    const lvR=_el('div','tv-ds-inline-row');
    const lvCb=_checkbox(E.showPrice!==false,v=>patch({showPrice:v}));
    const lvL=_el('span','tv-ds-label'); lvL.textContent='水平位';
    lvR.append(lvCb,lvL,_sel([['value','数值'],['percent','百分比']],E.levelFormat||'value',v=>patch({levelFormat:v})));
    p.append(lvR);

    // Label alignment
    const lbR=_el('div','tv-ds-inline-row');
    const lbL=_el('span','tv-ds-label'); lbL.textContent='标签';
    lbR.append(lbL,_sel([['left','左'],['center','中心'],['right','右']],E.labelAlignH||'left',v=>patch({labelAlignH:v})),
      _sel([['top','顶部'],['middle','中部'],['bottom','底部']],E.labelAlignV||'bottom',v=>patch({labelAlignV:v})));
    p.append(lbR);
  }

  /* ---- Channel ---- */
  function _channelStyles(ov,p) {
    const ext=ov.extendData||{};
    const defL=D.DEFAULT_CHANNEL_LEVELS||[
      {r:-0.25,enabled:false,color:'#2962ff',style:'dashed'},
      {r:0,    enabled:true, color:'#2962ff',style:'solid'},
      {r:0.25, enabled:false,color:'#2962ff',style:'dashed'},
      {r:0.5,  enabled:true, color:'#2962ff',style:'dashed'},
      {r:0.75, enabled:false,color:'#2962ff',style:'dashed'},
      {r:1,    enabled:true, color:'#2962ff',style:'solid'},
      {r:1.25, enabled:false,color:'#2962ff',style:'dashed'},
    ];
    const levels=JSON.parse(JSON.stringify(Array.isArray(ext.channelLevels)?ext.channelLevels:defL)).map(lv=>({
      r:Number(lv.r??lv.value??0),
      enabled:lv.enabled!==undefined?lv.enabled!==false:lv.visible!==false,
      color:lv.color||'#2962ff',
      style:lv.style||lv.lineStyle||'solid',
    }));
    let E=JSON.parse(JSON.stringify(ext));
    function patch(x){Object.assign(E,x);_live(E);}
    for(let i=0;i<levels.length;i++){
      const lv=levels[i], isMain=(lv.r===0||lv.r===1);
      const row=_el('div','tv-ds-ch-row');
      row.append(isMain?Object.assign(_el('span','tv-ds-ch-spacer'),{}):_checkbox(!!lv.enabled,v=>{levels[i].enabled=v;patch({channelLevels:levels});}));
      const nI=_el('input'); nI.type='number'; nI.className='tv-ds-ch-num'; nI.value=lv.r; nI.step='0.01';
      nI.oninput=()=>{levels[i].r=Number(nI.value);patch({channelLevels:levels});};
      row.append(nI,_swatch(lv.color||'#2962ff',c=>{levels[i].color=c;patch({channelLevels:levels});}),
        _lsSel(lv.style||'solid',v=>{levels[i].style=v;patch({channelLevels:levels});}));
      p.append(row);
    }
    p.append(_row('延伸',_sel([['none','不要扩大'],['right','向右延长线'],['left','向左延长线'],['both','双向延长线']],E.extend||'both',v=>patch({extend:v}))));
    const bgR=_el('div','tv-ds-inline-row');
    const bgCb=_checkbox(E.showBackground!==false,v=>patch({showBackground:v}));
    const bgL=_el('span','tv-ds-label'); bgL.textContent='背景';
    const bgSw=_swatch(E.singleColor||E.color||'#2962ff',c=>patch({singleColor:c,color:c})); bgSw.classList.add('tv-ds-checker-swatch');
    const bgA=_alphaSlider(_fillOpacity(E,0.10),v=>patch({fillAlpha:Math.round(v*100)}));
    bgR.append(bgCb,bgL,bgSw,bgA); p.append(bgR);
  }

  /* ---- Path ---- */
  function _pathStyles(ov,p) {
    const E=JSON.parse(JSON.stringify(ov.extendData||{}));
    const st=D.resolveStyle(ov);
    function patch(x){Object.assign(E,x);_live(E);}
    p.append(_row('颜色',_swatch(st.color,c=>patch({color:c}))));
    p.append(_row('线宽',_wSel(st.lineWidth,w=>patch({lineWidth:w}))));
    p.append(_row('线型',_lsSel(st.lineStyle,v=>patch({lineStyle:v}))));
    const markers=D.PATH_MARKERS.map(({id,label})=>[id,label]);
    const end=_sel(markers,E.endMarker||(ov.name==='tvPath'?'arrow':'none'),v=>patch({endMarker:v}));
    end.setAttribute('aria-label','终点符号');
    p.append(_row('终点符号',end));
    const start=_sel(markers,E.startMarker||'none',v=>patch({startMarker:v}));
    start.setAttribute('aria-label','起点符号');
    p.append(_row('起点符号',start));
    const size=_numInput(E.markerSize??10,6,18,1,v=>patch({markerSize:Math.max(6,Math.min(18,v))}));
    size.setAttribute('aria-label','符号大小');
    p.append(_row('符号大小',size));
    p.append(_checkRow('显示折点圆点',!!E.nodeMarker,v=>patch({nodeMarker:v})));
  }

  /* ---- Default ---- */
  function _defaultStyles(ov,p) {
    const ext=ov.extendData||{}; let E=JSON.parse(JSON.stringify(ext));
    function patch(x){Object.assign(E,x);_live(E);}
    p.append(_row('颜色',_swatch(E.color||'#2962ff',c=>patch({color:c}))));
    p.append(_row('线宽',_wSel(E.lineWidth||1.5,w=>patch({lineWidth:w}))));
    p.append(_row('线型',_lsSel(E.lineStyle||'solid',v=>patch({lineStyle:v}))));
    if(SHAPE_TOOLS.has(ov.name)){
      const fR=_el('div','tv-ds-inline-row');
      const fL=_el('span','tv-ds-label'); fL.textContent='背景';
      fR.append(_checkbox(E.showBackground!==false,v=>patch({showBackground:v})),fL,
        _swatch(E.fillColor||E.bgColor||E.color||'#2962ff',c=>patch({fillColor:c})),
        _alphaSlider(_fillOpacity(E),v=>patch({fillAlpha:Math.round(v*100)})));
      p.append(fR);
    }
    const isLine=!SHAPE_TOOLS.has(ov.name)&&!TEXT_TOOLS.has(ov.name);
    if(isLine){
      p.append(_checkRow('向左延伸',!!E.extendLeft,v=>patch({extendLeft:v})));
      p.append(_checkRow('向右延伸',!!E.extendRight,v=>patch({extendRight:v})));
      p.append(_checkRow('显示价格标签',E.showPrice!==false,v=>patch({showPrice:v})));
      p.append(_checkRow('显示涨跌统计',!!E.showStats,v=>patch({showStats:v})));
    }
  }

  /* ---- Position ---- */
  function _positionStyles(ov,p) {
    const ext=ov.extendData||{}; let E=JSON.parse(JSON.stringify(ext));
    function patch(x){Object.assign(E,x);_live(E);}
    p.append(_row('入场颜色',_swatch(E.entryColor||'#2962ff',c=>patch({entryColor:c}))));
    p.append(_row('止盈颜色',_swatch(E.profitColor||'#089981',c=>patch({profitColor:c}))));
    p.append(_row('止损颜色',_swatch(E.stopColor||'#f23645',c=>patch({stopColor:c}))));
    p.append(_row('透明度',_alphaSlider(_fillOpacity(E,0.16),v=>patch({fillAlpha:Math.round(v*100)}))));
    p.append(_checkRow('紧凑标签',!!E.compactLabels,v=>patch({compactLabels:v})));
  }

  /* ---- Volume / VWAP ---- */
  function _volumeStyles(ov,p) {
    const ext=ov.extendData||{}; let E=JSON.parse(JSON.stringify(ext));
    function patch(x){Object.assign(E,x);_live(E);}
    p.append(_row('价格档数',_numInput(E.vpRows||24,10,100,1,v=>patch({vpRows:v}))));
    p.append(_row('价值区比例',_numInput(E.vaPct||70,50,90,1,v=>patch({vaPct:v}))));
    p.append(_row('POC线颜色',_swatch(E.pocColor||'#ff9800',c=>patch({pocColor:c}))));
    p.append(_row('阳柱颜色',_swatch(E.upColor||'#089981',c=>patch({upColor:c}))));
    p.append(_row('阴柱颜色',_swatch(E.downColor||'#f23645',c=>patch({downColor:c}))));
    p.append(_checkRow('VWAP标准差带',!!E.showBands,v=>patch({showBands:v})));
  }

  /* ---- Sticker ---- */
  function _stickerStyles(ov,p) {
    const ext=ov.extendData||{}; let E=JSON.parse(JSON.stringify(ext));
    function patch(x){Object.assign(E,x);_live(E);}
    const grid=_el('div','tv-ds-sticker-grid');
    for(const def of D.STICKER_DEFS){
      const btn=_btn('tv-ds-sticker-btn'+(E.stickerId===def.id?' on':'')); btn.title=def.label||def.id;
      btn.innerHTML=D.iconSvg(`tvSticker_${def.id}`,24)||def.id;
      btn.onclick=()=>{for(const b of grid.querySelectorAll('.tv-ds-sticker-btn'))b.classList.remove('on');btn.classList.add('on');patch({stickerId:def.id});};
      grid.append(btn);
    }
    p.append(grid);
    const szR=_el('div','tv-ds-inline-row'); const szL=_el('span','tv-ds-label'); szL.textContent='尺寸';
    const rng=_el('input'); rng.type='range'; rng.className='tv-ds-size-rng'; rng.min='16'; rng.max='48'; rng.step='2'; rng.value=E.stickerSize||28;
    rng.oninput=()=>patch({stickerSize:Number(rng.value)}); szR.append(szL,rng); p.append(szR);
    p.append(_row('颜色',_swatch(E.color||'#2962ff',c=>patch({color:c}))));
  }
  /* ================================================================= Text Tab ================================================================= */
  function _textTab(ov,p) {
    const ext=ov.extendData||{}; let E=JSON.parse(JSON.stringify(ext));
    const centered=['tvRect','tvCircle','tvEllipse','tvTriangle'].includes(ov.name);
    function patch(x){Object.assign(E,x);_live(E);}
    const ta=_el('textarea','tv-ds-textarea'); ta.value=E.text||''; ta.rows=4;
    ta.oninput=()=>patch({text:ta.value}); p.append(ta);
    p.append(_row('字号',_numInput(E.fontSize||(centered?12:14),10,24,1,v=>patch({fontSize:v}))));
    const fmtR=_el('div','tv-ds-inline-row'); const fmtL=_el('span','tv-ds-label'); fmtL.textContent='字体样式';
    const boldBtn=_btn('tv-ds-fmt-btn'+(E.bold?' on':'')); boldBtn.textContent='B'; boldBtn.style.fontWeight='bold';
    boldBtn.onclick=()=>{E.bold=!E.bold;boldBtn.classList.toggle('on',E.bold);patch({bold:E.bold});};
    const italicBtn=_btn('tv-ds-fmt-btn'+(E.italic?' on':'')); italicBtn.textContent='I'; italicBtn.style.fontStyle='italic';
    italicBtn.onclick=()=>{E.italic=!E.italic;italicBtn.classList.toggle('on',E.italic);patch({italic:E.italic});};
    const fmtCtrl=_el('div','tv-ds-ctrl'); fmtCtrl.append(boldBtn,italicBtn);
    fmtR.append(fmtL,fmtCtrl); p.append(fmtR);
    p.append(_row('文字颜色',_swatch(E.textColor||(centered?D.resolveStyle(ov).color:'#131722'),c=>patch({textColor:c}))));
    p.append(_checkRow('背景填充',!!E.textBg,v=>patch({textBg:v})));
    if(E.textBg) p.append(_row('背景颜色',_swatch(E.textBgColor||'#ffffff',c=>patch({textBgColor:c}))));
    p.append(_row('水平对齐',_sel([['left','左'],['center','中'],['right','右']],E.textAlignH||(centered?'center':'left'),v=>patch({textAlignH:v}))));
    p.append(_row('垂直对齐',_sel([['top','顶'],['middle','中'],['bottom','底']],E.textAlignV||(centered?'middle':'top'),v=>patch({textAlignV:v}))));
  }

  /* ================================================================= Coords Tab ================================================================= */
  function _coordsTab(ov,p) {
    const pts=ov.points||[];
    if(!pts.length){const msg=_el('p','tv-ds-empty');msg.textContent='该图形暂无坐标点。';p.append(msg);return;}
    for(let i=0;i<pts.length;i++){
      const pt=pts[i]; if(!pt||!Number.isFinite(pt.value)) continue;
      const sec=_el('div','tv-ds-coord-sec');
      const lbl=_el('div','tv-ds-coord-lbl'); lbl.textContent=`P${i+1}`; sec.append(lbl);
      const pI=_el('input'); pI.type='number'; pI.className='tv-ds-coord-price'; pI.value=pt.value; pI.step='0.001'; pI.placeholder='价格';
      const tI=_el('input'); tI.type='datetime-local'; tI.className='tv-ds-coord-time';
      if(pt.timestamp) tI.value=_tsToInput(pt.timestamp);
      function mkApply(idx,pi,ti){
        return ()=>{
          const chart=CS.getChart(); if(!chart||!_ovId) return;
          const cur=chart.getOverlayById(_ovId); if(!cur) return;
          const newPts=JSON.parse(JSON.stringify(cur.points||[])); if(!newPts[idx]) return;
          newPts[idx].value=Number(pi.value)||newPts[idx].value;
          if(ti.value) newPts[idx].timestamp=_inputToTs(ti.value);
          CS.updateOverlay(_ovId,{points:newPts});
        };
      }
      const apply=mkApply(i,pI,tI); pI.onchange=apply; tI.onchange=apply;
      const cRow=_el('div','tv-ds-coord-row'); cRow.append(pI,tI); sec.append(cRow); p.append(sec);
    }
  }

  /* ================================================================= Visibility Tab ================================================================= */
  function _visibilityTab(ov,p) {
    const info = document.createElement('p');
    info.className = 'tv-drawing-visibility-info';
    info.textContent = CS.getDrawingMtfSync?.()
      ? '已开启多周期同步：取消勾选可在对应周期隐藏此画线'
      : '当前为单周期独立模式：开启左侧“多周期同步”可跨周期共享';
    p.append(info);
    const ext=ov.extendData||{};
    const vis={m:true,h:true,d:true,w:true,M:true,...(ext.visibility&&typeof ext.visibility==='object'&&!Array.isArray(ext.visibility)?ext.visibility:{})};
    const groups=[
      {key:'m',label:'分钟'},
      {key:'h',label:'小时'},
      {key:'d',label:'日线'},
      {key:'w',label:'周线'},
      {key:'M',label:'月 / 年'},
    ];
    function patchVis(){_live({visibility:{...vis}});CS.syncOverlayVisibility?.();}
    for(const g of groups){
      p.append(_checkRow(g.label,vis[g.key]!==false,checked=>{
        vis[g.key]=checked;
        patchVis();
      }));
    }
  }

  /* ================================================================= Template Menu ================================================================= */
  function _tplMenu(evt,ov,bodyEl) {
    const existing=document.getElementById('tv-ds-tpl-pop'); if(existing){existing.remove();return;}
    const menu=_el('div','tv-ds-tpl-menu'); menu.id='tv-ds-tpl-pop';
    const chart=CS.getChart(); const cur=_ovId?chart?.getOverlayById(_ovId):null; const E=cur?.extendData||{};
    function close(){menu.remove();}
    function item(label,fn,danger){
      const b=_btn('tv-ds-tpl-item'+(danger?' danger':'')); b.textContent=label;
      b.onclick=()=>{close();fn();}; menu.append(b);
    }
    item('另存为模板…',()=>{const n=(prompt('模板名称：')||'').trim();if(!n)return;saveTemplate(ov.name,n,E);});
    item('设为该工具默认样式',()=>{saveToolDefault(ov.name,E);CS.setStatus?.('已设为该工具默认样式');});
    item('应用默认',()=>{
      const def=getToolDefault(ov.name); if(!def)return;
      _live(def);
      const up=chart?.getOverlayById(_ovId); if(up)_renderBody(up,bodyEl);
    });
    menu.append(_sep());
    const allT=rdTpl(); const toolT=allT[ov.name]||{};
    for(const [nm,td] of Object.entries(toolT)){
      const row=_el('div','tv-ds-tpl-row');
      const ab=_btn('tv-ds-tpl-apply'); ab.textContent=nm;
      ab.onclick=()=>{close();applyTemplate(_ovId,td);const up=chart?.getOverlayById(_ovId);if(up)_renderBody(up,bodyEl);};
      const db=_btn('tv-ds-tpl-del'); db.textContent='×'; db.title='删除此模板';
      db.setAttribute('aria-label',`删除模板 ${nm}`);
      db.onclick=()=>{close();const d=rdTpl();if(d[ov.name])delete d[ov.name][nm];svTpl(d);};
      row.append(ab,db); menu.append(row);
    }
    menu.append(_sep());
    item('恢复出厂默认',()=>resetToolDefault(ov.name),true);
    const rect=evt.currentTarget.getBoundingClientRect();
    menu.style.cssText=`position:fixed;left:${rect.left}px;bottom:${innerHeight-rect.top+4}px;z-index:${Number(getComputedStyle(document.documentElement).getPropertyValue('--z-palette').trim())||92}`;
    _dlg.append(menu);
    setTimeout(()=>{document.addEventListener('pointerdown',function h(e){if(!menu.contains(e.target)){menu.remove();document.removeEventListener('pointerdown',h);}});},0);
  }

  /* ================================================================= Inline rename ================================================================= */
  function _inlineRename(ov,titleSpan,btn) {
    const inp=_el('input','tv-ds-rename-inp'); inp.type='text'; inp.value=titleSpan.textContent;
    titleSpan.replaceWith(inp); btn.style.display='none'; inp.focus(); inp.select();
    function done(){const v=inp.value.trim()||(D.TOOLS_META[ov.name]?.label||ov.name);inp.replaceWith(titleSpan);titleSpan.textContent=v;btn.style.display='';_live({title:v});}
    inp.onblur=done;
    inp.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();inp.blur();}if(e.key==='Escape'){inp.value=titleSpan.textContent;inp.blur();}};
  }
  /* ================================================================= Widget builders ================================================================= */
  function _el(tag,cls){const e=document.createElement(tag);if(cls)e.className=cls;return e;}
  function _btn(cls,title){const b=_el('button',cls);b.type='button';if(title)b.title=title;return b;}
  function _sep(){return _el('div','tv-ds-sep');}

  function _checkbox(checked,onChange){
    const cb=_el('input'); cb.type='checkbox'; cb.className='tv-ds-cb'; cb.checked=!!checked;
    cb.onchange=()=>onChange(cb.checked); return cb;
  }
  function _swatch(color,onChange){
    const wrap=_el('label','tv-ds-swatch'); wrap.style.background=color||'#2962ff';
    const inp=_el('input'); inp.type='color'; inp.className='tv-ds-swatch-inp'; inp.value=D.normalizeHex(color,'#2962ff');
    inp.oninput=()=>{wrap.style.background=inp.value;onChange(D.normalizeHex(inp.value));};
    wrap.append(inp); return wrap;
  }
  function _lsSel(cur,onChange){
    const wrap=_el('div','tv-ds-ls');
    for(const [v,title,da] of [['solid','实线',''],['dashed','虚线','4 3'],['dotted','点线','1.5 2.5']]){
      const btn=_btn('tv-ds-ls-btn'+(cur===v?' on':'')); btn.title=title;
      btn.innerHTML=`<svg width="26" height="12" viewBox="0 0 26 12" fill="none"><line x1="2" y1="6" x2="24" y2="6" stroke="currentColor" stroke-width="1.5"${da?` stroke-dasharray="${da}"`:''}/></svg>`;
      btn.onclick=()=>{for(const b of wrap.children)b.classList.remove('on');btn.classList.add('on');onChange(v);};
      wrap.append(btn);
    }
    return wrap;
  }
  function _wSel(cur,onChange){
    const wrap=_el('div','tv-ds-ws');
    for(const w of [1,2,3,4]){
      const btn=_btn('tv-ds-ws-btn'+(Math.round(cur||1)===w?' on':''));
      btn.innerHTML=`<svg width="26" height="12" viewBox="0 0 26 12" fill="none"><line x1="2" y1="6" x2="24" y2="6" stroke="currentColor" stroke-width="${w}"/></svg>`;
      btn.title=`${w}px`;
      btn.onclick=()=>{for(const b of wrap.children)b.classList.remove('on');btn.classList.add('on');onChange(w);};
      wrap.append(btn);
    }
    return wrap;
  }
  function _sel(opts,cur,onChange){
    const sel=_el('select','tv-ds-sel');
    for(const [v,l] of opts){const o=_el('option');o.value=v;o.textContent=l;if(v===cur)o.selected=true;sel.append(o);}
    sel.onchange=()=>onChange(sel.value); return sel;
  }
  function _numInput(val,min,max,step,onChange){
    const inp=_el('input','tv-ds-num'); inp.type='number'; inp.value=val??'';
    if(min!=null)inp.min=min; if(max!=null)inp.max=max; if(step!=null)inp.step=step;
    inp.oninput=()=>onChange(Number(inp.value)); return inp;
  }
  function _alphaSlider(val,onChange){
    const wrap=_el('div','tv-ds-alpha');
    const chk=_el('div','tv-ds-alpha-chk');
    const fill=_el('div','tv-ds-alpha-fill'); fill.style.opacity=val??0.5;
    const rng=_el('input'); rng.type='range'; rng.className='tv-ds-alpha-rng';
    rng.min='0'; rng.max='1'; rng.step='0.01'; rng.value=val??0.5;
    rng.oninput=()=>{fill.style.opacity=rng.value;onChange(Number(rng.value));};
    chk.append(fill,rng); wrap.append(chk); return wrap;
  }
  function _row(label,...ctrls){
    const row=_el('div','tv-ds-row'); const lbl=_el('span','tv-ds-label'); lbl.textContent=label;
    const ctrl=_el('div','tv-ds-ctrl'); ctrl.append(...ctrls); row.append(lbl,ctrl); return row;
  }
  function _checkRow(label,checked,onChange){
    const row=_el('label','tv-ds-check-row');
    const cb=_checkbox(checked,onChange); const lbl=_el('span','tv-ds-label'); lbl.textContent=label;
    row.append(cb,lbl); return row;
  }

  /* ================================================================= Public API ================================================================= */
  function getToolDefault(toolName){return rdDef()[toolName]||null;}
  function listTemplates(toolName){return Object.entries(rdTpl()[toolName]||{}).map(([name,data])=>({name,data}));}
  function applyTemplate(overlayId,tpl){
    const chart=CS.getChart(); if(!chart||!overlayId) return;
    const cur=chart.getOverlayById(overlayId); if(!cur) return;
    _resetDefaultFor=null;
    CS.updateOverlay(overlayId,_stylePatch(cur,tpl));
  }
  function saveTemplate(toolName,tplName,extendData){
    const all=rdTpl(); if(!all[toolName])all[toolName]={};
    all[toolName][tplName]=sanitizeToolDefault(extendData); svTpl(all);
  }
  function saveToolDefault(toolName,extendData){const d=rdDef();d[toolName]=sanitizeToolDefault(extendData);svDef(d);_resetDefaultFor=null;}
  function resetToolDefault(toolName){const d=rdDef();delete d[toolName];svDef(d);_resetDefaultFor=toolName;}

  window.ChartSiteDrawingSettings={open,getToolDefault,listTemplates,applyTemplate,saveTemplate,saveToolDefault,sanitizeToolDefault,syncFromServer:syncPrefsFromServer,updateMtfSyncPref};
  window.addEventListener('storage', event => {
    if (event.key === DEFAULTS_KEY || event.key === TEMPLATES_KEY || event.key === PREFS_META_KEY || event.key === MTF_SYNC_KEY) {
      prefsUpdatedAt = readPrefsUpdatedAt();
      try {
        const stored = JSON.parse(localStorage.getItem(MTF_SYNC_KEY) || 'null');
        if (typeof stored === 'boolean') mtfSyncPref = stored;
      } catch (_) {}
      if (event.key === MTF_SYNC_KEY && mtfSyncPref !== CS.getDrawingMtfSync?.()) {
        CS.setDrawingMtfSync(mtfSyncPref, { fromPrefsSync: true });
      }
      syncPrefsFromServer();
    }
  });
  syncPrefsFromServer();
})();
