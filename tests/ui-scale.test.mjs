import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeUIScale, applyUIScale, uiScaleBase, UI_SCALE_BASE, UI_SCALE_LEGIBLE} from '../src/ui-scale.mjs';
import {normalizeEditorSettings} from '../src/settings.mjs';
test('UI scale migrates old settings and rejects invalid stored values',()=>{
 for(const value of [undefined,null,NaN,Infinity,'150',{},[]]) assert.equal(normalizeUIScale(value),100);
 assert.equal(normalizeEditorSettings({}).uiScale,100);
 assert.equal(normalizeEditorSettings({uiScale:157,revision:2}).uiScale,155);
 assert.equal(normalizeUIScale(-1),75);assert.equal(normalizeUIScale(900),250);
});
test('UI scale uses a bounded native presentation API',()=>{
 const values=[],desktop={setUIScale:(...sent)=>values.push(sent)};assert.equal(applyUIScale(128,desktop),130);
 assert.equal(applyUIScale(100,desktop,1),100);
 assert.deepEqual(values,[[130,.8],[100,1]],'100% stands for a zoom of 0.8; touch keeps 1');assert.equal(applyUIScale(150,{}),150);
});
test('100% fills the same share of every screen',()=>{
 for(const [width,height,density] of [[1920,1080,1],[2560,1440,1],[3840,2160,1],[1536,864,1.25],[1280,720,1.5],[2560,1440,1.5]])
  assert.ok(Math.abs(uiScaleBase({width,height},density)/height-UI_SCALE_BASE/1080)<1e-5,`${width}x${height}`);
 assert.equal(uiScaleBase({width:2560,height:1080}),UI_SCALE_BASE,'an ultrawide screen goes by its height');
 assert.equal(uiScaleBase({width:1920,height:1200}),UI_SCALE_BASE,'a taller one by its width');
 assert.equal(uiScaleBase({width:1366,height:768}),UI_SCALE_LEGIBLE,'a small screen stops while its texts are readable');
 assert.equal(uiScaleBase({}),UI_SCALE_BASE,'an unknown screen keeps the reference size');
});
test('The automatic scale is gone: it becomes 100%, and a chosen percentage stays',()=>{
 for(const value of [{uiScale:115,uiScaleMode:'auto',revision:2},{uiScale:100,uiScaleMode:'auto'},{uiScaleMode:'auto'}]) assert.equal(normalizeEditorSettings(value).uiScale,100);
 assert.equal(normalizeEditorSettings({uiScale:130,uiScaleMode:'manual',revision:2}).uiScale,130);
 assert.equal('uiScaleMode' in normalizeEditorSettings({uiScaleMode:'manual'}),false);
});
test('Settings saved before the smaller 100% keep their size on screen, and the wheel zooms',()=>{
 const old=normalizeEditorSettings({uiScale:80,uiScaleMode:'manual',canvasZoomGesture:'ctrl-scroll',onionAfterColor:'#549de7'});
 assert.deepEqual([old.uiScale,old.canvasZoomGesture,old.onionAfterColor],[100,'scroll','#3f9565'],'80% is the new 100%');
 assert.equal(normalizeEditorSettings({uiScale:100}).uiScale,100,'an untouched scale is still 100%');
 assert.deepEqual(normalizeEditorSettings(old),old,'migrated once');
 assert.equal(normalizeEditorSettings({...old,canvasZoomGesture:'ctrl-scroll'}).canvasZoomGesture,'ctrl-scroll','a choice made since stays');
});
