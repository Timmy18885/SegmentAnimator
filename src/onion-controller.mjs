import {ONION_REACH, onionPlan, relativeFrames, usualOnionLevel} from './onion-plan.mjs';

/** The settings the engine draws the onion skins with, beside the plan of which ones. */
const LOOK = ['onionScope', 'onionJoined', 'onionTint', 'onionBeforeColor', 'onionAfterColor', 'onionFixedColor', 'onionShowOnTop'];
const LEVELS = {[-1]: 'onionBeforeLevels', 1: 'onionAfterLevels'};

/**
 * The onion skins' state: which parts are on (the pinned frames; the ones around the playhead, one by one or only where
 * something changes), the opacity of each frame, and the pinned frames themselves. One owner for what a drag previews:
 * views never save while it lasts. onion-plan.mjs works out the frames; the engine draws them.
 */
export class OnionController {
  constructor({editor, getSettings, getEnabled, getRange, onCommit, onToggle, onRender, onError}) {
    Object.assign(this, {editor, getSettings, getEnabled, getRange, onCommit, onToggle, onRender, onError});
    this.listeners = new Set(); this.session = null;
    /** The pinned frames: they stay in view whatever the playhead does, until this document closes. */
    this.fixed = [];
    /** The opacity a frame had when it was switched off, so switching it on again brings it back. */
    this.memory = {[-1]: [], 1: []};
    this.events = new AbortController();
    editor.addEventListener('change', event => {
      if (event.detail?.kind === 'document') this.fixed = [];
      if (this.session && (['seek', 'document', 'history'].includes(event.detail?.kind) || editor.revision !== this.session.revision)) this.cancel();
      // A pose in progress (a live edit) changes neither the frames nor the settings: the commit that ends it syncs.
      else if (!event.detail?.live) this.sync(false);
    }, {signal: this.events.signal});
  }
  get settings() { return {...this.getSettings(), ...this.session?.patch}; }
  /** What is on: `fixed`, and `relative` 'frames', 'changes' or null. Off altogether, both rest and O brings them back. */
  get parts() {
    const settings = this.settings, on = Boolean(this.getEnabled());
    return {fixed: on && settings.onionFixed, relative: on && settings.onionRelative !== 'off' ? settings.onionRelative : null};
  }
  /** The strips the ruler keeps for them, top to bottom. They keep their place while the onion skins are off, so nothing jumps. */
  get lanes() {
    const {onionOnRuler, onionFixed, onionRelative} = this.settings;
    return onionOnRuler ? [onionFixed && 'fixed', onionRelative !== 'off' && 'relative'].filter(Boolean) : [];
  }
  /** Switches one part. The two relative ones replace each other, and switching the last part off switches the onion skins off. */
  setPart(part, value) {
    const on = this.getEnabled(), next = {...this.parts, [part]: value};
    if (!next.fixed && !next.relative) { if (on) this.toggle(); return; }
    this.change(this, {onionFixed: Boolean(next.fixed), onionRelative: next.relative || 'off'});
    if (!on) this.toggle();
  }
  /** The loop the frames go around in: the playback range, or the whole animation. */
  get wrap() {
    const range = this.getRange?.(), total = this.editor.totalTicks;
    return range ? {start: range.startTick, end: Math.min(total, range.endTick)} : {start: 0, end: total};
  }
  /** The frames around the playhead as the ruler shows them, for the active layer: {tick, side, distance, opacity}. */
  marks() {
    const settings = this.settings;
    return settings.onionRelative === 'off' ? [] : relativeFrames(this.editor, settings, this.editor.activeLayerId, this.wrap);
  }
  plan() { return onionPlan(this.editor, this.settings, {parts: this.parts, fixed: this.fixed, wrap: this.wrap}); }
  /** What the engine draws (onion_skins.rs): the plan and its look, the figures the interface hides and, for the scope of the selected ones, which are. */
  request({selected, hidden}) {
    const settings = this.settings;
    return {...Object.fromEntries(LOOK.map(key => [key, settings[key] ?? null])), onionPlan: this.plan(),
      hidden: [...hidden], selected: settings.onionScope === 'selected' ? [...selected] : []};
  }
  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  sync(render = true) { for (const listener of this.listeners) listener(); if (render) this.onRender?.(); }

  // ---- The opacity of each frame around the playhead ----
  level(side, distance) { return this.settings[LEVELS[side]][distance - 1] ?? 0; }
  count(side) { return this.settings[LEVELS[side]].filter(level => level > 0).length; }
  /** The patch that gives one frame an opacity (0 switches it off) and, while the sides are linked, its mirror. */
  levelPatch(side, distance, opacity) {
    const patch = {}, value = opacity > 0.02 ? Math.round(Math.min(1, opacity) * 100) / 100 : 0;
    for (const way of this.settings.onionLink ? [side, -side] : [side]) {
      const key = LEVELS[way], levels = [...this.settings[key]];
      if (levels[distance - 1] && !value) this.memory[way][distance] = levels[distance - 1];
      levels[distance - 1] = value;
      patch[key] = levels;
    }
    return patch;
  }
  toggleLevel(side, distance) {
    this.change(this, this.levelPatch(side, distance, this.level(side, distance) ? 0 : this.memory[side][distance] ?? usualOnionLevel(distance)));
  }
  /** Shows the nearest `count` frames of a side, each with the opacity it had. */
  countPatch(side, count) {
    const key = LEVELS[side], levels = this.settings[key];
    return {[key]: Array.from({length: ONION_REACH}, (_, index) => {
      if (index < count) return levels[index] || (this.memory[side][index + 1] ?? usualOnionLevel(index + 1));
      if (levels[index]) this.memory[side][index + 1] = levels[index];
      return 0;
    })};
  }
  setCount(side, count) { this.change(this, this.countPatch(side, Math.max(0, Math.min(ONION_REACH, count)))); }

  // ---- A change that lasts as long as a drag ----
  begin(owner) {
    if (this.session?.owner === owner) return;
    this.cancel();
    this.session = {owner, patch: {}, base: this.getSettings(), revision: this.editor.revision};
  }
  preview(owner, patch) {
    if (this.session?.owner !== owner) return;
    Object.assign(this.session.patch, patch); this.sync();
  }
  commit(owner) {
    if (this.session?.owner !== owner) return;
    const {patch, base} = this.session;
    this.session = null;
    const changed = Object.fromEntries(Object.entries(patch).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(base[key])));
    try { if (Object.keys(changed).length) this.onCommit(changed); }
    catch (error) { if (this.onError) this.onError(error); else throw error; }
    finally { this.sync(); }
  }
  cancel(owner) {
    if (!this.session || owner && this.session.owner !== owner) return;
    this.session = null; this.sync();
  }
  change(owner, patch) { this.begin(owner); this.preview(owner, patch); this.commit(owner); }

  // ---- The pinned frames ----
  isFixed(tick) { return this.fixed.includes(tick); }
  /** Pins the frame at `tick`, or lets it go. Pinning one shows the pinned frames when they are off. */
  setFixed(tick, value = !this.isFixed(tick)) {
    if (!Number.isInteger(tick) || tick < 0 || value === this.isFixed(tick)) return;
    this.fixed = value ? [...this.fixed, tick].sort((a, b) => a - b) : this.fixed.filter(held => held !== tick);
    if (value && !this.parts.fixed) this.setPart('fixed', true); else this.sync();
  }
  clearFixed() { if (this.fixed.length) { this.fixed = []; this.sync(); } }
  /** Both parts off, or the ones that were on again. */
  toggle() {
    this.cancel();
    const {onionFixed, onionRelative} = this.settings;
    if (!this.getEnabled() && !onionFixed && onionRelative === 'off') this.change(this, {onionRelative: 'frames'});
    this.onToggle(); this.sync();
  }
  destroy() { this.cancel(); this.events.abort(); this.listeners.clear(); }
}
