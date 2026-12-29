/**
 * The small picture beside each layer's name in the Advanced sheet: the layer's front figure on the frame being
 * edited, or its drawing. One picture is drawn at a time, a moment after an edit, and kept until its figure changes;
 * scrubbing and playback draw none.
 */
import {figurePicture} from './asset-library.mjs';
import {drawingMetadata} from './drawing-model.mjs';
import {findFigureType} from './figure-types.mjs';

const SIZE = 64, KEPT = 128, DELAY = 250;

export class LayerThumbnails {
  constructor(editor, onChange, {draw = figurePicture, later = (run, delay) => setTimeout(run, delay)} = {}) {
    Object.assign(this, {editor, onChange, draw, later, figures: new Map(), pictures: new Map(), version: 0, busy: null, timer: null, disposed: false});
  }

  /** The document or its layers changed: look again shortly. */
  invalidate() {
    if (this.timer !== null || this.disposed) return;
    this.timer = this.later(() => { this.timer = null; if (!this.disposed) this.refresh(); }, DELAY);
  }

  /** Which figure stands for each layer now. A layer with nothing on this frame keeps the one it had. */
  refresh() {
    const {editor} = this, next = new Map();
    for (const object of editor.selectionFrame?.objects ?? []) {
      const id = editor.layerForUid(object.unique_id), figure = findFigureType(editor.report.figure_types, object.figure_type_id);
      if (id && figure) next.set(id, figure);
    }
    for (const [id, figure] of this.figures)
      if (!next.has(id) && editor.getLayer(id) && findFigureType(editor.report.figure_types, figure.figure_type_id)) next.set(id, figure);
    const same = next.size === this.figures.size && [...next].every(([id, figure]) => this.figures.get(id) === figure);
    this.figures = next;
    if (!same) this.changed();
  }

  changed() { this.version++; this.onChange(); }

  /** The layer's picture, or null while there is none; asking for one that is missing has it drawn. */
  picture(id) {
    const figure = this.figures.get(id);
    if (!figure || this.disposed) return null;
    if (drawingMetadata(figure)) return this.editor.drawingResources?.thumbnail(figure, () => { if (!this.disposed) this.changed(); }) ?? null;
    const kept = this.pictures.get(figure.figure_type_id);
    if (kept?.figure !== figure) this.render(figure);
    return kept?.canvas ?? null;
  }

  async render(figure) {
    if (this.busy) return;
    this.busy = new AbortController();
    let canvas = null;
    try { ({canvas = null} = await this.draw(figure, {size: SIZE, margin: 3, signal: this.busy.signal})); }
    catch { /* A figure that cannot be drawn keeps an empty picture. */ }
    this.busy = null;
    if (this.disposed) return;
    this.pictures.delete(figure.figure_type_id);
    this.pictures.set(figure.figure_type_id, {figure, canvas});
    while (this.pictures.size > KEPT) this.pictures.delete(this.pictures.keys().next().value);
    // The next paint shows it and asks for the next one missing.
    this.changed();
  }

  /** Paints the layer's picture into its row's canvas, fitted and centred. */
  paint(canvas, id) {
    const picture = this.picture(id), context = canvas.getContext('2d'), {width, height} = canvas;
    context.clearRect(0, 0, width, height);
    if (!picture?.width || !picture.height) return;
    const scale = Math.min(width / picture.width, height / picture.height), w = picture.width * scale, h = picture.height * scale;
    context.drawImage(picture, (width - w) / 2, (height - h) / 2, w, h);
  }

  destroy() { this.disposed = true; this.busy?.abort(); this.figures.clear(); this.pictures.clear(); }
}
