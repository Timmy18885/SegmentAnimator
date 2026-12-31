/**
 * The window buttons of a panel group (dock-host.mjs), at the end of its header: float it, float it and pin it, fold it
 * to icons (the timeline to its bar, where the same button opens it again); on a floating window, pin it (it stays in front and where it is), fold it to its icons and dock it back.
 * A folded floating window shows its panels as icons, one press away. The pointer interface only (features/panels.css
 * hides them from touch, whose sheets have their own controls).
 */
import {icon} from '../icons.mjs';
import {localizedAttribute, localizedMarkup} from '../localization-bindings.mjs';
import {setAttr, setHidden} from '../ui/dom-write.mjs';

const TOOLS = Object.freeze([
  {id: 'float', glyph: 'layout', docked: 'dockTabs.float'},
  {id: 'pin', glyph: 'pin', docked: 'dockTabs.floatPinned', float: 'dockTabs.pin'},
  {id: 'fold', glyph: 'minus', docked: 'dockTabs.collapse', float: 'dockTabs.collapse'},
  {id: 'dock', glyph: 'panel-right', float: 'dockTabs.dockBack'},
]);

/** `workspace`: the host's arrangement API; `glyphOf(id)` and `nameKeyOf(id)` describe a panel. Returns {sync(element, group, place)}. */
export function createIslandTools({document: doc, workspace, show, glyphOf, nameKeyOf, signal}) {
  const bars = new WeakMap();
  function run(command, state) {
    const {group, active, float, pinned} = state;
    if (command === 'float') workspace.float(active);
    else if (command === 'dock') workspace.dockFloat(float);
    else if (command === 'fold') workspace.collapse(group);
    else if (float) workspace.pinFloat(float, !pinned);
    else { workspace.float(active); workspace.pinPanel(active, true); }
  }
  function barOf(element) {
    let bar = bars.get(element);
    if (bar) return bar;
    const node = doc.createElement('div');
    node.className = 'shell-island-tools';
    bar = {node, state: null, buttons: new Map(), icons: new Map()};
    for (const {id, glyph} of TOOLS) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'ui-icon-button';
      button.dataset.size = 'sm';
      button.dataset.islandTool = id;
      localizedMarkup(button, icon(glyph));
      button.addEventListener('click', event => { event.stopPropagation(); run(id, bar.state); }, {signal});
      node.append(button);
      bar.buttons.set(id, button);
    }
    bars.set(element, bar);
    return bar;
  }
  /** `state`: {group, tabs, active, float?, pinned?, collapsed?}. `home`: where the bar goes (the element's own end without one). */
  function sync(element, state, home = element) {
    const bar = barOf(element);
    bar.state = state;
    if (bar.node.parentElement !== home) home.append(bar.node);
    const folded = Boolean(state.float && state.collapsed);
    for (const {id, docked, float} of TOOLS) {
      const button = bar.buttons.get(id), key = state.float ? float : docked;
      setHidden(button, !key || folded);
      const closed = id === 'fold' && state.collapsed && !state.float;
      if (key) for (const attribute of ['aria-label', 'data-tooltip']) localizedAttribute(button, attribute, id === 'pin' && state.pinned ? 'dockTabs.unpin' : closed ? 'dockTabs.expand' : key);
      // A group that keeps its header while collapsed shows which way the button goes.
      if (id === 'fold' && state.foldable && button.dataset.glyph !== String(closed)) { button.dataset.glyph = String(closed); localizedMarkup(button, icon(closed ? 'unfold-vertical' : 'fold-vertical')); }
      if (id === 'fold') setAttr(button, 'aria-expanded', state.float ? null : String(!closed));
      if (id === 'pin') setAttr(button, 'aria-pressed', state.float ? String(Boolean(state.pinned)) : null);
    }
    // Folded: an icon per panel that opens the window again on that panel.
    const wanted = folded ? state.tabs : [];
    for (const [id, button] of bar.icons) if (!wanted.includes(id)) { button.remove(); bar.icons.delete(id); }
    for (const id of wanted) {
      if (bar.icons.has(id)) continue;
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'ui-icon-button';
      button.dataset.islandIcon = id;
      localizedMarkup(button, icon(glyphOf(id)));
      const key = nameKeyOf(id);
      if (key) for (const attribute of ['aria-label', 'data-tooltip']) localizedAttribute(button, attribute, key);
      button.addEventListener('click', event => { event.stopPropagation(); show(id); }, {signal});
      bar.icons.set(id, button);
      bar.node.append(button);
    }
  }
  return {sync};
}
