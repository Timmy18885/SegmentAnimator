/**
 * The drawing raster engine in the app (engine/crates/styk-drawing, docs/engine/drawing.md,
 * docs/engine/decisions/0017-drawing-raster-engine.md): the one module that loads its
 * WebAssembly module (`./pkg/styk_drawing.js`, built by scripts/engine-build.mjs).
 *
 * The module is its own, without threads or shared memory: every drawing worker and the
 * page load their own instance, so a worker can still be terminated to cancel its job.
 * The facades here keep the interfaces the drawing workers and the controller already
 * use: the stroke worker's `StrokeEngine`, the interface's run of a stroke (`BrushPath`), the
 * history codec. `src/engine/engine-drawing-worker.mjs` answers the pixel worker's operations.
 */
import {messageError} from '../localized-error.mjs';
import {StrokePath} from '../drawing-stabilizer.mjs';
import {TILE} from '../drawing-tiles.mjs';

/** The call set this facade was written for (`drawingApiVersion()` in the module). */
const API_VERSION = 2;

let loading = null, glue = null;

async function load() {
  const module = new URL('./pkg/styk_drawing.js', import.meta.url);
  const bindings = await import(module.href);
  if (globalThis.process?.versions?.node && !globalThis.WorkerGlobalScope) {
    // Node (tests, tools): read the module from disk; fetch() has no file URLs there.
    const {readFile} = await import('node:fs/promises');
    await bindings.default({module_or_path: await readFile(new URL('./pkg/styk_drawing_bg.wasm', import.meta.url))});
  } else await bindings.default();
  if (bindings.drawingApiVersion() !== API_VERSION) throw new Error(`The drawing engine module has API ${bindings.drawingApiVersion()}, this page expects ${API_VERSION}. Reload the page.`);
  return bindings;
}

/** Loads the module once per thread. Resolves to its bindings; rejects when it cannot load
 * (an unbuilt checkout: `npm run engine:build`), and every later call with it. */
export function loadDrawingEngine() {
  return loading ??= load().then(bindings => (glue = bindings), error => { loading = null; throw error; });
}

/** Bytes of linear memory the module holds in this thread (it grows, it never shrinks). */
export function drawingEngineMemory() { return glue ? glue.memoryBytes() : 0; }

/** What a drawing worker's instance may keep after a job: its working set (the largest
 * job's) stays allocated until the instance is replaced, and the pixel worker's encoded
 * tile cache (at most 64 MiB) lives in it. */
const DRAWING_ENGINE_RETAINED_BYTES = 256 * 1024 * 1024;
let generation = 0;
/** Replaces this thread's instance with a fresh one when it holds more than `limit`
 * bytes, releasing the memory; objects of the old instance become invalid (callers drop
 * them: `drawingEngineGeneration()` tells). Never call it while a stroke is open. */
export function releaseDrawingEngineMemory(limit = DRAWING_ENGINE_RETAINED_BYTES) {
  if (!glue || glue.memoryBytes() <= limit) return false;
  glue.__wbg_reset_state();
  generation++;
  return true;
}
/** Increases each time the instance is replaced. */
export function drawingEngineGeneration() { return generation; }

/** Runs `call` on the module; a module error becomes the editor's localized error. A trap
 * (a panic aborts) leaves the instance unusable: it is replaced before the error is thrown. */
export function engineCall(call) {
  try { return call(glue); }
  catch (error) {
    const key = typeof error?.message === 'string' && error.message.startsWith('errors.') ? error.message : null;
    if (!key) { try { glue.__wbg_reset_state?.(); generation++; } catch { /* the next call reports its own failure */ } throw error; }
    let localized;
    try { localized = messageError(new Error(''), key, {}); } catch { localized = new Error(key); }
    throw localized;
  }
}

// ---------------------------------------------------------------- conversions

/** Tiles in: `[{tx, ty, pixels}]` (ArrayBuffer or typed array; null for none; png for trusted PNGs). */
export function tilesIn(list, {png = false} = {}) {
  const tiles = new glue.Tiles();
  for (const t of list ?? []) {
    if (png && t.png) tiles.pushPng(t.tx, t.ty, bytesOf(t.png));
    else if (t.pixels == null) tiles.pushEmpty(t.tx, t.ty);
    else tiles.push(t.tx, t.ty, bytesOf(t.pixels));
  }
  return tiles;
}
export function bytesOf(value) {
  if (value instanceof Uint8Array || value instanceof Uint8ClampedArray) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return new Uint8Array(0);
}
/** A selection in: `{x, y, width, height, mask, max?}` or `{…, points: [{x, y}]}`. */
export function maskIn(mask) {
  if (!mask) return undefined;
  if (mask.points) return glue.MaskIn.points(mask.x, mask.y, mask.width, mask.height, Float64Array.from(mask.points.flatMap(p => [p.x, p.y])));
  return glue.MaskIn.dense(mask.x, mask.y, mask.width, mask.height, mask.mask, mask.max ?? 1);
}
const clamped = bytes => bytes == null ? null : new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const rectOf = values => values ? {x: values[0], y: values[1], width: values[2], height: values[3]} : null;
/** Undo records out: `[{tx, ty, before, after}]` with `Uint8ClampedArray` sides. */
export function changesOut(output) {
  const out = [];
  for (let i = 0; i < output.length; i++) out.push({tx: output.tx(i), ty: output.ty(i), before: clamped(output.a(i)), after: clamped(output.b(i))});
  output.free();
  return out;
}
/** Tiles out with their alpha bounds: `[{tx, ty, pixels: Uint8ClampedArray, alphaBounds}]`. */
export function tilesOut(output) {
  const out = [];
  for (let i = 0; i < output.length; i++) out.push({tx: output.tx(i), ty: output.ty(i), pixels: clamped(output.a(i)), alphaBounds: rectOf(output.alpha(i))});
  return out;
}
export {rectOf};
/** A stroke's settings as the module reads them: JSON without the selection. */
const settingsJSON = settings => JSON.stringify(settings ?? {}, (key, value) => key === 'mask' ? undefined : value);

// ---------------------------------------------------------------- the stroke worker

/** Strokes by id, painted by MyPaint's engine on the tiles the interface sends. */
export class StrokeEngine {
  constructor() { this.open = new Set(); this.renew(); }
  renew() { this.engine = engineCall(g => new g.Strokes()); this.generation = generation; }
  /** Between strokes, an instance grown past its allowance is replaced. */
  settle() {
    if (this.open.size) return;
    if (releaseDrawingEngineMemory()) this.renew();
  }
  begin(id, settings) {
    if (this.generation !== generation) this.renew();
    this.open.add(id);
    engineCall(() => this.engine.begin(id, settingsJSON(settings), maskIn(settings?.mask)));
  }
  /** Paints a batch of packed events (`EVENT` numbers each, drawing-stabilizer.mjs). */
  events(id, seq, events, tiles) {
    const seeds = tilesIn(tiles);
    let output;
    try { output = engineCall(() => this.engine.events(id, seq, events, seeds)); }
    finally { seeds.free(); }
    if (!output) return null;
    const changed = [];
    for (let i = 0; i < output.length; i++) changed.push({tx: output.tx(i), ty: output.ty(i), pixels: output.a(i).buffer});
    const dirty = rectOf(output.rect);
    output.free();
    return {tiles: changed, dirty};
  }
  end(id) {
    try {
      const output = engineCall(() => this.engine.end(id));
      return output ? changesOut(output) : null;
    } finally { this.open.delete(id); this.settle(); }
  }
  cancel(id) {
    try { engineCall(() => this.engine.cancel(id)); }
    finally { this.open.delete(id); this.settle(); }
  }
}

// ---------------------------------------------------------------- the interface's run of a stroke

/** The same stroke without its pixels: which tiles it reaches, so that the worker is sent exactly those, where its
 * dabs fall, for the wet ink, and what painting them costs. */
export class BrushPath {
  constructor(settings) { this.path = engineCall(g => new g.BrushPath(settingsJSON(settings))); }
  /** Follows packed events. `dabs`: `x, y, radius` each, without their mirror images; `tiles`: `[tx, ty]` reached for
   * the first time; `cost`: pixels covered. */
  follow(events) {
    const dabs = engineCall(() => this.path.events(events)), keys = this.path.takeTiles(), tiles = [];
    for (let i = 0; i < keys.length; i += 2) tiles.push([keys[i], keys[i + 1]]);
    return {dabs, tiles, cost: this.path.takeCost()};
  }
  dispose() { if (!this.path) return; try { this.path.free(); } catch { /* module reset */ } this.path = null; }
}

/** Whether this thread has the engine, so that strokes can start. */
export function drawingEngineReady() { return Boolean(glue); }

/**
 * Rasterizes one stroke into `store` on this thread: the brush sample, small strokes drawn while the interface is
 * built, so never through a worker. `samples` are `{x, y, pressure, time}` in the store's pixels; the store may hold
 * what the stroke paints over (a smudge's colour bands, an eraser's backdrop). Returns the undo
 * records (`[{tx, ty, before, after}]`), or null while the module is loading.
 */
export function paintStroke(store, settings, samples) {
  if (!glue) return null;
  const raw = {workingBytes: 64 << 20, ...settings}, input = new StrokePath();
  for (const sample of samples) input.sample({tiltX: 0, tiltY: 0, twist: 0, ...sample});
  input.finish();
  const events = input.take(), path = new BrushPath(raw), strokes = new StrokeEngine();
  try {
    const seeds = path.follow(events).tiles.map(([tx, ty]) => ({tx, ty, pixels: store.get(tx, ty)?.pixels.slice().buffer ?? null}));
    strokes.begin(1, raw);
    strokes.events(1, 1, events, seeds);
    const changes = strokes.end(1) ?? [];
    for (const tile of changes) tile.after ? store.set(tile.tx, tile.ty, tile.after) : store.delete(tile.tx, tile.ty);
    return changes;
  } finally { path.dispose(); strokes.engine.free(); }
}

// ---------------------------------------------------------------- undo chunks

/** `encodeHistoryChunk(tiles)` in Rust. */
export function encodeHistoryChunk(tiles) {
  const list = new glue.Tiles();
  try {
    for (const t of tiles) {
      for (const side of [t.before, t.after]) side == null ? list.pushEmpty(t.tx, t.ty) : list.push(t.tx, t.ty, bytesOf(side));
    }
    return engineCall(g => g.encodeHistoryChunk(list));
  } finally { list.free(); }
}
/** `decodeHistoryChunk(bytes)` in Rust. */
export function decodeHistoryChunk(bytes) {
  return changesOut(engineCall(g => g.decodeHistoryChunk(bytesOf(bytes))));
}
/** The history worker's codec: stateless, so its instance is trimmed after every chunk. */
export const historyCodec = {
  encode(tiles) { try { return encodeHistoryChunk(tiles); } finally { releaseDrawingEngineMemory(); } },
  decode(bytes) { try { return decodeHistoryChunk(bytes); } finally { releaseDrawingEngineMemory(); } },
};

// ---------------------------------------------------------------- PNG & zlib codecs

/** Synchronous RGBA PNG encoding in Rust when the drawing engine WASM module is loaded, else `null`. */
export function rustEncodeRgbaPng(pixels, width, height) {
  if (!glue?.encodeRgbaPng) return null;
  return engineCall(g => g.encodeRgbaPng(bytesOf(pixels), width, height));
}
/** Synchronous drawing PNG decoding in Rust when the drawing engine WASM module is loaded, else `null`. */
export function rustDecodeDrawingPng(bytes, {width, height} = {}) {
  if (!glue?.decodeDrawingPng) return null;
  const out = engineCall(g => g.decodeDrawingPng(bytesOf(bytes), width, height));
  try {
    const w = out.number(0), h = out.number(1), raw = out.takeBytes();
    return {width: w, height: h, pixels: new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.byteLength)};
  } finally { out.free(); }
}
/** Synchronous zlib deflate in Rust when the drawing engine WASM module is loaded, else `null`. */
export function rustDeflateZlib(input) {
  if (!glue?.deflateZlib) return null;
  return engineCall(g => g.deflateZlib(bytesOf(input)));
}
/** Synchronous zlib inflate in Rust when the drawing engine WASM module is loaded, else `null`. */
export function rustInflateZlib(data, {expected, limit = 64 * 1024 * 1024} = {}) {
  if (!glue?.inflateZlib) return null;
  return engineCall(g => g.inflateZlib(bytesOf(data), expected, limit));
}
