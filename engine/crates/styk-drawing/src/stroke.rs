//! Strokes painted by MyPaint's engine ([`crate::mypaint`]) on the drawing's tiles.
//!
//! A stroke runs twice from the same packed events. The interface's thread runs [`Path`] on a [`Reach`], which paints
//! nothing: it learns the tiles the stroke can touch, so the worker gets exactly those, and where the dabs fall, for the
//! wet ink. The stroke worker runs it again on a [`Canvas`], which paints. Where a dab falls never depends on the pixels,
//! so both runs agree.
//!
//! The canvas works on 15 bits a channel, premultiplied, as MyPaint does: a soft brush adds up strengths far below one
//! step of eight bits. Pixels a stroke leaves alone keep their exact bytes.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use styk_doc::Value;

use crate::error::{fail, DrawingError, Result, WORKING_MEMORY};
use crate::mask::{mask_value, Mask};
use crate::mypaint::brush::Brush;
use crate::mypaint::color::rgb_to_hsv;
use crate::mypaint::dab::{Blend, Coverage, Pixels15, Reading, Shape, Span, ONE};
use crate::mypaint::engine::{BrushEngine, Dab, Event, Surface, View};
use crate::mypaint::settings::Setting;
use crate::tiles::{change_of, Pixels, Rect, TileChange, TileStore, TILE, TILE_BYTES, TILE_USIZE};

const INVALID: &str = "errors.drawingBrush.invalidBrushSettings";
/// Numbers in a packed event: kind, x, y, pressure, tilt x, tilt y, seconds since the last event, barrel rotation.
pub const EVENT_FLOATS: usize = 8;
/// Working memory of one touched tile: 15-bit pixels, the bytes it shows and the bytes it had.
const TILE_WORK: usize = std::mem::size_of::<Pixels15>() + 2 * TILE_BYTES;

/// What a stroke paints with: a brush with the editor's own controls applied, and where it is mirrored.
#[derive(Clone, Debug)]
pub struct StrokeSettings {
    pub brush: Brush,
    pub opacity: f32,
    pub seed: u32,
    /// Pixels of the cel per document unit, in which the brush is measured.
    pub scale: f32,
    pub view: View,
    /// Affine maps `[a, b, c, d, e, f]` in the cel's pixels: every dab is drawn again through each.
    pub mirrors: Vec<[f64; 6]>,
    pub working_bytes: f64,
}

impl StrokeSettings {
    /// `{brush, size, opacity, color, erase, alphaLock, colorize, seed, pixelsPerUnit, view: {zoom, rotation}, mirrors, workingBytes}`;
    /// `brush` is the `settings` object of a `.myb` file.
    pub fn from_value(value: &Value) -> Result<StrokeSettings> {
        let Some(o) = value.as_obj() else { return fail(INVALID) };
        let number = |key: &str, default: f64| -> Result<f64> {
            match o.get(key) {
                None | Some(Value::Null) => Ok(default),
                Some(v) => match v.as_f64() {
                    Some(n) if n.is_finite() => Ok(n),
                    _ => fail(INVALID),
                },
            }
        };
        let on = |key: &str| matches!(o.get(key), Some(Value::Bool(true)));
        let mut brush = match o.get("brush") {
            None | Some(Value::Null) => Brush::default(),
            Some(v) => Brush::from_settings(v)?,
        };
        if o.get("size").is_some_and(|v| v.as_f64().is_some()) {
            brush.set_base(Setting::RadiusLogarithmic, (number("size", 1.0)?.clamp(0.4, 2000.0) / 2.0).ln() as f32);
        }
        if let Some(color) = o.get("color") {
            let c: Vec<f64> = color.elements().map(|e| e.into_iter().filter_map(|v| v.as_f64()).collect()).unwrap_or_default();
            if c.len() != 3 || c.iter().any(|n| !n.is_finite()) {
                return fail(INVALID);
            }
            let [h, s, v] = rgb_to_hsv([c[0], c[1], c[2]].map(|n| (n / 255.0).clamp(0.0, 1.0) as f32));
            brush.fix(Setting::ColorH, h);
            brush.fix(Setting::ColorS, s);
            brush.fix(Setting::ColorV, v);
        }
        if on("erase") {
            // The eraser is any brush that only takes paint away.
            brush.fix(Setting::Eraser, 1.0);
            for setting in [Setting::Smudge, Setting::LockAlpha, Setting::Colorize, Setting::Posterize, Setting::PaintMode] {
                brush.fix(setting, 0.0);
            }
        } else {
            if on("alphaLock") {
                brush.fix(Setting::LockAlpha, 1.0);
            }
            if on("colorize") {
                brush.fix(Setting::Colorize, 1.0);
            }
        }
        let mut mirrors = Vec::new();
        if let Some(list) = o.get("mirrors").and_then(Value::elements) {
            for m in list {
                let m: Vec<f64> = m.elements().map(|e| e.into_iter().filter_map(|v| v.as_f64()).collect()).unwrap_or_default();
                match <[f64; 6]>::try_from(m) {
                    Ok(m) if m.iter().all(|n| n.is_finite()) && mirrors.len() < 64 => mirrors.push(m),
                    _ => return fail(INVALID),
                }
            }
        }
        let view = o.get("view").and_then(|v| v.as_obj());
        let view = |key: &str, default: f64| view.and_then(|v| v.get(key)).and_then(Value::as_f64).filter(|n| n.is_finite()).unwrap_or(default) as f32;
        Ok(StrokeSettings {
            brush,
            opacity: number("opacity", 1.0)?.clamp(0.0, 1.0) as f32,
            seed: number("seed", 0.0)?.abs() as u64 as u32,
            scale: number("pixelsPerUnit", 1.0)?.clamp(0.001, 1024.0) as f32,
            view: View { zoom: view("zoom", 1.0).clamp(0.001, 1024.0), rotation: view("rotation", 0.0) },
            mirrors,
            working_bytes: number("workingBytes", 768.0 * 1024.0 * 1024.0)?,
        })
    }
}

/// The dab as mirror `m` shows it.
fn mirrored(dab: &Dab, m: &[f64; 6]) -> Dab {
    let (x, y) = (dab.x as f64, dab.y as f64);
    let (sin, cos) = (dab.angle as f64).to_radians().sin_cos();
    let angle = (m[1] * cos + m[3] * sin).atan2(m[0] * cos + m[2] * sin).to_degrees();
    Dab { x: (m[0] * x + m[2] * y + m[4]) as f32, y: (m[1] * x + m[3] * y + m[5]) as f32, angle: angle as f32, ..*dab }
}

/// A stroke as events drive it, the same on both threads.
pub struct Path {
    engine: BrushEngine,
    view: View,
    scale: f32,
    /// The last event with pressure.
    pressed: Event,
    touching: bool,
    dabs: usize,
}

/// Counts the dabs on their way to the surface, so that a tap that left none still leaves its mark, and drops those of a
/// hovering pen: a brush whose opacity ignores the pressure would paint before it touches.
struct Counted<'a> {
    surface: &'a mut dyn Surface,
    dabs: &'a mut usize,
    hovering: bool,
}

impl Surface for Counted<'_> {
    fn draw_dab(&mut self, dab: &Dab) -> bool {
        if self.hovering || dab.opaque <= 0.0 {
            return false;
        }
        *self.dabs += 1;
        self.surface.draw_dab(dab)
    }
    fn get_color(&mut self, x: f32, y: f32, radius: f32, paint: f32) -> [f32; 4] {
        self.surface.get_color(x, y, radius, paint)
    }
}

impl Path {
    pub fn new(settings: &StrokeSettings) -> Path {
        let mut engine = BrushEngine::new(settings.brush.clone(), settings.seed, settings.scale);
        engine.opacity = settings.opacity;
        Path { engine, view: settings.view, scale: settings.scale, pressed: Event::default(), touching: false, dabs: 0 }
    }

    /// One packed event: kind 0 moves, 1 puts the pen down there, 2 lifts it. Positions are in the cel's pixels.
    pub fn feed(&mut self, values: &[f64], surface: &mut dyn Surface) {
        let event = Event {
            x: (values[1] / self.scale as f64) as f32,
            y: (values[2] / self.scale as f64) as f32,
            pressure: values[3] as f32,
            xtilt: values[4] as f32,
            ytilt: values[5] as f32,
            dtime: values[6],
            barrel: values[7] as f32,
        };
        let hovering = event.pressure <= 0.0 && !self.touching;
        let mut surface = Counted { surface, dabs: &mut self.dabs, hovering };
        match values[0] as i64 {
            1 => {
                surface.hovering = true;
                self.engine.start(&mut surface, event, self.view);
                surface.hovering = hovering;
                self.engine.stroke_to(&mut surface, event, self.view);
            }
            2 => {
                self.engine.stroke_to(&mut surface, Event { pressure: 0.0, ..event }, self.view);
                if *surface.dabs == 0 && self.pressed.pressure > 0.0 {
                    self.engine.dot(&mut surface, self.pressed, self.view);
                }
                return;
            }
            _ => self.engine.stroke_to(&mut surface, event, self.view),
        }
        self.touching = event.pressure > 0.0;
        if self.touching {
            self.pressed = event;
        }
    }
}

// ------------------------------------------------------------------ the interface's run

/// Follows a stroke without painting: the tiles it reaches and where its dabs fall.
#[derive(Default)]
pub struct Reach {
    mirrors: Vec<[f64; 6]>,
    seen: HashSet<(i64, i64)>,
    /// The box of tiles last reached whole, for each mirror image and for the colour readings.
    last_box: Vec<(i64, i64, i64, i64)>,
    /// Tiles reached for the first time since they were last taken.
    pub tiles: Vec<(i64, i64)>,
    /// `x, y, radius` of each dab since they were last taken, without its mirror images.
    pub dabs: Vec<f64>,
    /// Pixels the dabs cover since it was last taken: what the worker's work costs.
    pub cost: f64,
}

/// More tiles than any budget lets a stroke hold: a dab this large is reported by its corners and refused.
const REACH_TILES: i64 = 1 << 20;

impl Reach {
    fn new(mirrors: Vec<[f64; 6]>) -> Reach {
        Reach { last_box: vec![(0, 0, -1, -1); mirrors.len() + 2], mirrors, ..Reach::default() }
    }

    fn cover(&mut self, slot: usize, x: f32, y: f32, radius: f32) {
        let reach = radius as f64 + 2.0;
        let (x, y) = (x as f64, y as f64);
        let tile = |v: f64| (v.floor() as i64).div_euclid(TILE);
        let area = (tile(x - reach), tile(y - reach), tile(x + reach), tile(y + reach));
        if self.last_box[slot] == area {
            return;
        }
        let (x0, y0, x1, y1) = area;
        if (x1 - x0 + 1) * (y1 - y0 + 1) > REACH_TILES {
            for corner in [(x0, y0), (x1, y1)] {
                if self.seen.insert(corner) {
                    self.tiles.push(corner);
                }
            }
            return;
        }
        let gap = |t: i64, v: f64| ((t * TILE) as f64 - v).max(v - ((t + 1) * TILE) as f64).max(0.0);
        let mut whole = true;
        for ty in y0..=y1 {
            let dy = gap(ty, y);
            for tx in x0..=x1 {
                let dx = gap(tx, x);
                if dx * dx + dy * dy > reach * reach {
                    // A corner the dab leaves out, which the next one in the same box may reach.
                    whole = false;
                } else if self.seen.insert((tx, ty)) {
                    self.tiles.push((tx, ty));
                }
            }
        }
        if whole {
            self.last_box[slot] = area;
        }
    }
}

impl Surface for Reach {
    fn draw_dab(&mut self, dab: &Dab) -> bool {
        if dab.radius.is_nan() || dab.radius < 0.1 || dab.opaque <= 0.0 {
            return false;
        }
        self.dabs.extend([dab.x as f64, dab.y as f64, dab.radius as f64]);
        let size = dab.radius as f64 * 2.0 + 2.0;
        self.cost += size * size * (self.mirrors.len() + 1) as f64;
        self.cover(0, dab.x, dab.y, dab.radius);
        for i in 0..self.mirrors.len() {
            let d = mirrored(dab, &self.mirrors[i]);
            self.cover(i + 2, d.x, d.y, d.radius);
        }
        true
    }
    fn get_color(&mut self, x: f32, y: f32, radius: f32, _paint: f32) -> [f32; 4] {
        let radius = radius.max(1.0);
        self.cost += (radius as f64 * 2.0 + 2.0).powi(2);
        self.cover(1, x, y, radius);
        [0.0, 1.0, 0.0, 0.0]
    }
}

/// The interface's run of a stroke.
pub struct ReachStroke {
    path: Path,
    pub reach: Reach,
}

impl ReachStroke {
    pub fn new(settings: &StrokeSettings) -> ReachStroke {
        ReachStroke { path: Path::new(settings), reach: Reach::new(settings.mirrors.clone()) }
    }
    pub fn events(&mut self, events: &[f64]) {
        for event in events.chunks_exact(EVENT_FLOATS) {
            self.path.feed(event, &mut self.reach);
        }
    }
}

// ------------------------------------------------------------------ the worker's run

struct StrokeTile {
    tx: i64,
    ty: i64,
    before: Option<Pixels>,
    work: Box<Pixels15>,
    pixels: Box<[u8; TILE_BYTES]>,
    /// Pixels painted since the bytes were last worked out.
    pending: Option<Span>,
}

fn to_15(p: &[u8]) -> [u16; 4] {
    let wide = |v: u8| (v as u32 * ONE + 127) / 255;
    let a = wide(p[3]);
    [(wide(p[0]) * a / ONE) as u16, (wide(p[1]) * a / ONE) as u16, (wide(p[2]) * a / ONE) as u16, a as u16]
}

fn to_8(p: &[u16; 4]) -> [u8; 4] {
    let a = p[3] as u32;
    let byte = |v: u32| ((v * 255 + ONE / 2) / ONE) as u8;
    let alpha = byte(a);
    if alpha == 0 {
        return [0; 4];
    }
    let straight = |c: u16| byte((((c as u32) << 15) + a / 2) / a.max(1)).min(255);
    let straight = |c: u16| if c as u32 >= a { 255 } else { straight(c) };
    [straight(p[0]), straight(p[1]), straight(p[2]), alpha]
}

/// The pixels a stroke paints on.
struct Canvas {
    store: TileStore,
    seeded: HashSet<(i64, i64)>,
    mask: Option<Mask>,
    mirrors: Vec<[f64; 6]>,
    working_bytes: f64,
    tiles: Vec<StrokeTile>,
    index: HashMap<(i64, i64), usize>,
    dirty: Vec<usize>,
    coverage: Coverage,
    reads: u32,
    error: Option<DrawingError>,
}

impl Canvas {
    fn tile(&mut self, tx: i64, ty: i64) -> Result<usize> {
        if let Some(&i) = self.index.get(&(tx, ty)) {
            return Ok(i);
        }
        if !self.seeded.contains(&(tx, ty)) {
            return fail("errors.drawingStrokeEngine.aBrushDabReachedDrawingPixelsThatWere");
        }
        if ((self.tiles.len() + 1) * TILE_WORK) as f64 > self.working_bytes {
            return fail(WORKING_MEMORY);
        }
        let before = self.store.get(tx, ty).map(|t| t.pixels.clone());
        let mut work: Box<Pixels15> = vec![[0u16; 4]; TILE_USIZE * TILE_USIZE].into_boxed_slice().try_into().unwrap_or_else(|_| unreachable!());
        let mut pixels = Box::new([0; TILE_BYTES]);
        if let Some(before) = &before {
            pixels.copy_from_slice(&before[..]);
            for (out, p) in work.iter_mut().zip(before.chunks_exact(4)) {
                *out = to_15(p);
            }
        }
        self.tiles.push(StrokeTile { tx, ty, before, work, pixels, pending: None });
        self.index.insert((tx, ty), self.tiles.len() - 1);
        Ok(self.tiles.len() - 1)
    }

    fn paint(&mut self, dab: &Dab, blend: &Blend) -> Result<()> {
        let shape = Shape::new(dab.x, dab.y, dab.radius, dab.hardness, dab.softness, dab.aspect, dab.angle);
        let (x0, y0, x1, y1) = shape.tiles();
        let mask = self.mask.take();
        let keep = mask.as_ref().map(|m| move |x: i64, y: i64| mask_value(m, x, y) as f32);
        let result = (|| -> Result<()> {
            for ty in y0..=y1 {
                for tx in x0..=x1 {
                    let empty = !self.index.contains_key(&(tx, ty)) && !self.store.has(tx, ty);
                    if empty && blend.needs_paint() {
                        continue;
                    }
                    if let Some(m) = &mask {
                        if (tx + 1) * TILE <= m.x || (ty + 1) * TILE <= m.y || tx * TILE >= m.x + m.width || ty * TILE >= m.y + m.height {
                            continue;
                        }
                    }
                    let Some(span) = self.coverage.render(&shape, tx, ty, keep.as_ref().map(|k| k as &dyn Fn(i64, i64) -> f32)) else { continue };
                    let i = self.tile(tx, ty)?;
                    let tile = &mut self.tiles[i];
                    blend.apply(&self.coverage, &mut tile.work);
                    if tile.pending.is_none() {
                        self.dirty.push(i);
                    }
                    tile.pending = Some(Span::union(tile.pending, span));
                }
            }
            Ok(())
        })();
        self.mask = mask;
        result
    }

    /// Works out the bytes of what changed; the tiles it changed, in the order they were first painted.
    fn settle(&mut self) -> Vec<usize> {
        let dirty = std::mem::take(&mut self.dirty);
        for &i in &dirty {
            let tile = &mut self.tiles[i];
            let Some(span) = tile.pending.take() else { continue };
            for y in span.y0..span.y1 {
                for x in span.x0..span.x1 {
                    let q = y * TILE_USIZE + x;
                    let p = tile.work[q];
                    let bytes = match &tile.before {
                        Some(before) if to_15(&before[q * 4..q * 4 + 4]) == p => before[q * 4..q * 4 + 4].try_into().unwrap(),
                        _ => to_8(&p),
                    };
                    tile.pixels[q * 4..q * 4 + 4].copy_from_slice(&bytes);
                }
            }
        }
        dirty
    }
}

impl Surface for Canvas {
    fn draw_dab(&mut self, dab: &Dab) -> bool {
        if self.error.is_some() {
            return false;
        }
        let Some(blend) = Blend::new(dab) else { return false };
        let mut result = self.paint(dab, &blend);
        for i in 0..self.mirrors.len() {
            if result.is_ok() {
                let dab = mirrored(dab, &self.mirrors[i]);
                result = self.paint(&dab, &blend);
            }
        }
        self.error = result.err();
        self.error.is_none()
    }

    fn get_color(&mut self, x: f32, y: f32, radius: f32, paint: f32) -> [f32; 4] {
        static CLEAR: Pixels15 = [[0; 4]; TILE_USIZE * TILE_USIZE];
        self.reads = self.reads.wrapping_add(1);
        let radius = radius.max(1.0);
        let mut reading = Reading::new(radius, paint, self.reads);
        let shape = Reading::shape(x, y, radius);
        let (x0, y0, x1, y1) = shape.tiles();
        for ty in y0..=y1 {
            for tx in x0..=x1 {
                if self.coverage.render(&shape, tx, ty, None).is_none() {
                    continue;
                }
                let i = if self.index.contains_key(&(tx, ty)) || self.store.has(tx, ty) {
                    match self.tile(tx, ty) {
                        Ok(i) => Some(i),
                        Err(e) => {
                            self.error.get_or_insert(e);
                            return [0.0, 1.0, 0.0, 0.0];
                        }
                    }
                } else {
                    None
                };
                reading.add(&self.coverage, i.map_or(&CLEAR, |i| &*self.tiles[i].work));
            }
        }
        reading.finish()
    }
}

/// One stroke painting on the tiles it was given.
pub struct DrawingStroke {
    path: Path,
    canvas: Canvas,
}

impl DrawingStroke {
    pub fn new(settings: &StrokeSettings, mask: Option<Mask>) -> DrawingStroke {
        DrawingStroke {
            path: Path::new(settings),
            canvas: Canvas {
                store: TileStore::new(),
                seeded: HashSet::new(),
                mask,
                mirrors: settings.mirrors.clone(),
                working_bytes: settings.working_bytes,
                tiles: Vec::new(),
                index: HashMap::new(),
                dirty: Vec::new(),
                coverage: Coverage::default(),
                reads: settings.seed,
                error: None,
            },
        }
    }

    /// Gives the stroke a tile it can touch (`None`: an empty one). A tile it already has stays as it painted it.
    pub fn seed(&mut self, tx: i64, ty: i64, pixels: Option<&[u8]>) -> Result<()> {
        if self.canvas.seeded.insert((tx, ty)) {
            if let Some(pixels) = pixels {
                self.canvas.store.set(tx, ty, Some(pixels))?;
            }
        }
        Ok(())
    }

    pub fn events(&mut self, events: &[f64]) -> Result<()> {
        for event in events.chunks_exact(EVENT_FLOATS) {
            self.path.feed(event, &mut self.canvas);
            if let Some(error) = self.canvas.error {
                return Err(error);
            }
        }
        Ok(())
    }

    /// Tiles changed since the last call, with their pixels as they are now.
    pub fn take_dirty(&mut self) -> Vec<(i64, i64, Vec<u8>)> {
        let dirty = self.canvas.settle();
        dirty.into_iter().map(|i| &self.canvas.tiles[i]).map(|t| (t.tx, t.ty, t.pixels.to_vec())).collect()
    }

    /// The pixels of one tile as the stroke has it now, or `None` if the stroke has not touched it.
    pub fn tile_pixels(&mut self, tx: i64, ty: i64) -> Option<Vec<u8>> {
        let i = *self.canvas.index.get(&(tx, ty))?;
        let dirty = self.canvas.settle();
        // Bytes settled here still have to reach the next `take_dirty`.
        for k in dirty {
            self.canvas.tiles[k].pending = Some(Span { x0: 0, y0: 0, x1: 0, y1: 0 });
            self.canvas.dirty.push(k);
        }
        Some(self.canvas.tiles[i].pixels.to_vec())
    }

    /// The stroke's undo records: every tile it changed, in the order it first touched them.
    pub fn finish(mut self) -> Vec<TileChange> {
        self.canvas.settle();
        let mut changes = Vec::new();
        for t in self.canvas.tiles {
            let after: Pixels = Arc::new(*t.pixels);
            changes.extend(change_of(t.tx as i32, t.ty as i32, t.before.as_ref(), Some(&after)));
        }
        changes
    }
}

/// A tile the main thread seeds a stroke with: its pixels, or `None` for an empty tile.
pub struct SeedTile {
    pub tx: i64,
    pub ty: i64,
    pub pixels: Option<Vec<u8>>,
}

/// What a batch changed: the dirty tiles and the rectangle covering them.
pub struct BatchResult {
    pub tiles: Vec<(i64, i64, Vec<u8>)>,
    pub dirty: Option<Rect>,
}

struct EngineStroke {
    stroke: DrawingStroke,
    seq: f64,
}

/// The stroke worker's engine: strokes by id, batches in sequence order, every dab confined to tiles the main thread seeded.
#[derive(Default)]
pub struct StrokeEngine {
    strokes: HashMap<u64, EngineStroke>,
}

impl StrokeEngine {
    pub fn new() -> StrokeEngine {
        StrokeEngine::default()
    }

    pub fn begin(&mut self, id: u64, settings: &Value, mask: Option<Mask>) -> Result<()> {
        self.strokes.remove(&id);
        let stroke = DrawingStroke::new(&StrokeSettings::from_value(settings)?, mask);
        self.strokes.insert(id, EngineStroke { stroke, seq: 0.0 });
        Ok(())
    }

    /// Paints a batch of packed events: `None` for an unknown stroke or a stale batch.
    pub fn events(&mut self, id: u64, seq: f64, events: &[f64], tiles: Vec<SeedTile>) -> Result<Option<BatchResult>> {
        let Some(s) = self.strokes.get_mut(&id) else { return Ok(None) };
        if seq <= s.seq {
            return Ok(None);
        }
        s.seq = seq;
        let canvas = &s.stroke.canvas;
        if canvas.store.bytes() + (tiles.len() * TILE_BYTES) as f64 > canvas.working_bytes / 2.0 {
            return fail(WORKING_MEMORY);
        }
        for t in tiles {
            s.stroke.seed(t.tx, t.ty, t.pixels.as_deref())?;
        }
        s.stroke.events(events)?;
        let changed = s.stroke.take_dirty();
        let mut dirty: Option<Rect> = None;
        for (tx, ty, _) in &changed {
            let (x, y) = (tx * TILE, ty * TILE);
            let (x0, y0, x1, y1) = dirty.map_or((x, y, x, y), |d| (d.x.min(x), d.y.min(y), (d.x + d.width - TILE).max(x), (d.y + d.height - TILE).max(y)));
            dirty = Some(Rect::new(x0, y0, x1 + TILE - x0, y1 + TILE - y0));
        }
        Ok(Some(BatchResult { tiles: changed, dirty }))
    }

    /// The stroke's undo records, or `None` for an unknown stroke.
    pub fn end(&mut self, id: u64) -> Option<Vec<TileChange>> {
        self.strokes.remove(&id).map(|s| s.stroke.finish())
    }

    /// The pixels of a tile as stroke `id` has them now.
    pub fn tile(&mut self, id: u64, tx: i64, ty: i64) -> Option<Vec<u8>> {
        self.strokes.get_mut(&id).and_then(|s| s.stroke.tile_pixels(tx, ty))
    }

    pub fn cancel(&mut self, id: u64) {
        self.strokes.remove(&id);
    }
}
