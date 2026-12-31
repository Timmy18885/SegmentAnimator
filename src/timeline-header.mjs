import {replaceLocalized, translatedElement, localizedAttribute, messageAttributes, localizedText, localizedMarkup, appendLocalized} from './localization-bindings.mjs';

import {t as interfaceText, messageText as sayTimeline} from './localization.mjs';

/**
 * The timeline header (architecture.md §3.14, experience.md §5.6) in three
 * clusters, laid out in the static slots of `.timeline-toolbar` (index.html):
 *
 *   start      the timeline's name, the readout (frame of total and time; a
 *              click opens Go to frame) and the frame rate (#fps, an inline
 *              field), then on a drawing layer the Next copy split, and Edit
 *              together (#range-edit: shown with its word and count only while
 *              it can apply; not on a one-frame file)
 *   transport  in the middle: Loop, Play and the playback range
 *   end        Onion (a split button), then Layer height and Frame width
 *              (timeline-size-controls.mjs) and the island's window buttons.
 *              Auto key is in Settings; the rest is in the menus and keys
 *
 * The touch interface has no keys for the rest, so there it adds Add frame,
 * First frame, previous, next, Audio, the zoom slider, #expand-timeline and
 * Timeline ⋯ (#timeline-menu-button) with the rare rows, Auto key among them.
 *
 * The grid takes the island's whole width.
 *
 * The clusters never touch: the grid keeps a gap between them and slides the
 * transport right into free space; when the header is still too narrow the
 * zoom slider folds, followed by labels and then controls as listed in
 * HEADER_FOLDS. Under touch the commands remain in Timeline ⋯ when their
 * controls fold; the pointer's bar has no menu, so only words fold there
 * (SLIM_FOLDS). The minimal tier starts with glyphs.
 * The fold measures the header only when its width or its words change,
 * never while playing. At the minimal tier First frame, Loop, Audio and Edit
 * together fold into Timeline ⋯, and Edit together never shows in Draw or
 * Build or on a one-frame file: the header hides them itself (`hidden`), so
 * the folds hold whichever stylesheets are loaded.
 *
 * Ids, element types and accessible names are the contracts tests use; the
 * controls keep their ids and actions and only change parent and look. The
 * look of index.html's own controls (the kit's classes) follows the timeline
 * stylesheet (features/timeline.css): until it loads they keep today's look,
 * so the header never mixes the kit's sizes with the legacy layout. The
 * timeline components (layer-timeline.mjs, sheet-filmstrip.mjs) tell the
 * header what it shows (setAddFrame, setNextCopy, setZoom); the header runs
 * its commands on the mounted component or through the app's actions.
 *
 * DOM-free at import: createTimelineHeader() wires the toolbar when called.
 */
import {icon} from './icons.mjs';
import {openMenu, menuFor} from './ui/ui-menu.mjs';
import {createPopover} from './ui/ui-popover.mjs';
import {setAttr, setHidden, setProp, setText, setVar} from './ui/dom-write.mjs';
import {bandBottom} from './shell/topbar.mjs';
import {createSizeControls} from './timeline-size-controls.mjs';
import {FRAME_RANGE} from './timeline-rows.mjs';
import {normalizePlaybackRange, playbackRangeFromFrames} from './playback-window.mjs';

/**
 * What folds, in order (experience.md §1.8, revision 4.3): the zoom slider (Ctrl + wheel still zooms), Edit
 * together's word and Next copy's word. Playback range then moves into
 * Timeline ⋯ before Add frame loses its word; Next copy follows. The same commands and
 * values remain available there, including with expanded translated captions.
 */
export const HEADER_FOLDS = Object.freeze(['zoom', 'together', 'cel', 'playbackrangemenu', 'add', 'celmenu']);
/** The pointer's bar: words only, then its name and the time beside the frame, as nothing there may move into a menu. */
export const SLIM_FOLDS = Object.freeze(['together', 'cel', 'title', 'time', 'rate']);
const WORDS = 5;

/** Which folds a header applies: the first `count` of HEADER_FOLDS; at the minimal tier every word from the start. */
export function headerFolds(count, {tier = 'wide', slim = false} = {}) {
  if (slim) return SLIM_FOLDS.slice(0, Math.max(0, count));
  return HEADER_FOLDS.slice(0, Math.max(0, tier === 'minimal' ? Math.max(WORDS, count) : count));
}

const element = (tag, parent, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  parent?.append(node);
  return node;
};

/**
 * ctx: the timeline host's context ({editor, state, $, actions, hotkeys, fail,
 * localization(), overlays?}); `host`: {timeline, goToFrame(number)}. The
 * shell arrives later through attach(). Returns the header's API.
 */
export function createTimelineHeader(ctx, host) {
  const {$} = ctx;
  const toolbar = document.querySelector('#animation-timeline > .timeline-toolbar');
  const say = (key, params) => sayTimeline(ctx.localization?.()?.t ? (k, p) => ctx.localization().t(k, p) : null, key, params);
  const run = (fn) => { try { const result = fn(); if (result?.catch) result.catch(error => ctx.fail?.(error)); } catch (error) { ctx.fail?.(error); } };
  const slot = name => toolbar.querySelector(`:scope > [data-slot="${name}"]`);
  const start = slot('start'), transport = slot('transport'), end = slot('end'), rulerTools = slot('ruler-tools');
  const iconButton = (parent, name, label, {size} = {}) => {
    const button = element('button', parent, 'ui-icon-button');
    button.type = 'button';
    if (size) button.dataset.size = size;
    localizedMarkup(button, icon(name));
    button.setAttribute('aria-label', label);
    return button;
  };
  // The kit's look for index.html's controls needs the timeline stylesheet's layout (it defines --timeline-kit).
  const styled = getComputedStyle(toolbar).getPropertyValue('--timeline-kit').trim() !== '';
  const kit = (node, classes = [], data = {}) => {
    if (!styled || !node) return;
    node.classList.add(...classes);
    Object.assign(node.dataset, data);
  };
  toolbar.classList.add('tl-head');
  start.classList.add('tl-start');
  transport.classList.add('tl-transport');
  end.classList.add('tl-end');
  // The view tools (zoom, sizes, Tall) lead the end cluster under touch; the pointer's bar has the onion skins first.
  rulerTools.classList.add('tl-ruler-tools');
  end.prepend(rulerTools);
  rulerTools.setAttribute('role', 'group');
  localizedAttribute(rulerTools, 'aria-label', "timeline.zoomTools", {});

  // ---- Start: Add frame, Next copy and Edit together ----
  // .sheet-header-tools > .sheet-frame-tools: the hooks tests and hotkey hints find Add frame by, and
  // the class an audio clip's selection sets to hide the frame commands (layer-timeline's headerTools).
  const frameWrap = element('div', null, 'sheet-header-tools tl-frame-wrap');
  const frameTools = element('div', frameWrap, 'sheet-frame-tools tl-frame-tools');
  start.prepend(frameWrap);
  const addFrame = element('button', frameTools, 'ui-button sheet-add-button sheet-add-frame tl-add');
  addFrame.type = 'button';
  addFrame.dataset.variant = 'ghost';
  addFrame.dataset.hotkeyCommand = 'add-frame';
  localizedMarkup(addFrame, `${icon('plus')}<span class="ui-label" ${messageAttributes("timeline.addFrame", {})}>${say("timeline.addFrame")}</span>`);
  localizedAttribute(addFrame, 'aria-label', "timeline.addFrameName", {});
  localizedAttribute(addFrame, 'data-hotkey-title', "timeline.addFrame", {});
  addFrame.addEventListener('click', () => run(() => host.timeline?.addFrameFromHeader?.()));
  const addWord = addFrame.lastChild;

  const cel = element('div', frameTools, 'ui-split tl-cel');
  cel.setAttribute('role', 'group');
  localizedAttribute(cel, 'aria-label', "timeline.drawingFrames", {});
  cel.hidden = true;
  const celMain = element('button', cel, 'ui-button tl-cel-main');
  celMain.type = 'button';
  celMain.dataset.variant = 'ghost';
  localizedMarkup(celMain, `${icon('duplicate')}<span class="ui-label" ${messageAttributes("timeline.nextCopy", {})}>${say("timeline.nextCopy")}</span>`);
  localizedAttribute(celMain, 'aria-label', "timeline.nextCopyName", {});
  localizedAttribute(celMain, 'data-tooltip', "timeline.nextCopyTip", {});
  celMain.addEventListener('click', () => run(() => host.timeline?.nextDrawing?.(false)));
  const celMore = element('button', cel, 'ui-split-more');
  celMore.type = 'button';
  localizedMarkup(celMore, icon('chevron-down'));
  localizedAttribute(celMore, 'aria-label', "timeline.nextCopyMore", {});
  celMore.setAttribute('aria-haspopup', 'menu');
  celMore.setAttribute('aria-expanded', 'false');
  celMore.addEventListener('click', () => toggleMenu(celMore, () => celItems(), say("timeline.drawingFrames")));

  // Edit together (#range-edit) joins the start cluster; timeline-host.mjs keeps writing its state.
  const range = $('range-edit');
  frameWrap.after(range);
  range.classList.add('tl-together');
  if (styled) range.classList.remove('button', 'subtle', 'small');
  kit(range, ['ui-button'], {variant: 'ghost'});
  localizedAttribute(range, 'aria-label', "timeline.editTogether", {});
  const rangeLabel = range.querySelector('.range-edit-label');
  rangeLabel.classList.add('ui-label');
  localizedText(rangeLabel, "timeline.editTogether", {});

  // ---- Transport: First frame, the steps, Play, Loop, the readout and the frame rate ----
  const controls = transport.querySelector('.playback-controls');
  controls.classList.add('tl-controls');
  for (const button of controls.querySelectorAll(':scope > .icon-button')) kit(button, ['ui-icon-button']);
  const names = {'first-frame': 'timeline.firstFrame', 'previous-frame': null, 'next-frame': null};
  for (const [action, key] of Object.entries(names)) {
    const button = controls.querySelector(`[data-action="${action}"]`);
    if (key && button && !button.hasAttribute('aria-label')) localizedAttribute(button, 'aria-label', key, {});
  }
  controls.querySelector('[data-action="first-frame"]')?.classList.add('tl-first');
  const play = $('play-button');
  play.classList.add('tl-play');
  kit(play, ['ui-icon-button'], {shape: 'round', variant: 'soft'});
  const loop = $('loop-button');
  loop.classList.add('tl-loop');
  kit(loop, [], {quiet: ''});
  if (!loop.hasAttribute('aria-label')) localizedAttribute(loop, 'aria-label', "timeline.loop", {});
  /** The range as it was when its button took it away, until the next document. */
  let formerRange = null;
  const playbackLimits = element('button', null, 'ui-icon-button tl-playback-range');
  playbackLimits.id = 'playback-range-button';
  playbackLimits.type = 'button';
  playbackLimits.dataset.quiet = '';
  playbackLimits.setAttribute('aria-pressed', 'false');
  localizedMarkup(playbackLimits, `${icon('range')}`);
  localizedAttribute(playbackLimits, 'aria-label', 'timeline.playbackRange');
  loop.after(playbackLimits);
  // A click switches the range: the selected frames, the one it had, else the whole animation, whose brackets are then
  // dragged on the ruler (timeline-ruler-marks.mjs). A right click has the other ways; touch, with no brackets, opens the exact frames.
  const exactRange = () => playbackRangePopover?.isOpen ? playbackRangePopover.hide('toggle') : openPlaybackRange();
  const framesRange = (first, last) => playbackRangeFromFrames(first, last, ctx.editor.totalTicks);
  const selectedFrames = () => { const {start, end} = host.timeline?.selectedTimeRange ?? {}; return end - start > 1 ? framesRange(start + 1, end) : null; };
  const rangeItems = () => [
    {label: say('timeline.rangeAll'), labelKey: 'timeline.rangeAll', labelParams: {}, run: () => applyPlaybackRange(framesRange(1, ctx.editor.totalTicks))},
    {label: say('timeline.rangeSelected'), labelKey: 'timeline.rangeSelected', labelParams: {}, disabled: !selectedFrames(), run: () => applyPlaybackRange(selectedFrames())},
    {label: say('timeline.rangeExact'), labelKey: 'timeline.rangeExact', labelParams: {}, run: () => setTimeout(openPlaybackRange)},
    null,
    {label: say('timeline.rangeRemove'), labelKey: 'timeline.rangeRemove', labelParams: {}, disabled: !ctx.state.loopRange, run: () => applyPlaybackRange(null)},
  ];
  playbackLimits.addEventListener('click', () => {
    if (document.documentElement.dataset.input === 'touch') return exactRange();
    if (ctx.state.loopRange) { formerRange = ctx.state.loopRange; return applyPlaybackRange(null); }
    applyPlaybackRange(selectedFrames() ?? formerRange ?? framesRange(1, ctx.editor.totalTicks));
  });
  playbackLimits.addEventListener('contextmenu', event => {
    event.preventDefault();
    // Where the menu comes with the press, its release would close what opened before it.
    const open = () => setTimeout(() => (document.documentElement.dataset.input === 'touch' ? exactRange() : toggleMenu(playbackLimits, rangeItems, say('timeline.playbackRange'))));
    if (event.buttons) window.addEventListener('pointerup', open, {once: true, capture: true}); else open();
  });
  // The readout is a button that opens Go to frame; its text stays #time-display's.
  const time = $('time-display');
  const readout = element('button', null, 'tl-readout');
  readout.type = 'button';
  readout.setAttribute('aria-haspopup', 'dialog');
  readout.setAttribute('aria-expanded', 'false');
  localizedAttribute(readout, 'aria-description', 'timeline.goToFrame');
  time.before(readout);
  const frames = element('span', readout, 'tl-frames');
  frames.id = 'frame-of-total';
  appendLocalized(readout, time);
  // The tooltip names the frame; it is written when it is about to show, never while the readout ticks.
  const readoutTip = () => {
    const timeline = host.timeline, simple = Boolean(timeline?.strip);
    const frame = simple ? (timeline.selectedIndex ?? 0) + 1 : Math.floor(ctx.editor.tick) + 1;
    const total = simple ? timeline.frameCount : ctx.editor.totalTicks;
    localizedAttribute(readout, 'data-tooltip', "timeline.readoutTip", {frame, total});
  };
  readout.addEventListener('pointerenter', readoutTip);
  readout.addEventListener('focus', readoutTip);
  readout.addEventListener('click', () => (goTo?.isOpen ? goTo.hide('toggle') : openGoToFrame()));
  controls.querySelector(':scope > .fps-control')?.classList.add('tl-fps');

  // ---- End: Onion, Audio, Timeline… (a folded timeline) and, under touch, Timeline ⋯ ----
  const onion = end.querySelector('.timeline-onion-controls');
  onion.classList.add('tl-onion');
  kit(onion, ['ui-split']);
  onion.setAttribute('role', 'group');
  localizedAttribute(onion, 'aria-label', "timeline.onion", {});
  const onionButton = $('onion-button');
  kit(onionButton, ['ui-icon-button'], {quiet: ''});
  kit($('onion-settings-button'), ['ui-split-more']);
  const audio = $('timeline-audio');
  audio.classList.add('tl-audio');
  kit(audio, ['ui-icon-button'], {quiet: ''});
  const sheetButton = toolbar.querySelector(':scope > .shell-timeline-sheet');
  if (sheetButton) { kit(sheetButton, ['ui-icon-button']); appendLocalized(end, sheetButton); }
  const menuButton = translatedElement(iconButton(end, 'more', say("timeline.menu")), "timeline.menu", {}, 'aria-label');
  menuButton.id = 'timeline-menu-button';
  menuButton.setAttribute('aria-haspopup', 'menu');
  menuButton.setAttribute('aria-expanded', 'false');
  menuButton.addEventListener('click', () => toggleMenu(menuButton, () => timelineMenuItems(), say("timeline.menu")));

  // ---- The view tools: the zoom slider and Tall timeline under touch, one sizes button for the pointer ----
  const zoomTools = rulerTools.querySelector('.timeline-actions');
  zoomTools.hidden = false;
  zoomTools.classList.add('tl-zoom');
  // The zoom glyph (index.html's [data-icon="zoom"], hydrated into an <svg> in its <span>).
  const zoomGlyph = zoomTools.querySelector(':scope > span');
  if (zoomGlyph) { localizedMarkup(zoomGlyph, icon('zoom-out')); zoomGlyph.classList.add('tl-zoom-glyph'); zoomGlyph.setAttribute('aria-hidden', 'true'); }
  const zoom = $('timeline-zoom');
  zoom.classList.add('sheet-zoom');
  kit(zoom, ['ui-slider'], {quiet: ''});
  const tall = $('expand-timeline');
  tall.classList.add('tl-tall');
  kit(tall, ['ui-icon-button'], {size: 'sm', quiet: ''});
  tall.removeAttribute('title');
  localizedAttribute(tall, 'data-tooltip', "timeline.tall", {});
  localizedMarkup(tall, icon('panel-bottom'));
  appendLocalized(rulerTools, tall);
  // The pointer interface: one button that opens Layer height and Frame width as two sliders, in place of the zoom slider.
  const sizes = createSizeControls({parent: rulerTools, iconButton, menuOptions: () => menuOptions(), say,
    timeline: () => host.timeline, rowHeight: () => ctx.state.settings.timelineRowHeight, setRowHeight: value => host.setRowHeight?.(value)});

  // ---- Menus ----
  const menuOptions = () => ({
    overlays: ctx.overlays ?? null,
    icon: (name) => icon(name),
    t: ctx.localization?.()?.t ? (key) => ctx.localization().t(key) : null,
    topInset: () => bandBottom(document) + 6,
  });
  function toggleMenu(anchor, items, label) {
    const open = menuFor(anchor);
    if (open) { open.close('toggle'); return; }
    openMenu({...menuOptions(), anchor, items, label, placement: 'bottom-end'});
  }
  const shortcut = id => ctx.hotkeys?.label?.(id) || false;
  const action = name => () => run(() => ctx.actions[name]?.());
  function timelineMenuItems() {
    const tier = document.documentElement.dataset.tier;
    const items = [];
    // A phone's touch interface folds Onion's settings into this menu (features/touch.css).
    const root = document.documentElement.dataset;
    if (root.input === 'touch' && root.form === 'phone') {
      items.push({label: say("timeline.onionSettings"), labelKey: "timeline.onionSettings", labelParams: {}, icon: 'onion', run: () => $('onion-settings-button').click()}, null);
    }
    // The touch timeline's action bar needs the header's room: Auto key is a row here (features/touch.css).
    if (!simple && root.input === 'touch') {
      items.push({label: say("timeline.autoKey"), labelKey: "timeline.autoKey", labelParams: {}, icon: 'circle', checked: Boolean(ctx.state.settings?.autoKey), run: action('toggle-auto-key')}, null);
    }
    const phone = root.input === 'touch' && root.form === 'phone';
    if (sheetButton && !sheetButton.hidden)
      items.push({label: say("timeline.sheet"), labelKey: "timeline.sheet", labelParams: {}, icon: 'timeline', run: action('timeline-sheet')}, null);
    if (!cel.hidden && (toolbar.dataset.fold ?? '').split(' ').includes('celmenu'))
      items.push({label: say("timeline.nextCopyName"), labelKey: "timeline.nextCopyName", labelParams: {}, icon: 'duplicate', disabled: celMain.disabled, run: () => run(() => host.timeline?.nextDrawing?.(false))},
        ...celItems().map(item => item && {...item, disabled: celMain.disabled}), null);
    if (tier !== 'minimal' && root.touchLayout === 'tablet-portrait')
      items.push({label: say("timeline.firstFrame"), labelKey: "timeline.firstFrame", labelParams: {}, icon: 'first', shortcut: shortcut('first-frame'), run: action('first-frame')}, null);
    // At the minimal width, and on a phone's touch timeline, the header's rarer buttons are rows here.
    if (tier === 'minimal' || phone) {
      const mode = document.querySelector('.workspace')?.dataset.mode;
      items.push(
        {label: say("timeline.firstFrame"), labelKey: "timeline.firstFrame", labelParams: {}, icon: 'first', shortcut: shortcut('first-frame'), run: action('first-frame')},
        {label: say("timeline.loop"), labelKey: "timeline.loop", labelParams: {}, icon: 'loop', checked: Boolean(ctx.state.loop), run: action('toggle-loop')},
        {label: say("timeline.audio"), labelKey: "timeline.audio", labelParams: {}, icon: 'music', checked: audio.getAttribute('aria-pressed') === 'true', run: action('toggle-audio')},
        {label: say("timeline.editTogether"), labelKey: "timeline.editTogether", labelParams: {}, icon: 'frame', checked: range.getAttribute('aria-pressed') === 'true',
          disabled: range.disabled, reason: say("timeline.editTogetherReason"), reasonKey: "timeline.editTogetherReason", reasonParams: {}, hidden: mode !== 'animate' || oneFrame,
          run: action('toggle-range-edit')},
        null);
    }
    // Playback range is a row here only while its button beside Loop is folded away.
    if (!playbackLimits.getClientRects().length)
      items.push({label: say("timeline.playbackRange"), labelKey: "timeline.playbackRange", icon: 'range', run: openPlaybackRange}, null);
    items.push(
      {label: say("timeline.lastFrame"), labelKey: "timeline.lastFrame", labelParams: {}, icon: 'last', shortcut: shortcut('last-frame'), run: action('last-frame')},
      {label: say("timeline.previousKey"), labelKey: "timeline.previousKey", labelParams: {}, icon: 'chevron-left', shortcut: shortcut('previous-keyframe'), run: action('previous-keyframe')},
      {label: say("timeline.nextKey"), labelKey: "timeline.nextKey", labelParams: {}, icon: 'chevron-right', shortcut: shortcut('next-keyframe'), run: action('next-keyframe')},
      null,
      {label: say("timeline.defaultHeight"), labelKey: "timeline.defaultHeight", labelParams: {}, icon: 'reset', disabled: !shell, run: () => run(defaultHeight)},
    );
    return items;
  }
  function celItems() {
    const timeline = host.timeline;
    return [
      {label: say("timeline.nextBlank"), labelKey: "timeline.nextBlank", labelParams: {}, icon: 'frame', run: () => run(() => timeline?.nextDrawing?.(true))},
      null,
      {label: say("timeline.blankDrawingHere"), labelKey: "timeline.blankDrawingHere", labelParams: {}, icon: 'frame', shortcut: shortcut('insert-blank-key'), run: () => run(() => timeline?.drawingKeyHere?.(true))},
      {label: say("timeline.copyDrawingHere"), labelKey: "timeline.copyDrawingHere", labelParams: {}, icon: 'duplicate', shortcut: shortcut('insert-copied-key'), run: () => run(() => timeline?.drawingKeyHere?.(false))},
      {label: say("timeline.extend"), labelKey: "timeline.extend", labelParams: {}, icon: 'stretch-horizontal', shortcut: shortcut('extend-keyframe'), run: () => run(() => timeline?.extendKeyframe?.())},
    ];
  }
  let shell = null;
  /** Timeline ⋯ › Default height: the stored height is cleared, so the default applies again (the splitter's double-click). */
  function defaultHeight() {
    shell?.workspace?.defaultTimelineHeight?.();
  }

  // ---- Go to frame (the readout's popover) ----
  let goTo = null, goField = null, goMeta = null;
  function openGoToFrame() {
    const timeline = host.timeline;
    if (!timeline) return;
    const simple = Boolean(timeline.strip);
    const total = Math.max(1, simple ? timeline.frameCount : ctx.editor.totalTicks);
    const current = simple ? (timeline.selectedIndex ?? 0) + 1 : Math.floor(ctx.editor.tick) + 1;
    const fps = ctx.editor.report.frame_delay_ms ? 1000 / ctx.editor.report.frame_delay_ms : ctx.editor.report.fps || 24;
    if (!goTo) {
      const form = element('form', null, 'tl-goto');
      const field = element('label', form, 'ui-field tl-goto-field');
      translatedElement(element('span', field, 'ui-field-label', say("timeline.goToFrameField")), "timeline.goToFrameField", {});
      goField = element('input', field, 'ui-field-input');
      Object.assign(goField, {type: 'number', min: '1', step: '1', required: true});
      localizedAttribute(goField, 'aria-label', "timeline.goToFrame", {});
      goMeta = element('span', form, 'tl-goto-meta');
      const submit = translatedElement(element('button', form, 'ui-button', say("timeline.goToFrameGo")), "timeline.goToFrameGo", {});
      submit.type = 'submit';
      submit.dataset.size = 'sm';
      form.addEventListener('submit', event => {
        event.preventDefault();
        const number = Math.round(Number(goField.value));
        if (!Number.isFinite(number)) return;
        goTo.hide('submit');
        run(() => host.goToFrame(number));
      });
      goTo = createPopover({...menuOptions(), anchor: readout, placement: 'top-start', title: say("timeline.goToFrame"), titleKey: "timeline.goToFrame", titleParams: {}, body: form,
        keyboardScope: true, className: 'tl-goto-popover'});
    }
    goField.max = String(total);
    goField.value = String(current);
    localizedText(goMeta, 'timeline.goToFrameOf', {total, seconds: (ctx.editor.totalTicks / fps).toFixed(2)});
    goTo.show();
    goField.select();
  }

  // Exact output-frame limits work in both views. Simple's selected cards
  // include their entire exposure when transferred through Use selection.
  let shownRange = '', playbackRangePopover = null, rangeFirst = null, rangeLast = null, rangeSelection = null, rangeTotal = null;
  function openPlaybackRange() {
    if (!host.timeline) return;
    if (!playbackRangePopover) {
      const form = element('form', null, 'tl-playback-range-form');
      form.noValidate = true;
      const fields = element('div', form, 'tl-playback-range-fields');
      const field = (key) => {
        const label = element('label', fields, 'ui-field');
        translatedElement(element('span', label, 'ui-field-label', say(key)), key);
        const input = element('input', label, 'ui-field-input');
        Object.assign(input, {type: 'number', min: '1', step: '1', required: true});
        localizedAttribute(input, 'aria-label', key);
        return input;
      };
      rangeFirst = field('timeline.playbackRangeFrom');
      rangeLast = field('timeline.playbackRangeTo');
      // One line under the fields: what the numbers count, and the selection as a shortcut to them.
      const meta = element('div', form, 'tl-playback-range-meta');
      rangeTotal = element('span', meta, 'tl-playback-range-help');
      rangeSelection = translatedElement(element('button', meta, 'ui-button', say('timeline.playbackRangeSelection')), 'timeline.playbackRangeSelection');
      rangeSelection.type = 'button';
      rangeSelection.dataset.size = 'sm';
      rangeSelection.dataset.variant = 'ghost';
      rangeSelection.addEventListener('click', () => {
        const selection = host.timeline?.selectedTimeRange;
        if (selection) applyPlaybackRange(playbackRangeFromFrames(selection.start + 1, selection.end, ctx.editor.totalTicks));
      });
      form.id = 'playback-range-form';
      const actions = element('div', null, 'tl-playback-range-actions');
      const entire = translatedElement(element('button', actions, 'ui-button', say('timeline.playbackRangeEntire')), 'timeline.playbackRangeEntire');
      entire.type = 'button';
      entire.dataset.variant = 'ghost';
      entire.addEventListener('click', () => applyPlaybackRange(null));
      const submit = translatedElement(element('button', actions, 'ui-button', say('timeline.playbackRangeApply')), 'timeline.playbackRangeApply');
      submit.type = 'submit';
      submit.setAttribute('form', form.id);
      submit.dataset.variant = 'primary';
      form.addEventListener('submit', event => {
        event.preventDefault();
        const range = playbackRangeFromFrames(rangeFirst.valueAsNumber, rangeLast.valueAsNumber, ctx.editor.totalTicks);
        if (range) applyPlaybackRange(range);
      });
      playbackRangePopover = createPopover({...menuOptions(), anchor: playbackLimits, placement: 'top-start', title: say('timeline.playbackRange'), titleKey: 'timeline.playbackRange', body: form, foot: actions,
        keyboardScope: true, className: 'tl-playback-range-popover'});
    }
    const {start, end} = normalizePlaybackRange(ctx.state.loopRange, ctx.editor.totalTicks);
    rangeFirst.max = rangeLast.max = String(Math.max(1, ctx.editor.totalTicks));
    rangeFirst.value = String(start + 1);
    rangeLast.value = String(end);
    localizedText(rangeTotal, 'timeline.playbackRangeTotal', {total: ctx.editor.totalTicks});
    rangeSelection.disabled = !host.timeline.selectedTimeRange;
    playbackRangePopover.show();
    rangeFirst.select();
  }
  function applyPlaybackRange(range) {
    run(() => host.setPlaybackRange(range));
    playbackRangePopover?.hide('apply');
  }

  // ---- Tier and workspace folds (the header's buttons carry the kit's display, so it hides them itself) ----
  const first = controls.querySelector('[data-action="first-frame"]');
  const previous = controls.querySelector('[data-action="previous-frame"]'), next = controls.querySelector('[data-action="next-frame"]');
  const workspace = document.querySelector('.workspace');
  let oneFrame = false, simple = false, slim = null;
  const title = toolbar.querySelector(':scope > .timeline-title'), rate = controls.querySelector(':scope > .fps-control');
  /** The slim bar names itself and says where the animation is at its start, so only playback is in the middle. */
  function placeReadout(pointer) {
    if (pointer) { start.prepend(title, readout, rate); controls.prepend(loop); play.after(playbackLimits); onion.after(rulerTools); }
    else { toolbar.prepend(title); play.after(next, loop); loop.after(playbackLimits, readout); controls.append(rate); end.prepend(rulerTools); }
  }
  function syncFolds() {
    // The pointer interface keeps its bar slim: stepping is on the keys (, and .), adding frames and music in the menus,
    // and the timeline has one mode. The touch interface, without keys, keeps those buttons.
    const pointer = document.documentElement.dataset.input !== 'touch';
    toolbar.toggleAttribute('data-slim', pointer);
    for (const node of [addFrame, previous, next, tall, zoomTools, menuButton]) setHidden(node, pointer);
    sizes.setShown(pointer);
    if (pointer !== slim) placeReadout(slim = pointer);
    const minimal = document.documentElement.dataset.tier === 'minimal', mode = workspace?.dataset.mode;
    for (const button of [first, audio]) setHidden(button, minimal || pointer);
    for (const button of [loop, playbackLimits]) setHidden(button, minimal && !pointer);
    // Without the timeline stylesheet the header keeps today's sizes, which leave no room for Timeline ⋯ at the
    // minimal width; its rows are the Animation menu's there (Last frame, the key jumps, and the folded buttons).
    if (!pointer) setHidden(menuButton, minimal && !styled);
    // In Simple, Edit together is the frame bar's switch (sheet-filmstrip.mjs), the same command and state.
    if (setHidden(range, simple || minimal || oneFrame || mode === 'rig' || mode === 'draw')) requestFold();
  }

  // ---- Folding ----
  let foldFrame = 0;
  function requestFold() {
    if (!foldFrame) foldFrame = requestAnimationFrame(fold);
  }
  function overflowing() { return toolbar.scrollWidth > toolbar.clientWidth + 0.5; }
  /** The fewest folded words that keep the three clusters apart (reads layout only on a resize or a change of words). */
  function fold() {
    foldFrame = 0;
    if (!toolbar.isConnected || !toolbar.clientWidth) return;
    const tier = document.documentElement.dataset.tier ?? 'wide';
    let count = 0;
    const steps = slim ? SLIM_FOLDS : HEADER_FOLDS, apply = () => setAttr(toolbar, 'data-fold', headerFolds(count, {tier, slim}).join(' ') || null);
    apply();
    while (overflowing() && count < steps.length) { count++; apply(); }
  }
  const resize = new ResizeObserver(() => requestFold());
  resize.observe(toolbar);
  // A tier change folds or restores controls without resizing the header, and so does a new language (the
  // root's lang changes before the words do; the fold measures them on the next frame).
  const tiers = new MutationObserver(() => { syncFolds(); requestFold(); });
  tiers.observe(document.documentElement, {attributes: true, attributeFilter: ['data-tier', 'data-input', 'lang']});
  if (workspace) tiers.observe(workspace, {attributes: true, attributeFilter: ['data-mode']});
  syncFolds();

  function setSimple(value) { if (value !== simple) { simple = value; syncFolds(); } }

  // ---- The touch timeline's action bar (touch/timeline-scrubber.mjs): a slot of its own in the header ----
  const actionsSlot = element('div', null, 'tl-actions');
  actionsSlot.dataset.slot = 'actions';
  actionsSlot.hidden = true;
  end.before(actionsSlot);
  let actions = null;

  // ---- What the components and the host tell the header ----
  let shownCel = false, shownReady = null;
  return {
    /** The mounted timeline's action bar (the touch interface's), or null to take it away. */
    setActions(node) {
      actions = node ?? null;
      replaceLocalized(actionsSlot, ...(actions ? [actions] : []));
      actionsSlot.hidden = !actions;
      toolbar.toggleAttribute('data-actions', Boolean(actions));
      requestFold();
    },
    get actions() { return actions; },
    /** Add frame's and Next copy's wrapper: an audio clip's selection hides them (audio-timeline.mjs). */
    frameTools: frameWrap,
    /** The zoom range for the mounted component (Advanced's frames or Simple's cards). */
    mount(timeline) {
      const simple = Boolean(timeline.strip);
      const range = timeline.zoomRange ?? FRAME_RANGE;
      setProp(zoom, 'min', String(range.min));
      setProp(zoom, 'max', String(range.max));
      this.setZoom(simple ? timeline.cardWidth : timeline.pxPerTick);
      setAttr(rulerTools, 'data-mode', simple ? 'simple' : 'advanced');
      if (simple) this.setNextCopy({shown: false});
      setSimple(simple);
      requestFold();
    },
    /** Add frame's state from the component: Blank frame on a drawing layer (Advanced), disabled on locked layers. */
    setAddFrame({blank = false, disabled = false} = {}) {
      const key = blank ? 'timeline.blankFrame' : 'timeline.addFrame';
      if (localizedText(addWord, key)) requestFold();
      localizedAttribute(addFrame, 'aria-label', blank ? key : 'timeline.addFrameName');
      localizedAttribute(addFrame, 'data-hotkey-title', key);
      setProp(addFrame, 'disabled', Boolean(disabled));
    },
    /** Next copy shows on a drawing layer in Advanced, as today's Next copied drawing. */
    setNextCopy({shown = false, disabled = false} = {}) {
      setHidden(cel, !shown);
      setProp(celMain, 'disabled', Boolean(disabled));
      setProp(celMore, 'disabled', Boolean(disabled));
      if (shown !== shownCel) { shownCel = shown; requestFold(); }
    },
    /** The zoom slider follows the component's zoom (its fill too). */
    setZoom(value) {
      setProp(zoom, 'value', String(value));
      const min = Number(zoom.min) || 0, max = Number(zoom.max) || 100;
      sizes.sync();
      setVar(zoom, '--_p', `${Math.round((Number(zoom.value) - min) / Math.max(1, max - min) * 1000) / 10}%`);
    },
    /** State the header shows from the app (the transport surface): Loop's pressed state. Writes nothing unchanged. */
    sync() {
      setAttr(loop, 'aria-pressed', String(Boolean(ctx.state.loop)));
      const active = Boolean(ctx.state.loopRange);
      setAttr(playbackLimits, 'data-active', active ? '' : null);
      setAttr(playbackLimits, 'aria-pressed', String(active));
      const key = active ? `${ctx.state.loopRange.startTick}-${ctx.state.loopRange.endTick}` : '';
      if (key !== shownRange) { shownRange = key; host.timeline?.update?.(); }
      localizedAttribute(playbackLimits, 'data-tooltip', 'timeline.rangeTip');
    },
    /** Edit together (#range-edit): never on a one-frame file; its word shows while it applies, so the fold may change. */
    setEditTogether({oneFrame: single = false, ready = false} = {}) {
      if (single !== oneFrame) { oneFrame = single; syncFolds(); }
      if (ready !== shownReady) { shownReady = ready; requestFold(); }
    },
    /** The shell (dock-host.mjs), for Timeline ⋯ › Default height. */
    attach(value) { shell = value; },
    /** Go to frame, from the readout or a command. */
    openGoToFrame,
    openPlaybackRange,
    /** The range as the ruler shows it, and a drag of its brackets. */
    playbackRange: () => ctx.state.loopRange,
    playing: () => ctx.state.playing,
    setPlaybackRange: applyPlaybackRange,
    closePlaybackRange: () => { formerRange = null; playbackRangePopover?.hide('timeline-reset'); },
    /** The layers' height, from the edge of a layer's name. */
    setRowHeight: value => host.setRowHeight?.(value),
  };
}
