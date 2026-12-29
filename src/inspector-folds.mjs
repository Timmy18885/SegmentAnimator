/**
 * The Properties panel's section bars fold with a click in the pointer interface (docs/CLASSIC-INTERFACE.md). Which are
 * folded is kept per section, for every selection and the next time the app opens. Sections that already open and
 * close (`[data-collapsible]`) keep their own switch.
 */
import {setAttr} from './ui/dom-write.mjs';

const KEY = 'segmentanimator.inspector-folds';

export function installInspectorFolds(root, {storage = globalThis.localStorage} = {}) {
  let folded = new Set();
  try { folded = new Set(JSON.parse(storage?.getItem(KEY) ?? '[]')); } catch { /* nothing readable stored: all open */ }
  const sections = () => root.querySelectorAll(':scope > .ui-section[data-section]:not([data-collapsible])');
  const sync = () => { for (const section of sections()) setAttr(section, 'data-folded', folded.has(section.dataset.section) ? '' : null); };
  root.addEventListener('click', event => {
    if (document.documentElement.dataset.input === 'touch') return;
    const head = event.target.closest?.('.ui-section-head'), section = head?.closest('.ui-section[data-section]:not([data-collapsible])');
    if (!section || event.target.closest('button, input, select, label, a')) return;
    const id = section.dataset.section;
    if (!folded.delete(id)) folded.add(id);
    try { storage?.setItem(KEY, JSON.stringify([...folded])); } catch { /* storage full or unavailable */ }
    sync();
  });
  new MutationObserver(sync).observe(root, {childList: true});
  sync();
  return {sync};
}
