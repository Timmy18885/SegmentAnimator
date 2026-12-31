# The classic interface

SegmentAnimator's look and timeline, in the spirit of Flash CS6, Adobe Animate and Tahoma2D. It is the interface
for a mouse or a pen. The touch interface (`:root[data-input="touch"]`) keeps StykAnimate's controls, described in
[TOUCH.md](TOUCH.md): what a bar loses here stays there. Where an older document or `docs/design/` differs for the
pointer interface, this file is right.

## Style

- Flat grey surfaces with square corners, 1px gutters and no gaps round the panels (`src/styles/tokens.css`,
  `src/styles/features/classic.css`). The dark theme leads; the light one is a mid grey.
- The band has two rows. The first (32px) holds the menus, the project tabs and, at its end, the three workspaces: File,
  Edit, View, Animation, Window and Help. The second (36px) is the options bar (`src/shell/classic-bars.mjs`): the tool in
  use and its hint, then Undo, Redo, Save and Export. The status bar (`.statusbar`, 24px) runs along the window's bottom. Joint commands
  are a submenu of Edit. **Window** (`src/window-menu.mjs`) shows and hides the panels and moves the tool bar.
  **File > Open recent** is a submenu (`createRecentFiles`).
- The tool bar docks flush on any of the stage's four sides (`TOOL_SIDES`), by its handle, its menu or Window. While
  a figure is selected, its commands follow the tools (`.rail-figure`: flip, order, duplicate, delete). For any other
  selection (a joint, Build's figure or part, the camera, a motion clip) Properties' quick actions take that place
  (`.rail-props`, `src/inspector-header.mjs`), as glyphs; Properties keeps the values. Build adds only **Whole branch**.
- A panel group's header ends with its window buttons (`src/shell/island-tools.mjs`): float or dock back, pin and
  fold. A pinned window stays in front and can't be moved or resized (`pinFloat`). A folded one is its panels' icons.
- The panels' column takes the whole height, with Properties and Effects over the Library, and the timeline sits under
  the stage (`dock-workspaces.mjs`). A saved arrangement from before keeps its own.
- The interface's percentage is relative to the screen (`uiScaleBase`, `src/ui-scale.mjs`): 100% fills the same share of
  every display, what StykAnimate shows at 80% on 1920 x 1080. A small screen stops shrinking while its texts are
  readable (`UI_SCALE_LEGIBLE`). There is no automatic scale; touch keeps the full size. Older settings are migrated
  (`SETTINGS_REVISION`, `src/settings.mjs`).
- There is no Home page: the app opens on the editor. Help > Tutorials lists the lessons, and File > Open recent the files.
- The wheel zooms the canvas; Settings > Canvas has the other gesture.
- Windows live inside the main window. Separate system windows are not built yet.

## Timeline

- One mode. `timelineMode` always normalizes to `advanced`; the scene cards (`sheet-filmstrip.mjs`) remain only for
  documents and tests that use them directly.
- The bar starts with its name, the frame, the time and the frame rate; Loop, Play and the playback range are in the
  middle; the size button, Fit, auto key, onion skin and Timeline ⋯ at the end. Everything else lives in the menus and keys: `,` and `.` step
  a frame, A adds a key.
- `src/timeline-size-controls.mjs`: one button opens two sliders side by side, **Layer height** and **Frame width**.
  The wheel over a slider moves it and a double click resets it. The height is the `timelineRowHeight` setting,
  `ROW_RANGE` (24 to 84px, 40 by default).
- **Playback range**: its button switches it on over the selected frames, or the whole animation, and off again. While
  on, the ruler shows a tinted band between two blue brackets to drag (`src/timeline-ruler-marks.mjs`). A right click on
  the button opens the exact frames.
- Drawing layers show a frame nobody made as an empty cell ([DRAWING.md](DRAWING.md)): making or deleting one drawing never
  stretches another.
- `src/layer-thumbnails.mjs` draws the picture beside a layer's name: its front figure on the frame, or its drawing.
  One is drawn at a time, a moment after an edit, by the preview worker the Library uses.
- Bars are square and tinted with the layer's colour, a muted slate until one is chosen, with that colour along their
  top. A diamond is a pose that moves on to the next (a line joins them), a dot a held one, and a small box marks the last
  frame of a hold (`paintExposureMarks`). The frame grid shows behind them.
- A layer's row reads eye, lock, colour, picture, name and ⋯; the column starts 280px wide.
- `src/timeline-marks.mjs` paints the **easing curve** between two poses of a selected or hovered span (one click
  opens the easing editor) and the strip of **fixed onion frames** on a layer.
- Layer commands are in the layer's ⋯ button and its right-click menu. The + menu makes figure, drawing and **music**
  layers; tracks show as soon as a document has them.

## Performance mode

A gauge button beside the zoom. While it is on it is lit and shows its name ([PERFORMANCE-MODE.md](PERFORMANCE-MODE.md)).

## Onion skin

- **Relative** is Before and After: two brackets on the ruler, red and green, dragged to show more or fewer frames
  (`timeline-ruler-marks.mjs`), or the onion panel. They step aside while the animation plays.
- **Fixed** frames stay whatever the playhead does. One click on a layer's fixed strip, or the ruler's right-click
  menu, fixes one frame; dragging never fixes more. They last for the session, are cleared with the document
  (`OnionController.fixed`) and reach the engine as `onionFixed` (`onion_skins.rs` `fixed`).

## Build

A click on a joint or on a limb's body selects the whole rigid part, as in Pivot: the moving segment and the static
ones fixed to it (`rigidPart`, `src/pivot/structure.mjs`). Delete removes that part and what hung from its end joins
the joint before it; Shift+Delete removes the branch below it too. Shift+click still picks single segments.

## Properties

Section bars fold with a click and stay folded (`src/inspector-folds.mjs`). Values are accent-coloured text with a dotted
line, not boxes; dragging the name still changes the value.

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
