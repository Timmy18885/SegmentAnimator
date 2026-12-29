// The Advanced sheet's row heights and the marks over its cells (timeline-rows.mjs, timeline-marks.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {ROW, ROW_RANGE, contentRowHeight, sheetRowLayout} from '../src/timeline-rows.mjs';
import {easeBadgeAt} from '../src/timeline-marks.mjs';
import {normalizeEditorSettings} from '../src/settings.mjs';

test('the layers take the height chosen, within its range', () => {
  const tracks = [{kind: 'camera'}, {kind: 'scene'}, {kind: 'layer'}, {kind: 'layer'}];
  assert.equal(sheetRowLayout(tracks).row, ROW);
  const tall = sheetRowLayout(tracks, {rowHeight: 64});
  assert.deepEqual([tall.row, tall.top(3) - tall.top(2), tall.size(0)], [64, 64, sheetRowLayout(tracks).size(0)], 'Camera and Scene keep theirs');
  assert.equal(contentRowHeight(5), ROW_RANGE.min);
  assert.equal(contentRowHeight(500), ROW_RANGE.max);
  assert.ok(contentRowHeight(64, {short: true}) < ROW, 'a short window gives way');
  assert.equal(normalizeEditorSettings({timelineRowHeight: 51.6}).timelineRowHeight, 52);
  assert.equal(normalizeEditorSettings({timelineRowHeight: 'tall'}).timelineRowHeight, ROW);
});

test('the easing curve sits between two poses with room for it, never beside a blank or after the last key', () => {
  const keys = [{tick: 0}, {tick: 8}, {tick: 10}, {tick: 20, empty: true}, {tick: 40}];
  assert.equal(easeBadgeAt(keys, 0, 14).x, (14 + 8 * 14) / 2);
  assert.equal(easeBadgeAt(keys, 1, 14), null, 'two frames are too narrow');
  assert.ok(easeBadgeAt(keys, 1, 30), 'and wide enough zoomed in');
  for (const index of [-1, 2, 3, 4]) assert.equal(easeBadgeAt(keys, index, 14), null);
});
