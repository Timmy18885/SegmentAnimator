import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pressureMap,LINEAR_PRESSURE,STARTER_BRUSH,brushCurves,brushFile,brushSize,brushValue,checkBrush,convertOldBrush,curveAt,dabRadius,parseBrushFile,plainBrush,withCurve,withSize,withValue} from '../src/drawing-brush.mjs';
import {BrushLibrary,OWN} from '../src/drawing-brush-library.mjs';
import {BRUSH_INPUTS,BRUSH_SETTINGS} from '../src/mypaint-settings.mjs';
import {SETTING_GROUPS} from '../src/drawing-brush-editor.mjs';
import {Stabilizer,FULL_WINDOW,stabilizerWindow} from '../src/drawing-stabilizer.mjs';
import {TileStore} from '../src/drawing-tiles.mjs';
import {paintStroke} from '../src/engine/engine-drawing.mjs';
import english from '../src/locales/en.mjs';
import {DrawingStroke} from './support/sketch-stroke.mjs';

const root=new URL('../',import.meta.url);
const collection=JSON.parse(await readFile(new URL('assets/mypaint-brushes/brushes.json',root),'utf8')),all=collection.groups.flatMap(g=>g.brushes);
/** localStorage in a Map. */
const memory=(start={})=>{const held=new Map(Object.entries(start));return {getItem:k=>held.get(k)??null,setItem:(k,v)=>held.set(k,v),held};};

test('the pen pressure curve maps pressure monotonically and the identity curve is free',()=>{
  assert.equal(pressureMap(LINEAR_PRESSURE),null);
  const soft=pressureMap([.1,.5,.4,.95]),firm=pressureMap([.6,.05,.9,.5]);
  assert.ok(Math.abs(soft(0))<1e-6&&Math.abs(soft(1)-1)<1e-6);
  assert.ok(soft(.3)>.3&&firm(.3)<.3,'soft lifts light pressure, firm lowers it');
  for(let p=0;p<1;p+=.05)assert.ok(soft(p+.05)>=soft(p)-1e-6);
});

test('the interface and the engine have the same settings and inputs, and the editor shows each once',async()=>{
  const rust=await readFile(new URL('engine/crates/styk-drawing/src/mypaint/settings.rs',root),'utf8');
  const settings=[...rust.matchAll(/^\s+\w+ "(\w+)" (true|false) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+);/gm)].map(([,name,constant,min,value,max])=>({name,min:+min,default:+value,max:+max,constant:constant==='true'}));
  assert.equal(settings.length,65);assert.deepEqual(BRUSH_SETTINGS,settings);
  const inputs=[...rust.matchAll(/^\s+\w+ "(\w+)";/gm)].map(m=>m[1]);
  assert.equal(inputs.length,18);assert.deepEqual(BRUSH_INPUTS.map(i=>i.name).sort(),inputs.sort());
  assert.deepEqual(SETTING_GROUPS.flatMap(g=>g[1]).sort(),settings.map(s=>s.name).sort());
  const camel=name=>name.replace(/_(\w)/g,(_,c)=>c.toUpperCase());
  for(const {name} of BRUSH_SETTINGS)assert.ok(english[`brushSettings.${camel(name)}`]&&english[`brushSettings.${camel(name)}.help`],name);
  for(const {name} of BRUSH_INPUTS)assert.ok(english[`brushInputs.${camel(name)}`]&&english[`brushInputs.${camel(name)}.help`],name);
});

test("MyPaint's collection is whole, valid and paints or erases with every brush",()=>{
  assert.equal(all.length,196);assert.equal(new Set(all.map(b=>b.id)).size,196);
  const start=all.find(b=>b.id===STARTER_BRUSH.id);assert.deepEqual(start.settings,STARTER_BRUSH.settings,'the brush Draw starts with is the collection\'s');
  const samples=Array.from({length:40},(_,i)=>({x:60+i*4,y:128+Math.sin(i/5)*30,pressure:.2+.7*Math.sin(i/39*Math.PI),time:i*40}));
  const idle=[];
  for(const brush of all){
    const checked=checkBrush(brush.settings);assert.deepEqual(checkBrush(checked),checked,brush.id);
    const store=new TileStore(),half=new Uint8ClampedArray(128*256*4);for(let i=0;i<half.length;i+=4)half.set([133,170,227,255],i);store.writeRect(0,0,128,256,half);
    const changes=paintStroke(store,{brush:withSize(brush.settings,Math.min(30,brushSize(brush.settings))),color:[200,40,30],seed:5},samples);
    if(!changes.length)idle.push(brush.id);
  }
  assert.deepEqual(idle,[]);
});

test('a brush file is read, changed and written without losing anything',()=>{
  for(const {id,settings} of all.filter((_,i)=>i%9===0)){
    const brush={id,settings:checkBrush(settings)},file=parseBrushFile(brushFile(brush.settings,{notes:'x'}));assert.equal(file.notes,'x');
    for(const {name} of BRUSH_SETTINGS){assert.equal(brushValue(file.settings,name),brushValue(brush.settings,name),`${brush.id} ${name}`);assert.equal(JSON.stringify(brushCurves(file.settings,name)),JSON.stringify(brushCurves(brush.settings,name)),`${brush.id} ${name}`);}
  }
  const later=parseBrushFile(JSON.stringify({version:3,settings:{hardness:{base_value:.4,inputs:{}},of_the_future:{base_value:3,inputs:{also_new:[[0,1],[1,2]]}}}}));
  assert.equal(JSON.parse(brushFile(later.settings)).settings.of_the_future.base_value,3,'what a later MyPaint adds is kept');
  for(const bad of ['','{}','{"version":2,"settings":{}}','version 2\nradius 3','[]','{"version":3,"settings":{"hardness":{"base_value":"a"}}}','{"version":3,"settings":{"hardness":{"base_value":1,"inputs":{"pressure":[[1,0],[0,1]]}}}}'])assert.throws(()=>parseBrushFile(bad),undefined,bad);
  assert.equal(Object.hasOwn(Object.prototype,'polluted'),false);
});

test('changing a value or a curve leaves the brush it came from alone',()=>{
  const brush=Object.freeze({hardness:.5}),curve=withCurve(brush,'hardness','pressure',[[0,0],[1,.3]]);
  assert.deepEqual(brush,{hardness:.5});assert.deepEqual(brushCurves(curve,'hardness'),{pressure:[[0,0],[1,.3]]});
  assert.equal(brushValue(withValue(curve,'hardness',.7),'hardness'),.7);assert.deepEqual(brushCurves(withValue(curve,'hardness',.7),'hardness'),{pressure:[[0,0],[1,.3]]});
  assert.equal(withCurve(curve,'hardness','pressure',null).hardness,.5);
  assert.ok(brushCurves({},'opaque_multiply').pressure,'a brush follows the pressure unless it says otherwise');
  assert.deepEqual(brushCurves(withCurve({},'opaque_multiply','pressure',null),'opaque_multiply'),{});
  assert.ok(Math.abs(brushSize(withSize(brush,37))-37)<.01);
  assert.equal(curveAt([[0,0],[1,2]],1.5),3,'a curve runs on past its ends');
  assert.ok(dabRadius(withCurve({},'radius_logarithmic','pressure',[[0,-1],[1,0]]),20,.5)<10);
});

test('the wet ink stands in for plain tips only',()=>{
  assert.equal(plainBrush(STARTER_BRUSH.settings),true);
  for(const changes of [{smudge:.5},{offset_by_random:1},{colorize:1},{elliptical_dab_ratio:4},{opaque:.2}])assert.equal(plainBrush({...STARTER_BRUSH.settings,...changes}),false,JSON.stringify(changes));
});

test('brushes saved before MyPaint\'s engine are converted once and their old data stays',()=>{
  const old={presets:[{id:'custom-1',name:'Mi tinta',size:14,hardness:1,opacity:.8,flow:1,pressureSize:true,pressureOpacity:false,spacingRatio:.1},
    {id:'custom-2',name:'Smear',size:30,blend:'smudge',smudgeLength:.7,colorRate:.2,texture:.5,tip:'chalk'},{id:'custom-3',name:'Nib',size:20,roundness:.2,angleMode:'direction',pressureSize:false}],pressureCurve:[.1,.5,.4,.95]};
  const bytes=JSON.stringify(old),storage=memory({'stykanimate.drawing-brushes.v1':bytes}),library=new BrushLibrary({storage});
  assert.equal(library.converted,3);assert.deepEqual(library.custom.map(b=>b.name),['Mi tinta','Smear','Nib']);assert.deepEqual(library.pressureCurve,[.1,.5,.4,.95]);
  assert.ok(Math.abs(brushSize(library.custom[0].settings)-14)<.01);assert.ok(brushCurves(library.custom[0].settings,'radius_logarithmic').pressure);
  assert.ok(Math.abs(brushValue(library.custom[1].settings,'smudge')-.8)<1e-9);assert.equal(brushValue(library.custom[2].settings,'elliptical_dab_ratio'),5);
  assert.equal(storage.getItem('stykanimate.drawing-brushes.v1'),bytes);
  const again=new BrushLibrary({storage});assert.equal(again.converted,0);assert.deepEqual(again.custom,library.custom);
  assert.deepEqual(convertOldBrush({}),checkBrush(convertOldBrush({})));
});

test('the person\'s brushes are added, renamed apart, changed and removed',()=>{
  const storage=memory(),library=new BrushLibrary({storage}).adopt(collection);
  const a=library.add({name:'pen',settings:STARTER_BRUSH.settings}),b=library.add({name:'pen',settings:STARTER_BRUSH.settings});
  assert.deepEqual([a.name,b.name],['pen','pen 2']);assert.ok(library.isOwn(a.id)&&!library.isOwn(STARTER_BRUSH.id)&&library.open.has(OWN));
  library.change(a.id,{settings:{hardness:.2}});assert.equal(library.find(a.id).settings.hardness,.2);
  library.remove(b.id);assert.deepEqual(new BrushLibrary({storage}).custom.map(x=>x.id),[a.id]);
  for(const g of collection.groups)for(const x of g.brushes)assert.match(library.picture(x.id),new RegExp(`${g.id}\\.webp`));
  assert.doesNotThrow(()=>new BrushLibrary({storage:memory({'stykanimate.drawing-brushes.v2':'{"brushes":[{"id":1},{"id":"x","settings":{"hardness":"bad"}},null]}'})}));
});

/** A pen along `at(ms)`, a sample every 8 ms for `length` ms, through the stabilizer. */
const steady=(options,at,length)=>{const out=[],s=new Stabilizer({...options,emit:p=>out.push(p)});for(let t=0;t<=length;t+=8)s.push({pressure:.5,tiltX:0,tiltY:0,twist:0,time:t,...at(t)});return {out,s};};
test('the stabilizer goes from nothing to a long average, catches up at rest and ends at the pen',()=>{
  assert.equal(stabilizerWindow(0),0);assert.equal(stabilizerWindow(1),FULL_WINDOW);
  for(let a=0;a<1;a+=.1)assert.ok(stabilizerWindow(a+.1)>stabilizerWindow(a));
  const line=t=>({x:t,y:0}),free=steady({amount:0},line,1600);assert.ok(!free.s.active);assert.deepEqual(free.out.map(p=>p.x),free.out.map((_,i)=>i*8));
  const {out,s}=steady({amount:1},line,1600);
  assert.ok(Math.abs(1600-out.at(-1).x-FULL_WINDOW/2)<8,'a steady pen is followed half the window behind');
  assert.ok(20-out.find(p=>p.time>=80).x<80,'a stroke starts under the pen');
  let time=1600;while(s.rest(time+=16))assert.ok(time<1600+FULL_WINDOW+100,'a resting pen is reached');
  assert.ok(Math.abs(out.at(-1).x-1600)<1);
  const curve=steady({amount:.6},t=>({x:t,y:t*t/2000}),900);curve.s.finish();const end=curve.out.at(-1);
  assert.ok(Math.hypot(end.x-896,end.y-896*896/2000)<1e-6,'the line ends where the pen lifted');assert.ok(end.pressure<1e-6,'and thins out');
  for(const run of [free.out,out,curve.out])for(let i=1;i<run.length;i++)assert.ok(run[i].time>run[i-1].time-1e-6);
});
test('the more stabilizer, the less of a trembling hand is left',()=>{
  let seed=7;const noise=Array.from({length:400},()=>((seed=Math.imul(seed,1103515245)+12345>>>0)/2**31-1)*6);
  const shake=amount=>{const {out}=steady({amount},t=>({x:t/2,y:noise[t/8]}),3000),tail=out.filter(p=>p.time>1500);return Math.sqrt(tail.reduce((n,p)=>n+p.y*p.y,0)/tail.length);};
  const left=[0,.25,.5,.75,1].map(shake);
  for(let i=1;i<left.length;i++)assert.ok(left[i]<left[i-1]*.95,left.join());
  assert.ok(left.at(-1)<left[0]/6,left.join());
});
test('a pulled string moves the tip only when it is taut',()=>{
  const {out}=steady({amount:1,mode:'string',unit:.5},t=>({x:t/4,y:0}),1200);
  assert.ok(out[1].x<=4&&out.filter(p=>p.x<1).length===1,'the slack is taken up first');assert.ok(Math.abs(300-out.at(-1).x-80)<3,'then the tip trails by the string');
});

test('a stroke painted by the engine in this thread leaves its ink and paints over what the store held',()=>{
  const store=new TileStore();
  const stroke=new DrawingStroke(store,{size:12,color:[200,30,40],seed:3});
  for(let i=0;i<=40;i++)stroke.sample({x:20+i*3,y:40+Math.sin(i/6)*10,pressure:1,time:i*8});
  stroke.finish();
  assert.ok(store.size>0&&store.bounds&&store.bounds.width>100,'the stroke is in the store');
  const [r,g,b,a]=store.pixel(80,40+Math.round(Math.sin(60/18)*10));
  assert.deepEqual([r,g,b],[200,30,40]);assert.ok(a>=254);
  // An eraser stroke over opaque pixels removes them.
  const backdrop=new TileStore();backdrop.set(0,0,new Uint8ClampedArray([40,90,160,255]));
  const erase=new DrawingStroke(backdrop,{size:16,erase:true,seed:1});
  for(let i=0;i<=20;i++)erase.sample({x:10+i*2,y:30,pressure:1,time:i*8});
  erase.finish();
  assert.ok(backdrop.pixel(30,30)[3]<=1,'erased where the tip passed');assert.equal(backdrop.pixel(5,5)[3],255,'untouched elsewhere');
});
