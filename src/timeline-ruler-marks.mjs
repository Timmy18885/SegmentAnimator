/**
 * What the Advanced sheet's ruler (layer-timeline.mjs) carries besides its numbers, on the pointer interface:
 *
 *   the strips along its top   one for the pinned onion skins (a click pins or lets go one frame; a drag never pins
 *                              more) and one for the frames around the playhead (a click switches one, a drag says how
 *                              far they go). onion-controller.mjs says which strips there are
 *   the playback range         two thick brackets to drag. One whose frame is out of view waits at the view's edge
 *
 * A range is shown while its bracket moves and set at the release.
 */
import {normalizePlaybackRange} from './playback-window.mjs';
import {RULER_STRIP as LANE} from './timeline-rows.mjs';

const OWNER = 'timeline-ruler', clamp = (value, min, max) => Math.max(min, Math.min(max, value));
/** The room a bracket takes at the view's edge. */
const DOCK = 14;

/** The strips of the ruler, top to bottom: 'fixed', 'relative'. */
export const rulerLanes = timeline => (timeline._touch() ? [] : timeline.onionController?.lanes ?? []);
/** Where the numbers and the brackets start, under the strips. */
const under = timeline => rulerLanes(timeline).length * LANE;

function shownRange(timeline) {
  if (timeline.gesture?.kind === 'ruler-mark' && timeline.gesture.range) return timeline.gesture.range;
  const range = timeline.header?.playbackRange?.();
  if (!range) return null;
  const {start, end} = normalizePlaybackRange(range, timeline.editor.totalTicks);
  return {startTick: start, endTick: end, tail: Boolean(range.tail)};
}

/** Where the two brackets are drawn, in px of the view; `startAway` and `endAway`: their frame is out of view. */
export function rangeBrackets(timeline) {
  const range = timeline._touch() ? null : shownRange(timeline);
  if (!range) return null;
  const step = timeline.pxPerTick, sx = timeline._offsetX(), w = timeline.width, from = range.startTick * step - sx, to = range.endTick * step - sx;
  const start = clamp(from, 0, Math.max(0, w - DOCK * 2)), end = clamp(to, Math.max(DOCK * 2, Math.min(start + step, w)), w);
  return {start, end, startAway: Math.abs(start - from) > 1, endAway: Math.abs(end - to) > 1, range};
}

/** How far the playhead's tab, centred at `x`, steps aside so it never covers a bracket. */
export function playheadTabShift(timeline, x, half = 11) {
  const at = rangeBrackets(timeline);
  if (!at) return 0;
  const start = at.start + (at.startAway ? 16 : 11) + half, end = at.end - (at.endAway ? 16 : 11) - half;
  if (x < start && x + half > at.start) return start - x;
  return x > end && x - half < at.end ? end - x : 0;
}

const offset = ({side, distance}) => (side < 0 ? `−${distance}` : `+${distance}`);
/** What a press at `hit` on the ruler takes hold of, or null: {kind, cursor, hint}. */
export function rulerZone(timeline, hit) {
  if (hit.row >= 0 || timeline._touch()) return null;
  const lane = rulerLanes(timeline)[Math.floor(hit.y / LANE)], onion = timeline.onionController;
  if (lane && onion.getEnabled()) {
    if (lane === 'fixed') return hit.tick >= timeline.editor.totalTicks ? null
      : {kind: 'fixed', tick: hit.tick, cursor: 'pointer', hint: [[onion.isFixed(hit.tick) ? 'layerTimeline.hint.unpin' : 'layerTimeline.hint.pin', {frame: hit.tick + 1}], ['layerTimeline.hint.pinNote']]};
    const mark = onion.marks().filter(({tick}) => tick === hit.tick).at(-1);
    return mark ? {kind: 'relative', tick: hit.tick, mark, cursor: 'pointer',
      hint: [mark.opacity ? ['layerTimeline.hint.level', {offset: offset(mark), percent: Math.round(mark.opacity * 100)}] : ['layerTimeline.hint.levelOff', {offset: offset(mark)}], ['layerTimeline.hint.levelNote']]} : null;
  }
  const at = lane ? null : rangeBrackets(timeline);
  if (!at) return null;
  const start = hit.x - at.start, end = hit.x - at.end, onStart = start >= -11 && start <= 8, onEnd = end >= -8 && end <= 11;
  if (!onStart && !onEnd) return null;
  const {startTick, endTick, tail} = at.range;
  return onStart && (!onEnd || Math.abs(start) <= Math.abs(end))
    ? {kind: 'range-start', cursor: 'ew-resize', hint: [['layerTimeline.hint.rangeStart', {frame: startTick + 1}], [at.startAway ? 'layerTimeline.hint.rangeStartAway' : 'layerTimeline.hint.rangeStartNote']]}
    : {kind: 'range-end', cursor: 'ew-resize', hint: [[tail ? 'layerTimeline.hint.rangeEndLast' : 'layerTimeline.hint.rangeEnd', {frame: endTick}], [at.endAway ? 'layerTimeline.hint.rangeEndAway' : tail ? 'layerTimeline.hint.rangeTailNote' : 'layerTimeline.hint.rangeEndNote']]};
}

export function paintRangeBand(ctx, timeline, {ruler}) {
  const at = rangeBrackets(timeline);
  if (!at) return;
  ctx.fillStyle = timeline.colors['range-fill'];
  ctx.fillRect(at.start, under(timeline), at.end - at.start, ruler - 1 - under(timeline));
}

/** One end of the range: thick and as tall as the ruler. `away`: a small arrow says its frame is out of view. */
function paintBracket(ctx, {x, way, away, top, foot, color, shape, ground}) {
  ctx.fillStyle = ctx.strokeStyle = color;
  if (shape === 'grip') {
    const left = way > 0 ? x : x - 9;
    ctx.beginPath(); ctx.roundRect(left, top, 9, foot - top, way > 0 ? [1, 3, 3, 1] : [3, 1, 1, 3]); ctx.fill();
    ctx.fillStyle = ground;
    for (const line of [3, 5]) ctx.fillRect(left + line, top + 5, 1, foot - top - 10);
  } else if (shape === 'flag') {
    ctx.fillRect(way > 0 ? x : x - 3, top, 3, foot - top + 2);
    ctx.beginPath(); ctx.moveTo(x + way * 2, top); ctx.lineTo(x + way * 12, top + 5.5); ctx.lineTo(x + way * 2, top + 11); ctx.fill();
  } else {
    ctx.fillRect(way > 0 ? x : x - 4, top, 4, foot - top);
    for (const y of [top, foot - 3]) ctx.fillRect(way > 0 ? x : x - 9, y, 9, 3);
  }
  if (!away) return;
  const y = shape === 'flag' ? foot - 5 : (top + foot) / 2, tip = x + way * ({grip: 11, flag: 5.5}[shape] ?? 6.5);
  ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(tip + way * 3.5, y - 3.5); ctx.lineTo(tip, y); ctx.lineTo(tip + way * 3.5, y + 3.5); ctx.stroke();
}

/** The strips of the onion skins, then the range's brackets. `first` and `last`: the frames in view. */
export function paintRulerMarks(ctx, timeline, {sx, w, ruler, first, last}) {
  const {colors: c, onionController: onion, pxPerTick: step, editor} = timeline, zone = timeline.gesture?.zone ?? timeline.zone, total = editor.totalTicks;
  const shown = onion?.getEnabled() && !timeline.header?.playing?.(), width = Math.max(3, step - 1), lanes = rulerLanes(timeline);
  ctx.save();
  lanes.forEach((lane, index) => {
    const y = index * LANE, x = tick => tick * step - sx;
    ctx.fillStyle = c.lane; ctx.fillRect(0, y + LANE - 1, w, 1);
    if (!shown) return;
    const {onionBeforeColor, onionAfterColor, onionFixedColor} = onion.settings;
    if (lane === 'relative') {
      for (const mark of onion.marks()) {
        const left = x(mark.tick);
        if (left > w || left + width < 0) continue;
        if (mark.opacity) {
          ctx.globalAlpha = 0.35 + mark.opacity * 0.65; ctx.fillStyle = mark.side < 0 ? onionBeforeColor : onionAfterColor;
          ctx.fillRect(left + 0.5, y + 2, Math.max(2, step - 1), LANE - 5);
        } else if (step >= 5) { ctx.globalAlpha = 0.6; ctx.fillStyle = c.muted; ctx.fillRect(left + step / 2 - 1, y + 4, 2, 2); }
        ctx.globalAlpha = 1;
        if (zone?.kind === 'relative' && zone.mark.side === mark.side && zone.mark.distance === mark.distance) { ctx.strokeStyle = c.ink; ctx.lineWidth = 1; ctx.strokeRect(Math.round(left) + 0.5, y + 1.5, width, LANE - 4); }
      }
      return;
    }
    if (step >= 7) {
      ctx.globalAlpha = 0.4; ctx.fillStyle = c.muted;
      for (let tick = Math.max(0, first); tick <= Math.min(last, total - 1); tick++) if (!onion.isFixed(tick)) ctx.fillRect(x(tick) + step / 2 - 1, y + 4, 2, 2);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = onionFixedColor;
    for (const tick of onion.fixed) ctx.fillRect(x(tick) + 0.5, y + 1, width, LANE - 3);
    if (zone?.kind === 'fixed' && !onion.isFixed(zone.tick)) { ctx.strokeStyle = onionFixedColor; ctx.lineWidth = 1.5; ctx.strokeRect(x(zone.tick) + 1, y + 1.5, Math.max(3, step - 2), LANE - 4); }
  });
  const at = rangeBrackets(timeline);
  if (at) {
    const shape = timeline.getSettings?.().timelineBracket ?? 'bracket', top = lanes.length ? under(timeline) + 1 : 3, foot = ruler - 3;
    for (const [kind, x, way, away] of [['range-start', at.start, 1, at.startAway], ['range-end', at.end, -1, at.endAway]])
      paintBracket(ctx, {x, way, away, top, foot, shape, ground: c.head, color: zone?.kind === kind ? c.accent : c.range});
  }
  ctx.restore();
}

/** Starts a press on the ruler's marks: the gesture the component keeps while the pointer is down. */
export function beginRulerMark(timeline, zone, event) {
  if (zone.kind === 'relative') timeline.onionController.begin(OWNER);
  return {kind: 'ruler-mark', zone, x: event.clientX, pointer: event.pointerId, moved: false, range: zone.kind.startsWith('range') ? shownRange(timeline) : null};
}

/** A move of the pointer; returns what to say beside it ([key, params]), or null before the press becomes a drag. */
export function moveRulerMark(timeline, gesture, hit, event) {
  if (!gesture.moved && Math.abs(event.clientX - gesture.x) < 4) return null;
  gesture.moved = true;
  const {zone, range} = gesture, total = timeline.editor.totalTicks, edge = Math.round((hit.x + timeline._offsetX()) / timeline.pxPerTick);
  let said;
  if (zone.kind === 'relative') {
    const {side} = zone.mark, onion = timeline.onionController, count = onion.marks().filter(mark => mark.side === side && (hit.tick - mark.tick) * side >= 0).length;
    onion.preview(OWNER, onion.countPatch(side, count));
    said = [side < 0 ? 'layerTimeline.hint.before' : 'layerTimeline.hint.after', {count}];
  } else if (zone.kind === 'range-start') {
    gesture.range = {...range, startTick: clamp(edge, 0, range.endTick - 1)};
    said = ['layerTimeline.hint.startsAt', {frame: gesture.range.startTick + 1}];
  } else {
    const endTick = clamp(edge, range.startTick + 1, total);
    gesture.range = {...range, endTick, tail: endTick === total};
    said = [endTick === total ? 'layerTimeline.hint.endsAtLast' : 'layerTimeline.hint.endsAt', {frame: endTick}];
  }
  timeline.update();
  return said;
}

export function endRulerMark(timeline, gesture) {
  if (gesture.range) { if (gesture.moved) timeline.header?.setPlaybackRange?.(gesture.range); return; }
  const {side, distance} = gesture.zone.mark;
  if (gesture.moved) timeline.onionController.commit(OWNER);
  else { timeline.onionController.cancel(OWNER); timeline.onionController.toggleLevel(side, distance); }
}
export function cancelRulerMark(timeline) { timeline.onionController?.cancel(OWNER); }

/** A double click on a bracket takes it to the first or the last frame. */
export function resetRulerMark(timeline, zone) {
  const range = shownRange(timeline), total = timeline.editor.totalTicks;
  if (!range || !zone?.kind.startsWith('range')) return false;
  timeline.header.setPlaybackRange(zone.kind === 'range-start' ? {...range, startTick: 0} : {...range, endTick: total, tail: true});
  return true;
}
