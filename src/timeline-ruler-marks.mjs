/**
 * The brackets on the Advanced sheet's ruler (layer-timeline.mjs), as in Tahoma 2D: how far the onion skins reach
 * before (red) and after (green) the playhead, and the playback range (blue) with its tinted band. Each is dragged
 * along the ruler. The onion skins' go through onion-controller.mjs as one session; the range's is shown while it
 * moves and set at the release.
 */
import {normalizePlaybackRange} from './playback-window.mjs';
import {FIXED_STRIP} from './timeline-marks.mjs';

const OWNER = 'timeline-ruler', REACH = 6, ARM = 6;

/** The brackets in view: `edge` is the frame boundary they stand on, `way` the side their arms point to. */
export function rulerMarks(timeline) {
  if (timeline._touch()) return [];
  const {onionController: onion, colors, editor} = timeline, marks = [], range = shownRange(timeline);
  if (range) marks.push({kind: 'range-start', edge: range.startTick, way: 1, color: colors.accent}, {kind: 'range-end', edge: range.endTick, way: -1, color: colors.accent});
  if (onion?.getEnabled() && !timeline.header?.playing?.()) {
    const {before, after} = onion.snapshot(), now = Math.floor(editor.tick), {onionBeforeColor, onionAfterColor} = onion.settings;
    marks.push({kind: 'onion-before', edge: Math.max(0, now - before.span), way: 1, color: onionBeforeColor},
      {kind: 'onion-after', edge: now + 1 + after.span, way: -1, color: onionAfterColor});
  }
  return marks;
}

function shownRange(timeline) {
  if (timeline.gesture?.kind === 'ruler-mark' && timeline.gesture.range) return timeline.gesture.range;
  const range = timeline.header?.playbackRange?.();
  if (!range) return null;
  const {start, end} = normalizePlaybackRange(range, timeline.editor.totalTicks);
  return {startTick: start, endTick: end};
}

/** The bracket under the pointer; the onion skins', drawn on top, win. An arm is part of it on the side it points to. */
export function rulerMarkAt(timeline, hit) {
  if (hit.row >= 0 || hit.y < FIXED_STRIP) return null;
  const at = hit.x + timeline._offsetX();
  return rulerMarks(timeline).reverse().find(({edge, way}) => { const dx = (at - edge * timeline.pxPerTick) * way; return dx >= -REACH && dx <= Math.min(REACH, timeline.pxPerTick / 3); }) ?? null;
}

export function paintRangeBand(ctx, timeline, {sx, ruler}) {
  const range = timeline._touch() ? null : shownRange(timeline);
  if (!range) return;
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = timeline.colors.accent;
  ctx.fillRect(range.startTick * timeline.pxPerTick - sx, FIXED_STRIP, (range.endTick - range.startTick) * timeline.pxPerTick, ruler - 1 - FIXED_STRIP);
  ctx.restore();
}

export function paintRulerMarks(ctx, timeline, {sx, w, ruler}) {
  const active = timeline.gesture?.kind === 'ruler-mark' ? timeline.gesture.mark : timeline.hoverMark;
  ctx.save();
  for (const {kind, edge, way, color} of rulerMarks(timeline)) {
    const x = Math.round(edge * timeline.pxPerTick - sx) + way, top = FIXED_STRIP + 2, foot = ruler - 3;
    if (x < -ARM || x > w + ARM) continue;
    ctx.strokeStyle = color;
    ctx.lineWidth = kind === active ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(x + (ARM - 1) * way, top);
    ctx.lineTo(x, top);
    ctx.lineTo(x, foot);
    ctx.lineTo(x + (ARM - 1) * way, foot);
    ctx.stroke();
  }
  ctx.restore();
}

/** Starts a bracket's drag: the gesture the component keeps while the pointer is down. */
export function beginRulerMark(timeline, mark, event) {
  if (mark.kind.startsWith('onion')) timeline.onionController.begin(OWNER);
  return {kind: 'ruler-mark', mark: mark.kind, x: event.clientX, pointer: event.pointerId, range: mark.kind.startsWith('range') ? shownRange(timeline) : null};
}

export function moveRulerMark(timeline, gesture, hit) {
  const edge = Math.max(0, Math.round((hit.x + timeline._offsetX()) / timeline.pxPerTick)), {editor, onionController: onion} = timeline;
  const now = Math.floor(editor.tick), total = editor.totalTicks, {range} = gesture;
  if (gesture.mark === 'onion-before') onion.preview(OWNER, {onionRangeBefore: Math.max(0, now - edge)});
  else if (gesture.mark === 'onion-after') onion.preview(OWNER, {onionRangeAfter: Math.max(0, Math.min(total, edge) - 1 - now)});
  else if (gesture.mark === 'range-start') gesture.range = {...range, startTick: Math.min(edge, range.endTick - 1)};
  else gesture.range = {...range, endTick: Math.min(total, Math.max(edge, range.startTick + 1))};
  timeline.update();
}

export function endRulerMark(timeline, gesture) {
  if (gesture.range) timeline.header?.setPlaybackRange?.(gesture.range);
  else timeline.onionController.commit(OWNER);
}
export function cancelRulerMark(timeline) { timeline.onionController?.cancel(OWNER); }
