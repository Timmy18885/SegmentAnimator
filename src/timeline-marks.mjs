/**
 * Marks the Advanced sheet draws over its cells and its ruler (layer-timeline.mjs): the easing curve between two keys,
 * which a click opens, and the frames fixed as onion skins along the ruler's top edge (onion-controller.mjs).
 * Painting only: the component owns the gestures and asks easeBadgeAt() what is under the pointer.
 */
import {easedProgress, easingMode} from './keyframe-easing.mjs';

/** The curve's square, and the exposure width it needs to leave its keys and its end easy to reach. */
export const EASE_BADGE = 16;
const EASE_ROOM = 46;
/** The ruler's top edge that fixes frames, in px. */
export const FIXED_STRIP = 9;

const blank = key => key?.empty ?? key?.value?.frameId === null;

/** The badge of the exposure between keys `index` and `index + 1`: {x, key} in the sheet's scrolled space, or null. */
export function easeBadgeAt(keys, index, step) {
  const key = keys[index], next = keys[index + 1];
  if (!key || !next || blank(key) || blank(next)) return null;
  const from = (key.tick + 1) * step, to = next.tick * step;
  return to - from < EASE_ROOM - step ? null : {x: (from + to) / 2, key};
}

/** The easing of every exposure in view as a small curve at its middle: the shape says which easing it is. */
export function paintEaseBadges(ctx, keys, {from, first, last, step, sx, cy, size, colors, hover = null}) {
  if (size < 22) return;
  const half = EASE_BADGE / 2, reach = half - 3.5;
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  for (let index = from; index < keys.length && keys[index].tick <= last; index++) {
    const badge = easeBadgeAt(keys, index, step);
    if (!badge || keys[index + 1].tick < first) continue;
    const x = Math.round(badge.x - sx), on = hover === badge.key.tick;
    ctx.beginPath();
    ctx.roundRect(x - half, cy - half, EASE_BADGE, EASE_BADGE, 2);
    ctx.fillStyle = on ? colors['accent-soft'] : colors.surface;
    ctx.fill();
    if (on) { ctx.strokeStyle = colors['accent-line']; ctx.stroke(); }
    ctx.beginPath();
    if (easingMode(badge.key) === 'constant') { ctx.moveTo(x - reach, cy + reach); ctx.lineTo(x + reach, cy + reach); ctx.lineTo(x + reach, cy - reach); }
    else for (let at = 0; at <= 8; at++) ctx[at ? 'lineTo' : 'moveTo'](x - reach + at / 8 * reach * 2, cy + reach - easedProgress(badge.key, at / 8) * reach * 2);
    ctx.strokeStyle = on ? colors['accent-text'] : colors.muted;
    ctx.stroke();
  }
  ctx.restore();
}

/** The ruler's top edge: the frames fixed as onion skins in their side's colour, and the one a click would fix. */
export function paintFixedStrip(ctx, controller, {step, sx, w, endX, colors, hover = null}) {
  const {onionBeforeColor, onionAfterColor} = controller.settings, now = Math.floor(controller.editor.tick), width = Math.max(3, step - 2);
  ctx.save();
  ctx.fillStyle = colors.lane;
  ctx.fillRect(0, FIXED_STRIP - 1, Math.min(w, Math.max(0, endX)), 1);
  const mark = tick => { const x = tick * step - sx + 1; if (x < w && x + width > 0) ctx.fillRect(x, 1, width, FIXED_STRIP - 3); };
  for (const tick of controller.fixed) { ctx.fillStyle = tick < now ? onionBeforeColor : onionAfterColor; mark(tick); }
  if (hover !== null && !controller.isFixed(hover)) { ctx.fillStyle = colors.muted; ctx.globalAlpha = 0.55; mark(hover); }
  ctx.restore();
}
