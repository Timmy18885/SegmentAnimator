// The onion skins' state (src/onion-controller.mjs) and which frames they are (src/onion-plan.mjs): two parts that switch on
// their own, an opacity per frame, and the pinned frames.
import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyDocument, createFrame, createObject} from '../src/demo.mjs';
import {normalizeEditorSettings} from '../src/settings.mjs';
import {OnionController} from '../src/onion-controller.mjs';
import {ONION_REACH, nextChanges, nextFrames, onionLevels, usualOnionLevel} from '../src/onion-plan.mjs';
import {ownedEditorFor} from './support/owned-editor.mjs';

/** Twelve poses, ten frames each, with the playhead on frame 51. */
function fixture(stored = {}, {range = null, enabled = true} = {}) {
  const report = emptyDocument();
  report.keyframes = Array.from({length: 12}, (_, i) => createFrame([createObject(report.figure_types[0], 1, 100 + i * 10, 250)], 10));
  const editor = ownedEditorFor({demo: false, layerTimeline: true}, report);
  editor.seek(50);
  const state = {settings: normalizeEditorSettings(stored), enabled, range}, commits = [], errors = [];
  const controller = new OnionController({editor, getSettings: () => state.settings, getEnabled: () => state.enabled, getRange: () => state.range,
    onToggle: () => { state.enabled = !state.enabled; },
    onCommit: patch => { commits.push(patch); state.settings = normalizeEditorSettings({...state.settings, ...patch}); }, onError: error => errors.push(error)});
  return {editor, controller, commits, errors, state};
}
const shown = controller => controller.plan().map(({tick, side}) => `${side}:${tick}`);

test('the pinned frames and the ones around the playhead switch on their own; the last one off switches the onion skins off', () => {
  const {controller, state} = fixture({onionFixed: true, onionRelative: 'frames', onionBeforeLevels: onionLevels(1), onionAfterLevels: onionLevels(1)});
  controller.setFixed(3);
  assert.deepEqual(shown(controller), ['-1:49', '1:51', '0:3'], 'both at once');
  controller.setPart('fixed', false);
  assert.deepEqual(shown(controller), ['-1:49', '1:51']);
  assert.deepEqual(controller.fixed, [3], 'the frame stays pinned for when they come back');
  controller.setPart('relative', 'changes');
  assert.deepEqual([controller.parts.relative, state.settings.onionRelative], ['changes', 'changes'], 'one relative part replaces the other');
  controller.setPart('relative', null);
  assert.equal(state.enabled, false);
  assert.deepEqual(shown(controller), []);
  controller.toggle();
  assert.deepEqual(controller.parts, {fixed: false, relative: 'changes'}, 'O brings back what was on');
  controller.destroy();
});

test('the onion skins are never on with nothing to show', () => {
  const {controller, state} = fixture({onionFixed: false, onionRelative: 'off'}, {enabled: false});
  controller.toggle();
  assert.deepEqual([state.enabled, controller.parts.relative], [true, 'frames']);
  controller.destroy();
});

test('a frame is pinned one at a time, shows the pinned frames and goes with the document', () => {
  const {controller, editor, state} = fixture({onionFixed: false, onionRelative: 'off'}, {enabled: false});
  controller.setFixed(12);
  assert.deepEqual([controller.fixed, state.enabled, controller.parts], [[12], true, {fixed: true, relative: null}]);
  controller.setFixed(4); controller.setFixed(4, true); controller.setFixed(-1); controller.setFixed(2.5);
  assert.deepEqual(controller.fixed, [4, 12]);
  controller.setFixed(12);
  assert.deepEqual(controller.fixed, [4]);
  editor.dispatchEvent(new CustomEvent('change', {detail: {kind: 'document'}}));
  assert.deepEqual(controller.fixed, []);
  controller.destroy();
});

test('each frame has an opacity: a click switches it, both sides together while they are linked, and brings back the one it had', () => {
  const {controller, state} = fixture({onionRelative: 'frames', onionLink: true, onionBeforeLevels: [0.7, 0.3], onionAfterLevels: [0.7, 0.3]});
  controller.toggleLevel(-1, 2);
  assert.deepEqual([controller.count(-1), controller.count(1)], [1, 1]);
  controller.toggleLevel(1, 2);
  assert.deepEqual([controller.level(-1, 2), controller.level(1, 2)], [0.3, 0.3]);
  controller.change({}, {onionLink: false});
  controller.toggleLevel(-1, 4);
  assert.deepEqual([controller.level(-1, 4), controller.level(1, 4)], [usualOnionLevel(4), 0]);
  controller.setCount(-1, 1); controller.setCount(-1, 2);
  assert.equal(controller.level(-1, 2), 0.3, 'fewer frames and back keeps what each had');
  controller.setCount(1, 99);
  assert.equal(controller.count(1), ONION_REACH);
  assert.equal(state.settings.onionAfterLevels.length, ONION_REACH);
  controller.destroy();
});

test('superseded views cannot commit or cancel a newer gesture', () => {
  const {controller, commits} = fixture({onionLink: false}), a = {}, b = {};
  controller.begin(a); controller.preview(a, controller.countPatch(-1, 5)); controller.begin(b);
  assert.notEqual(controller.count(-1), 5);
  controller.preview(b, controller.countPatch(-1, 4)); controller.commit(a); controller.cancel(a);
  assert.equal(controller.count(-1), 4);
  assert.equal(commits.length, 0, 'nothing is saved while the drag lasts');
  controller.commit(b);
  assert.equal(commits.length, 1);
  controller.destroy();
});

test('seek, document edits, disposal and failed commits leave no preview behind', () => {
  const {controller, editor, commits, errors} = fixture(), owner = {}, patch = () => controller.countPatch(-1, 6);
  controller.begin(owner); controller.preview(owner, patch()); editor.seek(60); controller.commit(owner);
  assert.equal(commits.length, 0); assert.equal(controller.session, null);
  controller.begin(owner); controller.preview(owner, patch()); editor.sheetSetDuration(4); controller.commit(owner);
  assert.equal(commits.length, 0);
  controller.onCommit = () => { throw new Error('Failed setting'); };
  controller.begin(owner); controller.preview(owner, patch()); controller.commit(owner);
  assert.equal(errors.length, 1); assert.equal(controller.session, null);
  controller.begin(owner); controller.preview(owner, patch()); controller.destroy();
  assert.equal(controller.session, null); assert.equal(controller.listeners.size, 0);
});

test('the ruler keeps a strip for each part, off or on, unless the settings hide them', () => {
  const {controller, state} = fixture({onionFixed: true, onionRelative: 'frames'});
  assert.deepEqual(controller.lanes, ['fixed', 'relative']);
  state.enabled = false;
  assert.deepEqual(controller.lanes, ['fixed', 'relative'], 'so the ruler does not jump');
  controller.change({}, {onionOnRuler: false});
  assert.deepEqual(controller.lanes, []);
  controller.destroy();
});

test('frames one by one stop at the ends of the animation, or go around the range that plays', () => {
  assert.deepEqual(nextFrames(2, -1, 48), [1, 0]);
  assert.deepEqual(nextFrames(46, 1, 48), [47]);
  assert.deepEqual(nextFrames(11, -1, 48, {wrap: {start: 10, end: 14}, reach: 3}), [10, 13, 12]);
  assert.deepEqual(nextFrames(13, 1, 48, {wrap: {start: 10, end: 14}}), [10, 11, 12], 'never the frame on show');
  const {controller, editor} = fixture({onionRelative: 'frames', onionWrap: true, onionBeforeLevels: onionLevels(2), onionAfterLevels: onionLevels(0)}, {range: {startTick: 50, endTick: 60}});
  editor.seek(50);
  assert.deepEqual(shown(controller), ['-1:59', '-1:58']);
  controller.destroy();
});

test('only changes: held and repeated poses count once, blank ones not at all, and a movement frame by frame', () => {
  const key = (tick, x, extra = {}) => ({tick, id: `k${tick}`, value: {frameId: `f${x}`}, interpolation: 'constant', ...extra});
  const sheet = (keys, end = 48) => ({_styk: {layers: {order: ['a'], byId: {a: {}}}, layerSheet: {tracks: {a: {keys, end}},
    poseBank: {}}}, keyframes: []});
  const held = sheet([key(0, 1), key(10, 2), key(20, 3), key(30, 4)]);
  assert.deepEqual(nextChanges(held, 'a', 25, -1), [10, 0]);
  assert.deepEqual(nextChanges(held, 'a', 5, 1), [10, 20, 30]);
  const blank = sheet([key(0, 1), key(10, 2, {empty: true}), key(20, 3)]);
  assert.deepEqual(nextChanges(blank, 'a', 25, -1), [0]);
  const moving = sheet([key(0, 1, {interpolation: 'linear'}), key(4, 2), key(10, 3)]);
  assert.deepEqual(nextChanges(moving, 'a', 12, -1), [4, 3, 2, 1, 0]);
  assert.deepEqual(nextChanges(held, 'a', 25, 1, {wrap: {start: 0, end: 48}, reach: 2}), [30, 0]);
  assert.deepEqual(nextChanges(held, 'missing', 5, 1), []);
});
