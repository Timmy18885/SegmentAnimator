import test from 'node:test';
import assert from 'node:assert/strict';
import {TileStore} from '../src/drawing-tiles.mjs';
import {DrawingController} from '../src/drawing-controller.mjs';
import {Stabilizer,StrokePath,EVENT} from '../src/drawing-stabilizer.mjs';
import {applyTileChanges} from '../src/drawing-pixels.mjs';
import {loadDrawingEngine,StrokeEngine,BrushPath,paintStroke} from '../src/engine/engine-drawing.mjs';

// The stroke worker's engine and the interface's run of a stroke are the drawing raster engine's.
await loadDrawingEngine();
const PLAIN={opaque_multiply:{base_value:1,inputs:{}},opaque_linearize:0,hardness:.97,dabs_per_actual_radius:5};

function controller(settings){
  const c=Object.create(DrawingController.prototype),messages=[],raw={workingBytes:64<<20,...settings};
  const owner={strokeWorker:{post:m=>messages.push(m)},present(){}};
  const s={id:1,settings:raw,path:new BrushPath(raw),input:new StrokePath(),dabs:0,sent:new Set(),before:new Map(),posted:new Map(),seq:0,outstanding:0,owner,surface:{store:new TileStore()}};
  s.stabilizer=new Stabilizer({emit:p=>s.input.sample(p)});
  Object.assign(c,{sessions:new Map([[1,s]]),owner,strokeStats:{batches:0,maxQueueDepth:0},onRender(){},cancel(){},onError(e){throw e;}});
  return {c,s,messages};
}
const point=(x,y,time)=>({x,y,pressure:1,time,tiltX:0,tiltY:0,twist:0});
test('worker batches seed existing pixels along cross-batch bridges',()=>{
  const settings={size:4,color:[200,40,60],opacity:.5,brush:PLAIN},{c,s,messages}=controller(settings),engine=new StrokeEngine();
  for(let x=0;x<8;x++)s.surface.store.set(x,0,new Uint8ClampedArray([10,20,30,255]));
  const expected=s.surface.store.fork(),actual=s.surface.store.fork(),samples=[];engine.begin(1,s.settings);
  const flush=()=>{while(s.input.waiting){s.outstanding=0;c.flushStroke(s);const m=messages.at(-1);engine.events(1,m.seq,m.events,m.tiles);}};
  for(const x of [10,230,450]){const p=point(x,30,x);samples.push(p);s.input.sample(p);flush();}
  s.input.finish();flush();
  // The batches, seeded tile by tile as the controller sends them, paint what one stroke painted whole.
  applyTileChanges(actual,engine.end(1),'after');engine.engine.free();
  paintStroke(expected,settings,samples);
  assert.deepEqual(actual.readRect(-64,-64,640,192),expected.readRect(-64,-64,640,192));
});

test('backpressure keeps one bounded batch in flight and ends after its acknowledgement',()=>{
  // A tip this size covers a batch's pixels with a few events; a fine one takes many events in each batch.
  const sizes=[4,600].map(size=>{
    const {c,s,messages}=controller({size,color:[200,40,60],brush:PLAIN});
    for(let i=0;i<6000;i++)s.input.sample(point(i%600,20+Math.sin(i/9)*40,i*4));s.input.finish();const total=s.input.waiting;
    c.flushStroke(s);assert.equal(s.outstanding,1);assert.ok(s.input.waiting>0);const waiting=s.input.waiting;
    s.ended=true;c.flushStroke(s);assert.equal(messages.length,1);assert.equal(s.input.waiting,waiting);
    for(let guard=0;messages.at(-1).kind==='events'&&guard<5000;guard++)c.strokeMessage({kind:'tiles',stroke:1,seq:messages.at(-1).seq,tiles:[]});
    assert.equal(messages.at(-1).kind,'end');const batches=messages.filter(m=>m.kind==='events');
    assert.equal(batches.reduce((n,m)=>n+m.events.length/EVENT,0),total,'every event is painted');assert.equal(c.strokeStats.maxQueueDepth,1);
    return Math.max(...batches.map(m=>m.events.length/EVENT));
  });
  assert.ok(sizes[1]*4<sizes[0],`a large tip's batches hold fewer events (${sizes.join()})`);
});
test('a long fast stroke with a fine brush queues its events and paints them in bounded batches',()=>{
  // More than 65,536 dabs once cancelled the whole stroke.
  globalThis.requestAnimationFrame??=()=>0;globalThis.cancelAnimationFrame??=()=>{};
  const {c,s,messages}=controller({size:4,color:[0,0,0],brush:{...PLAIN,dabs_per_actual_radius:12}});
  Object.assign(s,{matrix:[1,0,0,1,0,0]});
  const session=Object.assign(Object.create(c),{gesture:{kind:'stroke',session:s},scheduleFlush(){}});
  for(let i=0;i<=4000;i++)c.sampleStroke.call(Object.assign(session,{point:()=>({x:i*8,y:20+Math.sin(i/50)*30})}),{clientX:0,clientY:0,pointerType:'mouse',timeStamp:i});
  assert.ok(s.input.waiting>4000,'the events wait in the queue');
  let guard=0;s.input.finish();s.ended=true;c.flushStroke(s);
  while(messages.at(-1)?.kind==='events'&&guard++<10000)c.strokeMessage({kind:'tiles',stroke:1,seq:messages.at(-1).seq,tiles:[]});
  assert.equal(messages.at(-1).kind,'end');assert.ok(c.strokeStats.dabs>65536,`${c.strokeStats.dabs} dabs painted`);
  assert.ok(messages.filter(m=>m.kind==='events').every(m=>m.events.length/EVENT<=2048),'every batch is bounded');
});
