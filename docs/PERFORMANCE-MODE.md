# The performance mode, and what keeps the stage fast

How the app stays responsive in heavy scenes: the performance mode, the two ways playback keeps time, effects made ready before they are
needed, and large 3D models. Measuring is in [PERFORMANCE.md](PERFORMANCE.md).

## The performance mode

A button beside the zoom (`#performance-button`, `toggle-performance`), View > Performance mode and Settings > Animation. Off by default,
remembered (`performanceMode`), and its name shows on the button while it is on. As Pivot's, it keeps the picture's size, resolution and
colours and draws it with hard edges. **Exports never change**: nothing below reaches `styk-export`.

`Stage::set_quick` (from `options.quick` in `engine-stage.mjs`) turns on, for the stage alone:

| What | Where |
|---|---|
| One sample a pixel, hard edges (`Edges::Crisp`, what an export with No smoothing draws) | `Stage::edges` |
| 3D figures and artwork with effects drawn on the view's own pixels, not on a finer grid resampled into it (upright views) | `DrawingGrid::View`, `plan.rs` |
| Effects at half the density while something moves | `Stage::set_moving`, `DrawingGrid::View(1)` |
| Onion skins without effects | `Overrides::plain_ghosts` |
| Fewer particles while editing | `QUICK_DRAWN`, `EditOptions::quick` |

"Something moves" is playback, or a pointer held down in the interface: a value dragged, a figure moved, the playhead dragged. The
release draws the frame again whole.

## Every frame, or the speed of the animation

Settings > Animation > Playback frames (`playbackFrames`, `src/playback-advance.mjs`):

- **Show every frame**: the next tick once it is prepared. A scene that cannot keep up plays slower.
- **Skip to keep the speed**: the tick the clock or the sound has reached. A tick that is not ready leaves the picture on show.
- **Automatic** (the default): skips in the performance mode, and where the stage draws without a graphics card; shows every frame otherwise.

## Effects ready before they show

An effect's graphics pipelines used to be made by the first frame that showed it, so playback stopped there. Now a worker reads the
document for the pipelines it needs (`styk_render::effects::ahead`) and the stage makes them one at a time while idle
(`Stage::warm_effects`, `warmEffects`). Play waits for the rest, six seconds at most (`EFFECTS_WAIT_MS`). They are looked for at six
scales, so that a value dragged from small to large, or a zoom, seldom meets one that is missing.

On the processor stage a frame with effects is cut into four bands, not one every 64 rows, because each band filters again the rows
around it that its effects read. The camera image is cropped to the band (`View::crop_scene`): it was filtered whole in each.

## Large 3D models

A model's cost follows the **area it paints**, not its scale: zooming in on it at 100% costs what scaling it up does, and the same
20,000 triangles take 4 ms small and 60 ms over the whole view. So the work went into painting:

- Processor (`styk-raster`): the inside of a face is filled without testing its samples, faces outside the band are left out, and an
  upright layer is laid down without resampling where it is one colour. The pixels are the same, byte for byte.
- Graphics card: the stage's faces run the fragment shader of flat colour, not the one with every kind (`Renderer::set_flat_faces`).
  Exports keep the general one.

## Measured

2026-12-31, Linux, four cores, **no graphics card** (the stage on the processor), stage of 1303 × 606, medians. The same document before
and after, and in the performance mode:

| | Before | Now | Performance mode |
|---|---|---|---|
| Wheel zoom, 3D model at 1000%, pictures a second | 17 | 38 | 58 |
| The same at 500% | 30 | 49 | 57 |
| Drawing the model at 1000%, work of a picture | 94 ms | 52 ms | 32 ms |
| Dragging a glow's strength, pictures in 3 s | 26 | 41 | 96 |
| Dragging a blur's strength | 30 | 32 | 94 |
| Dragging a scene bloom's strength | 3 | 8 | 29 |
| Longest stop where effects start in playback (emulated graphics card) | 1,301 ms | 169 ms | |
| Between pictures, dragging with the motion paths of 8 figures | 37 ms | 16 ms | |

Not measured: a real graphics card, Windows, macOS.
