// The Advanced sheet's row heights and the marks over its cells (timeline-rows.mjs, timeline-marks.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {ROW, ROW_RANGE, contentRowHeight, sheetRowLayout} from '../src/timeline-rows.mjs';
import {easeBadgeAt} from '../src/timeline-marks.mjs';
import {previewTrack} from '../src/timeline-cell-gestures.mjs';
import {normalizeEditorSettings} from '../src/settings.mjs';

test('the layers take the height chosen, within its range', () => {
  const tracks = [{kind: 'camera'}, {kind: 'scene'}, {kind: 'layer'}, {kind: 'layer'}];
  assert.equal(sheetRowLayout(tracks).row, ROW);
  const tall = sheetRowLayout(tracks, {rowHeight: 64});
  assert.deepEqual([tall.row, tall.top(3) - tall.top(2), tall.size(0)], [64, 64, 32], 'Camera and Scene stay lower');
  assert.equal(contentRowHeight(5), ROW_RANGE.min);
  assert.equal(contentRowHeight(500), ROW_RANGE.max);
  assert.equal(normalizeEditorSettings({timelineRowHeight: 51.6}).timelineRowHeight, 52);
  assert.equal(normalizeEditorSettings({timelineRowHeight: 'tall'}).timelineRowHeight, ROW);
});

test('the easing curve sits between two poses with room for it, never beside a blank or after the last key', () => {
  const keys = [{tick: 0}, {tick: 8}, {tick: 10}, {tick: 20, empty: true}, {tick: 40}].map(key => ({interpolation: 'linear', ...key}));
  assert.equal(easeBadgeAt(keys, 0, 14).x, (14 + 8 * 14) / 2);
  assert.equal(easeBadgeAt(keys, 1, 14), null, 'two frames are too narrow');
  assert.ok(easeBadgeAt(keys, 1, 30), 'and wide enough zoomed in');
  for (const index of [-1, 2, 3, 4]) assert.equal(easeBadgeAt(keys, index, 14), null);
});

test('a pose that does not move has no curve: constant is how every pose starts', () => {
  assert.equal(easeBadgeAt([{tick: 0, interpolation: 'constant'}, {tick: 20}], 0, 14), null);
});

const track = () => ({end: 20, keys: [0, 5, 10].map(tick => ({tick, interpolation: 'constant'}))}), ticks = ({keys, end}) => `${keys.map(key => key.tick)}|${end}`;

test('while a gesture lasts, its row shows what the release will leave', () => {
  const selected = {id: 'a', selected: true, start: 5, end: 9};
  assert.equal(ticks(previewTrack(track(), {kind: 'resize', span: {id: 'a', start: 0, end: 5}, delta: 3}, {...selected, selected: false})), '0,8,13|23', 'what follows moves along');
  assert.equal(ticks(previewTrack(track(), {kind: 'resize', span: {id: 'b', start: 0, end: 5}, delta: 3}, selected)), '0,5,10|20', 'another layer stays');
  assert.equal(ticks(previewTrack(track(), {kind: 'move', delta: 2}, selected)), '0,7,10|20');
  assert.equal(ticks(previewTrack(track(), {kind: 'move', delta: 7, copy: true}, selected)), '0,5,10,12|20');
  assert.equal(ticks(previewTrack(track(), {kind: 'repeat', count: 4}, selected)), '0,5,10,15,20|25');
});
