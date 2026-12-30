import {messageError} from './localized-error.mjs';
import {BRUSH_INPUT,BRUSH_SETTING,BRUSH_SETTINGS} from './mypaint-settings.mjs';

/** Brushes are MyPaint's: the `settings` object of a `.myb` file, where each setting is a number or, with curves over
 * the pen and the stroke, `{base_value, inputs: {input: [[x, y], …]}}`. A setting left out has MyPaint's default. The
 * engine that turns them into paint is engine/crates/styk-drawing/src/mypaint (docs/engine/drawing.md); this module
 * reads, changes, checks and writes them. Brush objects are never changed in place. */
const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,n));
/** Cubic Bézier control points (x1,y1,x2,y2) of the identity pressure curve. */
export const LINEAR_PRESSURE=Object.freeze([.25,.25,.75,.75]);
/** Curves may have this many points (libmypaint's limit), and a brush file this many bytes. */
const MAX_POINTS=64,MAX_FILE=1<<20;
const invalid=()=>messageError(new Error(''), "errors.drawingBrush.invalidBrushSettings", {});
const PRESSED=Object.freeze({base_value:0,inputs:{pressure:[[0,0],[1,1]]}});

/** The brush Draw starts with until another is chosen, and the eraser's: `classic/pen` and a plain round one. */
export const STARTER_BRUSH=Object.freeze({id:'classic/pen',settings:Object.freeze({"dabs_per_actual_radius":2.2,"hardness":{"base_value":0.9,"inputs":{"pressure":[[0.0,0.0],[1.0,0.05]],"speed1":[[0.0,-0.0],[1.0,-0.09]]}},"opaque_multiply":{"base_value":0.0,"inputs":{"pressure":[[0.0,0.0],[0.015,0.0],[0.015,1.0],[1.0,1.0]]}},"radius_logarithmic":{"base_value":0.96,"inputs":{"pressure":[[0.0,0.0],[1.0,0.5]],"speed1":[[0.0,-0.0],[1.0,-0.15]]}},"slow_tracking":0.65,"slow_tracking_per_dab":0.8,"speed1_gamma":2.87})});
export const STARTER_ERASER=Object.freeze({id:null,settings:Object.freeze({hardness:.95,opaque_multiply:{base_value:0,inputs:{pressure:[[0,0],[.02,1],[1,1]]}},radius_logarithmic:Math.log(12),dabs_per_actual_radius:4})});

/** The value a setting has before its curves. */
export const brushValue=(brush,name)=>{const v=brush?.[name];return typeof v==='number'?v:v?.base_value??BRUSH_SETTING.get(name)?.default??0;};
/** Its curves: `{input: [[x, y], …]}`. A brush that says nothing about `opaque_multiply` follows the pressure, as in MyPaint. */
export const brushCurves=(brush,name)=>{const v=brush?.[name];return v===undefined&&name==='opaque_multiply'?PRESSED.inputs:v?.inputs??{};};
const setting=(base,inputs)=>Object.keys(inputs).length?{base_value:base,inputs}:base;
export const withValue=(brush,name,value)=>({...brush,[name]:name==='opaque_multiply'?{base_value:value,inputs:brushCurves(brush,name)}:setting(value,brushCurves(brush,name))});
/** The brush with one curve replaced; without `points` the input stops driving the setting. */
export function withCurve(brush,name,input,points){
  const inputs={...brushCurves(brush,name)};if(points)inputs[input]=points;else delete inputs[input];
  return {...brush,[name]:name==='opaque_multiply'?{base_value:brushValue(brush,name),inputs}:setting(brushValue(brush,name),inputs)};
}
/** Diameter in document units, and the brush with another one. */
export const brushSize=brush=>Math.round(2*Math.exp(brushValue(brush,'radius_logarithmic'))*100)/100;
export const withSize=(brush,size)=>withValue(brush,'radius_logarithmic',Math.log(Math.max(.4,size)/2));
/** Radius of a dab at this pressure, without the brush's other inputs. */
export function dabRadius(brush,size,pressure=1){
  const points=brushCurves(brush,'radius_logarithmic').pressure;
  return size/2*(points?Math.exp(curveAt(points,pressure)):1);
}
/** A curve's value: straight between points, and on along the first and last pieces, as the engine reads it. */
export function curveAt(points,x){
  let i=0;while(i<points.length-2&&x>points[i+1][0])i++;
  const [x0,y0]=points[i],[x1,y1]=points[i+1];
  return x0===x1||y0===y1?y0:(y1*(x-x0)+y0*(x1-x))/(x1-x0);
}
/** Whether this setting, or a curve on it, can do anything. */
const active=(brush,name)=>brushValue(brush,name)!==0||Object.keys(brushCurves(brush,name)).length>0;
/** A plain round tip in the brush's own colour: what the wet ink can stand in for until the exact pixels arrive. */
export const plainBrush=brush=>brushValue(brush,'opaque')>=.6&&brushValue(brush,'hardness')>=.5&&!Object.keys(brushCurves(brush,'opaque')).length&&
  Math.max(...Object.values(brushCurves(brush,'elliptical_dab_ratio')).flat().map(p=>p[1]),brushValue(brush,'elliptical_dab_ratio'))<=1.2&&
  !['smudge','eraser','lock_alpha','colorize','posterize','change_color_h','change_color_l','change_color_v','change_color_hsl_s','change_color_hsv_s','offset_by_random','radius_by_random','softness'].some(name=>active(brush,name))&&
  !Object.entries(brushCurves(brush,'opaque_multiply')).some(([input])=>input!=='pressure');
/** Dabs that keep coming while the pen rests. */
export const paintsAtRest=brush=>active(brush,'dabs_per_second');

/** A brush someone else wrote (a file, saved settings), checked: numbers are finite, curves run left to right. Settings
 * and inputs MyPaint may add later stay as they are, so that saving the brush again keeps them. */
export function checkBrush(settings){
  if(!settings||typeof settings!=='object'||Array.isArray(settings))throw invalid();
  const number=n=>{if(typeof n!=='number'||!Number.isFinite(n)||Math.abs(n)>=1e9)throw invalid();return n;};
  const brush={};
  for(const [name,value] of Object.entries(settings).slice(0,512)){
    if(!/^\w{1,64}$/.test(name))throw invalid();
    if(typeof value==='number'){brush[name]=number(value);continue;}
    if(!value||typeof value!=='object')throw invalid();
    const inputs={};
    for(const [input,points] of Object.entries(value.inputs??{})){
      if(!/^\w{1,64}$/.test(input)||!Array.isArray(points)||points.length>MAX_POINTS)throw invalid();
      const curve=points.map(p=>{if(!Array.isArray(p)||p.length!==2)throw invalid();return p.map(number);});
      if(curve.some((p,i)=>i&&p[0]<curve[i-1][0]))throw invalid();
      if(curve.length>1&&!BRUSH_SETTING.get(name)?.constant)inputs[input]=curve;
    }
    const base=number(value.base_value??BRUSH_SETTING.get(name)?.default??0);
    brush[name]=name==='opaque_multiply'?{base_value:base,inputs}:setting(base,inputs);
  }
  return brush;
}
/** Reads a `.myb` file: `{settings, notes}`. */
export function parseBrushFile(text){
  let file;try{if(text.length>MAX_FILE)throw invalid();file=JSON.parse(text);}catch{throw messageError(new Error(''), "errors.drawingBrush.notAMyPaintBrush", {});}
  if(file?.version!==3||!file.settings)throw messageError(new Error(''), "errors.drawingBrush.notAMyPaintBrush", {});
  return {settings:checkBrush(file.settings),notes:typeof file.notes==='string'?file.notes.slice(0,4096):''};
}
/** Writes a brush as MyPaint does: every setting, with its curves. */
export function brushFile(settings,{notes=''}={}){
  const out={};
  for(const {name} of BRUSH_SETTINGS)out[name]={base_value:brushValue(settings,name),inputs:brushCurves(settings,name)};
  for(const [name,value] of Object.entries(settings))if(!(name in out))out[name]=typeof value==='number'?{base_value:value,inputs:{}}:value;
  return JSON.stringify({comment:'MyPaint brush file',description:'',group:'',notes,parent_brush_name:'',settings:Object.fromEntries(Object.entries(out).sort(([a],[b])=>a<b?-1:1)),version:3},null,4)+'\n';
}
/** The nearest MyPaint brush to one saved before MyPaint's engine. Grain and image tips have no counterpart and are left out. */
export function convertOldBrush(old){
  const n=(key,fallback)=>Number.isFinite(old[key])?old[key]:fallback,smudge=old.blend==='smudge';
  const brush={
    radius_logarithmic:setting(Math.log(clamp(n('size',8),.5,2000)/2),old.pressureSize===false?{}:{pressure:[[0,-3],[.25,-1.386*n('sizeCurve',1)],[.5,-.693*n('sizeCurve',1)],[1,0]]}),
    hardness:clamp(n('hardness',1),.02,.97),
    opaque:clamp(n('opacity',1)*(old.pressureFlow?1:Math.sqrt(clamp(n('flow',1))))),
    opaque_multiply:{base_value:0,inputs:{pressure:old.pressureOpacity||old.pressureFlow?[[0,0],[1,1]]:[[0,0],[.02,1],[1,1]]}},
    dabs_per_actual_radius:clamp(.5/clamp(n('spacingRatio',.12),.01,1),.5,12),
  };
  if(n('roundness',1)<.98){brush.elliptical_dab_ratio=1/clamp(n('roundness',1),.05,1);brush.elliptical_dab_angle=old.angleMode==='direction'?setting(n('angle',0),{direction:[[0,0],[180,180]]}):n('angle',0)%180;}
  if(n('scatter',0)>0)brush.offset_by_random=n('scatter',0);
  if(n('sizeJitter',0)>0)brush.radius_by_random=n('sizeJitter',0)*.5;
  if(smudge)Object.assign(brush,{smudge:1-clamp(n('colorRate',0)),smudge_length:clamp(n('smudgeLength',.8))});
  if(old.blend==='color')brush.colorize=1;
  return checkBrush(brush);
}
/** Names an input or a setting MyPaint knows. */
export const knownInput=name=>BRUSH_INPUT.has(name);

const curves=new Map();
/** Pen pressure through the cubic Bézier curve (0,0)–(x1,y1)–(x2,y2)–(1,1), as
 * a 257-entry table; null for the identity curve. */
export function pressureMap(curve=LINEAR_PRESSURE){
  const [x1,y1,x2,y2]=curve;if(Math.abs(x1-y1)<1e-6&&Math.abs(x2-y2)<1e-6)return null;
  const key=curve.join();let lut=curves.get(key);
  if(!lut){
    const bez=(t,a,b)=>3*(1-t)*(1-t)*t*a+3*(1-t)*t*t*b+t*t*t;lut=new Float32Array(257);
    for(let i=0;i<=256;i++){const x=i/256;let lo=0,hi=1;for(let k=0;k<32;k++){const mid=(lo+hi)/2;if(bez(mid,x1,x2)<x)lo=mid;else hi=mid;}lut[i]=clamp(bez((lo+hi)/2,y1,y2));}
    if(curves.size>32)curves.clear();curves.set(key,lut);
  }
  return p=>{const f=clamp(p)*256,i=Math.min(255,Math.floor(f));return lut[i]+(lut[i+1]-lut[i])*(f-i);};
}
