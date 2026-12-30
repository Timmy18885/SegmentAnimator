/**
 * The motion-path trails on the overlay, drawn once and kept (docs/MOTION-PATHS.md, "Drawing").
 *
 * The overlay is cleared and painted again for every pointer move, frame step and view change, and dozens of trails of hundreds of
 * points were stroked again each time. Here the trails nobody is touching are painted into a picture of their own, and that picture is
 * what the overlay gets while nothing about them changes: a hover, a drag of something else or a tool's feedback costs one copy. What
 * the hand is on (the hovered or dragged trail, the trails an open edit moves) and the ring at the playhead are drawn over it each time.
 *
 * While the playhead or the view moves on and on, a heavy picture follows as it is (moved and scaled with the view) and is painted
 * again a few times a second and once the movement stops, so at rest it is always exactly what the trails are.
 */
import {drawMotionPath, drawMotionPathMark, motionPathPoint} from './motion-path.mjs';

/** Points of all the trails together up to which the picture is painted again for every change: it costs less than a frame's notice. */
const LIGHT_POINTS = 400;
/** Changes closer together than this are one movement; the picture is painted again this long after the last of them. */
const SETTLE_MS = 90;
/** During a movement the picture is painted again after this long. */
const REFRESH_MS = 240;
/** Strength of the trails beside the one in hand. */
const FAINT = 0.25;

const same = (a, b) => a.length === b.length && a.every((value, at) => value === b[at]);
/** `next ∘ previous⁻¹`, for affine `[a, b, c, d, e, f]`; null when `previous` has no inverse. */
function moved(next, previous) {
  const [a, b, c, d, e, f] = previous, det = a * d - b * c;
  if (!det) return null;
  const inverse = [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
  const [p, q, r, s, t, u] = next, [i, j, k, l, m, n] = inverse;
  return [p * i + r * j, q * i + s * j, p * k + r * l, q * k + s * l, p * m + r * n + t, q * m + s * n + u];
}

export class MotionPathLayer {
  /**
   * @param {{invalidate(): void, createCanvas?(width: number, height: number): object, now?(): number, later?(work: () => void, ms: number): any, cancel?(timer: any): void}} options
   *   `invalidate` asks for another paint of the overlay
   */
  constructor({invalidate, createCanvas = (width, height) => new OffscreenCanvas(width, height), now = () => performance.now(), later = setTimeout, cancel = clearTimeout}) {
    Object.assign(this, {invalidate, createCanvas, now, later, cancel});
    this.canvas = this.context = this.held = null;
    this.changedAt = this.paintedAt = -Infinity;
    this.timer = 0;
    /** Pictures painted so far (tests and the performance runs read it). */
    this.paints = 0;
  }
  /** Lets go of the picture: the trails are off. */
  clear() {
    if (this.timer) this.cancel(this.timer);
    this.timer = 0;
    if (this.canvas) this.canvas.width = this.canvas.height = 0;
    this.canvas = this.context = this.held = null;
  }
  /**
   * Draws `paths` onto `context` (whose transform is CSS pixels at `dpr`): `{key, entry, color, strong, lead, hover, dragging, influence}` each,
   * with the display options they share. `editing`: a gesture may be moving some of them.
   */
  draw(context, paths, {matrix, bounds, dpr, tick, relative, dots, speed, labels, editing = false}) {
    if (!paths.length) { this.clear(); return; }
    const shared = {tick, relative, bounds, dots, speed};
    const inHand = path => Boolean(path.hover || path.dragging || path.influence);
    const focused = paths.some(inHand), versions = this.held?.versions;
    const moving = path => Boolean(path.dragging) || editing && Boolean(versions) && versions.get(path.key) !== path.entry.version;
    const hot = new Set(paths.filter(path => inHand(path) || moving(path)));
    // A trail pointed at stays in the picture, faint under itself, so that pointing from one to the next paints nothing again.
    const cold = paths.filter(path => !moving(path));
    if (!cold.every(inHand)) this._picture(context, cold, {matrix, bounds, dpr, labels, shared, alpha: focused ? FAINT : 1});
    for (const path of paths) {
      if (hot.has(path)) {
        drawMotionPath(context, path.entry, matrix, {...shared, color: path.color, strong: path.strong, currentBadge: path.lead, labels: labels && path.lead,
          hover: path.hover, dragging: path.dragging, influence: path.influence, badgeSuffix: path.influence ? `· ±${path.influence.radius}` : '',
          faint: paths.length > 1 && focused && !inHand(path)});
        continue;
      }
      const point = motionPathPoint(path.entry, tick);
      if (point && !point.missing) drawMotionPathMark(context, matrix, point, {color: path.color, bounds, badge: labels && path.lead ? String(tick + 1) : '', faint: focused});
    }
  }
  /** The picture of `cold`, painted again when it is not what they are now, unless it follows a movement. */
  _picture(context, cold, {matrix, bounds, dpr, labels, shared, alpha}) {
    if (!cold.length) return;
    const look = [bounds.width, bounds.height, dpr, shared.relative, shared.dots, shared.speed, labels, ...cold.flatMap(path => [path.key, path.color, path.strong, path.lead])];
    const place = [shared.tick, ...matrix, ...cold.map(path => path.entry.version)];
    const now = this.now(), {held} = this;
    let current = held && same(held.look, look) && same(held.place, place), follow = null;
    if (!current) {
      const points = cold.reduce((total, path) => total + path.entry.ticks.length, 0), moving = now - this.changedAt < SETTLE_MS;
      // The same trails, seen from elsewhere or at another tick, in a movement that goes on: the picture follows.
      if (held && same(held.look, look) && points > LIGHT_POINTS && moving && now - this.paintedAt < REFRESH_MS) follow = moved(matrix, held.matrix);
      if (!this.wanted || !same(this.wanted, place)) { this.wanted = place; this.changedAt = now; }
      if (!follow) { this._paint(cold, {look, place, matrix, bounds, dpr, labels, shared}); current = true; this.paintedAt = this.now(); }
      else if (!this.timer) this._later(SETTLE_MS);
    }
    context.save();
    context.globalAlpha = alpha;
    if (follow) context.transform(...follow);
    context.drawImage(this.canvas, 0, 0, this.canvas.width / dpr, this.canvas.height / dpr);
    context.restore();
  }
  /** Asks for a paint once nothing has changed for a while: at rest the picture is painted for where the trails are. */
  _later(ms) {
    this.timer = this.later(() => {
      this.timer = 0;
      const rest = this.changedAt + SETTLE_MS - this.now();
      if (rest > 1) this._later(rest); else this.invalidate();
    }, ms);
  }
  _paint(cold, {look, place, matrix, bounds, dpr, labels, shared}) {
    const width = Math.max(1, Math.round(bounds.width * dpr)), height = Math.max(1, Math.round(bounds.height * dpr));
    if (!this.canvas) { this.canvas = this.createCanvas(width, height); this.context = this.canvas.getContext('2d'); }
    if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height; }
    const {context} = this;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const path of cold) {
      drawMotionPath(context, path.entry, matrix, {...shared, color: path.color, strong: path.strong, currentBadge: path.lead, labels: labels && path.lead, current: false});
    }
    this.held = {look, place, matrix, versions: new Map(cold.map(path => [path.key, path.entry.version]))};
    this.paints++;
  }
}
