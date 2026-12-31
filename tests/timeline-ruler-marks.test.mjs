// The brackets on the timeline's ruler (src/timeline-ruler-marks.mjs): where they stand and what a drag of each sets.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {beginRulerMark, endRulerMark, moveRulerMark, rulerMarkAt, rulerMarks} from '../src/timeline-ruler-marks.mjs';

function sheet({range = null, onion = true, touch = false, playing = false} = {}) {
  const set = [], patches = [], state = {range, before: 3, after: 2};
  return {set, patches, state, timeline: {
    pxPerTick: 10, colors: {accent: 'blue'}, editor: {tick: 10, totalTicks: 48}, gesture: null, update() {},
    _touch: () => touch, _offsetX: () => 0,
    header: {playbackRange: () => state.range, playing: () => playing, setPlaybackRange: value => { state.range = value; set.push(value); }},
    onionController: {getEnabled: () => onion, settings: {onionBeforeColor: 'red', onionAfterColor: 'green'},
      snapshot: () => ({before: {span: state.before}, after: {span: state.after}}),
      begin() {}, preview: (owner, patch) => patches.push(patch), commit: () => patches.push('commit')},
  }};
}
const at = x => ({row: -1, x, y: 20}), drag = (timeline, from, to) => {
  const mark = rulerMarkAt(timeline, at(from));
  timeline.gesture = beginRulerMark(timeline, mark, {clientX: from, pointerId: 1});
  moveRulerMark(timeline, timeline.gesture, at(to));
  const gesture = timeline.gesture; timeline.gesture = null; endRulerMark(timeline, gesture);
  return mark.kind;
};

test('the onion skins stand before and after the playhead, the range at its ends', () => {
  const {timeline} = sheet({range: {startTick: 0, endTick: 20}});
  assert.deepEqual(rulerMarks(timeline).map(({kind, edge, color}) => [kind, edge, color]),
    [['range-start', 0, 'blue'], ['range-end', 20, 'blue'], ['onion-before', 7, 'red'], ['onion-after', 13, 'green']]);
  assert.equal(rulerMarkAt(timeline, at(100)), null, 'the rest of the ruler still scrubs');
  assert.equal(rulerMarkAt(timeline, {row: -1, x: 70, y: 3}), null, 'the top edge fixes frames');
});

test('no bracket under touch, nor the onion skins\' while they are off or the animation plays', () => {
  assert.deepEqual(rulerMarks(sheet({touch: true, range: {startTick: 0, endTick: 5}}).timeline), []);
  assert.deepEqual(rulerMarks(sheet({onion: false}).timeline), []);
  assert.deepEqual(rulerMarks(sheet({playing: true}).timeline), []);
});

test('a drag sets the frames before and after, never past the playhead', () => {
  const {timeline, patches} = sheet();
  assert.equal(drag(timeline, 70, 42), 'onion-before');
  assert.equal(drag(timeline, 130, 181), 'onion-after');
  drag(timeline, 70, 400);
  assert.deepEqual(patches, [{onionRangeBefore: 6}, 'commit', {onionRangeAfter: 7}, 'commit', {onionRangeBefore: 0}, 'commit']);
});

test('a drag of the range keeps one frame at least and stays inside the animation', () => {
  const {timeline, set} = sheet({range: {startTick: 0, endTick: 20}, onion: false});
  assert.equal(drag(timeline, 0, 52), 'range-start');
  assert.equal(drag(timeline, 200, 900), 'range-end');
  drag(timeline, 480, 10);
  assert.deepEqual(set, [{startTick: 5, endTick: 20}, {startTick: 5, endTick: 48}, {startTick: 5, endTick: 6}]);
});
