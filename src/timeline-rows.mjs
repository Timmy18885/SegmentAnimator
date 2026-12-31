/**
 * The Advanced sheet's row geometry (experience.md §1.9 and §5.7, revision
 * 4.3), shared by the painters and hit tests of layer-timeline.mjs,
 * vfx-clip-timeline.mjs, camera-motion-timeline.mjs, timeline-organization.mjs
 * and the integrated audio lanes (audio-timeline.mjs). The shell sizes the
 * default timeline from the same numbers (shell/layout-solver.mjs
 * SHELL_METRICS). The height of the content rows is the user's (the
 * `timelineRowHeight` setting, ROW_RANGE), 26px at first.
 *
 * The ruler is 32px, taller by a strip while it shows both the pinned and the
 * relative onion skins (timeline-ruler-marks.mjs). Under it come the system
 * rows, the rows before the first content layer: Camera and Scene at four
 * fifths of a row (systemRowHeight), the Camera's Motion row (a row height, or
 * a 14px sub-lane per overlapping motion) and the Scene's effect lanes at the
 * row height. The content rows below them share
 * one height, so a content row's top is arithmetic. The system rows are
 * pinned under the ruler (the content rows scroll beneath them) while they
 * take at most half of the grid's height or leave room for three content
 * rows; a taller block (many camera motions playing at once in a short
 * timeline) scrolls with the content, so every row stays reachable.
 */
export const ROW = 26, HEADER = 32, SHORT_HEADER = 26, RULER_STRIP = 11;
/** The width of a frame, in px: at first, and how far the zoom takes it. */
export const FRAME_WIDTH = 13, FRAME_RANGE = Object.freeze({min: 1, max: 44});
/** The heights a layer can take (the timeline header's Layer height, the `timelineRowHeight` setting). */
export const ROW_RANGE = Object.freeze({min: 18, max: 84, step: 2});
/** A content row's height for the chosen one. */
export const contentRowHeight = chosen => (Number.isFinite(chosen) ? Math.max(ROW_RANGE.min, Math.min(ROW_RANGE.max, Math.round(chosen))) : ROW);
/** Camera and Scene are a little lower than the layers, and never as tall as a tall layer. */
export const systemRowHeight = row => Math.max(18, Math.min(32, Math.round(row * 0.8)));
/** The touch interface's rows (docs/TOUCH.md): a fingertip's height for every lane, a ruler a thumb can scrub. */
export const TOUCH_ROW = 48, TOUCH_HEADER = 44, TOUCH_SYSTEM_ROW = 44;
/** A sub-lane of the Motion row while motions overlap (camera-motion-timeline.mjs): a pill and its gap. */
export const MOTION_LANE = 14, TOUCH_MOTION_LANE = 26;

/** The Motion row's height for `lanes` overlapping motions: a content row for one lane, then a sub-lane per motion
 * playing at once, between 4px margins. */
export const motionRowSize = (lanes, {row = ROW, touch = false} = {}) => lanes > 1 ? 8 + lanes * (touch ? TOUCH_MOTION_LANE : MOTION_LANE) : row;
/** Where sub-lane `lane` of `lanes` draws its pills in a Motion row at `y`, `size` px tall. */
export function motionLaneBox(y, size, lane, lanes) {
  if (lanes <= 1) { const inset = size >= 40 ? 8 : 5; return {top: y + inset, height: size - inset * 2}; }
  const step = (size - 8) / lanes;
  return {top: y + 4 + lane * step, height: step - 2};
}

/** The short height tier (shell/dock-host.mjs writes data-height on the root). */
export function shortSheet(doc = globalThis.document) {
  const height = doc?.documentElement?.dataset?.height;
  return height === 'short' || height === 'low';
}

/**
 * The layout of `tracks` (the sheet's rows, in order) for a grid `viewport` px tall. Returns
 * {header, row, count, system, systemHeight, pinned, contentTop, height, top(i), size(i), at(y)}:
 * `top(i)` is row i's top below the ruler in the sheet's scrolled space and `size(i)` its height;
 * `contentTop` is where the scrolling rows start on screen (below the pinned block, if any);
 * `at(y)` is the row at y below the ruler in that space (-1 above it, `count` or more below the rows).
 * `rowHeight`: the chosen height of the content rows (ROW without one). `lanes`: the onion skins' strips on the ruler.
 * `touch`: the touch interface's rows (TOUCH_ROW, TOUCH_HEADER, TOUCH_SYSTEM_ROW), whatever the height tier.
 */
export function sheetRowLayout(tracks = [], {short = false, viewport = Infinity, touch = false, rowHeight, lanes = 0} = {}) {
  const header = touch ? TOUCH_HEADER : lanes ? HEADER + (lanes - 1) * RULER_STRIP : short ? SHORT_HEADER : HEADER, row = touch ? TOUCH_ROW : contentRowHeight(rowHeight), tops = [], sizes = [];
  const systemRow = touch ? TOUCH_SYSTEM_ROW : systemRowHeight(row);
  let system = 0, systemHeight = 0;
  while (system < tracks.length && !['layer', 'folder'].includes(tracks[system].kind)) {
    const kind = tracks[system].kind, size = kind === 'camera' || kind === 'scene' ? systemRow : kind === 'motion' ? motionRowSize(tracks[system].laneCount, {row, touch}) : row;
    tops.push(systemHeight); sizes.push(size); systemHeight += size; system++;
  }
  const count = tracks.length, room = Math.max(0, viewport - header), pinned = system > 0 && systemHeight <= Math.max(room / 2, room - 3 * row);
  return {
    header, row, count, system, systemHeight, pinned,
    contentTop: header + (pinned ? systemHeight : 0),
    height: systemHeight + (count - system) * row,
    top: index => (index < system ? tops[index] : systemHeight + (index - system) * row),
    size: index => (index < system ? sizes[index] : row),
    at(y) {
      if (y < 0) return -1;
      if (y >= systemHeight) return system + Math.floor((y - systemHeight) / row);
      let index = system - 1;
      while (index > 0 && tops[index] > y) index--;
      return index;
    },
  };
}
