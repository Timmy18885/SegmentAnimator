// What a click on a joint selects in Build (src/pivot/structure.mjs rigidPart): the segment that moves and the static ones with it.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rigidPart} from '../src/pivot/structure.mjs';

const segment = (segment_id, parent_id, fixed = false) => ({segment_id, parent_id, static_raw: fixed ? 1 : 0});
// Arm 1, forearm 2 with its outline 3 and 4 (4 on 3), hand 5 on the forearm, and a finger fixed to the hand.
const segments = [segment(1, 0), segment(2, 1), segment(3, 2, true), segment(4, 3, true), segment(5, 2), segment(6, 5, true)];

test('any point of a part selects the whole part, led by the segment that moves', () => {
  for (const id of [2, 3, 4]) assert.deepEqual(rigidPart(segments, id), {active: 2, ids: new Set([2, 3, 4])});
  assert.deepEqual(rigidPart(segments, 6), {active: 5, ids: new Set([5, 6])});
  assert.deepEqual(rigidPart(segments, 1), {active: 1, ids: new Set([1])});
});

test('static segments with nothing that moves above them lead themselves', () => {
  assert.deepEqual(rigidPart([segment(1, 0, true), segment(2, 1, true)], 2), {active: 1, ids: new Set([1, 2])});
});
