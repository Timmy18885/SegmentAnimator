// The pictures beside the layers' names (layer-thumbnails.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {LayerThumbnails} from '../src/layer-thumbnails.mjs';

function setup() {
  const figures = [{figure_type_id: 1, segments: []}, {figure_type_id: 2, segments: []}];
  const editor = {report: {figure_types: figures}, selectionFrame: {objects: [{unique_id: 11, figure_type_id: 1}, {unique_id: 12, figure_type_id: 2}]},
    layerForUid: uid => (uid === 11 ? 'a' : 'b'), getLayer: id => ['a', 'b', 'c'].includes(id)};
  const drawn = [], waiting = [];
  let changes = 0;
  const thumbnails = new LayerThumbnails(editor, () => { changes++; }, {draw: async figure => { drawn.push(figure.figure_type_id); return {canvas: {id: figure.figure_type_id}}; }, later: run => waiting.push(run)});
  return {editor, figures, thumbnails, drawn, waiting, changes: () => changes};
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('edits close together look once, and each figure is drawn once until it changes', async () => {
  const {editor, figures, thumbnails, drawn, waiting, changes} = setup();
  for (let i = 0; i < 5; i++) thumbnails.invalidate();
  assert.equal(waiting.length, 1);
  waiting.shift()();
  assert.equal(changes(), 1);
  assert.equal(thumbnails.picture('a'), null, 'asked for');
  assert.equal(thumbnails.picture('b'), null, 'one at a time');
  await settle();
  assert.deepEqual(drawn, [1]);
  assert.equal(thumbnails.picture('a').id, 1);
  thumbnails.picture('b'); await settle();
  thumbnails.picture('a'); thumbnails.picture('b');
  thumbnails.refresh();
  assert.deepEqual([drawn, changes()], [[1, 2], 3], 'nothing changed, nothing drawn');
  editor.report.figure_types = [{...figures[0]}, figures[1]];
  thumbnails.refresh();
  assert.equal(thumbnails.picture('a').id, 1, 'the old picture stays while the new one is drawn');
  await settle();
  assert.deepEqual(drawn, [1, 2, 1]);
});

test('a layer with nothing on the frame keeps its picture, and one that cannot be drawn stays empty', async () => {
  const {editor, thumbnails} = setup();
  thumbnails.refresh(); thumbnails.picture('a'); await settle();
  editor.selectionFrame = {objects: []};
  thumbnails.refresh();
  assert.equal(thumbnails.picture('a').id, 1);
  assert.equal(thumbnails.picture('c'), null);
  thumbnails.draw = async () => { throw new Error('no device'); };
  thumbnails.picture('b'); await settle();
  assert.equal(thumbnails.picture('b'), null);
  thumbnails.destroy();
  assert.equal(thumbnails.picture('a'), null);
});
