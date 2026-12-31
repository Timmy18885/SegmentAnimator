// Paints test artwork: a stroke of samples rasterized into a tile store by the drawing raster engine
// (the module the app uses), the way the brush does. Importing this module loads the engine, in Node
// and in the page alike.
//
//   const stroke = new DrawingStroke(store, {size: 8, color: [20, 30, 40], seed: 1});
//   stroke.sample({x: 10, y: 10, pressure: 1, time: 0}); ... stroke.finish();
import {loadDrawingEngine, paintStroke} from '../../src/engine/engine-drawing.mjs';

await loadDrawingEngine();

/** A plain round tip of one size: hard, opaque and the same at any pressure. `brush` in the settings adds to it. */
export const PLAIN_BRUSH = Object.freeze({hardness: .97, opaque: 1, opaque_multiply: {base_value: 1, inputs: {}}, opaque_linearize: 0, dabs_per_actual_radius: 6});

export class DrawingStroke {
  constructor(store, settings = {}) {
    this.store = store;
    this.settings = {...settings, brush: {...PLAIN_BRUSH, ...settings.brush}};
    this.samples = [];
  }

  sample(input) {
    this.samples.push({pressure: 1, time: this.samples.length, ...input});
  }

  /** Paints every sample given so far, with the whole stroke's settings, into the store; returns its undo records. */
  finish() {
    const changes = paintStroke(this.store, this.settings, this.samples);
    this.samples = [];
    return changes;
  }
}
