import {errorText} from './error-presentation.mjs';
import {localizedAttribute, appendLocalized, replaceLocalized} from './localization-bindings.mjs';

import {restoreMessageError, messageError} from './localized-error.mjs';
import {t as interfaceText} from './localization.mjs';

import {lassoBounds,lassoContains,selectionStores} from './drawing-lasso.mjs';
import {quickBarMarkup,paletteMarkup} from './drawing-view.mjs';
import {recentColors,setRecentColors,rememberColor as rememberRecentColor,saveColor,subscribePalette} from './color-palette.mjs';
import {SLIDERS,installDrawingSliders,refreshSliders,formatSlider,displayValue} from './drawing-sliders.mjs';
import {WetInk} from './drawing-wet-ink.mjs';
import {installPressureCurve} from './drawing-pressure-curve.mjs';
import {maskValue,lassoMask,rectPoints,ellipsePoints,combineMasks,invertMask,rectMask,maskEdges,pointFilterWork} from './drawing-pixels.mjs';
import {STARTER_BRUSH,STARTER_ERASER,brushFile,brushSize,brushValue,dabRadius,paintsAtRest,parseBrushFile,plainBrush,pressureMap,withSize,withValue} from './drawing-brush.mjs';
import {BrushLibrary} from './drawing-brush-library.mjs';
import {openBrushEditor} from './drawing-brush-editor.mjs';
import {EVENT,Stabilizer,StrokePath} from './drawing-stabilizer.mjs';
import {BrushPath,loadDrawingEngine,paintStroke} from './engine/engine-drawing.mjs';
import {drawingMetadata,migrateDrawingFigure,isDrawingLayer,drawingPixelMatrix,inversePoint,transformPoint,DRAWING_MAX_PIXELS,FILL_SOURCE_MAX_PIXELS} from './drawing-model.mjs';
import {TILE,tileKey,parseTileKey,TileStore} from './drawing-tiles.mjs';
import {drawingBarrier,drawingResourcesFor} from './drawing-resources.mjs';
import {drawingCelPrefetch,drawingCelDistances} from './drawing-cel-prefetch.mjs';
import {applyLayerOrder} from './layers.mjs';
import {createFrame} from './demo.mjs';
import {screenToWorld,worldToScreen} from './renderer-geometry.mjs';
import {TRANSFORM_BYTES,transformSupportBounds,tileIntersects,inverseMatrix,multiplyMatrix,indexedTileCoverage} from './drawing-transform.mjs';
import {validatePixelClipboard} from './drawing-clipboard.mjs';
import {selectionMatrix,selectionTiles,selectionPresenter} from './drawing-selection.mjs';
import {installCanvasPinch} from './canvas-pinch.mjs';
import {nextFigureTypeId, hasDrawingFigures} from './figure-types.mjs';
import {withRecords} from './lazy-table.mjs';
import {parseColor, hexColor} from './paint.mjs';

const rgbOf = value => { try { return parseColor(value).color; } catch { return [37, 37, 37]; } };

const pointerSample=e=>({clientX:e.clientX,clientY:e.clientY,pressure:e.pressure,pointerType:e.pointerType,timeStamp:e.timeStamp,button:e.button,buttons:e.buttons,shiftKey:e.shiftKey,altKey:e.altKey,ctrlKey:e.ctrlKey,metaKey:e.metaKey,tiltX:e.tiltX,tiltY:e.tiltY,twist:e.twist});
const yieldToInput=()=>globalThis.scheduler?.yield?globalThis.scheduler.yield():new Promise(resolve=>setTimeout(resolve,0));
const previewItems=new WeakMap();
// What the brush and the eraser each remember.
const brushKeys=['preset','brush','size','opacity','hardness','alphaLock','colorize'];
const brushOf=({id,settings})=>({preset:id,brush:settings,size:brushSize(settings),hardness:brushValue(settings,'hardness')});
// Settings edited as percentages in the inspector.
const PERCENT_SETTINGS=['opacity','hardness','stabilization'];
/** A floating selection that moved, scaled, rotated or flipped. */
export const moved=s=>Boolean(s&&(s.dx||s.dy||s.scale!==1||s.angle||(s.fx??1)!==1||(s.fy??1)!==1));
const FILTER_LABELS={blur:'Blur drawing',hsl:'Adjust hue and saturation',brightness:'Adjust brightness and contrast',invert:'Invert colours'};
// Actions that keep (or act on) the pixel selection instead of applying it first.
const SELECTION_ACTIONS=['filter-blur','filter-hsl','filter-brightness','filter-invert','swap-colors','edit-brush','save-preset','import-brush','export-brush','delete-preset','flip-selection-x','flip-selection-y','copy-pixels','cut-pixels','delete-pixels','apply-selection','cancel-selection','select-all','invert-selection','deselect','fill-selection'];
const PAINT_TOOLS=['brush','eraser','fill','shape'];
// Input samples one stroke may queue: minutes of 240 Hz pen input.
const MAX_STROKE_SAMPLES=65536;
// What one batch may cost the worker, in pixels its dabs cover: a few milliseconds of paint.
const BATCH_PIXELS=2e6;
const unionRects=(a,b)=>{if(!a)return b?{...b}:null;if(!b)return{...a};const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);return{x,y,width:Math.max(a.x+a.width,b.x+b.width)-x,height:Math.max(a.y+a.height,b.y+b.height)-y};};
/** The lasso's points as a curve through the points halfway between them, as the brush runs. */
function smoothOutline(points){
  if(points.length<4)return points;
  const out=[points[0]];
  for(let i=1;i<points.length-1;i++){
    const a=points[i-1],b=points[i],c=points[i+1],p={x:(a.x+b.x)/2,y:(a.y+b.y)/2},q={x:(b.x+c.x)/2,y:(b.y+c.y)/2};
    for(const t of [.25,.5,.75,1]){const u=1-t;out.push({x:u*u*p.x+2*u*t*b.x+t*t*q.x,y:u*u*p.y+2*u*t*b.y+t*t*q.y});}
  }
  out.push(points.at(-1));return out;
}
export class DrawingController {
  constructor({editor,state,overlay,viewport,onRender,onOverlayRender=onRender,onView=()=>{},onUI,onError,onStatus,beforeEdit,artwork,getTimeline,getClipboard,sampleColor,fingerDrawing=()=>'never'}) {
    // Whether a finger draws (docs/TOUCH.md): 'auto' until a pen is used, 'always', or 'never' (a finger pans).
    // The app answers 'never' for Automatic outside the touch interface.
    this.fingerDrawing=fingerDrawing;this.penSeen=false;
    // Dab shapes, the brush samples and the preset thumbnails come from the drawing raster
    // engine; the interface that shows them is built again once it has loaded here.
    loadDrawingEngine().then(()=>{if(this.disposed)return;this.previewCache=null;this.onUI();},error=>{if(!this.disposed)onError(error);});
    Object.assign(this,{editor,state,overlay,viewport,onRender,onUI,onError,onStatus,beforeEdit,artwork,getTimeline,getClipboard,sampleColor,settings:{...brushOf(STARTER_BRUSH),opacity:1,alphaLock:false,colorize:false,stabilization:0,stabilizerMode:'average',color:'#252525',filterRadius:4,hue:0,saturation:0,lightness:0,brightness:0,contrast:0,mirrorX:false,mirrorY:false,selectShape:'lasso',shapeKind:'rect',shapeFill:false,color2:'#ffffff',resolution:2,filter:'smooth',length:1,tolerance:16,expansion:1,gap:0,sampleAll:false},sequence:0,strokeId:0,sessions:new Map(),strokeStats:{batches:0,maxQueueDepth:0,lastRoundTripMs:0}});
    // Recent colours are the shared palette's (color-palette.mjs), so every
    // picker offers what was painted; the property keeps Draw's old name and
    // stays out of the brush library's saved JSON.
    this.library=Object.defineProperty(new BrushLibrary(),'recent',{get:recentColors,set:setRecentColors,enumerable:false});
    if(typeof document!=='undefined'&&typeof fetch==='function')this.library.load().then(()=>{if(!this.disposed)this.onUI();},error=>{if(!this.disposed)onError(error);});
    this.onOverlayRender=onOverlayRender;this.onView=onView;
    this.panel=document.getElementById('inspector');
    const events=this.events=new AbortController(),opts={signal:events.signal};
    this.touchNavigation=installCanvasPinch({overlay,viewport,signal:events.signal,
      enabled:()=>this.active&&!state.playing&&this.penPointerId==null&&performance.now()-(this.lastPen??-Infinity)>=700,
      getView:()=>state.view,
      toLocal:event=>{const r=this.viewRect();return {x:(event.clientX-r.left)*r.clientWidth/r.width,y:(event.clientY-r.top)*r.clientHeight/r.height};},
      setView:view=>{Object.assign(state.view,view);this.onView();this.onRender();},
      onStart:()=>{if(this.gesture?.kind==='pan')this.finish({navigation:false});else this.cancel({navigation:false});this.onRender();},
      onEnd:()=>this.onRender(),
    });
    // The inspector and the canvas quick bar share click, change and slider handling.
    for(const root of [this.panel,this.quickBar=this.createQuickBar()]){
      root.addEventListener('click',event=>this.handleClick(event),opts);
      root.addEventListener('change',event=>{if(event.target.dataset.drawSetting)this.run(()=>this.change(event));},opts);
      installDrawingSliders(root,{get:key=>this.settings[key],set:(key,value)=>this.setSetting(key,value),end:()=>{this.sliderEnded();},signal:events.signal,wheel:root===this.quickBar});
    }
    // The pen pressure curve is global and persists with the brush library.
    installPressureCurve(this.panel,{get:()=>this.library.pressureCurve,set:curve=>{this.library.pressureCurve=curve;this.paintPreview(this.panel);},end:()=>this.saveLibrary(),signal:events.signal});
    // Every UI refresh also refreshes the quick bar, coalesced per frame.
    const ui=this.onUI;this.onUI=()=>{ui();this.queueQuickBar();};
    // The colour rail follows the palette: its view, recent colours and the project's colours.
    const unsubscribe=subscribePalette(()=>{if(this.active)this.onUI();});events.signal.addEventListener('abort',unsubscribe,{once:true});
    editor.addEventListener('change',event=>{if(event.detail?.palette&&this.active)this.queueQuickBar();},opts);
    // pointerrawupdate delivers pen samples as they arrive instead of aligned
    // to the next frame; pointermove still drives everything else and remains
    // the fallback where raw updates are unavailable.
    const raw=typeof window!=='undefined'&&'onpointerrawupdate' in window?[['pointerrawupdate',e=>this.rawMove(e)]]:[];
    for(const [name,handler] of [['pointerdown',e=>this.down(e)],['pointermove',e=>this.move(e)],...raw,['pointerup',e=>this.up(e)],['pointercancel',e=>this.up(e)],['lostpointercapture',e=>this.up(e)]])overlay.addEventListener(name,event=>{
      if(!this.active)return;
      if(event.pointerType==='pen'){
        this.lastPen=performance.now();
        if(event.type==='pointerdown')this.penPointerId=event.pointerId;
        else if(['pointerup','pointercancel','lostpointercapture'].includes(event.type))this.penPointerId=null;
      }
      // The shared viewport owns the entire pan gesture, including moves whose
      // button is -1 and release after Space has already been lifted.
      if(state.drag?.kind==='pan')return;
      if(event.type==='pointerdown'&&(event.button===1||state.space||this.tool==='pan')){this.finish();return;}
      if(!this.gesture&&(this.tool==='pan'||state.space||event.button===1||event.buttons&4))return;
      // Right-click opens the pop-up palette for painting tools, as in Krita.
      if(event.type==='pointerdown'&&event.button===2&&!this.gesture&&PAINT_TOOLS.includes(this.tool)){event.stopImmediatePropagation();event.preventDefault();this.openPalette(event.clientX,event.clientY);return;}
      if(event.type==='pointerdown'&&(event.button!==0&&event.button!==5||state.playing))return;
      event.stopImmediatePropagation();event.preventDefault();this.run(()=>handler(event));
    },{...opts,capture:true});
    overlay.addEventListener('contextmenu',event=>{if(this.active&&PAINT_TOOLS.includes(this.tool)){event.preventDefault();event.stopImmediatePropagation();}},{...opts,capture:true});
    document.addEventListener('pointerdown',event=>{if(this.palette&&!this.palette.hidden&&!this.palette.contains(event.target)&&event.button!==2)this.closePalette();},{...opts,capture:true});
    document.addEventListener('keydown',event=>{if(event.key==='Escape'&&this.palette&&!this.palette.hidden){event.stopImmediatePropagation();event.preventDefault();this.closePalette();}},{...opts,capture:true});
    // Leaving the window ends the gesture but keeps its ink.
    window.addEventListener('blur',()=>{this.penPointerId=null;this.touchNavigation.cancel();if(this.gesture)this.finish();},opts);
    // The brush ring tracks the last move; it must not linger once the pointer leaves.
    overlay.addEventListener('pointerleave',()=>{if(this.cursor){this.cursor=null;this.onOverlayRender();}},opts);
    editor.addEventListener('change',event=>{
      const kind=event.detail.kind;
      if(['document','seek','history'].includes(kind))this.touchNavigation.cancel();
      if(kind==='document'){this.cancel();this.selection=null;this.marquee=null;this.bind();}
      if(kind==='seek'){this.finish();if(this.operation?.selection)this.operation.abort.abort();this.cancelSelection();}
      if(kind==='history'){if(!this.operation?.history)this.cancel();this.cancelSelection();}
      if(kind==='document'||kind==='seek')this.prefetchCels();
      if(this.active){this.sync();this.prepareVisible();}
    },opts);
    // Navigation begins before the editor changes its active layer or playhead.
    document.addEventListener('pointerdown',event=>{if(this.gesture&&!overlay.contains(event.target))this.finish();if(this.selection&&event.target.closest?.('.layer-timeline,.sheet-filmstrip'))this.run(()=>this.applySelection());},{...opts,capture:true});
    this.bind();
  }
  get interacting(){return Boolean(this.gesture||this.loading||this.operation||this.touchNavigation?.active);}
  bind({required=false}={}){
    // Resources exist only for reports that carry drawings (or while Draw is
    // open and is about to create one); an animation without drawings must
    // never spawn stores, workers or presenters.
    const report=this.editor.report,owner=drawingResourcesFor(report)??((required||this.active||hasDrawingFigures(report.figure_types))?this.editor.drawingResources:null);
    if(owner===this.owner)return;this.owner=owner;if(!owner)return;
    // A decoded or evicted cel changes its own entry's store and stamp; each
    // cached raster records the entries it painted and repaints only when one
    // of them changes. Clearing every raster re-rasterized all figures and
    // onion skins whenever a neighbouring cel finished decoding.
    owner.onChange=()=>{if(this.selection?.presenter)this.selection.presenter.stamp++;if(this.surfaceVersion!==owner.surfaceVersion){this.surfaceVersion=owner.surfaceVersion;if(this.state.renderer)this.state.renderer.lastGeometry=null;}this.onRender();};owner.onError=this.onError;
    // A floating selection is shown in two parts: the cel without the selected pixels, and the
    // selected pixels through the selection's transform (engine/engine-live-cels.mjs).
    owner.liveSource=entry=>{const s=this.selection;return s&&!s.committing&&drawingMetadata(s.target.figure)?.celId===entry.id?{base:s.remainder,float:{store:s.source,matrix:selectionMatrix(s)}}:null;};
    owner.strokeWorker.onmessage=data=>this.strokeMessage(data);owner.strokeWorker.onerror=error=>{owner.strokeWorker.dispose();this.cancel({workerDead:true});this.onError(error);};
  }
  /** Decode the cel under the playhead plus its two unique neighbours each way
   * so onion skins and scrubs never wait on the decode queue. Neighbours queue
   * first: the bounded decode queue drops stale pending jobs oldest-first, so
   * the current cel always survives a burst of seeks. */
  prefetchCels(){
    const owner=this.owner;if(!owner||owner.disposed)return;
    // Eviction keeps cels near the playhead; computed lazily when memory is tight.
    owner.distances=()=>drawingCelDistances(this.editor);
    const found=drawingCelPrefetch(this.editor,this.editor.activeLayerId);if(!found)return;
    const miss=error=>{if(error.name!=='AbortError')this.onError(error);};
    for(const figure of found.neighbors)owner.surface(figure).catch(miss);
    if(found.current)owner.surface(found.current).catch(miss);
  }
  run(operation){try{const result=operation();if(result?.catch)result.catch(error=>{this.cancel();if(error.name!=='AbortError')this.onError(error);});return result;}catch(error){this.cancel();this.onError(error);}}
  /** Commands wait for the pixel transaction, not PNG publication. Seeking
   * may update the view meanwhile; the stroke still owns its original key. */
  settle({selection=false}={}){
    if(this.operation)return this.operation.done.then(()=>this.settle({selection}));
    if(this.loading?.done){const pending=this.loading;pending.released=true;return pending.done.then(()=>this.settle({selection}));}
    const finish=this.finish();if(finish?.then)return finish.then(()=>this.settle({selection}));const stroke=this.gesture?.session?.done;
    if(stroke)return stroke.then(()=>this.settle({selection}));
    return this.selection?.committing??(selection?this.applySelection():null);
  }
  /** One pixel transaction owns worker work and its target until publication.
   * Navigation/save barriers await it; Escape terminates it without publishing. `quiet` shows no message: a lasso
   * fill is as frequent as a stroke. */
  pixelOperation(label,operation,{selection=false,labelKey,quiet=false}={}){
    if(this.operation)return this.operation.done.then(()=>this.pixelOperation(label,operation,{selection,labelKey,quiet}));
    const owner=this.owner,op={owner,selection,abort:new AbortController()};let revision=this.editor.revision;
    /** The operation's own first edit (a free frame opened) is no reason to stop it. */
    op.rebase=()=>{revision=this.editor.revision;};
    op.check=()=>{if(op.abort.signal.aborted||owner!==this.owner||revision!==this.editor.revision)throw messageError(new DOMException('', 'AbortError'), "errors.drawingController.drawingOperationSuperseded", {});};
    op.reserve=(surface,requested=TRANSFORM_BYTES,headroom=0)=>{op.check();op.copiedBytes=0;owner.hold(op,0);owner.reserve(0,surface);const s=owner.stats;op.maxBytes=Math.min(requested,Math.max(0,owner.hardBudget-s.bytes-s.historyBytes-s.deferredBytes-s.workingBytes-headroom));owner.hold(op,op.maxBytes,surface);};
    op.received=tiles=>owner.hold(op,tiles.reduce((n,t)=>n+(t.pixels?.byteLength??0)+(t.before?.byteLength??0)+(t.after?.byteLength??0)+(t.remaining?.byteLength??0),0));
    this.operation=op;owner.busy=true;const statusParams={label:labelKey?{messageKey:labelKey}:label};if(!quiet)this.onStatus(interfaceText('drawingController.operation', statusParams), 'drawingController.operation', statusParams);this.onRender();
    op.done=Promise.resolve().then(()=>operation(op)).then(value=>{op.succeeded=true;return value;}).finally(()=>{
      owner.hold(op,0);owner.busy=false;if(this.operation===op)this.operation=null;
      if(op.abort.signal.aborted||!op.succeeded)this.loading=null;else this.resumeQueuedPointer();
      this.onRender();
    });
    return op.done;
  }
  async copyWorkerTiles(surface,op,predicate=()=>true,{encoded=false}={}){
    if(!surface?.store)return [];
    const tiles=[];let copied=0;
    for(const tile of surface.store){
      if(!predicate(tile))continue;
      const field=encoded&&tile.png?.byteLength<=65536?'png':'pixels',bytes=tile[field];
      if((op.copiedBytes??0)+bytes.byteLength>op.maxBytes)throw messageError(new Error(''), "errors.drawingController.theOperationExceedsTheDrawingWorkingMemoryLimit", {});
      op.copiedBytes=(op.copiedBytes??0)+bytes.byteLength;
      tiles.push({tx:tile.tx,ty:tile.ty,[field]:bytes.slice().buffer,alphaBounds:tile.alphaBounds});
      if(++copied%128===0){await yieldToInput();op.check();}
    }
    return tiles;
  }
  async commitPixels(target,tiles,label,op){
    const command={kind:'drawing-pixels',celId:drawingMetadata(target.figure).celId,tiles};
    const prepared=await op.owner.prepareChanges(command,'after',{signal:op.abort.signal,checkCurrent:op.check});
    try{
      op.check();const changed=this.editor.commitDrawingPixels(target,tiles,label,prepared);
      // History now owns the reply buffers. Release their transaction hold
      // before background history/publication jobs inspect the budget.
      op.owner.hold(op,0);return changed;
    }finally{prepared?.release();}
  }
  resumeQueuedPointer(){
    const queued=this.loading?.queued?this.loading:null;
    if(queued&&!this.gesture&&!this.operation){this.loading=null;this.run(()=>this.down({...queued.event,samples:queued.samples,released:queued.released}));}
  }
  afterGesture(operation){
    const wait=this.settle({selection:true}),report=this.editor.report;
    return wait?wait.then(()=>{if(report!==this.editor.report)throw messageError(new DOMException('', 'AbortError'), "errors.drawingController.drawingDocumentChanged", {});return operation();}):operation();
  }
  history(direction){
    return this.afterGesture(()=>{
      const command=this.editor.historyPixels(direction),side=direction==='undo'?'before':'after';
      if(!this.owner?.history?.needsLoad(command)&&!this.owner?.needsPreparation(command,side))return this.editor[direction]();
      return this.pixelOperation({messageKey:direction==='undo'?'drawingController.restoringUndo':'drawingController.restoringRedo'},async op=>{op.history=true;return this.editor[direction]({signal:op.abort.signal});});
    });
  }
  /** Clicks on presets, swatches, choices and actions (inspector or quick bar). */
  handleClick(event){
    const preset=event.target.closest('[data-draw-preset]'),action=event.target.closest('[data-draw-action]'),group=event.target.closest('[data-brush-group]'),swatch=event.target.closest('[data-draw-color]'),choice=event.target.closest('[data-draw-choice]');
    if(group){this.library.toggle(group.dataset.brushGroup);this.onUI();return;}
    if(preset)this.chooseBrush(preset.dataset.drawPreset);
    if(swatch){this.settings.color=swatch.dataset.drawColor;this.onUI();this.paintPreview(this.panel);}
    if(choice){const key=choice.dataset.drawChoice,value=choice.dataset.value;this.settings[key]=value==='toggle'?!this.settings[key]:value;this.onUI();this.onRender();}
    if(action?.dataset.drawAction==='toggle-quick-presets'){this.quickPresets=!this.quickPresets;this.queueQuickBar();return;}
    // The rail's + saves the brush colour to the palette shown; +N opens the picker with the whole palette.
    if(action?.dataset.drawAction==='add-palette-color'){try{saveColor(this.settings.color);}catch(error){this.onError(error);}this.onUI();return;}
    if(action?.dataset.drawAction==='open-colors'){action.parentElement?.parentElement?.querySelector('.draw-color-primary')?.click();return;}
    if(action?.dataset.drawAction==='edit-brush'){this.editBrush(action);return;}
    if(action)this.run(()=>this.action(action.dataset.drawAction));
  }
  /** Take up a brush of the library: its size and settings, and its colour when the brush brings one (MyPaint's `restore_color`). */
  chooseBrush(id){
    const found=this.library.find(id);if(!found)return;this.finish();
    Object.assign(this.settings,brushOf(found));
    if(brushValue(found.settings,'restore_color')>0&&this.tool==='brush'){
      const [h,s,v]=['color_h','color_s','color_v'].map(name=>brushValue(found.settings,name)),f=n=>{const k=(n+h*6)%6;return Math.round(255*Math.max(0,Math.min(1,v-v*s*Math.max(0,Math.min(k,4-k,1)))));};
      this.settings.color=hexColor([f(5),f(3),f(1)]);
    }
    this.quickPresets=false;this.onUI();this.brushEditor?.refresh();this.paintPreview(this.panel);
  }
  /** The brush in use with one of its settings changed (the brush editor). Size and hardness have controls of their own. */
  setBrush(brush){
    Object.assign(this.settings,{brush,size:brushSize(brush),hardness:brushValue(brush,'hardness')});
    refreshSliders('size',this.settings.size);refreshSliders('hardness',this.settings.hardness);this.paintPreview(this.panel);this.queueQuickBar();this.onRender();
  }
  /** The brush in use as the sliders leave it. */
  get currentBrush(){const s=this.settings;return withValue(withSize(s.brush,s.size),'hardness',s.hardness);}
  editBrush(anchor){
    if(this.brushEditor){this.brushEditor.close();return;}
    const own=()=>this.library.isOwn(this.settings.preset);
    this.brushEditor=openBrushEditor({anchor,title:{text:interfaceText('drawingView.brushSettings'),key:'drawingView.brushSettings'},get:()=>this.currentBrush,set:brush=>this.setBrush(brush),
      actions:action=>{
        if(action==='revert')this.chooseBrush(this.settings.preset);
        else if(action==='save'&&own()){const {name}=this.library.change(this.settings.preset,{settings:this.currentBrush});this.onUI();this.onStatus(interfaceText('drawingController.brushSaved',{name}),'drawingController.brushSaved',{name});}
        else this.run(()=>this.action(action==='save'?'save-preset':'export-brush'));
      },onClose:()=>{this.brushEditor=null;}});
  }
  /** Set one drawing setting live (sliders, keys, Ctrl-drag). */
  setSetting(key,value){
    this.settings[key]=value;
    if(key==='size'||key==='hardness')this.brushEditor?.refresh();
    refreshSliders(key,value);this.paintPreview(this.panel);
    if(SLIDERS[key]&&['size','opacity','hardness','stabilization'].includes(key))this.hud(`${SLIDERS[key].label} ${formatSlider(key,displayValue(key,value))}`);
    this.onRender();
  }
  sliderEnded(){this.onUI();}
  /** The shared colour picker for the main or second colour. It writes the
   * setting on every drag step and never keeps the input it opened from, so
   * the quick bar, Properties or palette can re-render under it. */
  colorPicker(input){
    const key=input.dataset.drawSetting==='color2'?'color2':'color',value=this.settings[key]??'#ffffff';
    return {anchor:input,title:key==='color2'?interfaceText('drawingController.secondColor'):interfaceText('drawingController.color'), titleKey: (key==='color2' ? 'drawingController.secondColor' : 'drawingController.color'), titleParams: (key==='color2' ? {} : {}),live:true,placement:'below',gradients:false,alpha:false,
      paint:{type:'solid',stops:[{offset:0,color:rgbOf(value),opacity:1}]},
      onChange:paint=>{const hex=hexColor(paint.stops[0].color);if(hex===this.settings[key])return;this.settings[key]=hex;this.paintPreview(this.panel);this.onUI();this.onRender();}};
  }
  /** Keyboard adjustments routed from the hotkey map; true when handled. */
  hotkey(name){
    const s=this.settings;
    if(name==='smaller'||name==='larger'){this.setSetting('size',Math.max(.5,Math.min(2000,s.size*(name==='smaller'?.8:1.25))));this.onUI();return true;}
    if(name==='softer'||name==='harder'){this.setSetting('hardness',Math.max(0,Math.min(1,Math.round((s.hardness+(name==='softer'?-.1:.1))*10)/10)));this.onUI();return true;}
    const opacity=/^opacity-(\d+)$/.exec(name);if(opacity){this.setSetting('opacity',Number(opacity[1])/100);this.onUI();return true;}
    return false;
  }
  /** A transient readout on the canvas for size, opacity and similar changes. */
  hud(text){
    if(!this.active)return;
    const el=this.hudElement??=Object.assign(document.createElement('div'),{className:'drawing-hud',role:'status'});
    if(!el.isConnected)appendLocalized(this.viewport, el);
    el.textContent=text;el.classList.add('is-visible');clearTimeout(this.hudTimer);this.hudTimer=setTimeout(()=>el.classList.remove('is-visible'),900);
  }
  /** Krita's pop-up palette at the pointer: presets, recent colours, the
   * colour pair, size and opacity. A choice or Escape closes it. */
  openPalette(clientX,clientY){
    const palette=this.palette??=this.createPalette();
    palette.innerHTML=paletteMarkup(this);palette.hidden=false;
    const view=this.viewport.getBoundingClientRect(),w=palette.offsetWidth,h=palette.offsetHeight;
    palette.style.left=Math.round(Math.max(8,Math.min(view.width-w-8,clientX-view.left-w/2)))+'px';
    palette.style.top=Math.round(Math.max(8,Math.min(view.height-h-8,clientY-view.top-h/2)))+'px';
    palette.querySelector('[aria-pressed="true"],.brush-group-title')?.focus({preventScroll:true});
  }
  // Emptied when closed so no hidden duplicate controls linger in the page.
  closePalette(){if(this.palette&&!this.palette.hidden){this.palette.hidden=true;replaceLocalized(this.palette);this.viewport.focus({preventScroll:true});}}
  createPalette(){
    const palette=document.createElement('div');palette.className='drawing-palette';palette.setAttribute('role','dialog');localizedAttribute(palette, 'aria-label', 'drawingController.brushPalette', {});palette.hidden=true;appendLocalized(this.viewport, palette);
    const signal=this.events.signal;
    palette.addEventListener('click',event=>{const chosen=event.target.closest('[data-draw-preset],[data-draw-color]');this.handleClick(event);if(chosen)this.closePalette();else if(!palette.hidden&&event.target.closest('[data-draw-action],[data-brush-group]'))palette.innerHTML=paletteMarkup(this);},{signal});
    palette.addEventListener('change',event=>{if(event.target.dataset.drawSetting)this.run(()=>this.change(event));},{signal});
    palette.addEventListener('contextmenu',event=>event.preventDefault(),{signal});
    installDrawingSliders(palette,{get:key=>this.settings[key],set:(key,value)=>this.setSetting(key,value),end:()=>this.sliderEnded(),signal,wheel:true});
    return palette;
  }
  createQuickBar(){const bar=document.createElement('div');bar.className='drawing-quickbar';bar.setAttribute('role','toolbar');localizedAttribute(bar, 'aria-label', 'drawingController.drawingToolOptions', {});bar.hidden=true;appendLocalized(this.viewport, bar);
    if(typeof ResizeObserver!=='undefined'){this._quickFit=new ResizeObserver(()=>this.fitQuickBar());this._quickFit.observe(this.viewport);}
    return bar;}
  /** Until the quick bar moves into the stage header (M3b, M7b): in a narrow stage it drops the tool's and preset's names,
   * then narrows its sliders, before its row scrolls (with a drawn scrollbar), so no control is cut off. */
  fitQuickBar(){
    const bar=this.quickBar,row=bar?.querySelector('.draw-quick-row');if(!row||bar.hidden)return;
    for(const fit of ['','tight','tighter']){if(fit)bar.dataset.fit=fit;else delete bar.dataset.fit;if(row.scrollWidth<=row.clientWidth+1)return;}
  }
  queueQuickBar(){if(this.quickQueued)return;this.quickQueued=true;this.quickRaf=requestAnimationFrame(()=>{this.quickQueued=false;this.quickRaf=0;if(!this.disposed)this.renderQuickBar();});}
  renderQuickBar(){
    const bar=this.quickBar;if(!bar)return;
    if(!this.active){if(!bar.hidden)bar.hidden=true;return;}
    // Never rebuild under an active slider drag or an open inline edit.
    if(bar.querySelector('.draw-slider.is-dragging,.draw-slider.is-editing'))return;
    // Compare with the last markup, not innerHTML (browsers normalize it), so
    // an unchanged bar is never rebuilt under the pointer.
    const html=quickBarMarkup(this),wasHidden=bar.hidden,changed=this.quickHTML!==html;
    if(changed){bar.innerHTML=html;this.quickHTML=html;}
    if(wasHidden)bar.hidden=false;
    if(changed||wasHidden)this.fitQuickBar();
  }
  /** Painting tools need a drawing layer. Rather than ignoring the first stroke,
   * switch to an editable drawing layer, or create one (its own undo step). */
  ensurePaintLayer(){
    if(!['brush','fill','shape'].includes(this.tool)&&!this.lassoFills)return;
    const active=this.editor.getLayer(this.editor.activeLayerId);
    // A hidden or locked drawing layer is a deliberate state; keep its message.
    if(isDrawingLayer(active))return;
    const layers=this.editor.layers.filter(layer=>isDrawingLayer(layer)&&!layer.locked&&layer.visible);
    let layer=layers.find(l=>l.id===this.lastLayer)||layers.at(-1);
    if(layer)this.onStatus(interfaceText('drawingController.paintingLayer', {name:layer.name}), 'drawingController.paintingLayer', {name:layer.name});
    else{layer=this.editor.createDrawingLayer();this.onStatus(interfaceText('drawingController.createdLayer', {name:layer.name}), 'drawingController.createdLayer', {name:layer.name});}
    this.editor.selectSheetLayer(layer.id);this.state.selectedTrackId=layer.id;this.getTimeline()?.selectTrack?.(layer.id);this.sync();this.onUI();
  }
  /** The lasso paints what it goes round instead of selecting it. */
  get lassoFills(){return this.tool==='lasso-fill';}
  /** The wet ink canvas, made when Draw opens so the first stroke does not pay for its layout. */
  wetInk(){return this.wet??=new WetInk(this.viewport,this.overlay);}
  enter(){if(this.active)return;this.beforeEdit();this.prior={handles:this.state.handles,tool:this.state.tool,rotation:this.state.view.rotation??0,flip:Boolean(this.state.view.flip),documentToken:this.editor._documentToken,layerId:this.editor.activeLayerId,uid:this.editor.selectedUid,joint:this.editor.selectedJoint};this.active=true;this.state.handles=false;this.state.tool='drawing-brush';this.state.drawing=true;this.cursor=null;this.bind();this.wetInk();this.state.renderer?.prepareDrawing?.();
    const layers=this.editor.layers.filter(layer=>isDrawingLayer(layer)&&!layer.locked&&layer.visible),target=layers.find(l=>l.id===this.editor.activeLayerId)||layers.find(l=>l.id===this.lastLayer)||layers.at(-1);if(target){this.editor.selectSheetLayer(target.id);this.state.selectedTrackId=target.id;}this.sync();this.prepareVisible();this.onUI();this.onRender();
    const count=this.library.converted;if(count){this.library.converted=0;this.onStatus(interfaceText('drawingController.brushesConverted',{count}),'drawingController.brushesConverted',{count});}
  }
  exit(){
    if(!this.active)return;
    const wait=this.settle({selection:true});if(wait)return this.run(()=>wait.then(()=>this.exit()));
    this.closePalette();this.active=false;this.state.drawing=false;this.cursor=null;this.owner?.watch(null);
    Object.assign(this.state,{handles:this.prior.handles,tool:this.prior.tool});
    this.state.view.rotation=this.prior.rotation;this.state.view.flip=this.prior.flip;
    // Draw may have selected a cel automatically. Return to a usable figure
    // layer so Animate's frame command and canvas no longer target that cel.
    // Respect a figure layer explicitly selected while Draw was open.
    const e=this.editor,active=e.getLayer(e.activeLayerId);
    if(!active||isDrawingLayer(active)){
      const eligible=layer=>layer?.kind==='layer'&&!isDrawingLayer(layer)&&layer.visible&&!layer.locked;
      const sameDocument=this.prior.documentToken===e._documentToken;
      const prior=sameDocument?e.getLayer(this.prior.layerId):null;
      const target=eligible(prior)?prior:e.layers.find(eligible);
      if(target){
        e.selectSheetLayer(target.id);
        if(sameDocument&&target.id===this.prior.layerId&&this.prior.uid===null)e.select(null);
        if(sameDocument&&target.id===this.prior.layerId&&e.evaluatedFrame.objects.some(o=>o.unique_id===this.prior.uid&&e.layerForUid(o.unique_id)===target.id))
          e.select(this.prior.uid,this.prior.joint);
        this.state.selectedTrackId=target.id;this.getTimeline()?.selectTrack?.(target.id);
      }
    }
    this.onUI();this.onRender();
  }
  get tool(){return this.state.tool==='hand'?'pan':this.state.tool.replace('drawing-','');}
  set tool(value){this.setTool(value);}
  setTool(value){const wait=this.settle({selection:false})??(value!=='lasso'?this.settleFloating():null);if(wait)return this.run(()=>wait.then(()=>this.setTool(value)));
    // Brush and eraser remember their own tip, pressure and size settings.
    this.tips??={eraser:{...brushOf(STARTER_ERASER),opacity:1,alphaLock:false,colorize:false}};
    if(['brush','eraser'].includes(this.tool))this.tips[this.tool]=Object.fromEntries(brushKeys.map(key=>[key,this.settings[key]]));
    if(this.tips[value])Object.assign(this.settings,this.tips[value]);
    this.state.tool=value==='pan'?'hand':'drawing-'+value;if(value==='transform'){try{const t=this.editor.drawingTarget();if(t.object)this.editor.select(t.object.unique_id);}catch{}}this.sync();this.onUI();this.onRender();}
  get pixelClipboard(){return this.editor._drawingPixelClipboard;}
  get exposureMessage(){try{const t=this.editor.drawingTarget();return {key: 'drawingController.exposure', params: {kind: {messageKey: t.figure ? 'drawingController.drawing' : 'drawingController.blank'}, start: t.key.tick+1, end: t.end, hold: this.editor.tick!==t.key.tick ? {messageKey: 'drawingController.editingHold'} : ''}};}catch{return {key: 'drawingController.noExposure', params: {}};}}
  get exposureLabel(){const {key,params}=this.exposureMessage;return interfaceText(key,params);}
  sync(){if(!this.active)return;try{const t=this.editor.drawingTarget();this.exposure={layerId:t.id,start:t.key.tick,end:t.end};this.lastLayer=t.id;}catch{this.exposure=null;}localizedAttribute(this.viewport, 'aria-label', 'drawingController.drawingCanvasBBrushEEraserGFillU', {});this.overlay.style.cursor=this.tool==='pan'?'grab':this.tool==='transform'?'move':'crosshair';}
  propertyValue(key){key=key.slice(5);if(key==='viewAngle')return (this.state.view.rotation??0)*180/Math.PI;if(key==='selectionScale')return (this.selection?.scale??1)*100;if(key==='selectionAngle')return this.selection?.angle??0;return this.settings[key]*(PERCENT_SETTINGS.includes(key)?100:1);}
  propertySet(key,value){key=key.slice(5);if(key==='viewAngle')this.state.view.rotation=value*Math.PI/180;else if(key==='selectionScale'||key==='selectionAngle'){if(this.selection){this.selection[key==='selectionScale'?'scale':'angle']=key==='selectionScale'?value/100:value;this.previewSelection();}}else{this.settings[key]=value/(PERCENT_SETTINGS.includes(key)?100:1);}this.onRender();this.paintPreview(this.panel);}
  async prepareVisible(){const owner=this.owner;if(!owner||!this.active||this.gesture)return;let target;try{target=this.editor.drawingTarget();}catch{return;}if(!target.figure)return;const revision=this.editor.revision;try{const entry=await owner.surface(target.figure);if(owner===this.owner&&revision===this.editor.revision){owner.watch(entry);this.onRender();}}catch(error){if(error.name!=='AbortError')this.onError(error);}}
  get renderPreview(){
    const g=this.gesture??this.selection;if(!g?.target?.created&&!g?.target?.migratedFrom)return null;
    if(!g.preview){
      const source=this.editor.evaluatedFrame,report={...this.editor.report,figure_types:withRecords(this.editor.report.figure_types,[g.target.figure]),_styk:{...this.editor.report._styk,layers:{...this.editor.report._styk.layers,assignments:{...this.editor.report._styk.layers.assignments,[g.target.object.unique_id]:g.target.id}}}};
      let frame=createFrame([...source.objects.filter(o=>o.unique_id!==g.target.object.unique_id),g.target.object]);
      frame.camera=source.camera;
      for(const key of ['background_id','background_id_b','background_mix','background_color','_stykBackgroundColor'])if(key in source)frame[key]=source[key];
      frame=applyLayerOrder(report,frame);
      // The whole frame's geometry is read when something asks for it (the overlay's handles): a dense frame's is a read of every figure.
      const shown=this.editor._shown,target=g.target;let geometry;
      g.preview={report,frame,get geometry(){return geometry??=shown.previewGeometry(frame,target.figure,target.id,target.object.unique_id);}};
    }
    return g.preview;
  }
  /** The renderer keeps the presenter even after its store is evicted:
   * presenter() kicks the re-decode, and v2 callers skip the stale data URL. */
  resource(figure){if(!drawingMetadata(figure))return null;if(!this.owner)this.bind({required:true});const s=this.selection;return s&&drawingMetadata(s.target.figure)?.celId===drawingMetadata(figure).celId?s.presenter:this.owner?.presenter(figure)??null;}
  /** Viewport geometry cached between layout changes: reading it per pointer
   * sample and per overlay frame would force a synchronous layout each time. */
  viewRect(){
    if(!this._viewRect){
      if(!this._viewObserver&&typeof ResizeObserver!=='undefined'){const reset=()=>{this._viewRect=null;};this._viewObserver=new ResizeObserver(reset);this._viewObserver.observe(this.viewport);window.addEventListener('resize',reset,{signal:this.events.signal});window.addEventListener('scroll',reset,{capture:true,passive:true,signal:this.events.signal});}
      const r=this.viewport.getBoundingClientRect();this._viewRect={left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height,clientWidth:this.viewport.clientWidth,clientHeight:this.viewport.clientHeight};
    }
    return this._viewRect;
  }
  point(event){const rect=this.viewRect();return screenToWorld({x:(event.clientX-rect.left)*rect.clientWidth/rect.width,y:(event.clientY-rect.top)*rect.clientHeight/rect.height},{report:this.editor.report,frame:this.editor.evaluatedFrame,view:this.state.view,cameraEnabled:false});}
  geometryItem(target){const item=this.celItem(target);if(!item)throw messageError(new Error(''), "errors.drawingController.theDrawingPoseIsUnavailable", {});return item;}
  /** The picture a drawing target draws, as the engine places it: of the object's own group, never of the whole frame's drawables (a dense
   * frame's figures would all be built for it). A cel the document does not hold yet is read once for its target. */
  celItem(target){
    if(target.created||target.migratedFrom)return this.previewItem(target);
    return this.editor.geometry?.drawableOf(target.object.unique_id,'image');
  }
  /** The image a cel the document does not hold yet draws, as the engine places it (read once for a target). */
  previewItem(target){
    if(!previewItems.has(target))previewItems.set(target,this.editor._shown?.previewGeometry(createFrame([target.object]),target.figure,target.id,target.object.unique_id)?.drawables[0]);
    return previewItems.get(target);
  }
  pixelMatrix(target){return this.gesture?.session?.target===target?(this.gesture.session.matrix??this.gesture.session.pixelMatrix??drawingPixelMatrix(this.geometryItem(target))):drawingPixelMatrix(this.geometryItem(target));}
  pixel(event,target){return inversePoint(this.pixelMatrix(target),this.point(event));}
  /** Whether a finger draws now: the setting, and in Automatic until a pen has drawn in this session. */
  fingerDraws(){const mode=this.fingerDrawing?.()??'never';return mode==='always'||(mode==='auto'&&!this.penSeen);}
  async down(event){
    if(this.operation){if(!this.loading)this.loading={id:event.pointerId,sequence:++this.sequence,released:false,samples:[],event:{...pointerSample(event),pointerId:event.pointerId},queued:true};return;}
    if(this.gesture){
      // A pointer arriving while the previous stroke is closing queues behind its commit.
      if(this.gesture.kind==='stroke'&&this.gesture.session.ended&&!this.loading)this.loading={id:event.pointerId,sequence:++this.sequence,released:false,samples:[],event:{...pointerSample(event),pointerId:event.pointerId},queued:true};
      return;
    }
    if(this.loading)return;
    if(event.pointerType==='touch'){
      if(this.penPointerId!=null||performance.now()-(this.lastPen??-Infinity)<700)return;
      if(!this.fingerDraws()){this.overlay.setPointerCapture(event.pointerId);this.gesture={id:event.pointerId,kind:'pan',touch:true,start:pointerSample(event),view:{...this.state.view}};return;}
    }
    if(event.pointerType==='pen'){this.lastPen=performance.now();this.penSeen=true;}
    if(event.altKey&&this.sampleColor&&(['brush','fill'].includes(this.tool)||this.lassoFills)){this.overlay.setPointerCapture(event.pointerId);this.gesture={id:event.pointerId,kind:'pick'};this.pickColor(event);return;}
    if((event.ctrlKey||event.metaKey)&&['brush','eraser'].includes(this.tool)){this.overlay.setPointerCapture(event.pointerId);this.gesture={id:event.pointerId,kind:'resize',start:pointerSample(event),size:this.settings.size};return;}
    this._viewRect=null;this.beforeEdit();this.ensurePaintLayer();if(['brush','eraser','fill','shape'].includes(this.tool)||this.lassoFills)this.editor.autoKeyDrawing();this.viewport.focus({preventScroll:true});if(!event.released)this.overlay.setPointerCapture(event.pointerId);
    // What paints takes a free frame; what only picks pixels leaves it free.
    let target=this.editor.prepareDrawingCel({pixelsPerUnit:this.settings.resolution,world:this.point(event),open:!['eraser','lasso','transform'].includes(this.tool)}),surface;
    const sequence=++this.sequence,revision=this.editor.revision,owner=this.owner;
    const pending=this.loading={id:event.pointerId,sequence,released:event.released??false,samples:event.samples??[],event:pointerSample(event)};
    this.onRender(); // Pause speculative work while the pointer waits for pixels.
    const current=()=>{
      const valid=this.loading===pending&&sequence===this.sequence&&revision===this.editor.revision&&owner===this.owner;
      if(!valid&&this.loading===pending){this.loading=null;this.onRender();if(this.overlay.hasPointerCapture(pending.id))this.overlay.releasePointerCapture(pending.id);}
      return valid;
    };
    try{
      surface=await (pending.done=owner.surface(target.figure,{priority:true}));
      if(!current()){owner.discard(target.figure);return;}
      owner.watch(surface);
      // v1 cels migrate lazily on the first pixel edit; posing keeps them v1.
      const d=drawingMetadata(target.figure);
      if(d?.version===1&&['brush','eraser','fill','lasso-fill','lasso','shape'].includes(this.tool)){
        const figure=migrateDrawingFigure(target.figure,nextFigureTypeId(this.editor.report.figure_types),{bounds:surface.store.bounds});
        owner.retarget(d.celId,figure);
        target={...target,figure,object:{...structuredClone(target.object),figure_type_id:figure.figure_type_id},migratedFrom:d.celId};
      }
    }catch(error){owner.discard(target.figure);throw error;}
    this.loading=null;
    const point=this.pixel(pending.event,target);surface.pinned=true;
    if(this.tool==='fill'){surface.pinned=false;await this.settleFloating();await this.fill(target,surface,point);return;}
    if(this.tool==='transform'){if(target.created){surface.pinned=false;return;}this.editor.select(target.object.unique_id);this.editor.beginTranslationDrag('Move drawing');this.gesture={id:event.pointerId,target,surface,kind:'pose',start:this.point(event)};}
    else if(this.lassoFills){
      await this.settleFloating();
      const g=this.gesture={id:event.pointerId,target,surface,kind:'lasso-fill',points:[]};
      g.stabilizer=this.stabilizer(p=>g.points.push({x:p.x,y:p.y}));this.lassoSample(g,pending.event);
    }
    else if(this.tool==='lasso'){
      // Shift adds to the selection and Alt subtracts from it, as in Krita.
      const mode=event.shiftKey?'add':event.altKey?'subtract':'replace',shape=this.settings.selectShape;
      if((this.selection||this.marquee)&&!this.marqueeOn(target))this.cancelSelection();
      // Corner handles scale and the top handle rotates the floating selection.
      // A modifier at press chooses a selection mode instead; holding Shift
      // while rotating snaps to 15°.
      const handle=mode==='replace'?this.selectionHandleAt(point,target):null;
      if(handle){const s=await this.ensureFloating(),c={x:s.cx+s.dx,y:s.cy+s.dy};this.gesture={id:event.pointerId,target,surface,kind:'selection-'+handle,center:c,startDistance:Math.max(1e-6,Math.hypot(point.x-c.x,point.y-c.y)),startAngle:Math.atan2(point.y-c.y,point.x-c.x),scale:s.scale,angle:s.angle};this.onRender();return;}
      if(this.selection&&(mode!=='replace'||!this.selectionContains(point)))await this.settleFloating();
      if(!this.selection&&mode==='replace'&&shape!=='wand'&&this.marqueeContains(point))await this.ensureFloating();
      if(this.selection){this.gesture={id:event.pointerId,target,surface,kind:'selection-move',start:point,dx:this.selection.dx,dy:this.selection.dy};}
      else if(shape==='wand'){surface.pinned=false;await this.wandSelect(target,surface,point,mode);return;}
      else this.gesture={id:event.pointerId,target,surface,kind:'lasso',shape,mode,start:point,points:[point]};
    }else if(this.tool==='shape'){
      // Drag out a line, rectangle or ellipse; it applies on release.
      await this.settleFloating();const w=this.point(pending.event);this.gesture={id:event.pointerId,target,surface,kind:this.tool,start:w,end:w};
    }else{
      await this.settleFloating();this.beginStroke(target,surface,{id:event.pointerId,erase:this.tool==='eraser'||event.button===5||Boolean(event.buttons&32)});
      // Shift continues from the previous stroke's end in a straight line.
      const last=this.lastStroke;if(event.shiftKey&&last&&last.layerId===target.id&&last.celId===drawingMetadata(target.figure).celId)this.strokeLines([last.world,this.point(pending.event)],pending.event.timeStamp-1);
      this.sampleStroke(pending.event);
    }
    for(const sample of pending.samples)this.move({...sample,pointerId:event.pointerId});if(pending.released)this.finish();this.onRender();
  }
  /** Remember the colour that painted, most recent first, once the stroke is over: the palette's refresh must not land on the first samples of the pen. */
  rememberColor(color){setTimeout(()=>rememberRecentColor(color),0);}
  saveLibrary(){this.library.save();}
  /** Open a stroke session on a loaded surface and make it the gesture. */
  beginStroke(target,surface,{id,erase=false,still=false}){
      // Painting keeps the selection outline as a clip mask; a moved or
      // resized floating selection is committed first.
      this.settleFloating();
      const d=drawingMetadata(target.figure),s={id:++this.strokeId,target,surface,seq:0,sent:new Set(),before:new Map(),beforeBytes:0,posted:new Map(),outstanding:0,ended:false,cancelled:false,erase,revision:this.editor.revision,owner:this.owner};
      s.done=new Promise(resolve=>s.resolveDone=resolve);
      if(!erase){const painted=this.settings.color;s.done.then(()=>this.rememberColor(painted));}
      this.sessions.set(s.id,s);this.gesture={id,target,surface,kind:'stroke',session:s};
      // Painting owns the UI thread: publication and thumbnails wait it out.
      s.owner.busy=true;
      const b=this.settings,m=s.matrix=this.pixelMatrix(target),settings=s.settings={...this.brushSettings(),color:rgbOf(b.color),erase,seed:s.id*7919+1,pixelsPerUnit:d.pixelsPerUnit,workingBytes:s.owner.hardBudget,mask:this.marqueeOn(target)?this.marquee.mask:null};
      // How the cel lies on the screen: MyPaint's speed is the hand's, and its angles are the ones seen.
      const o=this.toScreen(transformPoint(m,{x:0,y:0})),u=this.toScreen(transformPoint(m,{x:1,y:0}));s.unit=Math.hypot(u.x-o.x,u.y-o.y)||1;
      settings.view={zoom:s.unit*d.pixelsPerUnit,rotation:Math.atan2(u.y-o.y,u.x-o.x)};
      // Symmetry draws every dab again through each mirror, seen in the cel's own pixels.
      const report=this.editor.report,flipX=[-1,0,0,1,report.canvas_width,0],flipY=[1,0,0,-1,0,report.canvas_height],inverse=inverseMatrix(m);
      const mirrors=[...(b.mirrorX?[flipX]:[]),...(b.mirrorY?[flipY]:[]),...(b.mirrorX&&b.mirrorY?[multiplyMatrix(flipX,flipY)]:[])];
      settings.mirrors=mirrors.map(flip=>multiplyMatrix(inverse,multiplyMatrix(flip,m)));
      // The stroke runs here first, without its pixels: the worker is seeded with exactly the tiles it can reach.
      s.path=new BrushPath(settings);s.input=new StrokePath({step:Math.max(4,24/s.unit)});s.dabs=0;
      s.stabilizer=this.stabilizer(p=>this.strokePoint(s,p),still?0:b.stabilization);s.pressure=pressureMap(this.library.pressureCurve);
      s.owner.strokeWorker.post({kind:'begin',stroke:s.id,settings});
      // Wet ink previews the brushes it can match closely; the others wait for their exact pixels.
      s.inflight=[];s.wetStyle=!erase&&!b.alphaLock&&!b.colorize&&!settings.mask&&plainBrush(settings.brush)?{color:b.color,opacity:b.opacity,hardness:b.hardness}:null;
      if(s.wetStyle){this.wetInk();this.wetSession=s;}
      // Time passes for a resting pen too: the stabilized line catches up with it, and an airbrush keeps blowing.
      const dwells=paintsAtRest(settings.brush);
      if(!still&&(s.stabilizer.active||dwells)){const tick=now=>{if(s.ended||s.cancelled)return;s.tick=requestAnimationFrame(tick);if(s.last&&now-s.last.time>12){if(s.stabilizer.window)s.stabilizer.rest(now);if(dwells&&!s.stabilizer.window)s.stabilizer.push({...s.last,time:now});this.scheduleFlush(s);if(s.wetStyle)this.queueWet();}};s.tick=requestAnimationFrame(tick);}
      return s;
  }
  toScreen(world){return worldToScreen(world,{report:this.editor.report,frame:this.editor.evaluatedFrame,view:this.state.view,cameraEnabled:false});}
  /** The stabilizer as it is set, for samples in document units. */
  stabilizer(emit,amount=this.settings.stabilization){
    const o=this.toScreen({x:0,y:0}),u=this.toScreen({x:1,y:0});
    return new Stabilizer({amount,mode:this.settings.stabilizerMode,unit:1/(Math.hypot(u.x-o.x,u.y-o.y)||1),emit});
  }
  /** The brush of a stroke or a sample, as the engine reads it (`StrokeSettings::from_value`). */
  brushSettings(){const {brush,size,hardness,opacity,alphaLock,colorize}=this.settings;return {brush:withValue(brush,'hardness',hardness),size,opacity,alphaLock,colorize};}
  /** A stabilized point, into the cel's pixels and the engine's events. */
  strokePoint(s,p){
    const q=inversePoint(s.matrix,p),point={...q,pressure:p.pressure,tiltX:p.tiltX,tiltY:p.tiltY,twist:p.twist,time:p.time};
    s.input.sample(point);s.tip=point;
  }
  /** World-space outline of the dragged shape. Shift constrains lines to 45°
   * and rectangles/ellipses to squares/circles. */
  shapePoints(g){
    let {start:a,end:b}=g;const kind=this.settings.shapeKind??'rect';
    if(g.constrain){const dx=b.x-a.x,dy=b.y-a.y;if(kind==='line'){const angle=Math.round(Math.atan2(dy,dx)/(Math.PI/4))*Math.PI/4,r=Math.hypot(dx,dy);b={x:a.x+Math.cos(angle)*r,y:a.y+Math.sin(angle)*r};}else{const m=Math.max(Math.abs(dx),Math.abs(dy));b={x:a.x+Math.sign(dx||1)*m,y:a.y+Math.sign(dy||1)*m};}}
    if(kind==='line')return [a,b];
    const pts=kind==='ellipse'?ellipsePoints(a,b,128):rectPoints(a,b);return [...pts,pts[0]];
  }
  /** Apply a finished shape: fill its interior or stroke its outline with the brush. */
  pixelTool(target,surface,kind,payload,label,labelKey){
    return this.pixelOperation(label,async op=>{
      surface.pinned=true;
      try{
        op.reserve(surface,op.owner.hardBudget);const bounds=payload.bounds??payload.mask;
        const pointFilter=kind==='filter'&&payload.options.kind!=='blur',maskBytes=payload.mask?.mask?.byteLength??payload.options?.mask?.mask?.byteLength??0;
        const work=pointFilter?pointFilterWork(surface.store,bounds):null;
        if(work&&work.pixels>DRAWING_MAX_PIXELS)throw messageError(new Error(''), "errors.drawingController.selectASmallerAreaTheFilterExceeds16", {});
        // Point filters retain the transferred originals for history and
        // allocate at most one replacement for each occupied input tile.
        const bytes=work?work.bytes*2+maskBytes:bounds.width*bounds.height*(kind==='filter'?72:16)+maskBytes+surface.store.bytes*3;
        if(bytes>op.maxBytes)throw messageError(new Error(''), "errors.drawingController.theOperationExceedsTheDrawingWorkingMemoryLimit", {});
        const tiles=await this.copyWorkerTiles(surface,op,t=>tileIntersects(t,bounds));
        const result=await op.owner.worker.request(kind,{...payload,tiles},{signal:op.abort.signal,transfer:tiles.map(t=>t.pixels)});
        op.check();op.received(result.tiles);return await this.commitPixels(target,result.tiles,label,op);
      }finally{surface.pinned=false;op.owner.discard(target.figure);}
    },{labelKey});
  }
  async commitShape(g){
    const points=this.shapePoints(g);if(Math.hypot(g.end.x-g.start.x,g.end.y-g.start.y)<.5){g.surface.pinned=false;return;}
    if(this.settings.shapeFill&&this.settings.shapeKind!=='line'){
      const matrix=this.pixelMatrix(g.target),mask=lassoMask(points.map(p=>inversePoint(matrix,p)));
      const clip=this.marqueeOn(g.target)?combineMasks(this.marquee.mask,mask,'intersect'):mask;g.surface.pinned=false;
      if(!clip||clip.mask&&!clip.mask.some(Boolean))return;
      return this.pixelTool(g.target,g.surface,'fill-mask',{mask:clip,color:[...rgbOf(this.settings.color),Math.round(this.settings.opacity*255)]},'Fill shape','drawingController.fillShape');
    }
    // Dense collinear samples keep edges straight through the curve smoothing. The outline is drawn as a steady hand would,
    // at the pen's middle pressure and without the stabilizer, which would round its corners.
    this.beginStroke(g.target,g.surface,{id:g.id,still:true});this.strokeLines(points,performance.now());this.finish();
  }
  /** Straight lines through `points`, at a steady pace that ends at `time`. */
  strokeLines(points,time){
    const step=1.5/this.gesture.session.settings.view.zoom,line=[];
    for(let i=0;i<points.length;i++){const p=points[i],q=points[i+1];line.push(p);if(!q)break;const n=Math.min(4096,Math.floor(Math.hypot(q.x-p.x,q.y-p.y)/step));for(let k=1;k<n;k++)line.push({x:p.x+(q.x-p.x)*k/n,y:p.y+(q.y-p.y)*k/n});}
    line.forEach((world,i)=>this.sampleStroke({world,timeStamp:time-(line.length-1-i)*2.5,pointerType:'mouse'}));
  }
  /** A sample of the lasso that fills, through the stabilizer. */
  lassoSample(g,event){
    const p=event.world??this.point(event);if(g.points.length>=65536)return;
    g.stabilizer.push({x:p.x,y:p.y,pressure:1,tiltX:0,tiltY:0,twist:0,time:event.timeStamp});
    if(g.stabilizer.active&&!g.raf){const tick=now=>{g.raf=0;if(this.gesture!==g)return;if(g.stabilizer.rest(now)){g.raf=requestAnimationFrame(tick);this.onOverlayRender();}};g.raf=requestAnimationFrame(tick);}
  }
  /** What the lasso went round, filled with the main colour, once more through each mirror. */
  commitLassoFill(g){
    g.stabilizer.finish();cancelAnimationFrame(g.raf);
    const {target,surface}=g,matrix=this.pixelMatrix(target),s=this.settings,r=this.editor.report,outline=smoothOutline(g.points);
    const maps=[p=>p,...(s.mirrorX?[p=>({x:r.canvas_width-p.x,y:p.y})]:[]),...(s.mirrorY?[p=>({x:p.x,y:r.canvas_height-p.y})]:[]),...(s.mirrorX&&s.mirrorY?[p=>({x:r.canvas_width-p.x,y:r.canvas_height-p.y})]:[])];
    // One path: the lines that join the copies are drawn there and back, and a mirrored copy turns the other way.
    const points=maps.flatMap(map=>{const copy=outline.map(p=>inversePoint(matrix,map(p)));if(map({x:1,y:0}).x-map({x:0,y:0}).x!==map({x:0,y:1}).y-map({x:0,y:0}).y)copy.reverse();return [...copy,copy[0]];});
    if(outline.length<3){surface.pinned=false;this.owner.discard(target.figure);return;}
    return this.pixelOperation('Lasso fill',async op=>{
      surface.pinned=true;
      try{
        op.reserve(surface,op.owner.hardBudget);
        let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;for(const p of points){x0=Math.min(x0,p.x);y0=Math.min(y0,p.y);x1=Math.max(x1,p.x);y1=Math.max(y1,p.y);}
        const bounds={x:Math.floor(x0)-1,y:Math.floor(y0)-1,width:Math.ceil(x1-x0)+3,height:Math.ceil(y1-y0)+3},tiles=await this.copyWorkerTiles(surface,op,t=>tileIntersects(t,bounds));
        const result=await op.owner.worker.request('fill-path',{points,tiles,color:[...rgbOf(s.color),s.opacity*255],lockAlpha:s.alphaLock,clip:this.marqueeOn(target)?this.marquee.mask:null,maxBytes:op.maxBytes},{signal:op.abort.signal,transfer:tiles.map(t=>t.pixels)});
        op.check();op.received(result.tiles);const changed=await this.commitPixels(target,result.tiles,'Lasso fill',op);this.rememberColor(s.color);return changed;
      }finally{surface.pinned=false;op.owner.discard(target.figure);}
    },{labelKey:'drawingController.lassoFill',quiet:true});
  }
  /** Feed one input sample to the stroke: it queues for the worker's next batch. */
  sampleStroke(event){
    const g=this.gesture,s=g?.session;
    if(g?.kind!=='stroke'||s.ended||s.cancelled)return;
    // The cel pose is fixed for the whole stroke: map through its cached matrix.
    const world=event.world??this.point(event),pen=event.pointerType==='pen',raw=pen?event.pressure||.02:.5;
    // Pen tilt is a screen-space lean; map it through the view and cel pose
    // so tilt-driven tips point the same way on a rotated canvas. 60° from upright is all the way down for MyPaint.
    let tiltX=0,tiltY=0;
    if(pen&&(event.tiltX||event.tiltY)&&!event.world){
      const lean=inversePoint(s.matrix,this.point({clientX:event.clientX+event.tiltX,clientY:event.clientY+event.tiltY})),p=inversePoint(s.matrix,world),n=Math.hypot(lean.x-p.x,lean.y-p.y),k=Math.min(1,Math.hypot(event.tiltX,event.tiltY)/60)/(n||1);
      tiltX=(lean.x-p.x)*k;tiltY=(lean.y-p.y)*k;
    }
    if(s.input.waiting>=MAX_STROKE_SAMPLES)throw messageError(new Error(''), "errors.drawingController.drawingInputExceededTheQueueLimit", {});
    s.last={x:world.x,y:world.y,pressure:s.pressure?s.pressure(raw):raw,tiltX,tiltY,twist:(event.twist??0)/360,time:event.timeStamp};
    s.lastWorld=world;s.stabilizer.push(s.last);
    this.scheduleFlush(s);
  }
  /** An idle worker takes the batch now, so pixels return before the next
   * frame; while it is busy, batches coalesce once per frame. */
  scheduleFlush(s){
    if(s.outstanding===0&&!s.soon){s.soon=true;queueMicrotask(()=>{s.soon=false;if(!s.ended)this.flushStroke(s);});}
    else if(!s.raf)s.raf=requestAnimationFrame(()=>{s.raf=null;this.flushStroke(s);});
  }
  /** Post what waits. One batch is in flight at a time: while the worker
   * is busy, events accumulate and leave with its reply, so a brush slower
   * than the pointer never builds a queue of stale work. */
  flushStroke(s){try{
    if(this.sessions.get(s.id)!==s)return;
    if(s.outstanding>0)return;
    if(!s.input.waiting){this.endStrokeWorker(s);return;}
    // Events until their dabs cover about a batch of pixels: large brushes answer often, fine ones are not held up.
    const parts=[],dabs=[],tiles=[],store=s.surface.store,budget=(s.owner?.hardBudget??768*1024*1024)/2;let cost=0;
    while(s.input.waiting&&cost<BATCH_PIXELS&&parts.length<256){
      const events=s.input.take(8),run=s.path.follow(events);parts.push(events);cost+=run.cost;dabs.push(run.dabs);
      for(const [tx,ty] of run.tiles){
        const key=tileKey(tx,ty);if(s.sent.has(key))continue;s.sent.add(key);
        if(Math.max(Math.abs(tx),Math.abs(ty))>2147483647||s.sent.size*TILE*TILE*4>budget)throw messageError(new Error(''), "errors.drawingController.theStrokeExceedsTheDrawingWorkingMemoryLimit", {});
        const tile=store.get(tx,ty);tiles.push({tx,ty,pixels:tile?tile.pixels.slice().buffer:null});
      }
    }
    const events=new Float64Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const part of parts){events.set(part,at);at+=part.length;}
    const count=dabs.reduce((n,d)=>n+d.length/3,0),seq=++s.seq;s.outstanding++;s.dabs+=count;s.posted.set(seq,performance.now());
    this.strokeStats.batches++;this.strokeStats.dabs=(this.strokeStats.dabs??0)+count;this.strokeStats.maxQueueDepth=Math.max(this.strokeStats.maxQueueDepth,s.outstanding);
    s.owner.strokeWorker.post({kind:'events',stroke:s.id,seq,events,tiles},[events.buffer,...tiles.map(t=>t.pixels).filter(Boolean)]);
    if(s.wetStyle)s.inflight.push({seq,dabs,stamp:null,shownFrame:null,age:0});
  }catch(error){this.cancel();this.onError(error);}}
  endStrokeWorker(s){if(s.ended&&!s.input.waiting&&!s.outstanding&&!s.endPosted){s.endPosted=true;s.path.dispose();s.owner.strokeWorker.post({kind:'end',stroke:s.id});}}
  /** Draw the stroke's unpresented part as wet ink: the last presented dab of
   * each (mirrored) path, the dabs in flight or still pending, then the raw
   * pointer, which the curve smoothing trails. The browser's predicted
   * positions are left out: pointermove carries them and pointerrawupdate does
   * not, and they overshoot on every turn, so a tail drawn to them jumped ahead
   * and vanished between events. */
  drawWet(){
    const s=this.wetSession,wet=this.wet;if(!s||!wet)return;
    if(!s.wetStyle){wet.clear();return;}
    // The cel's pixels on the screen, once for each mirror image.
    const o=this.toScreen(transformPoint(s.matrix,{x:0,y:0})),ux=this.toScreen(transformPoint(s.matrix,{x:1,y:0})),uy=this.toScreen(transformPoint(s.matrix,{x:0,y:1})),unit=Math.hypot(ux.x-o.x,ux.y-o.y)||1;
    const line=[],add=(x,y,r)=>line.push([x,y,r]);
    if(s.wetAnchor)add(...s.wetAnchor);
    for(const batch of s.inflight)for(const dabs of batch.dabs)for(let i=0;i<dabs.length;i+=3)add(dabs[i],dabs[i+1],dabs[i+2]);
    // Events not yet turned into dabs, then the pointer, which the curve smoothing trails; a far-behind worker draws only the newest.
    const {brush,size,pixelsPerUnit}=s.settings,radius=p=>dabRadius(brush,size,p)*pixelsPerUnit,events=s.input.events;
    for(let i=Math.max(0,events.length-2048*EVENT);i<events.length;i+=EVENT)if(events[i]!==2)add(events[i+1],events[i+2],radius(events[i+3]));
    if(!s.ended&&s.tip)add(s.tip.x,s.tip.y,radius(s.tip.pressure));
    const paths=[null,...s.settings.mirrors].map(map=>line.map(([x,y,r])=>{const p=map?transformPoint(map,{x,y}):{x,y};return {x:o.x+(ux.x-o.x)*p.x+(uy.x-o.x)*p.y,y:o.y+(ux.y-o.y)*p.x+(uy.y-o.y)*p.y,r:r*unit};}));
    const widest=paths[0].reduce((n,p)=>Math.max(n,p.r),0),{color,opacity,hardness}=s.wetStyle;
    wet.draw(paths.filter(p=>p.length),{color,opacity,blur:hardness<.9?(1-hardness)*widest*.5:0});
  }
  /** Retire wet ink once the renderer has presented the matching pixels, one
   * frame late so the exact stroke is always on screen before the preview
   * leaves. Batches the renderer never shows (the cel is off screen) expire. */
  settleWet(){
    const s=this.wetSession;if(!s)return;
    this.wetFrame=(this.wetFrame??0)+1;
    const shown=s.surface.presentedStamp??-1;let changed=false;
    s.inflight=s.inflight.filter(batch=>{
      if(batch.stamp!=null)batch.age++;
      const presented=batch.stamp!=null&&shown>=batch.stamp;
      if(presented&&batch.shownFrame==null)batch.shownFrame=this.wetFrame;
      if(!(presented&&this.wetFrame>batch.shownFrame)&&batch.age<30)return true;
      const last=batch.dabs.findLast(d=>d.length);if(last)s.wetAnchor=[...last.slice(-3)];changed=true;return false;
    });
    if(s.ended&&!s.inflight.length&&!s.input.waiting){this.wet?.clear();this.wetSession=null;return;}
    if(changed)this.drawWet();
    // Keep frames coming until every wet segment has been replaced.
    if(s.inflight.length)this.onRender();
  }
  strokeMessage(data){
    const s=this.sessions.get(data.stroke);if(!s)return;
    if(data.kind==='error'){const message=data.message;this.cancel();this.onError(restoreMessageError(new Error(message), data));return;}
    if(data.kind==='tiles'){
      s.outstanding=Math.max(0,s.outstanding-1);const posted=s.posted.get(data.seq);s.posted.delete(data.seq);
      if(posted!=null)this.strokeStats.lastRoundTripMs=performance.now()-posted;
      if(s.cancelled)return;
      const store=s.surface.store;
      try{
        let addedBefore=0;
        for(const t of data.tiles){const key=tileKey(t.tx,t.ty);if(!s.before.has(key))addedBefore+=store.get(t.tx,t.ty)?.pixels.byteLength??0;}
        const snapshots=(s.beforeBytes??0)+addedBefore;
        s.owner.hold?.(s,snapshots+data.tiles.length*TILE*TILE*4,s.surface);
        s.owner.reserve?.(s.owner.replacementBytes(s.surface,data.tiles,'pixels'),s.surface);
        for(const t of data.tiles){const key=tileKey(t.tx,t.ty);if(!s.before.has(key)){const prev=store.get(t.tx,t.ty)?.pixels??null;s.before.set(key,prev);s.beforeBytes=(s.beforeBytes??0)+(prev?.byteLength??0);}store.adopt(t.tx,t.ty,new Uint8ClampedArray(t.pixels));}
        s.owner.hold?.(s,s.beforeBytes??0,s.surface);
      }catch(error){this.cancel();this.onError(error);return;}
      if(data.tiles.length){this.owner.present(s.surface,data.dirty);this.onRender();}
      const batch=s.inflight?.find(b=>b.seq===data.seq);if(batch)batch.stamp=s.surface.stamp;
      if(s.ended)this.flushStroke(s);
      else if(s.input.waiting&&!s.raf)s.raf=requestAnimationFrame(()=>{s.raf=null;this.flushStroke(s);});
      return;
    }
    if(data.kind==='done'){this.sessions.delete(s.id);this.commitStroke(s,data.changes);}
  }
  restoreStroke(s){
    const store=s.surface.store;if(!store||s.owner.disposed)return;
    let dirty=null;for(const [key,before] of s.before){const [tx,ty]=parseTileKey(key);before?store.set(tx,ty,before):store.delete(tx,ty);dirty=unionRects(dirty,{x:tx*TILE,y:ty*TILE,width:TILE,height:TILE});}if(dirty)s.owner.present(s.surface,dirty);
  }
  commitStroke(s,changes){
    const g=this.gesture,valid=g?.session===s&&!s.cancelled&&s.owner===this.owner&&s.revision===this.editor.revision;
    // Worker replies already installed their pixels, so the stroke records history without
    // copying the raster again; a rejected commit restores the snapshots.
    if(g?.session===s)this.gesture=null;
    const finish=()=>{
      if(this.gesture?.session===s)this.gesture=null;
      s.resolveDone?.();s.owner.hold?.(s,0);
      s.owner.busy=this.operation?.owner===s.owner;
      s.surface.pinned=Boolean(this.selection?.surface===s.surface);
      if(this.selection?.surface===s.surface)this.previewSelection();else if(!s.owner.disposed&&!s.surface.disposed)s.owner.discard(s.target.figure);
      if(g?.session===s&&this.overlay.hasPointerCapture(g.id))this.overlay.releasePointerCapture(g.id);
      this.sync();this.onUI();this.onRender();
      this.resumeQueuedPointer();
    };
    const label=s.erase?'Erase stroke':'Brush stroke';
    try{
      if(valid){try{this.editor.commitDrawingPixels(s.target,changes,label,undefined,{resident:true});s.committed=true;}catch(error){this.restoreStroke(s);this.onError(error);}}
      else this.restoreStroke(s);
    }finally{finish();}
  }
  move(event){this.cursor=pointerSample(event);if(this.loading?.id===event.pointerId){if(this.loading.samples.length>=65536)throw messageError(new Error(''), "errors.drawingController.drawingInputExceededTheQueueLimit", {});this.loading.samples.push(pointerSample(event));return;}const g=this.gesture;if(!g||g.id!==event.pointerId){this.onOverlayRender();return;}
    if(g.kind==='pan'){const rect=this.viewRect();this.state.view.x=g.view.x+(event.clientX-g.start.clientX)*rect.clientWidth/rect.width;this.state.view.y=g.view.y+(event.clientY-g.start.clientY)*rect.clientHeight/rect.height;g.last=pointerSample(event);this.onView();}
    else if(g.kind==='stroke'){if(!g.session.ended)this.strokeSamples(event);}
    else if(g.kind==='lasso-fill'){const samples=event.getCoalescedEvents?.();for(const sample of samples?.length?samples:[event])this.lassoSample(g,sample);}
    else if(g.kind==='pose'){const p=this.point(event);this.editor.moveSelection(p.x-g.start.x,p.y-g.start.y,{fromStart:true});}
    else if(g.kind==='lasso'){const p=this.pixel(event,g.target);if(g.shape==='rect')g.points=rectPoints(g.start,p);else if(g.shape==='ellipse')g.points=ellipsePoints(g.start,p);else if(g.points.length<8192&&Math.hypot(p.x-g.points.at(-1).x,p.y-g.points.at(-1).y)>1)g.points.push(p);}
    else if(g.kind==='resize'){this.setSetting('size',Math.max(.5,Math.min(2000,Math.round(g.size*2**((event.clientX-g.start.clientX)/120)*10)/10)));this.cursor=g.start;}
    else if(g.kind==='pick')this.pickColor(event);
    else if(g.kind==='shape'){g.end=this.point(event);g.constrain=event.shiftKey;}
    else if(g.kind==='selection-scale'||g.kind==='selection-rotate'){
      const p=this.pixel(event,g.target),s=this.selection,c=g.center;
      if(g.kind==='selection-scale')s.scale=Math.max(.01,Math.min(10,g.scale*Math.hypot(p.x-c.x,p.y-c.y)/g.startDistance));
      else{let angle=g.angle+(Math.atan2(p.y-c.y,p.x-c.x)-g.startAngle)*180/Math.PI;if(event.shiftKey)angle=Math.round(angle/15)*15;s.angle=((angle%360)+540)%360-180;}
      // Recomposite at most once per frame however fast the pointer moves.
      if(!this.previewQueued){this.previewQueued=true;this.previewRaf=requestAnimationFrame(()=>{this.previewQueued=false;this.previewRaf=0;if(!this.disposed&&this.selection)this.previewSelection();});}
    }
    else if(g.kind==='selection-move'){const p=this.pixel(event,g.target);this.selection.dx=g.dx+p.x-g.start.x;this.selection.dy=g.dy+p.y-g.start.y;this.previewSelection();}
    this.onRender();
  }
  /** Stroke samples from a pointer event, including coalesced ones. Raw and
   * regular move events report the same samples; timestamps drop repeats. */
  strokeSamples(event){const s=this.gesture.session,samples=event.getCoalescedEvents?.();for(const sample of samples?.length?samples:[event]){if(sample.timeStamp<=(s.lastTime??-Infinity))continue;s.lastTime=sample.timeStamp;this.sampleStroke(sample);}
    if(s.wetStyle)this.queueWet();}
  /** Draw wet ink now, or at the next frame when it was drawn under 8 ms ago:
   * pens report up to several hundred samples a second, more than any display
   * shows, and each redraw costs the compositor. */
  queueWet(){
    const now=performance.now();
    if(now-(this.wetDrawn??-Infinity)>=8){cancelAnimationFrame(this.wetFrameRequest);this.wetFrameRequest=null;this.wetDrawn=now;this.drawWet();return;}
    this.wetFrameRequest??=requestAnimationFrame(()=>{this.wetFrameRequest=null;this.wetDrawn=performance.now();this.drawWet();});
  }
  rawMove(event){const g=this.gesture;if(g?.kind!=='stroke'||g.id!==event.pointerId||g.session.ended)return;this.strokeSamples(event);}
  /** Pointer release. An interrupted pointer (pointercancel, lost capture: a
   * notification stealing focus, the pen leaving range) keeps what was drawn,
   * as in Krita; only Escape discards a gesture. */
  up(event){if(this.loading?.id===event.pointerId){this.loading.released=true;return;}const g=this.gesture;if(!g||g.id!==event.pointerId)return;if(g.kind==='stroke'&&g.session.ended)return;this.finish();}
  finish({navigation=true}={}){if(navigation&&this.touchNavigation?.active)this.touchNavigation.cancel();const g=this.gesture;
    if(g?.kind==='stroke'&&g.session.ended)return; // the done reply completes the commit
    if(this.loading)this.cancel();if(!g)return;
    if(g.kind==='shape'){this.gesture=null;if(this.overlay.hasPointerCapture(g.id))this.overlay.releasePointerCapture(g.id);this.run(()=>this.commitShape(g));this.onRender();return;}
    if(g.kind==='lasso-fill'){this.gesture=null;if(this.overlay.hasPointerCapture(g.id))this.overlay.releasePointerCapture(g.id);this.run(()=>this.commitLassoFill(g));this.onRender();return;}
    if(['pan','pick','resize'].includes(g.kind)){this.gesture=null;if(this.overlay.hasPointerCapture(g.id))this.overlay.releasePointerCapture(g.id);if(g.kind!=='pan')this.onUI();else this.onRender();return;}
    if(g.kind==='stroke'){
      const s=g.session;cancelAnimationFrame(s.raf);cancelAnimationFrame(s.tick);s.raf=null;
      s.stabilizer.finish();s.input.finish();s.ended=true;
      if(s.lastWorld)this.lastStroke={layerId:s.target.id,celId:drawingMetadata(s.target.figure).celId,world:s.lastWorld};
      this.flushStroke(s);
      if(this.overlay.hasPointerCapture(g.id))this.overlay.releasePointerCapture(g.id);
      return; // the gesture stays closing until the worker's done arrives
    }
    this.gesture=null;try{
    if(g.kind==='pose')this.editor.commitDrag();
    else if(g.kind==='lasso')return this.run(()=>this.selectShape(g));
  }finally{g.surface.pinned=g.kind==='lasso'&&Boolean(this.operation)||Boolean(this.selection?.surface===g.surface);if(this.selection?.surface===g.surface)this.previewSelection();else{this.owner.present(g.surface);this.owner.discard(g.target.figure);}if(this.overlay.hasPointerCapture(g.id))this.overlay.releasePointerCapture(g.id);this.sync();this.onUI();this.onRender();}}
  cancel({navigation=true,workerDead=false}={}){if(navigation)this.touchNavigation?.cancel();this.operation?.abort.abort();this.previewQueued=false;if(this.previewRaf){cancelAnimationFrame(this.previewRaf);this.previewRaf=0;}this.sequence++;if(this.wetFrameRequest){cancelAnimationFrame(this.wetFrameRequest);this.wetFrameRequest=null;}if(this.wetSession||this.wet){this.wetSession=null;this.wet?.clear();}const pending=this.loading;this.loading=null;if(pending&&this.overlay.hasPointerCapture(pending.id))this.overlay.releasePointerCapture(pending.id);const g=this.gesture;this.gesture=null;const disposePaths=s=>{s?.path?.dispose();if(s?.tick)cancelAnimationFrame(s.tick);};if(this.sessions?.size){const active=g?.kind==='stroke'?g.session:null;for(const s of [...this.sessions.values()]){if(s===active)continue;s.cancelled=true;disposePaths(s);if(s.raf){cancelAnimationFrame(s.raf);s.raf=null;}this.sessions.delete(s.id);s.resolveDone?.();s.owner.hold?.(s,0);s.owner.busy=false;if(!workerDead&&s.owner.strokeWorker?.worker)s.owner.strokeWorker.post({kind:'cancel',stroke:s.id});this.restoreStroke(s);if(s.surface){s.surface.pinned=false;if(!s.owner.disposed&&!s.surface.disposed){s.owner.present(s.surface);s.owner.discard(s.target.figure);}}}}if(!g){this.fillAbort?.abort();this.onRender();return;}if(g.kind==='pan'){Object.assign(this.state.view,g.view);if(this.overlay.hasPointerCapture(g.id))this.overlay.releasePointerCapture(g.id);this.onView();this.onRender();return;}if(g.kind==='pick'){this.pickAbort?.abort();if(this.overlay.hasPointerCapture(g.id))this.overlay.releasePointerCapture(g.id);return;}if(g.kind==='shape'||g.kind==='lasso-fill'){cancelAnimationFrame(g.raf);g.surface.pinned=false;if(this.overlay.hasPointerCapture(g.id))this.overlay.releasePointerCapture(g.id);this.onRender();return;}if(g.kind==='resize'){this.settings.size=g.size;if(this.overlay.hasPointerCapture(g.id))this.overlay.releasePointerCapture(g.id);this.onUI();this.onRender();return;}if(g.kind==='stroke'){const s=g.session;s.cancelled=true;disposePaths(s);cancelAnimationFrame(s.raf);s.raf=null;this.sessions.delete(s.id);s.resolveDone?.();s.owner.hold?.(s,0);s.owner.busy=false;if(!workerDead&&this.owner?.strokeWorker?.worker)this.owner.strokeWorker.post({kind:'cancel',stroke:s.id});this.restoreStroke(s);}if(g.kind==='pose')this.editor.cancelDrag();if(g.kind==='selection-move')this.cancelSelection();if(g.kind==='selection-scale'||g.kind==='selection-rotate'){const s=this.selection;if(s){s.scale=g.scale;s.angle=g.angle;this.previewSelection();}}if(g.surface){g.surface.pinned=false;this.owner?.present(g.surface);this.owner?.discard(g.target.figure);}this.prepareVisible();if(this.overlay.hasPointerCapture(g.id))this.overlay.releasePointerCapture(g.id);this.onRender();}
  async barrier(options){await this.settle({selection:true});if(this.loading)throw messageError(new Error(''), "errors.drawingController.waitForTheDrawingToFinishLoading", {});await drawingBarrier(this.editor.report,options);}
  /** Fill bounds follow the document, independent of display zoom. */
  fillBounds(target,store){
    const matrix=this.pixelMatrix(target),toPixel=p=>inversePoint(matrix,p);
    const report=this.editor.report,stage=[[0,0],[report.canvas_width,0],[report.canvas_width,report.canvas_height],[0,report.canvas_height]].map(([x,y])=>toPixel({x,y}));
    const box=points=>({x:Math.floor(Math.min(...points.map(p=>p.x))),y:Math.floor(Math.min(...points.map(p=>p.y))),width:Math.ceil(Math.max(...points.map(p=>p.x)))-Math.floor(Math.min(...points.map(p=>p.x))),height:Math.ceil(Math.max(...points.map(p=>p.y)))-Math.floor(Math.min(...points.map(p=>p.y)))});
    return unionRects(box(stage),store.bounds);
  }
  fill(target,surface,point){return this.pixelOperation({messageKey:'drawingController.fillingDrawing'},async op=>{
    const controller=this.fillAbort=op.abort,owner=op.owner,settings={...this.settings},sampleAll=settings.sampleAll;
    if(!surface?.store||surface.disposed){surface=await owner.surface(target.figure);op.check();}
    if(!surface?.store)return;
    try{
      const bounds=this.fillBounds(target,surface.store);
      if(!bounds)return;
      let source;
      if(sampleAll){
        if(bounds.width*bounds.height>FILL_SOURCE_MAX_PIXELS)throw messageError(new Error(''), "errors.drawingController.sampleAllLayersSupportsFillRegionsUpTo", {});
        const sourceBytes=bounds.width*bounds.height*4;
        if(sourceBytes*2>owner.hardBudget)throw messageError(new Error(''), "errors.drawingCompositeTransport.theFillExceedsTheDrawingWorkingMemoryLimit", {});
        // Publication needs its own transfer reservation. It must complete
        // before pinning the destination or reserving the remaining budget.
        await this.barrierForComposite(controller.signal);op.check();
        surface=await owner.surface(target.figure);op.check();surface.pinned=true;
        op.reserve(surface,owner.hardBudget);
        if(sourceBytes*2>op.maxBytes)throw messageError(new Error(''), "errors.drawingCompositeTransport.theFillExceedsTheDrawingWorkingMemoryLimit", {});
        source=await this.sampleArtwork(target,bounds,controller.signal);op.check();
        op.copiedBytes=source.byteLength;
      }else{surface.pinned=true;op.reserve(surface,owner.hardBudget);}
      const tiles=await this.copyWorkerTiles(surface,op,t=>tileIntersects(t,bounds));
      const result=await owner.worker.request('fill',{bounds,tiles,options:{maxBytes:op.maxBytes,...point,color:[...rgbOf(settings.color),Math.round(settings.opacity*255)],tolerance:settings.tolerance,expansion:settings.expansion,gap:settings.gap,clip:this.marqueeOn(target)?this.marquee.mask:null},source},{signal:controller.signal,transfer:[...tiles.map(t=>t.pixels),...(source?[source]:[])]});
      op.check();op.received(result.tiles);await this.commitPixels(target,result.tiles,'Fill drawing',op);this.onStatus(interfaceText('drawingController.filled'), 'drawingController.filled');
    }finally{surface.pinned=false;owner.discard(target.figure);if(this.fillAbort===controller)this.fillAbort=null;}
  });}
  async barrierForComposite(signal){await drawingBarrier(this.editor.report,{signal});}
  makeSelection(g){
    const bounds=g.mask??lassoBounds(g.points);if(!bounds)return;const outline=this.marquee;this.endSelection(true);
    const xs=g.points?.map(p=>p.x),ys=g.points?.map(p=>p.y),cx=xs?(Math.min(...xs)+Math.max(...xs))/2:bounds.x+bounds.width/2,cy=ys?(Math.min(...ys)+Math.max(...ys))/2:bounds.y+bounds.height/2;
    return this.pixelOperation({messageKey:'drawingController.selectingPixels'},async op=>{
      const owner=op.owner;
      const surface=(!g.surface?.disposed&&g.surface?.store)?g.surface:await owner.surface(g.target.figure);
      op.check();
      if(!surface?.store)return;
      surface.pinned=true;
      try{
        op.reserve(surface);const tiles=await this.copyWorkerTiles(surface,op,t=>tileIntersects(t,bounds));
        const result=await owner.worker.request('select',{tiles,points:g.points,mask:g.mask,maxBytes:op.maxBytes},{signal:op.abort.signal,transfer:tiles.map(t=>t.pixels)});
        op.check();op.received(result.tiles);
        const stores=selectionStores(surface.store,result.tiles),s={...stores,cx,cy,target:g.target,surface,bounds,points:g.points,mask:g.mask,dx:0,dy:0,scale:1,angle:0,filter:this.settings.filter};
        s.presenter=selectionPresenter(s,owner);this.selection=s;if(outline)this.marquee=outline;else this.setMarquee(g.target,surface,g.mask??{...bounds,points:g.points});owner.hold(op,0);owner.surfaceVersion++;owner.onChange();this.previewSelection();this.onUI();this.onStatus(interfaceText('drawingController.selected'), 'drawingController.selected');
      }finally{surface.pinned=this.selection?.surface===surface;if(!surface.pinned)owner.discard(g.target.figure);}
    },{selection:true});
  }
  previewSelection(){const s=this.selection;if(!s||s.committing)return;s.presenter.stamp++;this.onRender();}
  commitSelection(s,label,{remove=false,operation,labelKey}={}){
    if(s.committing)return s.committing;
    const commit=async op=>{
      if(this.selection!==s)throw messageError(new DOMException('', 'AbortError'), "errors.drawingController.selectionChanged", {});
      const owner=op.owner,abort=s.abort=op.abort;
      if(!s.surface?.store||s.surface.disposed){s.surface=await owner.surface(s.target.figure);op.check();}
      if(!s.surface?.store){this.endSelection(false);return false;}
      op.reserve(s.surface);
      const matrix=selectionMatrix(s),selected=new Set(selectionTiles(s.surface.store,s.source,matrix,this.settings.filter,{remove,maxBytes:op.maxBytes}));
      const tiles=await this.copyWorkerTiles(s.surface,op,t=>selected.has(t));
      const source=await this.copyWorkerTiles({store:s.source},op);
      const result=await owner.worker.request('selection',{tiles,selection:{matrix,tiles:source,remove,filter:this.settings.filter,maxBytes:op.maxBytes}},{signal:abort.signal,transfer:[...source.map(t=>t.pixels),...tiles.map(t=>t.pixels)]});
      op.check();if(this.selection!==s)throw messageError(new DOMException('', 'AbortError'), "errors.drawingController.selectionChanged", {});op.received(result.tiles);
      // The selection buffers remain live until the cel replacement finishes;
      // keep them in the owner's budget while it reserves the committed tiles.
      const changed=await this.commitPixels(s.target,result.tiles,label,op);this.endSelection(false);this.marquee=null;return changed;
    };
    s.committing=(operation?commit(operation):this.pixelOperation(label,commit,{labelKey})).finally(()=>{if(this.selection===s)this.endSelection(false);this.onRender();});
    return s.committing;
  }
  selectionContains(point){const s=this.selection;if(!s)return false;const angle=-s.angle*Math.PI/180,x=point.x-s.cx-s.dx,y=point.y-s.cy-s.dy,px=Math.floor(s.cx+(Math.cos(angle)*x-Math.sin(angle)*y)/(s.scale*(s.fx??1))),py=Math.floor(s.cy+(Math.sin(angle)*x+Math.cos(angle)*y)/(s.scale*(s.fy??1)));return s.mask?Boolean(maskValue(s.mask,px,py)):lassoContains(s.points,px,py);}
  applySelection(){const s=this.selection;if(!s)return;if(s.committing)return s.committing;if(!moved(s)){this.cancelSelection();return;}return this.commitSelection(s,'Transform selected pixels',{labelKey:'drawingController.transformSelection'});}
  endSelection(cancel=true){const s=this.selection;if(!s)return;this.selection=null;if(cancel)s.abort?.abort();s.presenter?.dispose();s.surface.pinned=false;this.owner.surfaceVersion++;this.owner.present(s.surface);this.onRender();}
  // Every seek and history step cancels: with nothing selected nothing changes, and a pass of the chrome on every tick of a scrub would read the frame for the inspector.
  cancelSelection(){const held=Boolean(this.selection||this.marquee);this.endSelection(true);this.marquee=null;if(held)this.onUI();this.onRender();}
  async applyFilter(kind){
    if(!FILTER_LABELS[kind])throw messageError(new Error(''), "errors.drawingController.unknownDrawingFilter", {});await this.settleFloating();
    const e=this.editor,target=e.drawingTarget();if(!target.figure)throw messageError(new Error(''), "errors.drawingController.paintADrawingBeforeFilteringIt", {});
    const owner=this.owner,revision=e.revision,surface=await owner.surface(target.figure),clip=this.marqueeOn(target)?this.marquee.mask:null,st=this.settings;
    const base=clip?{x:clip.x,y:clip.y,width:clip.width,height:clip.height}:surface.store.bounds;if(!base)return;
    // Blur spreads paint: read and write a margin around the content.
    const pad=kind==='blur'?Math.ceil(st.filterRadius*2)+2:0,bounds={x:base.x-pad,y:base.y-pad,width:base.width+2*pad,height:base.height+2*pad};
    if(kind==='blur'&&bounds.width*bounds.height>DRAWING_MAX_PIXELS)throw messageError(new Error(''), "errors.drawingController.selectASmallerAreaTheFilterExceeds16", {});
    return this.pixelTool(target,surface,'filter',{bounds,options:{kind,mask:clip,radius:st.filterRadius,hue:st.hue,saturation:st.saturation,lightness:st.lightness,brightness:st.brightness,contrast:st.contrast}},FILTER_LABELS[kind],`drawingController.filter.${kind}`);
  }
  /** The selection outline is the canonical selection: a pixel mask on one
   * cel that clips painting and fills. Moving, scaling or rotating selected
   * pixels floats them into `this.selection`, derived from the outline. */
  setMarquee(target,surface,mask){
    this.marquee=mask?{celId:drawingMetadata(target.figure).celId,target,surface,mask,edges:mask.points?mask.points.flatMap((p,i)=>{const q=mask.points[(i+1)%mask.points.length];return[p.x,p.y,q.x,q.y];}):maskEdges(mask)}:null;
    this.onUI();this.onRender();return this.marquee;
  }
  marqueeOn(target){const m=this.marquee;if(!m||!target?.figure)return false;const id=drawingMetadata(target.figure).celId;return m.celId===id||m.celId===target.migratedFrom;}
  marqueeContains(point){return Boolean(this.marquee&&maskValue(this.marquee.mask,Math.floor(point.x),Math.floor(point.y)));}
  /** Combine a finished lasso, rectangle or ellipse gesture with the outline. */
  selectShape(g){
    if(g.points&&(g.mode??'replace')==='replace'){this.cancelSelection();return this.makeSelection(g);}
    let shape;
    if('maskOverride' in g)shape=g.maskOverride??null;
    else{const points=g.shape==='lasso'||!g.shape?g.points:g.points?.length>2?g.points:null,mask=points?lassoMask(points):null;shape=mask&&(mask.points||mask.mask.some(Boolean))?mask:null;}
    if(!shape&&g.mode==='replace'){this.cancelSelection();return;}
    const combined=combineMasks(this.marqueeOn(g.target)?this.marquee.mask:null,shape,g.mode??'replace');
    this.cancelSelection();if(!combined)return;
    this.setMarquee(g.target,g.surface,combined);return this.float();
  }
  /** Magic wand: select the contiguous region similar to the clicked pixel. */
  async wandSelect(target,surface,point,mode){
    const owner=this.owner,revision=this.editor.revision,bounds=this.fillBounds(target,surface.store);
    if(!bounds)return;if(bounds.width*bounds.height>DRAWING_MAX_PIXELS)throw messageError(new Error(''), "errors.drawingController.zoomInBeforeSelectingTheAreaExceeds16", {});
    const source=this.settings.sampleAll?await this.compositeSource(target,bounds):undefined;
    const tiles=[...TileStore.tilesInRect(bounds.x,bounds.y,bounds.width,bounds.height)].map(([tx,ty])=>surface.store.get(tx,ty)).filter(Boolean).map(t=>({tx:t.tx,ty:t.ty,pixels:t.pixels.slice().buffer}));
    const result=await owner.worker.request('flood-mask',{bounds,tiles,options:{...point,tolerance:this.settings.tolerance,gap:this.settings.gap},source},{transfer:[...tiles.map(t=>t.pixels),...(source?[source]:[])]});
    if(owner!==this.owner||revision!==this.editor.revision)return;
    return this.selectShape({target,surface,mode,shape:'mask',points:null,maskOverride:result.mask});
  }
  /** Float the outlined pixels so they can move, scale or rotate. */
  ensureFloating(){if(this.selection)return this.selection;if(!this.marquee)return null;return this.float().then(()=>this.selection);}
  float(){const m=this.marquee;return this.makeSelection({target:m.target,surface:m.surface,mask:m.mask,points:m.mask.points});}
  settleFloating(){const s=this.selection;if(!s)return;if(moved(s))return this.applySelection();this.endSelection(true);}
  async compositeSource(target,bounds){await this.barrierForComposite();return this.sampleArtwork(target,bounds);}
  /** The visible artwork of the frame, in the pixels of `target`'s cel: the engine draws it
   * (engine/engine-composite.mjs) from the published drawings. */
  sampleArtwork(target,bounds,signal){return this.artwork({bounds,matrix:inverseMatrix(this.pixelMatrix(target)),signal});}
  /** Pixel-space frame of the floating selection (or outline): corners, centre
   * and the rotate handle, placed a fixed screen distance above the top edge. */
  selectionFrame(target){
    const s=this.selection,m=s?.bounds??s?.mask??this.marquee?.mask;if(!m)return null;
    const cx=s?.cx??m.x+m.width/2,cy=s?.cy??m.y+m.height/2,dx=s?.dx??0,dy=s?.dy??0,sc=s?.scale??1,a=(s?.angle??0)*Math.PI/180,fx=s?.fx??1,fy=s?.fy??1,cos=Math.cos(a),sin=Math.sin(a);
    const t=p=>{const u=(p.x-cx)*sc*fx,v=(p.y-cy)*sc*fy;return{x:cx+dx+cos*u-sin*v,y:cy+dy+sin*u+cos*v};};
    const corners=[[m.x,m.y],[m.x+m.width,m.y],[m.x+m.width,m.y+m.height],[m.x,m.y+m.height]].map(([x,y])=>t({x,y}));
    const matrix=this.pixelMatrix(target),o=transformPoint(matrix,{x:0,y:0}),e=transformPoint(matrix,{x:1,y:0}),view={report:this.editor.report,frame:this.editor.evaluatedFrame,view:this.state.view,cameraEnabled:false};
    const so=worldToScreen(o,view),se=worldToScreen(e,view),unit=Math.hypot(se.x-so.x,se.y-so.y)||1;
    const top=t({x:m.x+m.width/2,y:m.y}),up={x:sin,y:-cos},gap=28/unit*(fy<0?-1:1);
    return {corners,center:{x:cx+dx,y:cy+dy},rotate:{x:top.x+up.x*gap,y:top.y+up.y*gap},top,unit};
  }
  /** 'scale' or 'rotate' when a pixel-space point is on a selection handle. */
  selectionHandleAt(point,target){
    if(!this.selection&&!this.marquee)return null;let f;try{f=this.selectionFrame(target);}catch{return null;}if(!f)return null;
    const hit=q=>Math.hypot(point.x-q.x,point.y-q.y)*f.unit<=9;
    if(hit(f.rotate))return 'rotate';if(f.corners.some(hit))return 'scale';return null;
  }
  async action(action){if(action==='cancel-selection')return this.cancelSelection();const pending=this.settle();if(pending)await pending;const e=this.editor,ids=[e.activeLayerId];
    if(action==='new'){const layer=e.createDrawingLayer();this.state.selectedTrackId=layer.id;this.getTimeline()?.selectTrack?.(layer.id);this.sync();this.onUI();return;}
    if(!SELECTION_ACTIONS.includes(action))await this.applySelection();
    if(['select-all','invert-selection'].includes(action)){
      await this.settleFloating();const target=e.drawingTarget();if(!target.figure)throw messageError(new Error(''), "errors.drawingController.paintADrawingBeforeSelectingItsPixels", {});
      const surface=await this.owner.surface(target.figure),bounds=this.fillBounds(target,surface.store);if(!bounds)return;
      const mask=action==='select-all'?rectMask(bounds):invertMask(this.marqueeOn(target)?this.marquee.mask:null,bounds);
      this.cancelSelection();if(mask)this.setMarquee(target,surface,mask);return;
    }
    if(action==='deselect')return this.cancelSelection();
    if(action==='fill-selection'){
      await this.settleFloating();const m=this.marquee;if(!m)throw messageError(new Error(''), "errors.drawingController.selectPixelsBeforeFillingTheSelection", {});
      const target=e.drawingTarget();if(!this.marqueeOn(target))throw messageError(new Error(''), "errors.drawingController.theSelectionBelongsToAnotherDrawing", {});
      const surface=await this.owner.surface(target.figure);return this.pixelTool(target,surface,'fill-mask',{mask:m.mask,color:[...rgbOf(this.settings.color),Math.round(this.settings.opacity*255)]},'Fill selection','drawingController.fillSelection');
    }
    if(action==='flip-selection-x'||action==='flip-selection-y'){const s=await this.ensureFloating();if(!s)throw messageError(new Error(''), "errors.drawingController.selectPixelsToFlip", {});const key=action==='flip-selection-x'?'fx':'fy';s[key]=-(s[key]??1);this.previewSelection();this.onUI();return;}
    if(action.startsWith('filter-'))return this.applyFilter(action.slice(7));
    if(action==='swap-colors'){[this.settings.color,this.settings.color2]=[this.settings.color2??'#ffffff',this.settings.color];this.onUI();this.paintPreview(this.panel);return;}
    if(action==='save-preset'){
      const found=this.library.find(this.settings.preset),{id,name}=this.library.add({name:found?.name??interfaceText('drawingView.custom'),settings:this.currentBrush,notes:found?.notes});
      this.settings.preset=id;this.onUI();this.brushEditor?.refresh();this.onStatus(interfaceText('drawingController.brushSaved', {name}), 'drawingController.brushSaved', {name});return;
    }
    if(action==='delete-preset'){const id=this.settings.preset;if(!this.library.isOwn(id))return;this.library.remove(id);this.settings.preset=null;this.onUI();return;}
    if(action==='import-brush')return this.importBrushes();
    if(action==='export-brush'){
      const found=this.library.find(this.settings.preset),link=document.createElement('a');link.download=`${(found?.name??'brush').replace(/[^\p{L}\p{N} ._()+-]/gu,'_')}.myb`;
      link.href=URL.createObjectURL(new Blob([brushFile(this.currentBrush,{notes:found?.notes})],{type:'application/json'}));link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1e4);return;
    }
    if(action==='mirror-x'||action==='mirror-y'){const key=action==='mirror-x'?'mirrorX':'mirrorY';this.settings[key]=!this.settings[key];this.onUI();this.onRender();return;}
    if(action==='flip-view'){this.state.view.flip=!this.state.view.flip;this.onUI();this.onRender();return;}
    if(action==='blank')return e.drawingKey(ids,e.tick,{blank:true});if(action==='copy-key'){if(!e.drawingKey(ids))this.onStatus(interfaceText('drawingController.alreadyDrawing'), 'drawingController.alreadyDrawing');return;}
    if(action==='extend')return e.extendDrawing(ids,this.settings.length);if(action==='next-blank'||action==='next-copy')return e.nextDrawing(ids,{blank:action==='next-blank',length:this.settings.length});
    if(action==='apply-selection')return this.applySelection();if(action==='cancel-selection')return this.cancelSelection();if(action==='retry')return this.barrier();
    if(action==='reset-rotation'){this.state.view.rotation=0;this.onRender();return;}
    if(action==='delete-pixels'){const s=await this.ensureFloating();if(!s)return;return this.commitSelection(s,'Delete selected pixels',{remove:true,labelKey:'drawingController.deleteSelection'});}
    if(action==='duplicate-layer'){await this.barrier();const source=e.getLayer(e.activeLayerId),end=e.report._styk.layerSheet.tracks[source.id].end;const old=e._sheetClipboard;try{e.sheetCopyFrames([source.id],0,end-1);return e.movieclipBatch('Duplicate drawing layer',()=>{const layer=e.createLayer(source.name+' copy',{drawing:true});e.sheetPasteFrames([layer.id],0);});}finally{e._sheetClipboard=old;}}
    if(['copy-pixels','cut-pixels'].includes(action)){await this.ensureFloating();return this.pixelOperation({messageKey:'drawingController.copyingPixels'},async op=>{
      const s=this.selection;if(!s)throw messageError(new Error(''), "errors.drawingController.selectPixelsWithTheLassoFirst", {});
      await this.getClipboard().copy('drawing-pixels',async()=>{
        op.reserve(s.surface,op.owner.hardBudget,op.owner.scratchBudget);
        const tiles=await this.copyWorkerTiles({store:s.source},op,()=>true,{encoded:true});
        const result=await op.owner.worker.request('copy-selection',{tiles,maxBytes:op.maxBytes},{signal:op.abort.signal,transfer:tiles.map(t=>t.png??t.pixels)});
        op.check();if(this.selection!==s)throw messageError(new DOMException('', 'AbortError'), "errors.drawingController.theSelectionChangedCopyItAgain", {});
        // Encoding is finished; retain only the packet/transfer working set
        // while the native clipboard acknowledges its bounded chunks.
        op.owner.hold(op,result.tiles.reduce((n,t)=>n+t.png.length*4+128,0)+128*1024,s.surface);
        const bounds=s.source.bounds,matrix=multiplyMatrix(this.pixelMatrix(s.target),selectionMatrix(s)),world=transformPoint(matrix,bounds??s.bounds);
        const clip={version:2,pixelsPerUnit:drawingMetadata(s.target.figure).pixelsPerUnit,bounds,tiles:result.tiles,world,matrix};validatePixelClipboard(clip);e._drawingPixelClipboard=clip;return true;
      },{signal:op.abort.signal,checkCurrent:op.check});
      op.check();if(action==='cut-pixels')await this.commitSelection(s,'Cut selected pixels',{remove:true,operation:op});
      return true;
    });}
    if(action==='paste-pixels')return this.pixelOperation({messageKey:'drawingController.pastingPixels'},op=>this.getClipboard().paste('drawing-pixels',async()=>{
      const clip=e._drawingPixelClipboard;if(!clip)throw messageError(new Error(''), "errors.drawingController.copySelectedPixelsFirst", {});validatePixelClipboard(clip);this.cancelSelection();if(clip.version===2&&!clip.tiles.length)return false;
      const owner=op.owner;
      let target=e.prepareDrawingCel({pixelsPerUnit:this.settings.resolution,world:clip.world}),surface;op.rebase();
      try{
        surface=await owner.surface(target.figure);op.check();surface.pinned=true;op.reserve(surface,owner.hardBudget,owner.scratchBudget);
        const d=drawingMetadata(target.figure);
        if(d.version===1){const figure=migrateDrawingFigure(target.figure,nextFigureTypeId(e.report.figure_types),{bounds:surface.store.bounds});owner.retarget(d.celId,figure);target={...target,figure,object:{...structuredClone(target.object),figure_type_id:figure.figure_type_id},migratedFrom:d.celId};}
        const sourceMatrix=clip.matrix??[1/clip.pixelsPerUnit,0,0,1/clip.pixelsPerUnit,clip.world?.x??0,clip.world?.y??0];
        const matrix=multiplyMatrix(inverseMatrix(this.pixelMatrix(target)),sourceMatrix).map(n=>Math.abs(n-Math.round(n))<1e-9?Math.round(n):n);
        const coverage=clip.version===2?indexedTileCoverage(clip.tiles,matrix,this.settings.filter,op.maxBytes):null;
        const bounds=coverage?null:transformSupportBounds({x:0,y:0,width:clip.width,height:clip.height},matrix,this.settings.filter);
        const tiles=await this.copyWorkerTiles(surface,op,t=>coverage?coverage.has(tileKey(t.tx,t.ty)):tileIntersects(t,bounds));
        const result=await owner.worker.request('paste',{tiles,clip,matrix,filter:this.settings.filter,maxBytes:op.maxBytes},{signal:op.abort.signal,transfer:tiles.map(t=>t.pixels)});
        op.check();op.received(result.tiles);return await this.commitPixels(target,result.tiles,'Paste selected pixels',op);
      }finally{if(surface){surface.pinned=false;owner.present(surface);}owner.discard(target.figure);}
    },{signal:op.abort.signal,checkCurrent:op.check}));
    if(action==='resample'){
      const target=e.drawingTarget();if(!target.figure)throw messageError(new Error(''), "errors.drawingController.paintADrawingBeforeResamplingIt", {});
      const resolution=this.settings.resolution,d=drawingMetadata(target.figure),ratio=resolution/d.pixelsPerUnit;
      if(ratio===1){this.onStatus(interfaceText('drawingController.sameResolution'), 'drawingController.sameResolution');return;}
      await this.barrier();
      return this.pixelOperation({messageKey:'drawingController.resamplingDrawing'},async op=>{
        const surface=await op.owner.surface(target.figure);op.check();surface.pinned=true;
        try{
          op.reserve(surface);const tiles=await this.copyWorkerTiles(surface,op);
          const result=await op.owner.worker.request('resample',{tiles,ratio,filter:this.settings.filter,maxBytes:op.maxBytes},{signal:op.abort.signal,transfer:tiles.map(t=>t.pixels)});
          op.check();op.owner.hold(op,0);e.resampleDrawing(target,{pixelsPerUnit:resolution,tiles:result.tiles,bounds:result.bounds,owned:true});
          this.onStatus(interfaceText('drawingController.resampled'), 'drawingController.resampled');
        }finally{surface.pinned=false;}
      });
    }
  }

  /** Adds `.myb` files to the person's brushes and takes up the last one. */
  importBrushes(){
    const input=Object.assign(document.createElement('input'),{type:'file',accept:'.myb',multiple:true});
    input.addEventListener('change',()=>this.run(async()=>{
      let last=null,failed=null;
      for(const file of [...input.files].slice(0,100))try{const {settings,notes}=parseBrushFile(await file.text());last=this.library.add({name:file.name.replace(/\.myb$/i,'').replaceAll('_',' '),settings,notes});}catch(error){failed=error;}
      if(last){this.chooseBrush(last.id);this.onStatus(interfaceText('drawingController.brushSaved',{name:last.name}),'drawingController.brushSaved',{name:last.name});}
      if(failed)this.onError(failed);
    }),{once:true});
    input.click();
  }
  change(event){this.finish();const input=event.target,name=input.dataset.drawSetting;if(!name)return;this.settings[name]=input.type==='checkbox'?input.checked:input.type==='color'||name==='filter'||input.dataset.drawText!==undefined?input.value:Number(input.value);if(name==='filter'&&this.selection){this.selection.filter=this.settings.filter;this.previewSelection();}this.sync();this.onUI();}
  /** Alt-click/drag with the brush or fill picks the visible colour. */
  pickColor(event){
    if(!this.sampleColor||this.picking)return;this.pickAbort?.abort();const abort=this.pickAbort=new AbortController();this.picking=true;
    this.sampleColor(event.clientX,event.clientY,abort.signal).then(rgb=>{if(abort.signal.aborted||!Array.isArray(rgb))return;this.settings.color=hexColor(rgb);this.onUI();this.paintPreview(this.panel);},error=>{if(!abort.signal.aborted&&!/cancel|superseded/i.test(error.message))this.onStatus(errorText(error), error.messageKey, error.messageParams);}).finally(()=>{this.picking=false;});
  }
  /** The inspector's live brush sample, rasterized by the real stroke engine so
   * hardness, flow, opacity, texture and pressure render faithfully. Preview
   * pixels cap the brush at 30 px so the dab stays readable; pixelsPerUnit
   * keeps the stabilization pull honest at that capped scale. Any failure here
   * must never break the inspector. */
  paintPreview(root){
    const preview=root?.querySelector?.('[data-brush-preview]');if(!preview)return;
    try{
      const dpr=window.devicePixelRatio||1,w=Math.round(preview.clientWidth*dpr),h=Math.round(preview.clientHeight*dpr);
      if(w<8||h<8)return;
      if(preview.width!==w||preview.height!==h){preview.width=w;preview.height=h;}
      const s=this.settings,erase=this.tool==='eraser',color=rgbOf(s.color);
      // The inspector re-renders after every stroke; rasterize the preview
      // stroke only when its inputs change and re-blit the cached result.
      const key=JSON.stringify([w,h,erase,s.color,this.library.pressureCurve,...brushKeys.map(k=>s[k])]),cached=this.previewCache;
      if(cached?.key===key){if(preview.dataset.previewKey!==key){const ctx=preview.getContext('2d');ctx.clearRect(0,0,w,h);if(cached.image)ctx.putImageData(cached.image,cached.x,cached.y);preview.dataset.previewKey=key;}return;}
      const px=Math.max(1,Math.min(30,s.size)),ppu=px/Math.max(.5,s.size);
      const pad=Math.ceil(px/2)+3,span=Math.max(1,w-2*pad),mid=h/2,amp=Math.max(0,Math.min(h*.22,mid-pad-2));
      const store=new TileStore();
      if(erase){
        // A solid mid-gray band lets the transparent erase cut show the
        // checkerboard behind the canvas.
        const band={x:pad,y:Math.floor(mid-amp-px*.6),width:span,height:Math.max(1,Math.ceil(2*(amp+px*.6)))};
        for(const [tx,ty] of TileStore.tilesInRect(band.x,band.y,band.width,band.height))store.set(tx,ty,new Uint8ClampedArray([136,136,136,255]));
      }
      const n=40,samples=[];
      for(let i=0;i<n;i++){const t=i/(n-1);samples.push({x:pad+span*t,y:mid+Math.sin(t*Math.PI*2)*amp,pressure:.15+.85*Math.sin(Math.PI*t),time:i*8});}
      if(!paintStroke(store,{...this.brushSettings(),color,alphaLock:false,colorize:false,erase,seed:1,pixelsPerUnit:ppu},samples))return;
      const bounds=store.bounds,ctx=preview.getContext('2d'),image=bounds?new ImageData(store.readRect(bounds.x,bounds.y,bounds.width,bounds.height),bounds.width,bounds.height):null;
      ctx.clearRect(0,0,w,h);if(image)ctx.putImageData(image,bounds.x,bounds.y);
      this.previewCache={key,image,x:bounds?.x,y:bounds?.y};preview.dataset.previewKey=key;
    }catch{}
  }
  overlayDraw(ctx){
    this.settleWet();
    if(!this.active)return;let target;try{target=this.gesture?.target??this.editor.drawingTarget();}catch{target=null;}
    const view={report:this.editor.report,frame:this.editor.evaluatedFrame,view:this.state.view,cameraEnabled:false};
    ctx.save();
    // Symmetry axes through the stage centre.
    if(this.settings.mirrorX||this.settings.mirrorY){
      const r=this.editor.report,line=(a,b)=>{const p=worldToScreen(a,view),q=worldToScreen(b,view);ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.stroke();};
      ctx.setLineDash([6,6]);ctx.lineWidth=1;ctx.strokeStyle='rgba(232,64,160,.85)';
      if(this.settings.mirrorX)line({x:r.canvas_width/2,y:-1e5},{x:r.canvas_width/2,y:1e5});
      if(this.settings.mirrorY)line({x:-1e5,y:r.canvas_height/2},{x:1e5,y:r.canvas_height/2});
    }
    const item=target?.figure?this.celItem(target):null;
    const outline=this.marquee&&(this.marqueeOn(target)?this.marquee:null);
    const matrix=item?drawingPixelMatrix(item):outline?this.pixelMatrix(outline.target):null;
    if(matrix){
      const g=this.gesture,screen=p=>worldToScreen(transformPoint(matrix,p),view);
      // Pixel space → screen as one affine transform for the outline path.
      const o=screen({x:0,y:0}),ux=screen({x:1,y:0}),uy=screen({x:0,y:1}),unit=Math.hypot(ux.x-o.x,ux.y-o.y)||1;
      if(outline){
        const s=this.selection;ctx.save();ctx.transform(ux.x-o.x,ux.y-o.y,uy.x-o.x,uy.y-o.y,o.x,o.y);
        if(s){ctx.translate(s.cx+s.dx,s.cy+s.dy);ctx.rotate(s.angle*Math.PI/180);ctx.scale(s.scale*(s.fx??1),s.scale*(s.fy??1));ctx.translate(-s.cx,-s.cy);}
        const path=outline.path??=(()=>{const p=new Path2D(),e=outline.edges,m=outline.mask;if(!e){p.rect(m.x,m.y,m.width,m.height);return p;}for(let i=0;i<e.length;i+=4){p.moveTo(e[i],e[i+1]);p.lineTo(e[i+2],e[i+3]);}return p;})();
        const width=1/(unit*(s?.scale??1));ctx.lineWidth=width*1.5;ctx.setLineDash([]);ctx.strokeStyle='rgba(255,255,255,.9)';ctx.stroke(path);
        ctx.lineWidth=width;ctx.setLineDash([4*width,4*width]);ctx.strokeStyle='#2878ed';ctx.stroke(path);ctx.restore();
      }
      // Shape previews in world space.
      if(g?.kind==='shape'){
        const pts=this.shapePoints(g),d=drawingMetadata(target.figure);ctx.save();ctx.beginPath();
        pts.forEach((p,i)=>{const q=worldToScreen(p,view);i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y);});
        if(g.kind==='shape'&&!this.settings.shapeFill){ctx.lineCap=ctx.lineJoin='round';ctx.strokeStyle=this.settings.color;ctx.globalAlpha=.6;ctx.lineWidth=Math.max(1,this.settings.size*d.pixelsPerUnit*unit);ctx.stroke();}
        else{ctx.fillStyle=this.settings.color;ctx.globalAlpha=.4;ctx.fill();}
        ctx.restore();
      }
      // What the lasso has gone round so far, as it will be filled.
      if(g?.kind==='lasso-fill'&&g.points.length){
        const trace=()=>{ctx.beginPath();g.points.forEach((p,i)=>{const q=worldToScreen(p,view);i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y);});};
        ctx.save();ctx.fillStyle=ctx.strokeStyle=this.settings.color;ctx.lineJoin='round';ctx.globalAlpha=.55*this.settings.opacity;trace();ctx.fill('nonzero');ctx.globalAlpha=1;ctx.lineWidth=1;ctx.stroke();ctx.restore();
      }
      if(this.tool==='lasso'&&this.selection&&outline&&g?.kind!=='lasso'){
        const f=this.selectionFrame(outline.target),sc=p=>worldToScreen(transformPoint(matrix,p),view);ctx.save();ctx.setLineDash([]);
        const top=sc(f.top),rot=sc(f.rotate);ctx.strokeStyle='#2878ed';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(top.x,top.y);ctx.lineTo(rot.x,rot.y);ctx.stroke();
        for(const p of f.corners){const q=sc(p);ctx.fillStyle='#fff';ctx.fillRect(q.x-4.5,q.y-4.5,9,9);ctx.strokeRect(q.x-4.5,q.y-4.5,9,9);}
        ctx.beginPath();ctx.arc(rot.x,rot.y,5,0,Math.PI*2);ctx.fillStyle='#fff';ctx.fill();ctx.stroke();ctx.restore();
      }
      const points=g?.kind==='lasso'?g.points:null;
      if(points?.length){ctx.setLineDash([4,4]);ctx.lineWidth=1;ctx.strokeStyle='#2878ed';ctx.beginPath();points.forEach((p,i)=>{const q=screen(p);i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y);});ctx.closePath();ctx.stroke();}
      if(this.cursor&&target?.figure&&this.gesture?.kind!=='pan'&&this.gesture?.kind!=='pick'&&this.state.drag?.kind!=='pan'&&['brush','eraser'].includes(this.tool)){
        const d=drawingMetadata(target.figure),center=worldToScreen(this.point(this.cursor),view),radius=Math.max(1,this.settings.size*d.pixelsPerUnit/2*unit);
        ctx.setLineDash([]);ctx.beginPath();ctx.arc(center.x,center.y,radius,0,Math.PI*2);ctx.strokeStyle='#fff';ctx.lineWidth=3;ctx.stroke();ctx.strokeStyle='#333';ctx.lineWidth=1;ctx.stroke();
      }
    }
    ctx.restore();
  }
  destroy(){this.disposed=true;clearTimeout(this.hudTimer);if(this.quickRaf){cancelAnimationFrame(this.quickRaf);this.quickRaf=0;}if(this.previewRaf){cancelAnimationFrame(this.previewRaf);this.previewRaf=0;}this.cancel();this.cancelSelection();this.events.abort();this.wet?.dispose();this.quickBar?.remove();this.hudElement?.remove();this.palette?.remove();this._viewObserver?.disconnect();this._quickFit?.disconnect();this.owner?.dispose();}
}
