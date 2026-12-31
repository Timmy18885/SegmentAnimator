import {messageAttributes} from './localization-bindings.mjs';
import {t as interfaceText} from './localization.mjs';
import {BRUSH_INPUT,BRUSH_INPUTS,BRUSH_SETTING} from './mypaint-settings.mjs';
import {brushCurves,brushValue,withCurve,withValue} from './drawing-brush.mjs';
import {createPopover} from './ui/ui-popover.mjs';
import {icon} from './icons.mjs';

/** Every setting of a brush, in MyPaint's groups: its value and, behind the curve button, how the pen and the stroke
 * change it. It stays open beside the canvas, so that a change can be tried at once. The brush in use changes as one
 * edits; the library keeps it only when it is saved. */
export const SETTING_GROUPS=[
  ['basic',['radius_logarithmic','radius_by_random','hardness','softness','anti_aliasing','snap_to_pixel','eraser','offset_by_random','elliptical_dab_ratio','elliptical_dab_angle','direction_filter','pressure_gain_log']],
  ['opacity',['opaque','opaque_multiply','opaque_linearize','lock_alpha','posterize','posterize_num']],
  ['dabs',['dabs_per_basic_radius','dabs_per_actual_radius','dabs_per_second']],
  ['smudge',['smudge','smudge_length','smudge_length_log','smudge_radius_log','smudge_transparency','smudge_bucket']],
  ['color',['paint_mode','colorize','change_color_h','change_color_l','change_color_hsl_s','change_color_v','change_color_hsv_s','color_h','color_s','color_v','restore_color']],
  ['speed',['speed1_slowness','speed2_slowness','speed1_gamma','speed2_gamma','offset_by_speed','offset_by_speed_slowness']],
  ['tracking',['slow_tracking','slow_tracking_per_dab','tracking_noise']],
  ['stroke',['stroke_threshold','stroke_duration_logarithmic','stroke_holdtime']],
  ['offsets',['offset_x','offset_y','offset_angle','offset_angle_asc','offset_angle_view','offset_angle_2','offset_angle_2_asc','offset_angle_2_view','offset_angle_adj','offset_multiplier']],
  ['custom',['custom_input','custom_input_slowness','gridmap_scale','gridmap_scale_x','gridmap_scale_y']],
];
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n)),short=n=>String(+Number(n).toFixed(3));
const WIDTH=240,HEIGHT=88;
/** The rectangle a curve is drawn over: the input's range and at least the setting's own reach, both stretched to hold
 * every point. */
function frame(name,input,points){
  const range=BRUSH_INPUT.get(input)??{min:0,max:1},s=BRUSH_SETTING.get(name),reach=s.max-s.min,xs=points.map(p=>p[0]),ys=points.map(p=>Math.abs(p[1]));
  const high=Math.max(...ys,reach>20?reach/4:reach/2);
  return {x0:Math.min(range.min,...xs),x1:Math.max(range.max,...xs),high};
}
const at=(f,[x,y])=>[+((x-f.x0)/(f.x1-f.x0)*WIDTH).toFixed(2),+((1-y/f.high)*HEIGHT/2).toFixed(2)];
const valueText=(points,i)=>`${short(points[i][0])} → ${short(points[i][1])}`;
function curveMarkup(name,input,points,f=frame(name,input,points)){
  const pixels=points.map(p=>at(f,p)),first=pixels[0],last=pixels.at(-1);
  const line=[[0,first[1]],...pixels,[WIDTH,last[1]]];
  return `<svg class="brush-curve" data-curve="${name}" data-input="${input}" viewBox="-6 -6 ${WIDTH+12} ${HEIGHT+12}" aria-label="${interfaceText('brushEditor.curveHint')}" ${messageAttributes('brushEditor.curveHint',{},'aria-label')}>
    <rect class="brush-curve-frame" width="${WIDTH}" height="${HEIGHT}"></rect><path class="brush-curve-axis" d="M0 ${HEIGHT/2}H${WIDTH}"></path>
    <path class="brush-curve-line" d="M${line.map(p=>p.join(' ')).join('L')}"></path>
    ${pixels.map(([x,y],i)=>`<circle class="brush-curve-point" data-point="${i}" cx="${x}" cy="${y}" r="4.5" tabindex="0" role="slider" aria-valuetext="${valueText(points,i)}"></circle>`).join('')}
  </svg><div class="brush-curve-range"><span>${short(f.x0)}</span><span>${short(f.x1)}</span></div>`;
}
const camel=name=>name.replace(/_(\w)/g,(_,c)=>c.toUpperCase()),settingName=name=>`brushSettings.${camel(name)}`,inputName=name=>`brushInputs.${camel(name)}`;
const caption=(key,tag='span',extra='')=>`<${tag} ${extra} ${messageAttributes(key)}>${escape(interfaceText(key))}</${tag}>`;
const iconButton=(attribute,symbol,key,extra='')=>`<button type="button" class="icon-button" ${attribute} title="${escape(interfaceText(key))}" aria-label="${escape(interfaceText(key))}" ${messageAttributes(key,{},'title')} ${messageAttributes(key,{},'aria-label')} ${extra}>${icon(symbol)}</button>`;

const share=(s,value)=>+((clamp(value,s.min,s.max)-s.min)/(s.max-s.min)*100).toFixed(1);
/** One setting: its name, its value, the curve button and, when open, its curves. */
export function settingMarkup(brush,name,open=false){
  const s=BRUSH_SETTING.get(name),value=brushValue(brush,name),curves=brushCurves(brush,name),inputs=Object.keys(curves).filter(i=>BRUSH_INPUT.has(i));
  const step=(s.max-s.min)>20?.1:.01,free=BRUSH_INPUTS.filter(i=>!inputs.includes(i.name));
  const body=open?`<div class="brush-setting-curves">${inputs.map(input=>`<div class="brush-curve-row"><div class="brush-curve-head">${caption(inputName(input),'span',`title="${escape(interfaceText(inputName(input)+'.help'))}" ${messageAttributes(inputName(input)+'.help',{},'title')}`)}${iconButton(`data-curve-remove="${input}"`,'trash','brushEditor.removeCurve')}</div>${curveMarkup(name,input,curves[input])}</div>`).join('')}
    <select class="inline-select" data-curve-add aria-label="${escape(interfaceText('brushEditor.addCurve'))}" ${messageAttributes('brushEditor.addCurve',{},'aria-label')}><option value="" ${messageAttributes('brushEditor.addCurve')}>${escape(interfaceText('brushEditor.addCurve'))}</option>${free.map(i=>`<option value="${i.name}" ${messageAttributes(inputName(i.name))}>${escape(interfaceText(inputName(i.name)))}</option>`).join('')}</select></div>`:'';
  return `<div class="brush-setting" data-brush-setting="${name}">
    <div class="brush-setting-row"><label title="${escape(interfaceText(settingName(name)+'.help'))}" ${messageAttributes(settingName(name)+'.help',{},'title')}>${caption(settingName(name))}<input type="range" class="ui-slider" data-value min="${s.min}" max="${s.max}" step="${step}" value="${clamp(value,s.min,s.max)}" style="--_p:${share(s,value)}%"></label>
    <input type="number" class="inline-number" data-value step="${step}" value="${short(value)}" aria-label="${escape(interfaceText(settingName(name)))}" ${messageAttributes(settingName(name),{},'aria-label')}>
    ${s.constant?'<span class="brush-setting-fixed"></span>':iconButton('data-curves','activity','brushEditor.curves',`aria-expanded="${open}" aria-pressed="${inputs.length>0}"`)}</div>${body}</div>`;
}

/** Opens the editor beside `anchor`. `get()` is the brush in use, `set(brush)` changes it, `actions(name)` runs the
 * head's buttons. */
export function openBrushEditor({anchor,get,set,title,actions,onClose}){
  const body=document.createElement('div');body.className='brush-editor';
  const expanded=new Set(),groups=new Set(['basic','opacity']);
  const render=()=>{
    const brush=get(),pressed=body.contains(document.activeElement)?document.activeElement.dataset.brushAction:null;
    body.innerHTML=`<div class="brush-editor-actions">${iconButton('data-brush-action="revert"','reset','brushEditor.revert')}${iconButton('data-brush-action="save"','save','brushEditor.save')}${iconButton('data-brush-action="export"','export','brushEditor.export')}</div>`+
      SETTING_GROUPS.map(([id,names])=>`<details class="brush-editor-group" data-group="${id}" ${groups.has(id)?'open':''}><summary>${caption('brushEditor.group.'+id)}</summary>${names.map(name=>settingMarkup(brush,name,expanded.has(name))).join('')}</details>`).join('');
    // The head's buttons keep the focus they had, and with it the window's keys.
    if(pressed)body.querySelector(`[data-brush-action="${pressed}"]`)?.focus({preventScroll:true});
  };
  const redraw=name=>{const row=body.querySelector(`[data-brush-setting="${name}"]`);if(!row)return;const next=document.createElement('template');next.innerHTML=settingMarkup(get(),name,expanded.has(name));row.replaceWith(next.content);};
  render();
  body.addEventListener('toggle',event=>{const id=event.target.dataset?.group;if(id)event.target.open?groups.add(id):groups.delete(id);},true);
  body.addEventListener('input',event=>{
    const input=event.target.closest('[data-value]'),row=event.target.closest('[data-brush-setting]');if(!input||!row)return;
    const value=Number(input.value);if(input.value===''||!Number.isFinite(value))return;
    set(withValue(get(),row.dataset.brushSetting,value));
    for(const other of row.querySelectorAll('[data-value]')){
      if(other!==input)other.value=other.type==='range'?String(value):short(value);
      if(other.type==='range')other.style.setProperty('--_p',share(BRUSH_SETTING.get(row.dataset.brushSetting),value)+'%');
    }
  });
  body.addEventListener('change',event=>{
    const add=event.target.closest('[data-curve-add]'),name=event.target.closest('[data-brush-setting]')?.dataset.brushSetting;if(!add||!name||!add.value)return;
    const range=BRUSH_INPUT.get(add.value);set(withCurve(get(),name,add.value,[[range.min,0],[range.max,0]]));redraw(name);
  });
  body.addEventListener('click',event=>{
    const action=event.target.closest('[data-brush-action]');if(action){actions(action.dataset.brushAction);return;}
    const name=event.target.closest('[data-brush-setting]')?.dataset.brushSetting;if(!name)return;
    const remove=event.target.closest('[data-curve-remove]');
    if(remove){set(withCurve(get(),name,remove.dataset.curveRemove,null));redraw(name);}
    else if(event.target.closest('[data-curves]')){expanded.has(name)?expanded.delete(name):expanded.add(name);redraw(name);}
  });
  // Curves: drag a point, double-click to add or remove one, arrow keys to nudge it.
  const editing=element=>{const svg=element.closest?.('[data-curve]');if(!svg)return null;const {curve:name,input}=svg.dataset,points=brushCurves(get(),name)[input];return points&&{svg,name,input,points,frame:frame(name,input,points)};};
  const place=(edit,i,x,y)=>{
    const points=edit.points.map(p=>[...p]),low=i?points[i-1][0]:edit.frame.x0,high=i<points.length-1?points[i+1][0]:edit.frame.x1;
    points[i]=[+clamp(x,low,high).toFixed(4),+clamp(y,-edit.frame.high,edit.frame.high).toFixed(4)];edit.points=points;
    set(withCurve(get(),edit.name,edit.input,points));
    const pixels=points.map(p=>at(edit.frame,p)),point=edit.svg.querySelector(`[data-point="${i}"]`);
    edit.svg.querySelector('.brush-curve-line').setAttribute('d','M'+[[0,pixels[0][1]],...pixels,[WIDTH,pixels.at(-1)[1]]].map(p=>p.join(' ')).join('L'));
    point.setAttribute('cx',pixels[i][0]);point.setAttribute('cy',pixels[i][1]);point.setAttribute('aria-valuetext',valueText(points,i));
  };
  const position=(edit,event)=>{const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(edit.svg.getScreenCTM().inverse());return [edit.frame.x0+p.x/WIDTH*(edit.frame.x1-edit.frame.x0),(1-p.y/(HEIGHT/2))*edit.frame.high];};
  body.addEventListener('pointerdown',event=>{
    const point=event.target.closest?.('[data-point]'),edit=point&&editing(point);if(!edit||event.button!==0)return;
    event.preventDefault();point.focus({preventScroll:true});point.setPointerCapture(event.pointerId);
    const i=Number(point.dataset.point),move=e=>{if(e.pointerId===event.pointerId)place(edit,i,...position(edit,e));},up=()=>{point.removeEventListener('pointermove',move);point.removeEventListener('lostpointercapture',up);};
    point.addEventListener('pointermove',move);point.addEventListener('lostpointercapture',up);
  });
  body.addEventListener('dblclick',event=>{
    const edit=editing(event.target);if(!edit)return;const point=event.target.closest('[data-point]');let points=edit.points;
    if(point){if(points.length<=2)return;points=points.filter((_,i)=>i!==Number(point.dataset.point));}
    else{if(points.length>=64)return;const [x,y]=position(edit,event);points=[...points,[+clamp(x,edit.frame.x0,edit.frame.x1).toFixed(4),+clamp(y,-edit.frame.high,edit.frame.high).toFixed(4)]].sort((a,b)=>a[0]-b[0]);}
    set(withCurve(get(),edit.name,edit.input,points));redraw(edit.name);
  });
  body.addEventListener('keydown',event=>{
    const point=event.target.closest?.('[data-point]'),edit=point&&editing(point);if(!edit)return;
    const i=Number(point.dataset.point),k=event.shiftKey?.1:.02,dx={ArrowLeft:-k,ArrowRight:k}[event.key]??0,dy={ArrowDown:-k,ArrowUp:k}[event.key]??0;if(!dx&&!dy)return;
    event.preventDefault();event.stopPropagation();place(edit,i,edit.points[i][0]+dx*(edit.frame.x1-edit.frame.x0),edit.points[i][1]+dy*edit.frame.high);
  });
  const popover=createPopover({anchor,placement:'left-start',title:title.text,titleKey:title.key,titleParams:title.params,body,dismiss:'manual',returnFocus:false,keyboardScope:true,className:'brush-editor-window',icon,onClose:()=>{popover.element.remove();onClose?.();}});
  popover.show();
  return {popover,refresh:render,close:()=>popover.hide()};
}
