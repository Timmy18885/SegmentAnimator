/**
 * The line beside the pointer over the timeline: what a press there does (after a moment, so it never follows the pointer
 * around) and, during a drag, what it will leave ("12 → 18 frames"). One element for the window; nothing to focus.
 */
import {localizedText} from './localization-bindings.mjs';

const REST = 350;

/** Returns {hover(hint, event), say(message, event), hide(), destroy()}; a message is [key, params], a hint [title, note]. */
export function createTimelineHints(doc = document) {
  const node = doc.createElement('div'), title = doc.createElement('b'), note = doc.createElement('span');
  node.className = 'timeline-hint';
  node.setAttribute('aria-hidden', 'true');
  node.hidden = true;
  node.append(title, note);
  doc.body.append(node);
  let shown = '', timer = 0;
  const write = ([key, params = {}], detail) => { localizedText(title, key, params); note.hidden = !detail; if (detail) localizedText(note, detail[0], detail[1] ?? {}); };
  const place = ({clientX, clientY}) => {
    node.hidden = false;
    const {offsetWidth: width, offsetHeight: height} = node, {innerWidth, innerHeight} = doc.defaultView;
    node.style.left = `${Math.max(4, Math.min(clientX + 14, innerWidth - width - 6))}px`;
    node.style.top = `${clientY + 20 + height > innerHeight - 4 ? clientY - height - 12 : clientY + 20}px`;
  };
  const hide = () => { clearTimeout(timer); if (!shown && node.hidden) return; shown = ''; node.hidden = true; };
  return {
    hover(hint, event) {
      const key = hint ? JSON.stringify(hint) : '';
      if (key === shown) return;
      const open = !node.hidden;
      hide();
      if (!key) return;
      shown = key;
      const show = () => { write(...hint); place(event); };
      if (open) show(); else timer = setTimeout(show, REST);
    },
    say(message, event) {
      if (!message) return;
      clearTimeout(timer);
      shown = 'drag';
      write(message); place(event);
    },
    hide,
    destroy() { clearTimeout(timer); node.remove(); },
  };
}
