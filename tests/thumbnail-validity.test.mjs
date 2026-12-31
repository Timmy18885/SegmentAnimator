import test from 'node:test';
import assert from 'node:assert/strict';
import {layerAppearance,thumbnailVisualChange} from '../src/thumbnail-validity.mjs';

test('thumbnail validity excludes labels, colors, locks and audio but includes rendered changes',()=>{
  const state={order:['layer-1'],byId:{'layer-1':{name:'A',color:'blue',locked:false,visible:true}}};
  const old=layerAppearance(state);state.byId['layer-1'].name='B';state.byId['layer-1'].color='rose';state.byId['layer-1'].locked=true;
  const next=layerAppearance(state);assert.equal(old,next);
  assert.equal(thumbnailVisualChange({kind:'edit',layerMetadata:true},old,next),false);
  assert.equal(thumbnailVisualChange({kind:'history',layers:true},old,next),false);
  assert.equal(thumbnailVisualChange({kind:'edit',audio:true},old,next),false);
  state.byId['layer-1'].visible=false;
  assert.equal(thumbnailVisualChange({kind:'edit',layerMetadata:true},old,layerAppearance(state)),true);
  assert.equal(thumbnailVisualChange({kind:'edit',changedUids:[1]},old,next),true);
  assert.equal(thumbnailVisualChange({kind:'document'},old,next),true);
});
