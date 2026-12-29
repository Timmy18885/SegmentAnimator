/**
 * The Window menu: every panel as a check that shows or folds it, where the timeline and the tool bar sit (the places
 * their own menus list, shell/dock-tabs.mjs), then Focus mode and Layout…. Rows only: app-menus.mjs opens them.
 */
import {t as interfaceText} from './localization.mjs';

const text = (labelKey, rest) => ({label: interfaceText(labelKey), labelKey, ...rest});

/** `panels`: the panel rows; `docks`: the dock tabs' API (or null before the shell); `commands`: the menu's own commands. */
export function windowMenuItems({panels, docks, commands}) {
  const places = docks ? [
    text('app.timeline', {icon: 'timeline', submenu: docks.menuItems('timeline').slice(0, -1).filter((item, index, all) => item || (index > 0 && index < all.length - 1))}),
    text('dockTabs.tools', {icon: 'cursor', submenu: docks.menuItems('tools')}),
    null,
  ] : [];
  return [...panels, null, ...places, ...commands];
}

/**
 * Open recent as a submenu of the last files. The list lives in the main process, so `refresh()` reads it ahead: when the
 * menus are made and whenever the pointer or the keyboard comes to them. Returns {refresh(), rows()}.
 */
export function createRecentFiles({desktop, open, showAll}) {
  let files = [];
  const refresh = () => { desktop?.listRecentFiles?.().then(list => { files = list ?? []; }, () => {}); };
  refresh();
  return {
    refresh,
    rows: () => [
      ...(files.length ? files.slice(0, 10).map(file => ({label: file.name, icon: 'file', title: file.directory, disabled: Boolean(file.missing), run: () => open(file.id)}))
        : [text('appDialogs.noRecentFiles', {disabled: true})]),
      null,
      text('app.allRecentFiles', {icon: 'clock', disabled: !files.length, run: showAll}),
    ],
  };
}
