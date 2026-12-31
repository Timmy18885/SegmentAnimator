import {LINEAR_PRESSURE,STARTER_BRUSH,checkBrush,convertOldBrush} from './drawing-brush.mjs';

/** The brushes to choose from: MyPaint's collection (assets/mypaint-brushes, made by scripts/build-mypaint-brushes.py)
 * and the person's own, kept with the pen's pressure curve in this browser. */
const KEY='stykanimate.drawing-brushes.v2';
/** Where brushes were kept before MyPaint's engine. They are converted once and stay there. */
const OLD_KEY='stykanimate.drawing-brushes.v1';
const LIMIT=200;
const FILES=new URL('../assets/mypaint-brushes/',import.meta.url);
/** The group of the person's own brushes. */
export const OWN='own';

const text=value=>typeof value==='string'?value.trim().slice(0,80):'';
const curve=value=>Array.isArray(value)&&value.length===4&&value.every(n=>Number.isFinite(n)&&n>=0&&n<=1)?value:null;
const read=(storage,key)=>{try{const value=JSON.parse(storage?.getItem(key)??'null');return value&&typeof value==='object'?value:null;}catch{return null;}};

export class BrushLibrary{
  constructor({storage}={}){
    this.storage=storage??(()=>{try{return globalThis.localStorage;}catch{return null;}})();
    this.groups=[];this.cell=128;this.columns=8;
    const saved=read(this.storage,KEY),old=saved?null:read(this.storage,OLD_KEY);
    this.custom=[];
    for(const brush of Array.isArray(saved?.brushes)?saved.brushes:[])try{if(typeof brush.id==='string')this.custom.push({id:brush.id,name:text(brush.name)||'?',settings:checkBrush(brush.settings),notes:typeof brush.notes==='string'?brush.notes:''});}catch{/* An unreadable brush is left out; the others stay. */}
    for(const brush of Array.isArray(old?.presets)?old.presets.slice(0,48):[])try{this.custom.push({id:String(brush.id),name:text(brush.name)||'?',settings:convertOldBrush(brush),notes:''});}catch{/* As above. */}
    /** Brushes converted from the engine before MyPaint's, to tell the person once. */
    this.converted=old?this.custom.length:0;
    this.pressureCurve=curve(saved?.pressureCurve)??curve(old?.pressureCurve)??[...LINEAR_PRESSURE];
    /** Groups shown open. */
    this.open=new Set(Array.isArray(saved?.open)?saved.open.filter(id=>typeof id==='string'):[OWN,'classic']);
    if(this.converted)this.save();
  }
  /** Reads the collection, once. */
  load(){return this.loading??=fetch(new URL('brushes.json',FILES)).then(answer=>{if(!answer.ok)throw new Error(`brushes.json: ${answer.status}`);return answer.json();}).then(data=>this.adopt(data)).catch(error=>{this.loading=null;throw error;});}
  adopt({groups,cell,columns}){Object.assign(this,{groups,cell,columns});return this;}
  find(id){return this.custom.find(b=>b.id===id)??this.groups.flatMap(g=>g.brushes).find(b=>b.id===id)??(id===STARTER_BRUSH.id?{...STARTER_BRUSH,name:'pen'}:null);}
  isOwn(id){return this.custom.some(b=>b.id===id);}
  /** The declarations that show a collection brush's picture, whatever the size of its box. */
  picture(id){
    for(const group of this.groups){
      const i=group.brushes.findIndex(b=>b.id===id);if(i<0)continue;
      const rows=Math.ceil(group.brushes.length/this.columns),at=(n,of)=>of>1?+(n*100/(of-1)).toFixed(3):0;
      return `background-image:url('${new URL(`${group.id}.webp`,FILES).href}');background-size:${this.columns*100}% ${rows*100}%;background-position:${at(i%this.columns,this.columns)}% ${at(Math.floor(i/this.columns),rows)}%`;
    }
    return '';
  }
  /** Keeps a brush of the person's; the oldest makes room past the limit. */
  add({name,settings,notes=''}){
    const taken=new Set(this.custom.map(b=>b.name)),base=text(name)||'brush';let label=base;
    for(let n=2;taken.has(label);n++)label=`${base} ${n}`;
    const brush={id:`own-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`,name:label,settings,notes};
    this.custom=[...this.custom,brush].slice(-LIMIT);this.open.add(OWN);this.save();return brush;
  }
  change(id,changes){this.custom=this.custom.map(b=>b.id===id?{...b,...changes,name:text(changes.name??b.name)||b.name}:b);this.save();return this.find(id);}
  remove(id){this.custom=this.custom.filter(b=>b.id!==id);this.save();}
  toggle(group){this.open.has(group)?this.open.delete(group):this.open.add(group);this.save();}
  save(){try{this.storage?.setItem(KEY,JSON.stringify({brushes:this.custom,pressureCurve:this.pressureCurve,open:[...this.open]}));}catch{/* Keeping brushes between sessions is optional. */}}
}
