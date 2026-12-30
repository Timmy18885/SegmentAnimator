//! A closed path filled with one colour, its edge antialiased: what the lasso paints when it fills itself. Where the
//! path crosses itself the inside stays filled (nonzero winding), so a loop drawn in one go leaves no holes.

use crate::error::{fail, Result, FILL_MEMORY};
use crate::js::round_u8;
use crate::mask::{mask_value, Mask};
use crate::tiles::{change_of, Pixels, TileChange, TileStore, TILE, TILE_BYTES, TILE_USIZE};

/// Lines sampled inside each row of pixels; along a line coverage is exact.
const LINES: usize = 8;
/// The farthest a path may lie, in pixels: beyond this its coordinates lose fractions of a pixel.
const FARTHEST: f64 = 1e9;

#[derive(Clone, Debug)]
pub struct PathFill {
    /// RGBA, 0 to 255.
    pub color: [f64; 4],
    /// Paints only over what is there, leaving its transparency as it is.
    pub lock_alpha: bool,
    pub clip: Option<Mask>,
    pub max_bytes: f64,
}

struct Edge {
    top: f64,
    bottom: f64,
    x: f64,
    slope: f64,
    down: i32,
}

/// Paints the inside of `points` (closed on its own) into `store`; the undo records of the tiles it changed.
pub fn fill_path(store: &mut TileStore, points: &[(f64, f64)], options: &PathFill) -> Result<Vec<TileChange>> {
    if points.iter().any(|p| !(p.0.abs() < FARTHEST && p.1.abs() < FARTHEST)) {
        return fail("errors.drawingStrokeRegion.invalidStrokeCoordinates");
    }
    let alpha = options.color[3].clamp(0.0, 255.0) / 255.0;
    if points.len() < 3 || alpha == 0.0 || alpha.is_nan() {
        return Ok(Vec::new());
    }
    let mut edges: Vec<Edge> = Vec::with_capacity(points.len());
    for (i, &a) in points.iter().enumerate() {
        let b = points[(i + 1) % points.len()];
        if a.1 != b.1 {
            let (from, to, down) = if a.1 < b.1 { (a, b, 1) } else { (b, a, -1) };
            edges.push(Edge { top: from.1, bottom: to.1, x: from.0, slope: (to.0 - from.0) / (to.1 - from.1), down });
        }
    }
    edges.sort_by(|a, b| a.top.total_cmp(&b.top));
    let (Some(first), Some(last)) = (edges.first().map(|e| e.top), edges.iter().map(|e| e.bottom).reduce(f64::max)) else { return Ok(Vec::new()) };
    let left = points.iter().map(|p| p.0).fold(f64::INFINITY, f64::min).floor() as i64;
    let right = points.iter().map(|p| p.0).fold(f64::NEG_INFINITY, f64::max).ceil() as i64;
    let (y0, y1) = (first.floor() as i64, last.ceil() as i64);
    let (tx0, tx1) = (left.div_euclid(TILE), right.div_euclid(TILE));
    let columns = (tx1 - tx0 + 1) as usize;
    // One band of tiles at a time.
    if (columns * TILE_BYTES) as f64 > options.max_bytes {
        return fail(FILL_MEMORY);
    }
    let width = columns * TILE_USIZE;
    let origin = (tx0 * TILE) as f64;
    // Coverage of one row as differences: a run adds at its start and takes back at its end.
    let mut steps = vec![0f32; width + 2];
    let mut crosses: Vec<(f64, i32)> = Vec::new();
    let mut active: Vec<usize> = Vec::new();
    let mut next = 0;
    let mut band: Vec<Option<Box<[u8; TILE_BYTES]>>> = Vec::new();
    let mut held = 0usize;
    let mut changes = Vec::new();
    band.resize_with(columns, || None);
    let color = options.color.map(|c| c.clamp(0.0, 255.0));
    for y in y0..y1 {
        let mut any = false;
        for line in 0..LINES {
            let at = y as f64 + (line as f64 + 0.5) / LINES as f64;
            while next < edges.len() && edges[next].top <= at {
                active.push(next);
                next += 1;
            }
            active.retain(|&i| edges[i].bottom > at);
            crosses.clear();
            crosses.extend(active.iter().map(|&i| (edges[i].x + (at - edges[i].top) * edges[i].slope - origin, edges[i].down)));
            crosses.sort_by(|a, b| a.0.total_cmp(&b.0));
            let (mut winding, mut from) = (0, 0.0);
            for &(x, down) in &crosses {
                if winding == 0 {
                    from = x;
                }
                winding += down;
                if winding == 0 && x > from {
                    any = true;
                    run(&mut steps, from, x);
                }
            }
        }
        if any {
            let ty = y.div_euclid(TILE);
            let mut sum = 0f32;
            for x in 0..width {
                sum += steps[x];
                steps[x] = 0.0;
                let mut cover = (sum as f64 / LINES as f64).min(1.0);
                if cover < 1.0 / 512.0 {
                    continue;
                }
                if let Some(clip) = &options.clip {
                    cover *= mask_value(clip, tx0 * TILE + x as i64, y);
                    if cover <= 0.0 {
                        continue;
                    }
                }
                let column = x / TILE_USIZE;
                let tx = tx0 + column as i64;
                let tile = match &mut band[column] {
                    Some(tile) => tile,
                    empty => {
                        held += 1;
                        if (held * TILE_BYTES * 2) as f64 > options.max_bytes {
                            return fail(FILL_MEMORY);
                        }
                        empty.insert(Box::new(store.get(tx, ty).map_or([0; TILE_BYTES], |t| *t.pixels)))
                    }
                };
                let j = ((y - ty * TILE) as usize * TILE_USIZE + x % TILE_USIZE) * 4;
                blend(&mut tile[j..j + 4], color, alpha * cover, options.lock_alpha);
            }
            steps[width..].fill(0.0);
        }
        if (y + 1).rem_euclid(TILE) == 0 || y + 1 == y1 {
            let ty = y.div_euclid(TILE);
            for (column, tile) in band.iter_mut().enumerate() {
                let Some(tile) = tile.take() else { continue };
                let tx = tx0 + column as i64;
                let after: Pixels = std::sync::Arc::new(*tile);
                let before = store.get(tx, ty).map(|t| t.pixels.clone());
                if let Some(change) = change_of(tx as i32, ty as i32, before.as_ref(), Some(&after)) {
                    store.adopt(tx, ty, after, crate::tiles::Alpha::Unknown)?;
                    changes.push(change);
                }
            }
        }
    }
    Ok(changes)
}

/// Adds a run from `a` to `b`, part of a pixel at each end.
fn run(steps: &mut [f32], a: f64, b: f64) {
    let (i, j) = (a.floor() as usize, b.floor() as usize);
    let (fa, fb) = ((a - i as f64) as f32, (b - j as f64) as f32);
    steps[i] += 1.0 - fa;
    steps[i + 1] += fa;
    steps[j] -= 1.0 - fb;
    steps[j + 1] -= fb;
}

fn blend(p: &mut [u8], color: [f64; 4], alpha: f64, lock: bool) {
    let under = p[3] as f64 / 255.0;
    if lock {
        if p[3] != 0 {
            for i in 0..3 {
                p[i] = round_u8(p[i] as f64 + (color[i] - p[i] as f64) * alpha);
            }
        }
        return;
    }
    let rest = under * (1.0 - alpha);
    let out = alpha + rest;
    let a = round_u8(out * 255.0);
    if a == 0 {
        return;
    }
    for i in 0..3 {
        p[i] = round_u8((color[i] * alpha + p[i] as f64 * rest) / out);
    }
    p[3] = a;
}
