/**
 * Which frames are onion skins around the playhead (docs/onion-skin.md). Two parts, each on by itself:
 *
 *   fixed      frames the person pinned; they stay whatever the playhead does
 *   relative   up to ONION_REACH frames before and after it, each with an opacity of its own: `frames` takes them one
 *              by one, `changes` skips the frames a layer looks the same on. One or the other, never both
 *
 * The answer is a list the engine draws as it is (onion_skins.rs `onionPlan`) and the timeline's ruler shows. No DOM.
 */
import {sheetKeyAt} from './layer-sheet.mjs';
import {poseSourceFrame} from './pivot/read-view.mjs';
import {layerIdForUid} from './layers.mjs';

/** How many frames each side can show. */
export const ONION_REACH = 8;
/** The opacity a frame starts with, `n` samples away from the playhead. */
export const usualOnionLevel = n => Math.round(Math.max(0.06, 0.55 * 0.66 ** (n - 1)) * 100) / 100;
export const onionLevels = shown => Array.from({length: ONION_REACH}, (_, index) => (index < shown ? usualOnionLevel(index + 1) : 0));
/** A stored list of opacities as eight numbers from 0 to 1, or null when it is not one. */
export function normalizeOnionLevels(value) {
  if (!Array.isArray(value) || !value.every(level => Number.isFinite(level))) return null;
  return Array.from({length: ONION_REACH}, (_, index) => Math.max(0, Math.min(1, value[index] ?? 0)));
}

const blank = key => Boolean(key?.empty || key?.value?.frameId === null);
/** Whether a pose moves on to the next one, so every frame between them looks different. */
export const isTweened = (key, next) => Boolean(key && next) && !blank(key) && !blank(next) && !['hold', 'constant'].includes(key.interpolation);

/** The frames around `tick` that look the same on `track`, half-open: a whole held pose, or one frame of a movement. */
function still(track, tick, drawing) {
  const {key, next} = sheetKeyAt(track, tick);
  if (!key || tick >= track.end) return null;
  return !drawing && isTweened(key, next) ? {start: tick, end: tick + 1, key: null} : {start: key.tick, end: next?.tick ?? track.end, key};
}

const looks = new WeakMap();
/** What a held pose looks like, as text: two keys with the same one are not a change. */
function lookOf(report, layerId, key) {
  if (!key) return null;
  let text = looks.get(key);
  if (text !== undefined) return text;
  const frame = key.value?.frameId ? poseSourceFrame(report, key.value.frameId) : null;
  text = frame ? JSON.stringify(frame.objects.filter(object => layerIdForUid(report, object.unique_id) === layerId)) : key.id ?? '';
  looks.set(key, text);
  return text;
}

/** `wrap` {start, end}: before its first frame come its last ones, and the other way round. */
const folder = (tick, end, wrap) => {
  const loops = wrap && tick >= wrap.start && tick < wrap.end && wrap.end - wrap.start > 1, span = loops ? wrap.end - wrap.start : 0;
  return at => (loops ? at < wrap.start ? at + span : at >= wrap.end ? at - span : at : at >= 0 && at < end ? at : null);
};

/** The frames on one side (`way` -1 or 1) taken one by one, nearest first. */
export function nextFrames(tick, way, total, {wrap = null, reach = ONION_REACH} = {}) {
  const fold = folder(tick, total, wrap), out = [];
  for (let at = tick; out.length < reach;) {
    at = fold(at + way);
    if (at === null || at === tick) break;
    out.push(at);
  }
  return out;
}

/** The frames on one side where layer `layerId` changes, nearest first: held poses count once, blank ones not at all. */
export function nextChanges(report, layerId, tick, way, {wrap = null, reach = ONION_REACH} = {}) {
  const track = report._styk?.layerSheet?.tracks?.[layerId];
  if (!track?.keys.length) return [];
  const drawing = Boolean(report._styk.layers?.byId?.[layerId]?.drawing), fold = folder(tick, track.end, wrap), out = [];
  let span = still(track, tick, drawing) ?? {start: Math.min(tick, track.end), end: tick + 1, key: null};
  const first = span.start;
  let seen = span.key && !blank(span.key) ? lookOf(report, layerId, span.key) : null;
  for (let steps = 0; out.length < reach && steps < 400; steps++) {
    const at = fold(way < 0 ? span.start - 1 : span.end);
    if (at === null) break;
    span = still(track, at, drawing);
    if (!span || span.start === first) break;
    if (blank(span.key)) { seen = null; continue; }
    const look = span.key ? lookOf(report, layerId, span.key) : null;
    // Going back, a pose repeated over several keys is shown where it starts.
    if (look !== null && look === seen) { if (out.length && way < 0) out[out.length - 1] = span.start; continue; }
    seen = look;
    out.push(span.start);
  }
  return out;
}

const SIDES = [[-1, 'onionBeforeLevels'], [1, 'onionAfterLevels']];
/** The frames before and after the playhead on `layerId` (null: whole frames), with the ones that are off (opacity 0). */
export function relativeFrames(editor, settings, layerId, wrap = null) {
  const tick = Math.floor(editor.tick), {report} = editor, options = {wrap: settings.onionWrap ? wrap : null};
  return SIDES.flatMap(([side, key]) =>
    (settings.onionRelative === 'changes' && layerId ? nextChanges(report, layerId, tick, side, options) : nextFrames(tick, side, editor.totalTicks, options))
      .map((at, index) => ({tick: at, side, distance: index + 1, opacity: settings[key][index]})));
}

/**
 * Every onion skin on show: [{tick, side, distance, opacity, layer}]. `parts` {fixed, relative}: what is on; `fixed`: the
 * pinned frames; `wrap`: the frames that play, for Go around.
 */
export function onionPlan(editor, settings, {parts, fixed = [], wrap = null}) {
  const now = Math.floor(editor.tick), pinned = parts.fixed ? fixed.filter(tick => tick !== now) : [], out = [];
  if (parts.relative) {
    const {layers} = editor.report._styk ?? {};
    const lanes = parts.relative === 'changes' && editor.report._styk?.layerSheet ? (layers?.order ?? []).filter(id => layers.byId?.[id]?.visible !== false) : [null];
    for (const layer of lanes) for (const skin of relativeFrames(editor, settings, layer, wrap))
      if (skin.opacity > 0 && skin.tick !== now && !pinned.includes(skin.tick)) out.push({...skin, layer});
  }
  for (const tick of pinned) out.push({tick, side: 0, distance: 0, opacity: settings.onionFixedOpacity, layer: null});
  return out;
}
