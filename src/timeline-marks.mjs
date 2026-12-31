/**
 * The poses of a layer on the Advanced sheet (layer-timeline.mjs), pointer interface. A held pose is a plain grey bar. One
 * that moves on to the next takes a tone of its own, an arrow and, in the middle, the curve of its easing, which a click
 * opens. The layer's colour stays in its mark beside the name, unless Settings has it over the whole row.
 * Painting only: timeline-cell-gestures.mjs says what is under the pointer.
 */
import {easedProgress} from './keyframe-easing.mjs';
import {isTweened} from './onion-plan.mjs';

/** The curve's square, and the length a movement needs to show it and leave its keys easy to reach. */
export const EASE_BADGE = 16;
const EASE_ROOM = 46;
const blank = key => key?.empty ?? key?.value?.frameId === null;

/** The curve of the movement between keys `index` and `index + 1`: {x, key} in the sheet's scrolled space, or null (a held pose has none). */
export function easeBadgeAt(keys, index, step) {
  const key = keys[index], next = keys[index + 1];
  if (!isTweened(key, next) || (next.tick - key.tick) * step < EASE_ROOM) return null;
  return {x: (key.tick + next.tick + 1) / 2 * step, key};
}

function paintCurve(ctx, x, y, key, {hot, ground, colors}) {
  ctx.fillStyle = hot ? colors.accent : ground;
  ctx.fillRect(x - EASE_BADGE / 2, y - 6.5, EASE_BADGE, 13);
  ctx.strokeStyle = hot ? colors.surface : colors['tween-ink'];
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (let at = 0; at <= 8; at++) ctx[at ? 'lineTo' : 'moveTo'](x - 5 + at / 8 * 10, y + 4 - easedProgress(key, at / 8) * 8);
  ctx.stroke();
}

const diamond = (ctx, x, y, size) => { ctx.beginPath(); ctx.moveTo(x, y - size); ctx.lineTo(x + size, y); ctx.lineTo(x, y + size); ctx.lineTo(x - size, y); ctx.fill(); };

/**
 * The bars, arrows and keys of `track` between the frames in view. `tone`: the layer's colour when the whole row takes it,
 * else null. `look`: how much movements stand out ('soft', 'medium', 'strong'). `hot` {ease, grip}: the key under the
 * pointer, by its curve or by its top strip.
 */
export function paintPoses(ctx, track, {from, last, step, sx, w, top, height, colors: c, tone = null, look = 'medium', hot = {}}) {
  const {keys} = track, cy = Math.round(top + height / 2) + 0.5, big = Math.max(3, Math.min(6, height * 0.14)), lo = -8, hi = w + 8;
  ctx.save();
  for (let index = Math.max(0, from); index < keys.length; index++) {
    const key = keys[index], next = keys[index + 1], end = next?.tick ?? track.end;
    if (key.tick > last) break;
    const x = Math.round(key.tick * step - sx), right = Math.round(end * step - sx), cx = x + step / 2, size = Math.min(big, step * 0.3);
    const a = Math.max(lo, x), wide = Math.max(0, Math.min(hi, right) - a);
    if (blank(key)) {
      if (step >= 7) { ctx.strokeStyle = c.muted; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, Math.min(big * 0.8, step * 0.22), 0, 7); ctx.stroke(); }
      ctx.fillStyle = c.lane; ctx.fillRect(x, top, 1, height);
      continue;
    }
    const moves = isTweened(key, next), ground = moves ? c.tweened : c.held;
    if (tone) { ctx.globalAlpha = moves ? 0.5 : 0.28; ctx.fillStyle = tone; } else ctx.fillStyle = ground;
    ctx.fillRect(a, top, wide, height);
    ctx.globalAlpha = 1;
    ctx.fillStyle = c.lane; ctx.fillRect(x, top, 1, height);
    if (hot.grip === key.tick) { ctx.fillStyle = c.accent; ctx.fillRect(Math.max(lo, x + 1), top, wide - 1, 3); }
    if (step < 5) {
      ctx.fillStyle = c.ink; ctx.fillRect(x, top + 2, 1, height - 4);
      if (moves) { ctx.fillStyle = c['tween-ink']; ctx.fillRect(a, cy - 1, wide, 2); }
      continue;
    }
    if (moves) {
      const tip = right - 2, line = Math.max(lo, cx + size + 2);
      ctx.strokeStyle = ctx.fillStyle = c['tween-ink'];
      if (look === 'strong') { ctx.fillRect(a, top + height - 3, wide, 3); ctx.fillRect(a, top, wide, 1); }
      if (tip - line > 3) {
        ctx.lineWidth = look === 'soft' ? 1.2 : 2;
        ctx.beginPath(); ctx.moveTo(line, cy); ctx.lineTo(Math.min(hi, tip - 3), cy); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(tip - 5, cy - 3.5); ctx.lineTo(tip, cy); ctx.lineTo(tip - 5, cy + 3.5); ctx.fill();
      }
      const badge = height >= 13 && easeBadgeAt(keys, index, step);
      if (badge) paintCurve(ctx, Math.round(badge.x - sx), cy, key, {hot: hot.ease === key.tick, ground: tone ? c.surface : ground, colors: c});
      ctx.fillStyle = c.ink; diamond(ctx, cx, cy, size + 0.5);
      continue;
    }
    ctx.fillStyle = c.ink;
    // The pose a movement arrives at is a diamond too.
    if (isTweened(keys[index - 1], key)) diamond(ctx, cx, cy, size + 0.5);
    else { ctx.beginPath(); ctx.arc(cx, cy, Math.min(big * 0.85, step * 0.24), 0, 7); ctx.fill(); }
    if (end - key.tick > 2 && step >= 9) { ctx.strokeStyle = c.muted; ctx.lineWidth = 1; ctx.strokeRect(Math.round(right - step / 2 - 2) + 0.5, cy - 3, 3, 6); }
  }
  if (track.end) { ctx.fillStyle = c.lane; ctx.fillRect(Math.round(track.end * step - sx), top, 1, height); }
  ctx.restore();
}
