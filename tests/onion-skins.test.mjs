// Onion skins are the engine's (docs/onion-skin.md): the session plans which poses around the frame on show the stage draws
// and how, from the committed document and the interface's settings. These tests read the plan (`editor._shown.skins`) of an
// editor the engine owns: which ticks, in what order, how they fade and tint, and which figures of each are drawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyDocument, createObject, createFrame} from '../src/demo.mjs';
import {normalizeEditorSettings} from '../src/settings.mjs';
import {OnionController} from '../src/onion-controller.mjs';
import {engineBuilt} from './support/engine-node.mjs';
import {ownedEditor} from './support/owned-editor.mjs';

const options = {demo: false, layerTimeline: true};
/** A request that leaves the plan to the engine: counts of keys or frames around the playhead. The interface sends its own plan (last tests). */
const COUNTED = {onionMode: 'keyframes', onionStep: 1, onionRangeBefore: null, onionRangeAfter: null, onionScope: 'all', onionJoined: true, onionOpacity: 0.36, onionFade: true, onionTint: true,
  onionBeforeColor: '#ff5f43', onionAfterColor: '#43b57a', onionShowOnTop: false, onionBefore: 1, onionAfter: 1};

/** Three stored poses of one figure at x = 100, 200 and 300, ten ticks each; the first two held (constant) over twenty ticks. */
function fixture({count = 3, objects = 1, duration = 10} = {}) {
  const report = emptyDocument();
  report.keyframes = Array.from({length: count}, (_, i) => createFrame(Array.from({length: objects}, (_, j) => createObject(report.figure_types[0], j + 1, 100 + i * 100 + j * 200, 250)), duration));
  return report;
}
async function open(report = fixture(), steps = editor => editor.sheetSetEasing(['layer-1'], 0, 20, {interpolation: 'constant'})) {
  const {editor, owner} = await ownedEditor(options, report);
  steps?.(editor);
  editor.select(1);
  return {editor, owner};
}

/** What the engine plans for the settings (counts, not fixed distances, unless the settings say otherwise). */
const plan = (editor, settings = {}, {hidden = [], selected = []} = {}) => editor._shown.skins({...COUNTED, ...settings, hidden, selected});
/** The x of the first figure's origin in each skin. */
const roots = skins => skins.ghosts.map(ghost => ghost.roots.filter((_, at) => at % 3 === 1)[0]);
/** The slots of each skin that are not drawn. */
const hidden = skins => skins.ghosts.map(ghost => ghost.hidden);

test('a skin follows its layer: the stored poses either side of the playhead, and the edits and history that change them', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open();
  try {
    editor.seek(20);
    assert.deepEqual(roots(plan(editor)), [200], 'the pose before; none after the last');
    editor.sheetAppendFrame();
    assert.deepEqual(roots(plan(editor)), [300]);
    editor.updateObject({root_x: 400});
    editor.sheetAppendFrame();
    assert.deepEqual(roots(plan(editor)), [400]);
    editor.seek(21); editor.updateObject({root_x: 450}); editor.seek(22);
    assert.deepEqual(roots(plan(editor)), [450]);
    editor.undo(); editor.seek(22);
    assert.deepEqual(roots(plan(editor)), [400]);
    editor.redo(); editor.seek(22);
    assert.deepEqual(roots(plan(editor)), [450]);
  } finally { owner.release(); }
});

test('layer key insertion, retiming, removal, blanks and history change the skins', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open();
  try {
    editor.seek(10);
    assert.deepEqual(roots(plan(editor)), [100, 300]);
    editor.sheetInsertKey(['layer-1'], 15); editor.seek(15); editor.updateObject({root_x: 250}); editor.seek(10);
    assert.deepEqual(roots(plan(editor)), [100, 250]);
    editor.sheetMoveFrames(['layer-1'], 15, 15, 3);
    editor.seek(16);
    assert.deepEqual(roots(plan(editor)), [100, 250], 'the held pose is the one on show: before it is the pose before');
    editor.sheetClearKeys(['layer-1'], 18);
    assert.deepEqual(roots(plan(editor)), [100, 300]);
    editor.undo();
    assert.deepEqual(roots(plan(editor)), [100, 250]);
    editor.redo();
    assert.deepEqual(roots(plan(editor)), [100, 300]);
    editor.sheetInsertKey(['layer-1'], 18, {blank: true});
    assert.deepEqual(roots(plan(editor)), [100, 300], 'a blank cell is not a pose to show');
  } finally { owner.release(); }
});

test('key sampling follows each layer independently and output sampling uses ticks', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open();
  try {
    const overlay = editor.createLayer('Overlay');
    editor.sheetInsertKey([overlay.id], 5, {blank: true});
    editor.seek(10);
    assert.deepEqual(roots(plan(editor)), [100, 300]);
    assert.deepEqual(roots(plan(editor, {onionStep: 2})), [], 'every second key of a layer with one neighbour each side');
    editor.sheetInsertKey(['layer-1'], 15); editor.seek(15); editor.select(1); editor.updateObject({root_x: 250});
    editor.sheetSetEasing(['layer-1'], 10, 15, {interpolation: 'linear'});
    editor.seek(12);
    assert.deepEqual(roots(plan(editor)), [200, 250]);
    assert.deepEqual(roots(plan(editor, {onionMode: 'frames'})), [210, 230], 'the ticks either side, interpolated');
    editor.seek(15); editor.updateObject({root_x: 300}); editor.seek(12);
    assert.deepEqual(roots(plan(editor, {onionMode: 'frames'})), [220, 260]);
  } finally { owner.release(); }
});

test('camera and blank layer keys do not replace the neighbouring figure poses, and a range is a distance in ticks', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open(fixture({duration: 10}));
  try {
    const overlay = editor.createLayer('Overlay');
    for (const tick of [9, 11]) editor.sheetInsertKey(['camera'], tick);
    editor.sheetInsertKey([overlay.id], 12, {blank: true});
    editor.seek(10);
    assert.deepEqual(roots(plan(editor)), [100, 300]);
    assert.deepEqual(roots(plan(editor, {onionRangeBefore: 10, onionRangeAfter: 10})), [100, 300]);
    assert.deepEqual(roots(plan(editor, {onionRangeBefore: 1, onionRangeAfter: 1})), [], 'the neighbours are further than a tick away');
  } finally { owner.release(); }
});

test('the pose on show is never one of the skins: inside a hold, the skin before is the pose before it', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open();
  try {
    for (const tick of [10, 11, 15, 19]) {
      editor.seek(tick);
      assert.deepEqual(roots(plan(editor)), [100, 300], `tick ${tick} of the hold at 200`);
      assert.deepEqual(roots(plan(editor, {onionBefore: 2})), [100, 300], 'nothing is made up to fill the count');
      assert.deepEqual(roots(plan(editor, {onionRangeBefore: 9, onionRangeAfter: 0})), tick < 20 && tick - 0 <= 9 ? [100] : [], 'a range is still a distance in ticks');
    }
    editor.seek(25);
    assert.deepEqual(roots(plan(editor)), [200], 'the last pose holds to the end of the layer');
    editor.sheetSetEasing(['layer-1'], 10, 20, {interpolation: 'linear'});
    editor.seek(15);
    assert.deepEqual(roots(plan(editor)), [200, 300], 'a pose the figure is leaving is a neighbour');
    editor.seek(5);
    assert.deepEqual(roots(plan(editor, {onionMode: 'frames'})), [], 'every tick of a hold is the pose on show');
    assert.deepEqual(roots(plan(editor, {onionMode: 'frames', onionAfter: 5})), [200], 'and a tick past it is not');
  } finally { owner.release(); }
});

test('a held pose that still moves, with the figure it is joined to, keeps its skin', {skip: !engineBuilt}, async () => {
  const report = fixture({objects: 2});
  for (const frame of report.keyframes) frame.objects[1].join = {target_object_slot: 0, target_handle_id: 1};
  const {editor, owner} = await open(report, editor => {
    const layer = editor.createLayer('Carried');
    editor.select(2); editor.assignSelectionToLayer?.(layer.id);
    editor.sheetSetEasing(['layer-1'], 0, 20, {interpolation: 'linear'});
    editor.sheetSetEasing([layer.id], 0, 20, {interpolation: 'constant'});
  });
  try {
    editor.seek(15);
    assert.ok(plan(editor).ghosts.some(ghost => ghost.tick === 10), 'the layer that moves shows where it was');
  } finally { owner.release(); }
});

test('a held cell edit is on show and in the skins after it, and so is the history', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open();
  try {
    const next = () => { editor.seek(20); const skins = roots(plan(editor)); editor.seek(15); return skins; };
    editor.seek(15);
    editor.updateObject({root_x: 240});
    assert.deepEqual([roots(plan(editor)), next()], [[100, 300], [240]]);
    editor.undo();
    assert.deepEqual([roots(plan(editor)), next()], [[100, 300], [200]]);
  } finally { owner.release(); }
});

test('a gesture leaves the skins as committed; they change when it commits and with the history', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open();
  try {
    const next = () => { editor.seek(20); const skins = roots(plan(editor)); editor.seek(15); return skins; };
    editor.seek(15);
    const before = plan(editor);
    editor.beginDrag();
    for (let i = 0; i < 8; i++) { editor.moveSelection(5, 0); assert.deepEqual(plan(editor), before); }
    editor.commitDrag();
    assert.deepEqual(next(), [240]);
    editor.undo(); assert.deepEqual(next(), [200]);
    editor.redo(); assert.deepEqual(next(), [240]);
    editor.beginDrag(); editor.moveSelection(10, 0); editor.cancelDrag();
    assert.deepEqual(next(), [240]);
  } finally { owner.release(); }
});

test('duplicating and pasting layer frames changes the neighbouring skins', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open();
  try {
    editor.seek(10);
    editor.sheetDuplicateFrameAfter(['layer-1']);
    editor.updateObject({root_x: 260}); editor.seek(10);
    assert.deepEqual(roots(plan(editor)), [100, 260]);
    editor.sheetCopyFrames(['layer-1'], 11, 11);
    editor.sheetPasteFrames(['layer-1'], 9); editor.seek(10);
    assert.deepEqual(roots(plan(editor)), [260, 260]);
    editor.undo(); editor.seek(10);
    assert.deepEqual(roots(plan(editor)), [100, 260]);
  } finally { owner.release(); }
});

test('counts, spacing and fade are independent and zero removes either direction', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open(fixture({count: 12}), null);
  try {
    editor.seek(12);
    const skins = plan(editor, {onionBefore: 2, onionAfter: 1, onionOpacity: .4});
    assert.equal(skins.ghosts.length, 3);
    assert.deepEqual(skins.ghosts.map(ghost => ghost.opacity), [.2, .4, .4], 'the farthest fades most');
    assert.equal(plan(editor, {onionBefore: 0, onionAfter: 0}).ghosts.length, 0);
    assert.equal(plan(editor, {onionBefore: 0, onionAfter: 2}).ghosts.length, 2);
    assert.deepEqual(plan(editor, {onionBefore: 2, onionAfter: 0, onionStep: 2}).ghosts.map(ghost => ghost.tick), [0]);
  } finally { owner.release(); }
});

test('opacity and colour only restyle the skins, and a document is never changed by showing them', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open(fixture({count: 12}), null);
  try {
    editor.seek(12);
    const original = JSON.stringify(editor.report), skins = plan(editor);
    assert.deepEqual(plan(editor, {onionOpacity: .7}).ghosts.map(ghost => ghost.tick), skins.ghosts.map(ghost => ghost.tick));
    const red = plan(editor, {onionBeforeColor: '#ff0000'});
    assert.deepEqual(red.ghosts[0].tint, [255, 0, 0]);
    assert.deepEqual(red.ghosts.at(-1).tint, [0x43, 0xb5, 0x7a], 'the other side keeps its colour');
    assert.equal(plan(editor, {onionTint: false}).ghosts[0].tint, null);
    assert.equal(JSON.stringify(editor.report), original);
  } finally { owner.release(); }
});

test('the scope of the selected figures takes the figures joined to them and leaves out the hidden ones', {skip: !engineBuilt}, async () => {
  const report = fixture({count: 12, objects: 3});
  for (const frame of report.keyframes) frame.objects[1].join = {target_object_slot: 0, target_handle_id: 1};
  const {editor, owner} = await open(report, null);
  try {
    editor.seek(12);
    const everything = plan(editor, {onionScope: 'all'});
    assert.ok(hidden(everything).every(slots => slots.length === 0), 'all figures');
    const selected = plan(editor, {onionScope: 'selected'}, {selected: [1]});
    assert.ok(hidden(selected).every(slots => slots.join() === '2'), 'the figure and the one joined to it; not the third');
    assert.ok(hidden(plan(editor, {onionScope: 'selected', onionJoined: false}, {selected: [1]})).every(slots => slots.join() === '1,2'));
    assert.ok(hidden(plan(editor, {onionScope: 'selected'}, {selected: [1, 3], hidden: [3]})).every(slots => slots.join() === '2'), 'a hidden figure is not shown');
    assert.ok(hidden(plan(editor, {}, {hidden: [1]})).every(slots => slots.includes(0)));
  } finally { owner.release(); }
});

test('a hidden layer shows none of its figures in a skin, and showing it again brings them back', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open(fixture({count: 12, objects: 3}), null);
  try {
    editor.seek(12);
    assert.ok(hidden(plan(editor)).every(slots => slots.length === 0));
    editor.setLayerVisible('layer-1', false);
    assert.equal(plan(editor).ghosts.length, 0, 'a hidden layer has no skins of its own');
    editor.undo();
    assert.ok(plan(editor).ghosts.length > 0 && hidden(plan(editor)).every(slots => slots.length === 0));
  } finally { owner.release(); }
});

test('fixed frames stay whatever the playhead does, once each, and never the frame on show', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open();
  try {
    const fixed = onionFixed => editor._shown.skins({...COUNTED, onionBefore: 0, onionAfter: 0, onionOpacity: 0.4, onionFixed, hidden: [], selected: []});
    editor.seek(10);
    assert.deepEqual(fixed([]).ghosts, []);
    const skins = fixed([0, 20, 20, 10, 9999]);
    assert.deepEqual(skins.ghosts.map(ghost => ghost.tick).sort((a, b) => a - b), [0, 20], 'one per frame, inside the animation, not the one on show');
    assert.ok(skins.ghosts.every(ghost => Math.abs(ghost.opacity - 0.4) < 1e-6), 'they do not fade with the distance');
    editor.seek(5);
    assert.deepEqual(fixed([0, 20]).ghosts.map(ghost => ghost.tick).sort((a, b) => a - b), [0, 20]);
  } finally { owner.release(); }
});

test('show on top changes the composition and nothing else', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open(fixture({count: 12}), null);
  try {
    editor.seek(12);
    const behind = plan(editor), top = plan(editor, {onionShowOnTop: true});
    assert.ok(behind.ghosts.every(ghost => !ghost.showOnTop) && top.ghosts.every(ghost => ghost.showOnTop));
    assert.deepEqual(top.ghosts.map(ghost => ghost.tick), behind.ghosts.map(ghost => ghost.tick));
  } finally { owner.release(); }
});

test('ranges beyond ten show all the samples there are, and no more than the limit however many there could be', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open(fixture({count: 120, duration: 1}), null);
  try {
    editor.seek(60);
    assert.equal(plan(editor, {onionBefore: 20, onionAfter: 18, onionFade: false}).ghosts.length, 38);
    const most = plan(editor, {onionBefore: Number.MAX_SAFE_INTEGER, onionAfter: Number.MAX_SAFE_INTEGER, onionFade: false});
    assert.equal(most.ghosts.length, 48, 'the nearest forty-eight');
    assert.deepEqual(most.ghosts.slice(-2).map(ghost => ghost.tick).sort((a, b) => a - b), [59, 61], 'the nearest are the ones kept');
    const frames = plan(editor, {onionMode: 'frames', onionBefore: 20, onionAfter: 20});
    assert.equal(frames.ghosts.length, 40);
    assert.deepEqual([frames.ghosts.at(-1).tick, frames.ghosts.at(-2).tick].sort(), [59, 61]);
  } finally { owner.release(); }
});

test('the engine draws the plan of the controller as it is: each frame with its opacity, side and layer', {skip: !engineBuilt}, async () => {
  const {editor, owner} = await open(fixture({count: 12}), null);
  let settings = normalizeEditorSettings({onionRelative: 'frames', onionFixed: true, onionBeforeLevels: [0.5, 0, 0.2], onionAfterLevels: [0.4], onionFixedOpacity: 0.3, onionFixedColor: '#102030', onionScope: 'selected'});
  const controller = new OnionController({editor, getSettings: () => settings, getEnabled: () => true, onCommit(patch) { settings = normalizeEditorSettings({...settings, ...patch}); }, onToggle() {}, onRender() {}, onError(error) { throw error; }});
  const skins = () => editor._shown.skins(controller.request({selected: [1], hidden: []})).ghosts.map(({tick, opacity}) => [tick, Math.round(opacity * 100) / 100]).sort((a, b) => a[0] - b[0]);
  try {
    editor.seek(50);
    controller.setFixed(5); controller.setFixed(49);
    const request = controller.request({selected: new Set([1]), hidden: new Set([2])});
    assert.deepEqual([request.hidden, request.selected], [[2], [1]]);
    assert.deepEqual(skins(), [[5, 0.3], [47, 0.2], [49, 0.3], [51, 0.4]], 'a pinned frame wins over the same one before the playhead');
    const tint = editor._shown.skins(controller.request({selected: [1], hidden: []})).ghosts.find(ghost => ghost.tick === 5).tint;
    assert.deepEqual([...tint], [0x10, 0x20, 0x30]);
    controller.setPart('fixed', false);
    assert.deepEqual(skins(), [[47, 0.2], [49, 0.5], [51, 0.4]]);
    // Only where something changes: a held pose counts once, and a layer that stands still has none.
    editor.sheetSetEasing(['layer-1'], 0, 119, {interpolation: 'constant'});
    controller.setPart('relative', 'changes');
    assert.deepEqual(skins(), [[20, 0.2], [40, 0.5], [60, 0.4]], 'the poses 40, 30 (off) and 20 before; 60 after');
    controller.setPart('relative', null);
    assert.deepEqual(controller.request({selected: [], hidden: []}).onionPlan.length > 0, true, 'switching the last part off is the O key, which the host turns');
  } finally { controller.destroy(); owner.release(); }
});
