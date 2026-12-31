/**
 * What a press on the Advanced sheet's cells takes hold of (layer-timeline.mjs), pointer interface, without having to select
 * anything first:
 *
 *   edge     the end of any pose: a drag holds it longer or shorter, and what follows on the layer moves along
 *   grip     the top strip of any key: a drag moves it (Alt copies it)
 *   repeat   the corner of the selection: a drag to the right copies it as many times as fit
 *   ease     the curve in the middle of a movement: a click opens its easing
 *   move     the selected frames; any other cell selects
 *
 * and how the row looks meanwhile (previewTrack). Eyes and locks change on several layers in one drag (stateDrag).
 */
import {sheetKeyAt} from './layer-sheet.mjs';
import {isGap} from './drawing-model.mjs';
import {EASING_MODES, easingMode} from './keyframe-easing.mjs';
import {EASE_BADGE, easeBadgeAt} from './timeline-marks.mjs';
import {icon} from './icons.mjs';
import {localizedMarkup} from './localization-bindings.mjs';
import {t as interfaceText} from './localization.mjs';

const frames = count => [count === 1 ? 'layerTimeline.hint.oneFrame' : 'layerTimeline.hint.frames', {count}];

/** The end of a pose within reach of the pointer: {id, start, end}. */
function edgeAt(timeline, hit, layer, track) {
  const step = timeline.pxPerTick;
  if (step < 5) return null;
  const at = hit.x + timeline._offsetX(), reach = Math.min(5, step * 0.36), {key, next, index} = sheetKeyAt(track, hit.tick);
  for (const [held, end] of [[key, next?.tick ?? track.end], [track.keys[index - 1], key?.tick]])
    if (held && end > held.tick && !(layer.drawing && isGap(held)) && Math.abs(at - end * step) <= reach) return {id: layer.id, start: held.tick, end};
  return null;
}

/** What the pointer is over in the cells, or null where the component's own rows (effects, camera motions, folders) answer. */
export function cellZone(timeline, hit) {
  const row = timeline.tracks[hit.row], layer = row && timeline.editor.getLayer(row.id);
  if (!layer || timeline._touch() || ['folder', 'motion'].includes(row.kind) || row.kind.startsWith('vfx')) return null;
  if (layer.locked) return {kind: 'select', cursor: 'not-allowed'};
  const track = timeline.editor.report._styk.layerSheet.tracks[layer.id], size = timeline.rowSize(hit.row), y = hit.y - timeline.rowY(hit.row), step = timeline.pxPerTick;
  const selected = timeline._contains(hit), corner = (timeline.end + 1) * step - timeline._offsetX();
  if (timeline.end > timeline.start && hit.row === lastSelectedRow(timeline) && Math.abs(hit.x - corner) < 7 && y > size - 11)
    return {kind: 'repeat', cursor: 'copy', hint: [['layerTimeline.hint.repeat'], ['layerTimeline.hint.repeatNote']]};
  const edge = edgeAt(timeline, hit, layer, track);
  if (edge) return {kind: 'edge', ...edge, cursor: 'ew-resize', hint: [frames(edge.end - edge.start), ['layerTimeline.hint.edgeNote']]};
  const {key, index} = sheetKeyAt(track, hit.tick), inside = key && hit.tick < track.end && !(layer.drawing && isGap(key));
  if (inside && !selected && !key.empty && key.tick > 0 && y < Math.min(10, size * 0.38))
    return {kind: 'grip', id: layer.id, start: key.tick, cursor: 'grab', hint: [['layerTimeline.hint.grip'], ['layerTimeline.hint.gripNote']]};
  const badge = !layer.drawing && size >= 16 && easeBadgeAt(track.keys, index, step);
  if (badge && Math.abs(hit.x + timeline._offsetX() - badge.x) <= EASE_BADGE / 2 + 2 && Math.abs(y - size / 2) <= EASE_BADGE / 2 + 2)
    return {kind: 'ease', id: layer.id, start: key.tick, cursor: 'pointer',
      hint: [['layerTimeline.hint.ease', {name: {messageKey: EASING_MODES.find(({id}) => id === easingMode(key))?.labelKey ?? 'keyframeEasingPopover.easing'}}], ['layerTimeline.hint.easeNote']]};
  return selected && inside ? {kind: 'move', cursor: 'grab'} : {kind: 'select', cursor: 'cell'};
}

/** The lowest selected row in the list: the one whose corner repeats the selection. */
export const lastSelectedRow = timeline => timeline.tracks.findLastIndex(row => timeline.selectedLayers.has(row.id) && timeline.editor.getLayer(row.id));
export const sameZone = (a, b) => a === b || Boolean(a && b) && a.kind === b.kind && a.id === b.id && a.start === b.start && a.tick === b.tick;

/** How many times the selection plays for a drag that reached `hit`, itself included. */
export const repeatCount = (timeline, hit) => Math.max(1, Math.round(((hit.x + timeline._offsetX()) / timeline.pxPerTick - timeline.start) / (timeline.end - timeline.start + 1)));

/** `track` as it would be after the gesture in progress, for painting only; the same track when the gesture leaves it alone. */
export function previewTrack(track, gesture, {id, selected, start, end, drawing = false}) {
  if (!gesture || !track) return track;
  if (gesture.kind === 'resize') {
    const {span, delta} = gesture;
    if (span.id !== id || !delta) return track;
    const rest = track.keys.filter(key => key.tick >= span.end), [gap, after] = rest;
    // A drawing held longer takes the free frames after it before anything moves.
    const free = drawing && delta > 0 && gap && isGap(gap) ? Math.min(delta, (after?.tick ?? track.end) - gap.tick) : 0;
    const moved = rest.map((key, index) => ({...key, tick: key.tick + (free && !index ? delta : delta - free)})).filter((key, index, list) => key.tick !== list[index + 1]?.tick);
    return {...track, keys: [...track.keys.filter(key => key.tick < span.end), ...moved], end: track.end + delta - free};
  }
  if (!selected) return track;
  const inside = track.keys.filter(key => key.tick >= start && key.tick <= end && !(drawing && isGap(key))), {key: held} = sheetKeyAt(track, start);
  // The first frame of the selection takes a key of its own when it has none.
  const taken = inside[0]?.tick === start || !held || start >= track.end || drawing && isGap(held) ? inside : [{...held, tick: start}, ...inside];
  const merge = (kept, added) => {
    const landed = new Set(added.map(key => key.tick)), keys = [...kept.filter(key => !landed.has(key.tick)), ...added].sort((a, b) => a.tick - b.tick);
    return {...track, keys, end: Math.max(track.end, ...added.map(key => key.tick + 1))};
  };
  if (gesture.kind === 'move' && gesture.delta && !gesture.rowDelta)
    return merge(gesture.copy ? track.keys : track.keys.filter(key => !inside.includes(key)), taken.map(key => ({...key, tick: key.tick + gesture.delta})));
  if (gesture.kind === 'repeat' && gesture.count > 1) {
    const length = end - start + 1, copies = Array.from({length: gesture.count - 1}, (_, index) => taken.map(key => ({...key, tick: key.tick + length * (index + 1)}))).flat();
    const track2 = merge(track.keys.filter(key => key.tick <= end || key.tick >= start + length * gesture.count), copies);
    return {...track2, end: Math.max(track.end, start + length * gesture.count)};
  }
  return track;
}

/** Copies the selected frames after themselves until they play `count` times, as one step of the history. */
export function repeatSelection(timeline, count) {
  const {editor, ids, start, end} = timeline, length = end - start + 1;
  return timeline._run(() => editor.movieclipBatch(interfaceText('layerTimeline.hint.repeat'), () => {
    for (let index = 1; index < count; index++) editor.sheetTransferFrames(ids, ids, start, end, start + length * index, {copy: true});
    return true;
  }));
}

const GLYPHS = {visible: ['eye', 'eye-off'], locked: ['unlock', 'lock']};
/**
 * A press on an eye or a lock that goes on over the rows below or above it gives them all what the first one takes, as one
 * step of the history. `prop`: 'visible' or 'locked'. A press that stays is the button's own click.
 */
export function stateDrag(timeline, button, node, prop) {
  const editable = id => timeline.editor.getLayer(id) && !timeline.editor.isLayerFocusLocked?.(id);
  let drag = null, settled = -1000;
  // The click that follows a drag's release is part of the drag.
  button.addEventListener('click', event => { if (performance.now() - settled < 80) { event.stopImmediatePropagation(); event.preventDefault(); } }, {capture: true});
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || timeline._touch() || !editable(node._id)) return;
    drag = {pointer: event.pointerId, value: !timeline.editor.getLayer(node._id)[prop], ids: new Set([node._id]), last: event.clientY};
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.pointer) return;
    // Every row the pointer crossed, however fast it went.
    const [from, to] = [drag.last, event.clientY].sort((a, b) => a - b);
    drag.last = event.clientY;
    for (const label of timeline.labels) {
      if (label.hidden || drag.ids.has(label._id) || !editable(label._id)) continue;
      const box = label.getBoundingClientRect();
      if (box.bottom <= from || box.top >= to + 1) continue;
      drag.ids.add(label._id);
      for (const id of drag.ids) show(timeline.labels.find(row => !row.hidden && row._id === id), prop, drag.value);
    }
  });
  button.addEventListener('pointerup', event => {
    if (event.pointerId !== drag?.pointer) return;
    const {ids, value} = drag;
    drag = null;
    if (ids.size < 2) return;
    settled = performance.now();
    timeline._run(() => timeline.editor.movieclipBatch(interfaceText(prop === 'visible' ? 'layerTimeline.hint.visibility' : 'layerTimeline.hint.locking'), () => {
      for (const id of ids) if (timeline.editor.getLayer(id)[prop] !== value) timeline.editor[prop === 'visible' ? 'setLayerVisible' : 'setLayerLocked'](id, value);
      return true;
    }));
  });
  button.addEventListener('pointercancel', () => { if (drag) { drag = null; timeline.labelSignature = null; timeline.update(); } });
}
function show(node, prop, value) {
  const button = node && (prop === 'visible' ? node._eye : node._lock);
  if (!button) return;
  button.dataset.on = String(prop === 'visible' ? !value : value);
  localizedMarkup(button, icon(GLYPHS[prop][Number(prop === 'visible' ? !value : value)]));
}
