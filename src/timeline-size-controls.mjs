/**
 * The timeline's size in its header: one small button that opens two sliders side by side, Layer height and Frame
 * width, as a mixer's faders. A double click on a slider restores its default and the wheel over it moves it. The
 * height is a setting (`timelineRowHeight`); the width is the grid's zoom (layer-timeline.mjs setZoom).
 */
import {createPopover} from './ui/ui-popover.mjs';
import {icon} from './icons.mjs';
import {setAttr, setHidden, setProp, setText, setVar} from './ui/dom-write.mjs';
import {appendLocalized, localizedAttribute, localizedMarkup} from './localization-bindings.mjs';
import {ROW, ROW_RANGE} from './timeline-rows.mjs';

/** The grid's width per frame at the start, in px (layer-timeline.mjs). */
const FRAME_WIDTH = 14;
const LABEL = 'timeline.size';

/** `parent` takes the button (before `before`); `timeline()` is the mounted component. Returns {setShown, sync}. */
export function createSizeControls({parent, before, iconButton, menuOptions, say, timeline, rowHeight, setRowHeight}) {
  const button = iconButton(parent, 'stretch-both', say(LABEL), {size: 'sm'}), body = document.createElement('div');
  parent.insertBefore(button, before);
  button.classList.add('tl-size');
  localizedAttribute(button, 'aria-label', LABEL);
  localizedAttribute(button, 'data-tooltip', LABEL);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  body.className = 'tl-size-body';
  const slider = ({name, key, className, range, read, write, initial}) => {
    const column = document.createElement('div'), input = document.createElement('input'), output = document.createElement('output'), glyph = document.createElement('span');
    column.className = `tl-size-column ${className}`;
    localizedAttribute(column, 'data-tooltip', key);
    input.type = 'range';
    input.className = 'ui-slider tl-size-slider';
    input.setAttribute('aria-orientation', 'vertical');
    localizedAttribute(input, 'aria-label', key);
    localizedMarkup(glyph, icon(name));
    appendLocalized(column, glyph, input, output);
    appendLocalized(body, column);
    const sync = () => {
      const {min, max, step = 1} = range(), value = read();
      for (const [prop, content] of [['min', min], ['max', max], ['step', step], ['value', value]]) setProp(input, prop, String(content));
      setVar(input, '--_p', `${Math.round((value - min) / Math.max(1, max - min) * 1000) / 10}%`);
      setText(output, String(Math.round(value)));
    };
    const set = value => { const {min, max} = range(); write(Math.max(min, Math.min(max, value))); sync(); };
    input.addEventListener('input', () => set(input.valueAsNumber));
    input.addEventListener('dblclick', () => set(initial));
    column.addEventListener('wheel', event => {
      event.preventDefault();
      const {step = 1} = range();
      set(read() + (event.deltaY < 0 ? step : -step));
    }, {passive: false});
    return {input, sync};
  };
  const sliders = [
    slider({name: 'stretch-vertical', key: 'timeline.layerHeight', className: 'tl-layer-height', range: () => ROW_RANGE, read: rowHeight, write: setRowHeight, initial: ROW}),
    slider({name: 'stretch-horizontal', key: 'timeline.frameWidth', className: 'tl-frame-width', range: () => timeline()?.zoomRange ?? {min: 1, max: 36},
      read: () => timeline()?.pxPerTick ?? FRAME_WIDTH, write: value => timeline()?.setZoom?.(value), initial: FRAME_WIDTH}),
  ];
  const syncAll = () => { for (const {sync} of sliders) sync(); };
  let popover = null;
  button.addEventListener('click', () => {
    if (popover?.isOpen) return popover.hide('toggle');
    syncAll();
    popover ??= createPopover({...menuOptions(), anchor: button, placement: 'top', label: say(LABEL), labelKey: LABEL, body, keyboardScope: true, className: 'tl-size-popover',
      onOpen: () => setAttr(button, 'aria-expanded', 'true'), onClose: () => setAttr(button, 'aria-expanded', 'false')});
    popover.show();
    sliders[0].input.focus({preventScroll: true});
  });
  return {
    setShown(shown) { setHidden(button, !shown); if (!shown) popover?.hide('hidden'); },
    /** The sizes changed elsewhere (Ctrl + wheel, Settings): the open sliders follow. */
    sync() { if (popover?.isOpen) syncAll(); },
  };
}
