# D22: The brushes are MyPaint's, ported into the drawing engine

Status: accepted (2026-12-30). Refines [D17](0017-drawing-raster-engine.md).

## Context

Draw had fourteen presets of its own engine. The person this fork is for asked to remove them and to have MyPaint's
brushes with every function they have.

## Decision

- **A port, in our crate.** `styk-drawing/src/mypaint` is libmypaint's C (ISC) in Rust, function by function. Compiling the C
  would have added a C toolchain, json-c and glib substitutes to the WebAssembly build. The Rust ports that exist
  leave settings out.
- **Files are MyPaint's.** A brush in the app is a `.myb` file's `settings`, so import and export lose nothing.
- **The old engine is gone**, with its image tips, grains, tapers and fixtures. Drawings keep their pixels: a cel stores
  tiles, never strokes. Brushes a person saved are converted once, to the nearest MyPaint brush.
- **Two runs of a stroke** instead of dab shapes sent to the worker: MyPaint's dabs depend on colour read from the canvas only for
  their colour, never their place, so the interface can run a stroke without pixels and know its tiles.

## Consequences

Paper grain has no counterpart: MyPaint makes texture with scatter, chance and its grid inputs. A stroke costs its dabs' area, and
the interface's run of it costs about a microsecond a dab.
