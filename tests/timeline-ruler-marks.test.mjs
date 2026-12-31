// What the timeline's ruler carries (src/timeline-ruler-marks.mjs): the range's two brackets and the onion skins' strips.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {beginRulerMark, endRulerMark, moveRulerMark, playheadTabShift, rangeBrackets, resetRulerMark, rulerZone} from '../src/timeline-ruler-marks.mjs';

function sheet({range = null, lanes = ['fixed', 'relative'], touch = false, offset = 0, width = 400, on = true} = {}) {
  const set = [], calls = [], state = {range, offset};
  const marks = [[7, -1, 3], [8, -1, 2], [9, -1, 1], [11, 1, 1], [12, 1, 2]].map(([tick, side, distance]) => ({tick, side, distance, opacity: distance < 3 ? 0.5 : 0}));
  return {set, calls, state, timeline: {
    pxPerTick: 10, width, colors: {}, editor: {tick: 10, totalTicks: 48}, gesture: null, update() {},
    _touch: () => touch, _offsetX: () => state.offset,
    header: {playbackRange: () => state.range, setPlaybackRange: value => { state.range = value; set.push(value); }},
    onionController: {lanes, getEnabled: () => on, isFixed: tick => tick === 4, marks: () => marks, begin() {}, commit: () => calls.push('commit'), cancel() {},
      countPatch: (side, count) => ({side, count}), preview: (owner, patch) => calls.push(patch), toggleLevel: (...at) => calls.push(at)},
  }};
}
const ruler = (x, y = 30) => ({row: -1, x, y, tick: Math.floor(x / 10)});
function drag(timeline, from, to, y) {
  const zone = rulerZone(timeline, ruler(from, y)), gesture = timeline.gesture = beginRulerMark(timeline, zone, {clientX: from, pointerId: 1});
  if (to !== from) moveRulerMark(timeline, gesture, ruler(to, y), {clientX: to});
  timeline.gesture = null; endRulerMark(timeline, gesture);
  return zone.kind;
}

test('each strip and the brackets answer in their own place, the rest of the ruler scrubs', () => {
  const {timeline} = sheet({range: {startTick: 0, endTick: 20}});
  assert.equal(rulerZone(timeline, ruler(45, 5)).kind, 'fixed');
  assert.equal(rulerZone(timeline, ruler(95, 16)).kind, 'relative');
  assert.equal(rulerZone(timeline, ruler(200, 16)), null, 'no frame of the onion skins there');
  assert.equal(rulerZone(timeline, ruler(3)).kind, 'range-start');
  assert.equal(rulerZone(timeline, ruler(198)).kind, 'range-end');
  assert.equal(rulerZone(timeline, ruler(100)), null);
  assert.equal(rulerZone(timeline, {...ruler(3), row: 0}), null);
  assert.equal(rulerZone(sheet({touch: true, range: {startTick: 0, endTick: 5}}).timeline, ruler(3)), null, 'touch has none');
});

test('a bracket whose frame is out of view waits at the edge, and a drag brings it from there', () => {
  const {timeline, set} = sheet({range: {startTick: 0, endTick: 48, tail: true}, offset: 60});
  const at = rangeBrackets(timeline);
  assert.deepEqual([at.start, at.end, at.startAway, at.endAway], [0, 400, true, true]);
  assert.equal(drag(timeline, 4, 40), 'range-start');
  assert.deepEqual(set, [{startTick: 10, endTick: 48, tail: true}]);
});

test('a range keeps one frame at least, and one that reaches the last frame stays there', () => {
  const {timeline, set} = sheet({range: {startTick: 0, endTick: 20}, width: 600});
  drag(timeline, 0, 52); drag(timeline, 200, 590); drag(timeline, 480, 10);
  assert.deepEqual(set, [{startTick: 5, endTick: 20, tail: false}, {startTick: 5, endTick: 48, tail: true}, {startTick: 5, endTick: 6, tail: false}]);
  drag(timeline, 58, 58);
  assert.equal(set.length, 3, 'a press that does not move changes nothing');
  resetRulerMark(timeline, {kind: 'range-start'}); resetRulerMark(timeline, {kind: 'range-end'});
  assert.deepEqual(set.at(-1), {startTick: 0, endTick: 48, tail: true}, 'a double click takes each to its end');
});

test('a click on a frame of the onion skins switches it, a drag says how far they go', () => {
  const {timeline, calls} = sheet();
  drag(timeline, 85, 85, 16);
  drag(timeline, 95, 75, 16);
  assert.deepEqual(calls, [[-1, 2], {side: -1, count: 3}, 'commit']);
});

test("the playhead's tab steps aside from a bracket", () => {
  const {timeline} = sheet({range: {startTick: 0, endTick: 20}});
  assert.ok(playheadTabShift(timeline, 5) > 0);
  assert.ok(playheadTabShift(timeline, 195) < 0);
  assert.equal(playheadTabShift(timeline, 100), 0);
  assert.equal(playheadTabShift(sheet().timeline, 5), 0);
});
