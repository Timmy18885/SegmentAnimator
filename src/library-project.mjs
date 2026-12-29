/**
 * What the Library panel adds around the saved assets (user-library.mjs) in the pointer interface, in place of the tool
 * bar's Add button: a preview on top of what is selected, the folder In this project with the figures already in the
 * file (AssetLibrary's rows, one line each), and along the bottom the buttons that add something new.
 * The touch interface keeps the Add menu and hides these parts (features/library.css).
 */
import {AssetLibrary} from './asset-library.mjs';
import {icon} from './icons.mjs';
import {appendLocalized, connectTranslations, localizedAttribute, localizedMarkup, localizedText, messageAttributes, messageHTML} from './localization-bindings.mjs';
import {setAttr} from './ui/dom-write.mjs';

const PREVIEW = {width: 512, height: 256};
/** The commands along the bottom; each is the app's own ([data-action]). */
const NEW = Object.freeze([['add-figure', 'person', 'app.stickFigure'], ['add-text', 'text', 'app.text'], ['import-sprite', 'image', 'app.image'],
  ['import', 'import', 'app.importFigures'], ['movieclip-new', 'frame', 'app.movieclip']]);

/** `library`: the UserLibrary; `onAdd(id)` puts a project figure in the scene; `view`: {get(), set('list' | 'grid')}. */
export function installProjectLibrary(library, {onAdd, onError, view}) {
  const root = library.container, head = root.querySelector('.library-head');
  const pane = document.createElement('div');
  pane.className = 'library-preview';
  localizedMarkup(pane, `<canvas width="${PREVIEW.width}" height="${PREVIEW.height}" aria-hidden="true"></canvas><span class="library-preview-name"></span>`);
  const folder = document.createElement('details');
  folder.className = 'library-project';
  folder.open = true;
  localizedMarkup(folder, `<summary>${icon('folder')}<span ${messageAttributes('userLibrary.inThisProject', {})}>${messageHTML('userLibrary.inThisProject', {})}</span><span class="library-project-count"></span></summary><div class="library-project-list"></div>`);
  head.after(pane, folder);
  const bar = document.createElement('div');
  bar.className = 'library-new';
  bar.setAttribute('role', 'toolbar');
  localizedAttribute(bar, 'aria-label', 'userLibrary.addNew');
  for (const [command, glyph, labelKey] of NEW) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ui-icon-button';
    button.dataset.size = 'sm';
    button.dataset.action = command;
    localizedMarkup(button, icon(glyph));
    localizedAttribute(button, 'aria-label', labelKey);
    localizedAttribute(button, 'data-tooltip', labelKey);
    bar.append(button);
  }
  root.querySelector('.library-foot').prepend(bar);

  // List or grid for the saved assets.
  const layout = document.createElement('button');
  layout.type = 'button';
  layout.className = 'ui-icon-button library-view';
  layout.dataset.size = 'sm';
  root.querySelector('[data-library-menu]').before(layout);
  function setView(value) {
    setAttr(root, 'data-view', value);
    const key = value === 'list' ? 'userLibrary.showGrid' : 'userLibrary.showList';
    localizedMarkup(layout, icon(value === 'list' ? 'grid' : 'list'));
    localizedAttribute(layout, 'aria-label', key);
    localizedAttribute(layout, 'data-tooltip', key);
  }
  layout.addEventListener('click', () => { const value = root.dataset.view === 'list' ? 'grid' : 'list'; view.set(value); setView(value); });
  setView(view.get());
  for (const node of [pane, folder, bar]) connectTranslations(node);

  // The preview: the picture of the row or card selected last, or under the pointer.
  const canvas = pane.querySelector('canvas'), name = pane.querySelector('.library-preview-name');
  function show(picture, text, matte = '') {
    const context = canvas.getContext('2d'), {width, height} = canvas;
    context.clearRect(0, 0, width, height);
    name.textContent = text ?? '';
    pane.style.setProperty('--library-matte', matte);
    const w = picture?.naturalWidth ?? picture?.width, h = picture?.naturalHeight ?? picture?.height;
    setAttr(pane, 'data-empty', w ? null : '');
    if (!w || !h) return;
    const scale = Math.min((width - 16) / w, (height - 16) / h);
    context.drawImage(picture, (width - w * scale) / 2, (height - h * scale) / 2, w * scale, h * scale);
  }
  show(null);
  const showCard = card => { if (card) show(card.querySelector('.library-thumbnail img'), card.querySelector('.library-name')?.textContent, card.style.getPropertyValue('--library-matte')); };
  library.onPreview = showCard;
  const showRow = target => { const row = target.closest?.('.styk-asset-row'); if (row) show(row.querySelector('.styk-asset-preview canvas'), row.querySelector('.styk-asset-name')?.textContent, '#d9dbde'); };

  // With nothing chosen yet, the figure selected in the scene, once its picture is drawn.
  function showSelected() {
    const row = pane.hasAttribute('data-empty') && folder.querySelector('.styk-asset-row[aria-selected="true"]');
    if (row && row.querySelector('.styk-asset-preview canvas')) showRow(row);
  }

  const assets = new AssetLibrary(folder.querySelector('.library-project-list'), {onAdd, onError, rowHeight: 30, pictureSize: 128, maxPreviews: 48, onRender: showSelected});
  for (const type of ['pointerover', 'focusin']) {
    folder.addEventListener(type, event => showRow(event.target));
    library.grid.addEventListener(type, event => showCard(library.cardFrom(event.target)));
  }
  folder.addEventListener('toggle', () => assets.render());
  appendLocalized(root, root.querySelector('.library-foot'));
  return {
    assets,
    update(figures, options) {
      assets.setVisible(Boolean(library.visible));
      assets.update(figures, options);
      const count = figures?.length ?? 0;
      folder.style.setProperty('--library-project-rows', String(Math.min(5, Math.max(1, count))));
      localizedText(folder.querySelector('.library-project-count'), 'counts.figures', {count});
    },
  };
}
