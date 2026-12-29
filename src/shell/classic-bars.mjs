/**
 * The pointer interface's two extra rows (docs/CLASSIC-INTERFACE.md): the options bar under the menus (`.band-options`:
 * the tool in use and what it does, then Undo, Redo, Save and Export) and the status bar along the window's bottom
 * (`.statusbar`). The markup is index.html's; this module moves the band's buttons into the options bar, or back into
 * the band for the touch interface, and repeats the tool's name and hint, which the app already keeps in
 * #tool-context and #viewport-hint.
 */
import {localizedMarkup} from '../localization-bindings.mjs';
import {setHidden, setText} from '../ui/dom-write.mjs';

const MOVED = '.band-history, .band-save, .shell-sheet-button, .band-export, .band-cancel, .band-testrig, .band-done';

export function installClassicBars(doc = document) {
  const band = doc.querySelector('.titlebar'), options = band?.querySelector('.band-options'), status = doc.querySelector('.statusbar');
  if (!options) return null;
  const home = band.querySelector('.band-end'), end = options.querySelector('.band-options-end'), controls = doc.getElementById('window-controls');
  const [glyph, name, hint] = ['icon', 'name', 'hint'].map(part => options.querySelector(`.band-tool-${part}`));
  const context = doc.getElementById('tool-context'), help = doc.getElementById('viewport-hint'), workspace = doc.querySelector('.workspace');
  const buttons = [...band.querySelectorAll(MOVED)];
  let shown = null;

  function place() {
    const touch = doc.documentElement.dataset.input === 'touch';
    if (touch) controls.before(...buttons); else end.append(...buttons);
    setHidden(options, touch);
    setHidden(status, touch);
  }
  function sync() {
    setText(name, context?.textContent.trim() ?? '');
    // Draw's tools explain themselves in their own options; the canvas hint is the pose tools'.
    setText(hint, workspace?.dataset.mode === 'draw' ? '' : help?.textContent.trim() ?? '');
    const art = doc.querySelector('.tool-dock [data-tool].active > svg');
    if (art && art.outerHTML !== shown) { shown = art.outerHTML; localizedMarkup(glyph, shown); }
  }
  const watch = new MutationObserver(sync);
  for (const node of [context, help]) if (node) watch.observe(node, {childList: true, characterData: true, subtree: true});
  if (workspace) watch.observe(workspace, {attributes: true, attributeFilter: ['data-mode']});
  new MutationObserver(place).observe(doc.documentElement, {attributes: true, attributeFilter: ['data-input']});
  place();
  sync();
  return {place, sync, home};
}
