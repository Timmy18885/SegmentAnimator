# The classic interface

SegmentAnimator's look and timeline, in the spirit of Flash CS6, Adobe Animate and Tahoma2D. It is the interface
for a mouse or a pen. The touch interface (`:root[data-input="touch"]`) keeps StykAnimate's controls, described in
[TOUCH.md](TOUCH.md): what a bar loses here stays there. Where an older document or `docs/design/` differs for the
pointer interface, this file is right.

## Style

- Flat grey surfaces with square corners, 1px gutters and no gaps round the panels (`src/styles/tokens.css`,
  `src/styles/features/classic.css`). The dark theme leads; the light one is a mid grey.
- The band is 38px (36px compact) and holds the menus: File, Edit, View, Animation, Window and Help. Joint commands
  are a submenu of Edit. **Window** (`src/window-menu.mjs`) shows and hides the panels and moves the tool bar.
  **File > Open recent** is a submenu (`createRecentFiles`).
- The tool bar docks flush on any of the stage's four sides (`TOOL_SIDES`), by its handle, its menu or Window. While
  a figure is selected, its commands follow the tools (`.rail-figure`: flip, order, duplicate, delete).
- A panel group's header ends with its window buttons (`src/shell/island-tools.mjs`): float or dock back, pin and
  fold. A pinned window stays in front and can't be moved or resized (`pinFloat`). A folded one is its panels' icons.
- The panels' column takes the whole height, with Properties and Effects over the Library, and the timeline sits under
  the stage (`dock-workspaces.mjs`). A saved arrangement from before keeps its own.
- Windows live inside the main window. Separate system windows are not built yet.

## Timeline

- One mode. `timelineMode` always normalizes to `advanced`; the scene cards (`sheet-filmstrip.mjs`) remain only for
  documents and tests that use them directly.
- The bar holds Play, Loop, Edit together, the time and frame rate in the middle, then the row height, the frame
  width and Fit; onion skin and Timeline ⋯ at the end. Everything else lives in the menus and keys: `,` and `.` step
  a frame, A adds a key.
- `src/timeline-size-controls.mjs`: **Layer height** and **Frame width** are icons that open a slider, like a volume
  button. The wheel over them works too, and a double-click resets. The height is the `timelineRowHeight` setting,
  `ROW_RANGE` (24 to 84px, 40 by default).
- `src/layer-thumbnails.mjs` draws the picture beside a layer's name: its front figure on the frame, or its drawing.
  One is drawn at a time, a moment after an edit, by the preview worker the Library uses.
- Bars are square and tinted with the layer's colour, a muted slate until one is chosen.
- `src/timeline-marks.mjs` paints the **easing curve** between two poses of a selected or hovered span (one click
  opens the easing editor) and the strip of **fixed onion frames** on a layer.
- Layer commands are in the layer's ⋯ button and its right-click menu. The + menu makes figure, drawing and **music**
  layers; tracks show as soon as a document has them.

## Onion skin

- **Relative** is Before and After, set in the onion panel; nothing on the ruler moves it.
- **Fixed** frames stay whatever the playhead does. One click on a layer's fixed strip, or the ruler's right-click
  menu, fixes one frame; dragging never fixes more. They last for the session, are cleared with the document
  (`OnionController.fixed`) and reach the engine as `onionFixed` (`onion_skins.rs` `fixed`).

## Library

`src/library-project.mjs` adds the preview on top, the **In this project** folder (what the document already uses,
ready to place again) and the list or grid switch (`libraryView`, list by default). It takes over from the tool bar's
+ button. Saved items stay in My library's own folders.

## Keys

`,` and `.` step a frame. Ctrl+P shows and hides the joints (Shift+J too). Commands are searched with Ctrl+Shift+P or
F1. Saved default keys migrate; custom keys stay.

## Tests

`tests/timeline-marks.test.mjs`, `tests/layer-thumbnails.test.mjs`, `tests/dock-model.test.mjs`, `tests/layout-solver.test.mjs`,
`tests/onion-skins.test.mjs`, `tests/onion-controller.test.mjs`, `tests/hotkeys.test.mjs` and
`tests/shell-contract.test.mjs` cover this. The browser and desktop checks (`*.browser.mjs`, `*.desktop.mjs`, not part
of `npm test`) were written for StykAnimate's interface: those that press Simple or Advanced, the range markers or the
old header buttons need their steps updated before they pass here.
