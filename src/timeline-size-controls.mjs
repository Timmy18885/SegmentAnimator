/**
 * Layer height and Frame width in the timeline's header: two small buttons, each with a slider that opens over it, as
 * a player's volume does. The wheel over a button moves its size without opening it, and a double click restores the
 * default. The height is a setting (`timelineRowHeight`); the width is the grid's zoom (layer-timeline.mjs setZoom).
 */
import {createPopover} from './ui/ui-popover.mjs';
import {setAttr, setHidden, setProp, setText, setVar} from './ui/dom-write.mjs';
import {appendLocalized, localizedAttribute} from './localization-bindings.mjs';
import {ROW, ROW_RANGE} from './timeline-rows.mjs';

/** The grid's width per frame at the start, in px (layer-timeline.mjs). */
const FRAME_WIDTH = 14;

/** `parent` takes the buttons (before `before`); `timeline()` is the mounted component. Returns {setShown, sync}. */
export function createSizeControls({parent, before, iconButton, menuOptions, say, timeline, rowHeight, setRowHeight}) {
  const control = ({name, key, className, range, read, write, initial}) => {
    const button = iconButton(parent, name, say(key), {size: 'sm'});
    parent.insertBefore(button, before);
    button.classList.add('tl-size', className);
    localizedAttribute(button, 'aria-label', key);
    localizedAttribute(button, 'data-tooltip', key);
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');
    const body = document.createElement('div'), input = document.createElement('input'), output = document.createElement('output');
    body.className = 'tl-size-body';
    input.type = 'range';
    input.className = 'ui-slider tl-size-slider';
    input.setAttribute('aria-orientation', 'vertical');
    localizedAttribute(input, 'aria-label', key);
    appendLocalized(body, input, output);
    let popover = null;
    const open = () => popover ??= createPopover({...menuOptions(), anchor: button, placement: 'top', label: say(key), labelKey: key, body, keyboardScope: true, className: 'tl-size-popover',
      onOpen: () => setAttr(button, 'aria-expanded', 'true'), onClose: () => setAttr(button, 'aria-expanded', 'false')});
    const sync = () => {
      const {min, max, step = 1} = range(), value = read();
      for (const [prop, content] of [['min', min], ['max', max], ['step', step], ['value', value]]) setProp(input, prop, String(content));
      setVar(input, '--_p', `${Math.round((value - min) / Math.max(1, max - min) * 1000) / 10}%`);
      setText(output, String(Math.round(value)));
    };
    const set = value => { const {min, max} = range(); write(Math.max(min, Math.min(max, value))); sync(); };
    button.addEventListener('click', () => { if (popover?.isOpen) return popover.hide('toggle'); sync(); open().show(); input.focus({preventScroll: true}); });
    button.addEventListener('dblclick', () => set(initial));
    input.addEventListener('input', () => set(input.valueAsNumber));
    input.addEventListener('dblclick', () => set(initial));
    for (const node of [button, body]) node.addEventListener('wheel', event => {
      event.preventDefault();
      const {step = 1} = range();
      set(read() + (event.deltaY < 0 ? step : -step));
    }, {passive: false});
    return {button, sync, get isOpen() { return Boolean(popover?.isOpen); }, hide() { popover?.hide('hidden'); }};
  };
  const controls = [
    control({name: 'stretch-vertical', key: 'timeline.layerHeight', className: 'tl-layer-height', range: () => ROW_RANGE, read: rowHeight, write: setRowHeight, initial: ROW}),
    control({name: 'stretch-horizontal', key: 'timeline.frameWidth', className: 'tl-frame-width', range: () => timeline()?.zoomRange ?? {min: 1, max: 36},
      read: () => timeline()?.pxPerTick ?? FRAME_WIDTH, write: value => timeline()?.setZoom?.(value), initial: FRAME_WIDTH}),
  ];
  return {
    setShown(shown) { for (const control of controls) { setHidden(control.button, !shown); if (!shown) control.hide(); } },
    /** The sizes changed elsewhere (Ctrl + wheel, Settings): an open slider follows. */
    sync() { for (const control of controls) if (control.isOpen) control.sync(); },
  };
}
