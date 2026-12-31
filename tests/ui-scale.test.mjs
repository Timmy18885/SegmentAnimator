import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeUIScale, applyUIScale, autoUIScale, effectiveUIScale} from '../src/ui-scale.mjs';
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
test('Automatic scale follows the screen, and a scale chosen before modes stays the user\'s',()=>{
 for(const [width,height,expected] of [[1366,768,100],[1536,864,100],[1920,1080,100],[1920,1200,100],[2560,1440,115],[3072,1728,115],[3840,2160,140],[2560,1080,100]])
  assert.equal(autoUIScale({width,height}),expected,`${width}x${height}`);
 assert.equal(normalizeEditorSettings({}).uiScaleMode,'auto','a new profile follows the screen');
 assert.equal(normalizeEditorSettings({uiScale:100}).uiScaleMode,'auto','an untouched 100% becomes Automatic');
 assert.equal(normalizeEditorSettings({uiScale:130}).uiScaleMode,'manual','a chosen scale stays Custom');
 assert.equal(normalizeEditorSettings({uiScale:100,uiScaleMode:'manual'}).uiScaleMode,'manual');
 assert.equal(normalizeEditorSettings({uiScaleMode:'bogus'}).uiScaleMode,'auto');
 assert.equal(effectiveUIScale({uiScaleMode:'auto',uiScale:130},{width:2560,height:1440}),115);
 assert.equal(effectiveUIScale({uiScaleMode:'manual',uiScale:130},{width:2560,height:1440}),130);
});
test('Settings saved before the smaller 100% keep their size on screen, and the wheel zooms',()=>{
 const old=normalizeEditorSettings({uiScale:80,uiScaleMode:'manual',canvasZoomGesture:'ctrl-scroll',onionAfterColor:'#549de7'});
 assert.deepEqual([old.uiScale,old.uiScaleMode,old.canvasZoomGesture,old.onionAfterColor],[100,'manual','scroll','#43b57a'],'80% is the new 100%');
 assert.equal(normalizeEditorSettings({uiScale:100}).uiScaleMode,'auto','an untouched scale still follows the screen');
 assert.deepEqual(normalizeEditorSettings(old),old,'migrated once');
 assert.equal(normalizeEditorSettings({...old,canvasZoomGesture:'ctrl-scroll'}).canvasZoomGesture,'ctrl-scroll','a choice made since stays');
});
