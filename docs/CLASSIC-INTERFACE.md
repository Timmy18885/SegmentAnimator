# The classic interface

SegmentAnimator's look and timeline, in the spirit of Flash CS6, Adobe Animate and Tahoma2D. It is the interface
for a mouse or a pen. The touch interface (`:root[data-input="touch"]`) keeps StykAnimate's controls, described in
[TOUCH.md](TOUCH.md): what a bar loses here stays there. Where an older document or `docs/design/` differs for the
pointer interface, this file is right.

## Style

- Flat grey surfaces with square corners, 1px gutters and no gaps round the panels (`src/styles/tokens.css`,
  `src/styles/features/classic.css`). The dark theme leads; the light one is a mid grey.
- **Strong colours belong to the layers' marks.** The accent is a grey blue, and a panel's or an effect's badge is a grey
  glyph (`tokens.css`, the `--tint-*` block for the pointer). The onion skins, the playhead and the camera's frame keep theirs.
- **Icons are compact**: 22px squares with 15px glyphs (`--icon-box-*`, `--icon-glyph*`). Settings > Interface > Icons
  (`iconSize`, `data-icons` on the root) brings back the larger ones; fields and words don't change.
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
  fold. A pinned window stays in front and can't be moved or resized (`pinFloat`). A folded one is its panels' icons, with
  an Expand button first; the timeline folded under the stage is its bar, whose fold button opens it again.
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
  middle; onion skin and the size button at the end. In a narrow place the name goes first, then the time, then the rate.
  Auto key is in Settings > Animation (and its key, K); while it is on, the playhead's tab has a white dot. Everything
  else lives in the menus and keys: `,` and `.` step a frame, A adds a key. Touch keeps its own bar.
- `src/timeline-size-controls.mjs`: one button opens two sliders side by side, **Layer height** and **Frame width**.
  The wheel over a slider moves it and a double click resets it. The height is the `timelineRowHeight` setting,
  `ROW_RANGE` (18 to 84px, 26 by default). A drag of the lower edge of any row's name changes it too, and rows from 30px
  up show the layer's picture.
- **Playback range**: its button switches it on over the selected frames, or the whole animation, and off again. While
  on, the ruler shows a band between two thick brackets to drag (`src/timeline-ruler-marks.mjs`). A bracket whose frame
  is out of view waits at the edge of the view with a small arrow, so both are always at hand. An end on the last frame
  stays there as frames are added or removed (`tail`, `src/timeline-host.mjs`). A double click takes a bracket to its end of the
  animation, and a right click on the ruler starts or ends the range there. A right click on the button opens the exact frames.
- Drawing layers show a frame nobody made as an empty cell ([DRAWING.md](DRAWING.md)): making or deleting one drawing never
  stretches another.
- `src/layer-thumbnails.mjs` draws the picture beside a layer's name: its front figure on the frame, or its drawing.
  One is drawn at a time, a moment after an edit, by the preview worker the Library uses.
- Held poses are grey and moving ones blue, whatever the layer (`paintPoses`, `src/timeline-marks.mjs`). A diamond is a pose that
  moves on to the next (an arrow joins them), a dot a held one, and a small box marks the last frame of a hold. The
  **easing curve** sits in the middle of a movement, and one click opens the easing editor; a constant pose, as every
  pose starts, has none.
- A layer's row reads eye, lock, colour, picture, name and ⋯. As in Flash, an eye or a lock is a dot until it is on or the
  pointer is over the row. The column starts 218px wide.
- **How it looks** is in Settings > Interface > Timeline: the brackets' shape (`timelineBracket`: bracket, grip or flag), how much the
  frames in between stand out (`timelineTween`) and whether a layer's colour stays on its mark or tints its row
  (`timelineTint`).
- **Gestures** (`src/timeline-cell-gestures.mjs`), none of which needs a selection first except the repeat. Each shows its result while
  it lasts, is one undo, and says what it does beside the pointer (`src/timeline-hints.mjs`):
  - the end of any pose: drag to hold it longer or shorter; what follows on the layer moves along
  - the top strip of any key: drag to move it, with Alt to copy it
  - the corner of the selection: drag right to repeat it
  - an eye or a lock: drag over other rows to give them all the same
- Layer commands are in the layer's ⋯ button and its right-click menu. The + menu makes figure, drawing and **music**
  layers; tracks show as soon as a document has them.

## Performance mode

A gauge button beside the zoom. While it is on it is lit and shows its name ([PERFORMANCE-MODE.md](PERFORMANCE-MODE.md)).

## Onion skin

Its panel (`src/onion-controls.mjs`) has no Off: two parts switch on their own, and with both off there is no onion skin.
O switches off what is on and brings it back. Each part has a strip on top of the ruler, unless **Show on the ruler** is off.

- **Fixed** frames stay whatever the playhead does, with one colour and opacity of their own. One click on their strip, or
  the ruler's right-click menu, pins one frame or lets it go; dragging never pins more. They last for the session and are
  cleared with the document (`OnionController.fixed`).
- **Relative** frames move with the playhead: up to eight before and eight after, each with its own opacity. A click on
  the strip switches one, a drag says how far they go, and the panel's bars set the opacities, both sides together while
  they are linked. **Only changes** takes their place: it skips the frames where a layer looks the same, so a held pose
  counts once.

`src/onion-plan.mjs` lists the frames for the ruler and the engine alike ([onion-skin.md](onion-skin.md)).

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

`tests/timeline-marks.test.mjs`, `tests/timeline-ruler-marks.test.mjs`, `tests/layer-thumbnails.test.mjs`, `tests/dock-model.test.mjs`, `tests/layout-solver.test.mjs`,
`tests/onion-skins.test.mjs`, `tests/onion-controller.test.mjs`, `tests/hotkeys.test.mjs` and
`tests/shell-contract.test.mjs` cover this. The browser and desktop checks (`*.browser.mjs`, `*.desktop.mjs`, not part
of `npm test`) were written for StykAnimate's interface: those that press Simple or Advanced, the range markers or the
old header buttons need their steps updated before they pass here.
