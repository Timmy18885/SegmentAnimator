import {t as interfaceText} from './localization.mjs';
import {appendLocalized, localizedAttribute, localizedMarkup, localizedText, messageAttributes, replaceLocalized} from './localization-bindings.mjs';
import {icon} from './icons.mjs';
import {ONION_REACH} from './onion-plan.mjs';
import {setAttr, setFlag, setHidden, setProp, setText, setVar} from './ui/dom-write.mjs';
import {placeFloating} from './ui/anchor-position.mjs';

const say = (key, params = {}) => `${messageAttributes(key, params)}>${interfaceText(key, params)}`;
const named = (key, params = {}) => `aria-label="${interfaceText(key, params)}" ${messageAttributes(key, params, 'aria-label')}`;
const color = (setting, key) => `<label class="onion-color"><input type="color" data-onion="${setting}" ${named(key)}></label>`;
const check = (setting, key) => `<label class="onion-check"><input type="checkbox" data-onion="${setting}"><span ${say(key)}</span></label>`;
const part = (value, glyph, key) => `<button type="button" class="onion-part" data-part="${value}" aria-pressed="false">${icon(glyph)}<span ${say(key)}</span></button>`;
const stepper = (side, key) => `<span class="onion-stepper" role="group" ${named(key)}><span ${say(key)}</span><button type="button" class="ui-icon-button" data-size="sm" data-count="${side}" data-by="-1" ${named('onionControls.fewer')}>${icon('minus')}</button><output data-side="${side}"></output><button type="button" class="ui-icon-button" data-size="sm" data-count="${side}" data-by="1" ${named('onionControls.moreFrames')}>${icon('plus')}</button></span>`;
const column = side => distance => `<div class="onion-level" data-side="${side}" data-distance="${distance}"><button type="button" class="onion-level-name" data-level-toggle>${side < 0 ? '−' : '+'}${distance}</button><div class="onion-level-bar" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100" ${named('onionControls.levelOf', {frame: `${side < 0 ? '−' : '+'}${distance}`})}><i></i></div></div>`;
const reach = Array.from({length: ONION_REACH}, (_, index) => index + 1);

/**
 * The onion skins' panel: which parts are on (the pinned frames and one of the two relative ones), then each part's own
 * settings, whose figures and how they look. Everything goes through the controller, a drag as one change.
 */
export class OnionControls {
  constructor({button, toggleButton, controller}) {
    Object.assign(this, {button, toggleButton, controller}); this.events = new AbortController();
    const panel = this.panel = document.createElement('div');
    panel.className = 'onion-popover ui-popover'; panel.id = 'onion-popover'; panel.setAttribute('popover', 'auto'); panel.setAttribute('role', 'dialog');
    localizedAttribute(panel, 'aria-label', 'onionControls.onionSkinSettings', {});
    localizedMarkup(panel, `<header class="ui-popover-head"><strong class="ui-popover-title" ${say('onionControls.onionSkin')}</strong><kbd class="onion-key">O</kbd><button type="button" class="ui-popover-close onion-close" ${named('onionControls.closeOnionSettings')}>${icon('close')}</button></header>
      <div class="ui-popover-body onion-body">
        <div class="onion-parts" role="group" ${named('onionControls.shown')}>${part('fixed', 'pin', 'onionControls.fixed')}<span class="onion-plus" aria-hidden="true">+</span><div class="onion-either">${part('frames', 'onion-frames', 'onionControls.relative')}${part('changes', 'onion-changes', 'onionControls.changes')}</div></div>
        <p class="onion-off" ${say('onionControls.off')}</p>
        <section class="onion-section" data-shows="fixed"><div class="onion-line">${color('onionFixedColor', 'onionControls.fixedColor')}<span class="onion-line-name" ${say('onionControls.fixed')}</span><input class="ui-slider onion-slider" type="range" data-onion="onionFixedOpacity" min="5" max="100" step="1" ${named('onionControls.fixedOpacity')}><output class="onion-fixed-opacity"></output></div><div class="onion-fixed-list"></div></section>
        <section class="onion-section" data-shows="relative"><div class="onion-line onion-sides">${color('onionBeforeColor', 'onionControls.colorForEarlierPoses')}${stepper(-1, 'onionFrameField.before')}<span class="onion-gap"></span>${stepper(1, 'onionFrameField.after')}${color('onionAfterColor', 'onionControls.colorForLaterPoses')}</div>
          <div class="onion-levels">${[...reach].reverse().map(column(-1)).join('')}<button type="button" class="ui-icon-button onion-link" data-size="sm" aria-pressed="false" ${named('onionControls.link')} data-tooltip="${interfaceText('onionControls.linkTip')}" ${messageAttributes('onionControls.linkTip', {}, 'data-tooltip')}>${icon('link')}</button>${reach.map(column(1)).join('')}</div></section>
        <section class="onion-section" data-shows="any"><div class="ui-segmented onion-scope" data-size="sm" data-fill role="group" ${named('onionControls.onionFigures')}><button type="button" class="ui-segmented-item" data-onion-scope="selected" ${say('onionControls.selected')}</button><button type="button" class="ui-segmented-item" data-onion-scope="all" ${say('onionControls.allFigures')}</button></div>
          <div class="onion-checks">${check('onionTint', 'onionControls.tint')}${check('onionShowOnTop', 'onionControls.showOnTop')}${check('onionOnRuler', 'onionControls.onRuler')}${check('onionWrap', 'onionControls.wrap')}${check('onionJoined', 'onionControls.joinedFigures')}${check('onionCamera', 'onionControls.cameraOutline')}</div></section>
      </div>`);
    appendLocalized(document.body, panel); button.setAttribute('aria-controls', panel.id); button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-expanded', 'false');
    this.fixedList = panel.querySelector('.onion-fixed-list');
    this.levels = [...panel.querySelectorAll('.onion-level')].map(node => ({node, bar: node.querySelector('.onion-level-bar'), side: Number(node.dataset.side), distance: Number(node.dataset.distance)}));
    const on = (target, type, fn) => target.addEventListener(type, fn, {signal: this.events.signal});
    on(button, 'click', event => { event.stopPropagation(); this.sync(true); panel.togglePopover(); });
    // A right click, or a press and hold on a touch screen (src/touch/long-press.mjs), on the onion button opens the panel.
    on(toggleButton, 'contextmenu', event => { event.preventDefault(); event.stopPropagation(); this.sync(true); if (!panel.matches(':popover-open')) panel.showPopover(); });
    on(panel, 'toggle', event => { button.setAttribute('aria-expanded', String(event.newState === 'open')); if (event.newState === 'open') { this.sync(true); this.position(); } });
    on(panel, 'beforetoggle', event => { if (event.newState === 'closed') controller.cancel(this); });
    on(panel, 'keydown', event => this.keyDown(event));
    on(panel, 'click', event => this.click(event));
    on(panel, 'input', event => this.input(event, false));
    on(panel, 'change', event => this.input(event, true));
    on(panel.querySelector('.onion-levels'), 'pointerdown', event => this.paintLevels(event));
    on(window, 'blur', () => controller.cancel(this));
    on(window, 'resize', () => { if (panel.matches(':popover-open')) this.position(); });
    this.unsubscribe = controller.subscribe(() => this.sync()); this.sync();
  }
  keyDown(event) {
    event.stopPropagation();
    const {controller} = this, level = this.levels.find(({bar}) => bar === event.target), by = {ArrowUp: 0.05, ArrowDown: -0.05}[event.key];
    if (level && by) { event.preventDefault(); controller.change(this, controller.levelPatch(level.side, level.distance, controller.level(level.side, level.distance) + by)); }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (controller.session) controller.cancel(); else { this.panel.hidePopover(); this.button.focus(); }
  }
  click(event) {
    event.stopPropagation();
    const {controller} = this, on = selector => event.target.closest(selector);
    const which = on('[data-part]')?.dataset.part, scope = on('[data-onion-scope]')?.dataset.onionScope, count = on('[data-count]'), name = on('[data-level-toggle]')?.parentElement, pinned = on('.onion-fixed-list button')?.dataset.tick;
    if (which === 'fixed') controller.setPart('fixed', !controller.parts.fixed);
    else if (which) controller.setPart('relative', controller.parts.relative === which ? null : which);
    if (scope) controller.change(this, {onionScope: scope});
    if (count) controller.setCount(Number(count.dataset.count), controller.count(Number(count.dataset.count)) + Number(count.dataset.by));
    if (name) controller.toggleLevel(Number(name.dataset.side), Number(name.dataset.distance));
    if (pinned === 'all') controller.clearFixed(); else if (pinned !== undefined) controller.setFixed(Number(pinned));
    if (on('.onion-link')) controller.change(this, {onionLink: !controller.settings.onionLink});
    if (on('.onion-close')) { this.panel.hidePopover(); this.button.focus(); }
  }
  input(event, commit) {
    const input = event.target.closest('[data-onion]'), {controller} = this;
    if (!input) return;
    const value = input.type === 'checkbox' ? input.checked : input.type === 'range' ? input.valueAsNumber / 100 : input.value;
    controller.begin(this); controller.preview(this, {[input.dataset.onion]: value});
    if (commit || input.type === 'checkbox') controller.commit(this);
  }
  /** A drag over the bars gives each frame it crosses the opacity of the pointer's height. */
  paintLevels(event) {
    if (event.button !== 0 || !event.target.closest('.onion-level-bar')) return;
    event.preventDefault();
    const {controller, panel} = this, events = new AbortController(), options = {signal: AbortSignal.any([events.signal, this.events.signal])};
    const set = ({clientX, clientY}) => {
      const level = this.levels.find(({bar}) => { const box = bar.getBoundingClientRect(); return clientX >= box.left - 1 && clientX <= box.right + 1; });
      if (!level) return;
      const box = level.bar.getBoundingClientRect();
      controller.preview(this, controller.levelPatch(level.side, level.distance, (box.bottom - clientY) / box.height));
    };
    controller.begin(this); set(event); panel.setPointerCapture(event.pointerId);
    panel.addEventListener('pointermove', set, options);
    panel.addEventListener('pointerup', () => { events.abort(); controller.commit(this); }, options);
    for (const type of ['pointercancel', 'lostpointercapture']) panel.addEventListener(type, () => { events.abort(); controller.cancel(this); }, options);
  }
  /** Above the settings button, or above the onion button where the header folds the first away (a phone's touch interface). */
  position() { const anchor = this.button.getClientRects().length ? this.button : this.toggleButton; placeFloating(this.panel, anchor, {placement: 'top-end', offset: 8, overlap: true}); }
  sync(force = false) {
    const {controller, panel} = this, enabled = Boolean(controller.getEnabled());
    // Runs on every editor change (each frame while playing): the button always, the panel only while it shows.
    setAttr(this.toggleButton, 'aria-pressed', String(enabled)); setFlag(this.toggleButton, 'active', enabled);
    if (!force && !panel.matches(':popover-open')) return;
    const {settings, parts} = controller, before = panel.offsetHeight;
    for (const input of panel.querySelectorAll('[data-onion]')) {
      const value = settings[input.dataset.onion];
      if (input.type === 'checkbox') setProp(input, 'checked', value); else setProp(input, 'value', String(input.type === 'range' ? Math.round(value * 100) : value));
    }
    for (const node of panel.querySelectorAll('[data-part]')) setAttr(node, 'aria-pressed', String(node.dataset.part === 'fixed' ? parts.fixed : parts.relative === node.dataset.part));
    for (const node of panel.querySelectorAll('[data-shows]')) setHidden(node, !{fixed: parts.fixed, relative: parts.relative, any: enabled}[node.dataset.shows]);
    setHidden(panel.querySelector('.onion-off'), enabled);
    for (const node of panel.querySelectorAll('[data-onion-scope]')) setAttr(node, 'aria-pressed', String(node.dataset.onionScope === settings.onionScope));
    for (const node of panel.querySelectorAll('output[data-side]')) setText(node, String(controller.count(Number(node.dataset.side))));
    for (const node of panel.querySelectorAll('[data-count]')) { const count = controller.count(Number(node.dataset.count)); setProp(node, 'disabled', Number(node.dataset.by) < 0 ? !count : count >= ONION_REACH); }
    for (const {node, bar, side, distance} of this.levels) {
      const level = controller.level(side, distance), percent = Math.round(level * 100);
      setVar(bar, '--level', `${percent}%`); setAttr(bar, 'aria-valuenow', String(percent)); setAttr(bar, 'data-tooltip', `${percent} %`); setFlag(node, 'off', !level);
    }
    setAttr(panel.querySelector('.onion-link'), 'aria-pressed', String(settings.onionLink));
    setText(panel.querySelector('.onion-fixed-opacity'), `${Math.round(settings.onionFixedOpacity * 100)} %`);
    setVar(panel.querySelector('.onion-slider'), '--_p', `${Math.round((settings.onionFixedOpacity * 100 - 5) / 95 * 100)}%`);
    for (const [name, key] of [['before', 'onionBeforeColor'], ['after', 'onionAfterColor'], ['fixed', 'onionFixedColor']]) setVar(panel, `--onion-${name}`, settings[key]);
    this.syncFixed();
    if (panel.matches(':popover-open') && panel.offsetHeight !== before) this.position();
  }
  /** The pinned frames as chips that let them go, then the one under the playhead to pin. */
  syncFixed() {
    const {fixed, editor} = this.controller, now = Math.floor(editor.tick), key = [...fixed, 'at', now].join();
    if (key === this.fixedKey) return;
    this.fixedKey = key;
    const chip = (tick, labelKey, params, content) => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'ui-button onion-fixed-chip'; button.dataset.size = 'sm'; button.dataset.tick = tick;
      if (content) { button.textContent = content; button.insertAdjacentHTML('beforeend', icon('close')); for (const name of ['aria-label', 'data-tooltip']) localizedAttribute(button, name, labelKey, params); }
      else { button.dataset.variant = 'ghost'; localizedText(button, labelKey, params); }
      return button;
    };
    replaceLocalized(this.fixedList, ...fixed.map(tick => chip(tick, 'onionControls.releaseFrame', {frame: tick + 1}, String(tick + 1))),
      ...(fixed.includes(now) ? [] : [chip(now, 'onionControls.fixThis', {frame: now + 1})]), ...(fixed.length > 1 ? [chip('all', 'onionControls.releaseAll', {})] : []));
  }
  destroy() { this.controller.cancel(this); this.unsubscribe(); this.events.abort(); this.panel.remove(); }
}
