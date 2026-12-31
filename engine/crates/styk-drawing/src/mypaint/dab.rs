//! Dabs on pixels: the shape of a dab, MyPaint's blend modes and its colour reading, on 64×64 tiles of premultiplied
//! RGBA with 15 bits a channel (0 to 32768), as `brushmodes.c` and `mypaint-tiled-surface.c` do it.

use super::color::{fastpow, rgb_to_spectral, spectral_to_rgb, Spectrum};
use super::engine::Dab;

pub const SIDE: usize = 64;
pub const ONE: u32 = 1 << 15;
/// One tile: premultiplied RGBA, 15 bits a channel.
pub type Pixels15 = [[u16; 4]; SIDE * SIDE];

/// Where a dab falls: how strongly it covers each pixel of a tile, and the box of the pixels it covers.
pub struct Coverage {
    values: Box<[u16; SIDE * SIDE]>,
    rows: [(u8, u8); SIDE],
    y0: usize,
    y1: usize,
}

/// The box of changed pixels in a tile: `x0..x1`, `y0..y1`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Span {
    pub x0: usize,
    pub y0: usize,
    pub x1: usize,
    pub y1: usize,
}

impl Span {
    pub fn union(a: Option<Span>, b: Span) -> Span {
        match a {
            None => b,
            Some(a) => Span { x0: a.x0.min(b.x0), y0: a.y0.min(b.y0), x1: a.x1.max(b.x1), y1: a.y1.max(b.y1) },
        }
    }
}

/// The geometry of a dab, worked out once for all its tiles.
#[derive(Clone, Copy)]
pub struct Shape {
    x: f32,
    y: f32,
    radius: f32,
    aspect: f32,
    cs: f32,
    sn: f32,
    inv_r2: f32,
    hardness: f32,
    segment1: (f32, f32),
    segment2: (f32, f32),
    /// Squared distance below which the plain distance is good enough; `None` for a dab large enough to need no antialiasing.
    aa_start: Option<f32>,
}

impl Shape {
    pub fn new(x: f32, y: f32, radius: f32, hardness: f32, softness: f32, aspect: f32, angle: f32) -> Shape {
        let hardness = hardness.clamp(0.0, 1.0);
        let aspect = aspect.max(1.0);
        let rad = (angle / 360.0 * 2.0) as f64 * std::f64::consts::PI;
        let firm = 1.0 - softness;
        let outer = hardness / (1.0 - hardness);
        let aa_start = (radius < 3.0).then(|| {
            let start = (radius - 1.0).max(0.0);
            start * start / aspect
        });
        Shape {
            x,
            y,
            radius,
            aspect,
            cs: rad.cos() as f32,
            sn: rad.sin() as f32,
            inv_r2: 1.0 / (radius * radius),
            hardness,
            segment1: (firm, -(1.0 / hardness - 1.0) * firm),
            segment2: (outer * firm, -outer * firm),
            aa_start,
        }
    }

    fn opacity(&self, rr: f32) -> f32 {
        if rr > 1.0 {
            return 0.0;
        }
        let (offset, slope) = if rr <= self.hardness { self.segment1 } else { self.segment2 };
        offset + rr * slope
    }

    /// The squared distance from the centre, 1 at the edge.
    #[inline]
    fn rr(&self, xx: f32, yy: f32) -> f32 {
        let yyr = (yy * self.cs - xx * self.sn) * self.aspect;
        let xxr = yy * self.sn + xx * self.cs;
        yyr * yyr + xxr * xxr
    }

    /// The same for a small dab, from the nearest and the farthest point of the pixel (`calculate_rr_antialiased`).
    fn rr_antialiased(&self, xp: f32, yp: f32, x: f32, y: f32, aa_start: f32) -> f32 {
        let (right, bottom) = (x - xp, y - yp);
        let (cx, cy) = (right - 0.5, bottom - 0.5);
        let (left, top) = (right - 1.0, bottom - 1.0);
        let (near_x, near_y, rr_near) = if left < 0.0 && right > 0.0 && top < 0.0 && bottom > 0.0 {
            (0.0, 0.0, 0.0)
        } else {
            let t = (cx * self.cs + cy * self.sn) / (self.cs * self.cs + self.sn * self.sn);
            let nx = (self.cs * t).clamp(left, right);
            let ny = (self.sn * t).clamp(top, bottom);
            (nx, ny, self.rr(nx, ny) * self.inv_r2)
        };
        if rr_near > 1.0 {
            return rr_near;
        }
        // On which side of the dab's axis the pixel is.
        let side = (cx - self.cs) * self.sn - self.cs * (cy + self.sn);
        let reach = std::f32::consts::FRAC_1_PI.sqrt();
        let (far_x, far_y) = if side < 0.0 { (near_x - self.sn * reach, near_y + self.cs * reach) } else { (near_x + self.sn * reach, near_y - self.cs * reach) };
        let far = self.rr(far_x, far_y);
        let rr_far = far * self.inv_r2;
        if far < aa_start {
            return (rr_far + rr_near) * 0.5;
        }
        1.0 - (1.0 - rr_near) / (1.0 + (rr_far - rr_near))
    }

    /// The tiles the dab can reach: `(tx0, ty0, tx1, ty1)`, both ends included.
    pub fn tiles(&self) -> (i64, i64, i64, i64) {
        let reach = self.radius + 1.0;
        let tile = |v: f32| (v.floor() as i64).div_euclid(SIDE as i64);
        (tile(self.x - reach), tile(self.y - reach), tile(self.x + reach), tile(self.y + reach))
    }
}

impl Default for Coverage {
    fn default() -> Coverage {
        Coverage { values: Box::new([0; SIDE * SIDE]), rows: [(0, 0); SIDE], y0: 0, y1: 0 }
    }
}

impl Coverage {
    /// The dab over tile `(tx, ty)`; `keep` weighs a pixel (the selection). The box of what it covers, or `None`.
    pub fn render(&mut self, shape: &Shape, tx: i64, ty: i64, keep: Option<&dyn Fn(i64, i64) -> f32>) -> Option<Span> {
        let side = SIDE as i64;
        let x = (shape.x as f64 - (tx * side) as f64) as f32;
        let y = (shape.y as f64 - (ty * side) as f64) as f32;
        let reach = shape.radius + 1.0;
        let clip = |v: f32| (v.floor() as i64).clamp(0, side - 1) as usize;
        if x + reach < 0.0 || y + reach < 0.0 || x - reach >= side as f32 || y - reach >= side as f32 {
            return None;
        }
        let (x0, y0, x1, y1) = (clip(x - reach), clip(y - reach), clip(x + reach), clip(y + reach));
        self.y0 = y0;
        self.y1 = y0;
        // Each row's reach, from rr = a·xx² + 2·b·xx·yy + c·yy² = 1, where a·c − b² is the aspect squared.
        let a2 = shape.aspect * shape.aspect;
        let a = shape.cs * shape.cs + a2 * shape.sn * shape.sn;
        let b = shape.sn * shape.cs * (1.0 - a2);
        let r2 = shape.radius * shape.radius;
        let mut span: Option<Span> = None;
        for yp in y0..=y1 {
            let yy = yp as f32 + 0.5 - y;
            let (mut from, mut to) = (x0, x1);
            if shape.aa_start.is_none() {
                let d = a * r2 - a2 * yy * yy;
                if d < 0.0 {
                    self.rows[yp] = (0, 0);
                    self.y1 = yp + 1;
                    continue;
                }
                let (mid, half) = (-b * yy / a, d.sqrt() / a);
                from = from.max(clip(x + mid - half - 1.5));
                to = to.min(clip(x + mid + half + 1.5));
            }
            let row = &mut self.values[yp * SIDE..(yp + 1) * SIDE];
            let (mut first, mut last) = (SIDE, 0);
            for xp in from..=to.max(from) {
                let rr = match shape.aa_start {
                    None => shape.rr(xp as f32 + 0.5 - x, yy) * shape.inv_r2,
                    Some(start) => shape.rr_antialiased(xp as f32, yp as f32, x, y, start),
                };
                let mut value = shape.opacity(rr) * ONE as f32;
                if let (Some(keep), true) = (keep, value >= 1.0) {
                    value *= keep(tx * side + xp as i64, ty * side + yp as i64);
                }
                let value = value as u16;
                row[xp] = value;
                if value != 0 {
                    first = first.min(xp);
                    last = xp + 1;
                }
            }
            self.y1 = yp + 1;
            if last == 0 {
                self.rows[yp] = (0, 0);
                continue;
            }
            self.rows[yp] = (first as u8, last as u8);
            span = Some(Span::union(span, Span { x0: first, y0: yp, x1: last, y1: yp + 1 }));
        }
        span
    }

    /// Every covered pixel and how strongly (never 0).
    #[inline]
    fn each(&self, tile: &mut Pixels15, mut f: impl FnMut(&mut [u16; 4], u32)) {
        for y in self.y0..self.y1 {
            let (from, to) = self.rows[y];
            let range = y * SIDE + from as usize..y * SIDE + to as usize;
            for (p, &m) in tile[range.clone()].iter_mut().zip(&self.values[range]) {
                if m != 0 {
                    f(p, m as u32);
                }
            }
        }
    }

    fn read(&self, tile: &Pixels15, mut f: impl FnMut(&[u16; 4], u32)) {
        for y in self.y0..self.y1 {
            let (from, to) = self.rows[y];
            let range = y * SIDE + from as usize..y * SIDE + to as usize;
            for (p, &m) in tile[range.clone()].iter().zip(&self.values[range]) {
                if m != 0 {
                    f(p, m as u32);
                }
            }
        }
    }
}

/// A dab ready to blend: the opacity of each of its modes, in 15 bits.
pub struct Blend {
    color: [u32; 3],
    alpha: f32,
    normal: u32,
    lock: u32,
    normal_paint: u32,
    lock_paint: u32,
    colorize: u32,
    posterize: u32,
    levels: u32,
    spectrum: Spectrum,
}

impl Blend {
    /// `None` for a dab that cannot change anything.
    pub fn new(dab: &Dab) -> Option<Blend> {
        let unit = |v: f32| if v.is_nan() { 0.0 } else { v.clamp(0.0, 1.0) };
        let (opaque, hardness, softness) = (unit(dab.opaque), unit(dab.hardness), unit(dab.softness));
        if dab.radius.is_nan() || dab.radius < 0.1 || hardness == 0.0 || softness == 1.0 || opaque == 0.0 {
            return None;
        }
        let (lock, colorize, posterize, paint) = (unit(dab.lock_alpha), unit(dab.colorize), unit(dab.posterize), unit(dab.paint));
        let color = dab.color.map(|c| (unit(c) * ONE as f32) as u32);
        let alpha = unit(dab.alpha);
        let normal = (1.0 - lock) * (1.0 - colorize) * (1.0 - posterize);
        let lock = if alpha != 0.0 { lock * opaque * (1.0 - colorize) * (1.0 - posterize) } else { 0.0 };
        let fix = |v: f32| (v * ONE as f32) as u32;
        // Pigment mixing goes wrong at very low opacities, so it has a floor.
        let floor = |on: bool, v: u32| if on { v.max(150) } else { 0 };
        let solid = alpha == 1.0;
        Some(Blend {
            color,
            alpha,
            normal: fix(normal * opaque * (1.0 - paint)),
            lock: fix(lock * (1.0 - paint)),
            normal_paint: if solid { floor(paint > 0.0 && normal != 0.0, fix(normal * opaque * paint)) } else { fix(normal * opaque * paint) },
            lock_paint: floor(paint > 0.0 && lock != 0.0, fix(lock * paint)),
            colorize: fix(colorize * opaque),
            posterize: fix(posterize * opaque),
            levels: ((dab.posterize_num * 100.0 + 0.5) as i32).clamp(1, 128) as u32,
            spectrum: if paint > 0.0 { rgb_to_spectral(color[0] as f32 / ONE as f32, color[1] as f32 / ONE as f32, color[2] as f32 / ONE as f32) } else { [0.0; 10] },
        })
    }

    /// Whether the dab leaves empty pixels empty: erasing, recolouring and locked alpha have nothing to work on there.
    pub fn needs_paint(&self) -> bool {
        self.alpha == 0.0 || (self.normal == 0 && self.normal_paint == 0)
    }

    pub fn apply(&self, coverage: &Coverage, tile: &mut Pixels15) {
        let [r, g, b] = self.color;
        if self.normal != 0 {
            let opacity = self.normal;
            if self.alpha == 1.0 {
                coverage.each(tile, |p, m| {
                    let top = m * opacity / ONE;
                    over(p, top, top, [r, g, b]);
                });
            } else {
                let alpha = (self.alpha * ONE as f32) as u32;
                coverage.each(tile, |p, m| {
                    let top = m * opacity / ONE;
                    over(p, top, top * alpha / ONE, [r, g, b]);
                });
            }
        }
        if self.lock != 0 {
            let opacity = self.lock;
            coverage.each(tile, |p, m| {
                let top = m * opacity / ONE;
                recolor(p, top, [r, g, b]);
            });
        }
        if self.normal_paint != 0 {
            let opacity = self.normal_paint;
            if self.alpha == 1.0 {
                coverage.each(tile, |p, m| self.over_paint(p, m * opacity / ONE));
            } else {
                let alpha = (self.alpha * ONE as f32) as u32;
                coverage.each(tile, |p, m| self.over_paint_erasing(p, m * opacity / ONE, alpha));
            }
        }
        if self.lock_paint != 0 {
            let opacity = self.lock_paint;
            coverage.each(tile, |p, m| self.recolor_paint(p, m * opacity / ONE));
        }
        if self.colorize != 0 {
            let opacity = self.colorize;
            coverage.each(tile, |p, m| colorize(p, m * opacity / ONE, [r, g, b]));
        }
        if self.posterize != 0 {
            let (opacity, levels) = (self.posterize, self.levels);
            coverage.each(tile, |p, m| {
                let top = m * opacity / ONE;
                for c in &mut p[..3] {
                    let level = (*c as f32 / ONE as f32 * levels as f32 + 0.5) as u32;
                    *c = ((top * (ONE * level / levels) + (ONE - top) * *c as u32) / ONE) as u16;
                }
            });
        }
    }

    fn over_paint(&self, p: &mut [u16; 4], top: u32) {
        let below = ONE - top;
        let under = p[3] as u32;
        if under == 0 {
            return over(p, top, top, self.color);
        }
        let out = top + below * under / ONE;
        let rgb = self.mix(p, top as f32 / out as f32);
        p[3] = out as u16;
        for i in 0..3 {
            p[i] = (rgb[i] * out as f32 + 0.5) as u16;
        }
    }

    fn recolor_paint(&self, p: &mut [u16; 4], top: u32) {
        let below = ONE - top;
        let under = p[3] as u32;
        if under == 0 {
            return;
        }
        let top = top * under / ONE;
        let rgb = self.mix(p, top as f32 / (top + below * under / ONE) as f32);
        for i in 0..3 {
            p[i] = (rgb[i] * under as f32 + 0.5) as u16;
        }
    }

    fn over_paint_erasing(&self, p: &mut [u16; 4], top: u32, alpha: u32) {
        let below = ONE - top;
        let under = p[3] as u32;
        let painted = top * alpha / ONE;
        let out = painted + below * under / ONE;
        // Pigment mixing is poor where the canvas is nearly clear: there light mixing takes over.
        let v = under as f32 / ONE as f32 * 8.0 - 3.0;
        let pigment = (0.5 + v / (1.0 + v.abs() * 1.65)).clamp(0.0, 1.0);
        let light = 1.0 - pigment;
        let mut rgb: [f32; 3] = std::array::from_fn(|i| if light != 0.0 { ((painted * self.color[i] + below * p[i] as u32) / ONE) as f32 } else { 0.0 });
        if pigment != 0.0 && under != 0 {
            let fac = top as f32 / (top + below * under / ONE) as f32 * (alpha as f32 / ONE as f32);
            let mixed = self.mix(p, fac);
            for i in 0..3 {
                rgb[i] = light * rgb[i].trunc() + pigment * mixed[i] * out as f32;
            }
        }
        p[3] = out as u16;
        for i in 0..3 {
            p[i] = rgb[i] as u16;
        }
    }

    /// The dab's colour (weight `fac`) and the pixel's, mixed as pigments: straight RGB.
    fn mix(&self, p: &[u16; 4], fac: f32) -> [f32; 3] {
        let a = p[3] as f32;
        let under = rgb_to_spectral(p[0] as f32 / a, p[1] as f32 / a, p[2] as f32 / a);
        let rest = 1.0 - fac;
        spectral_to_rgb(&std::array::from_fn(|i| fastpow(self.spectrum[i], fac) * fastpow(under[i], rest)))
    }
}

/// Source over: `top` covers the pixel, `painted` of it with colour.
#[inline(always)]
fn over(p: &mut [u16; 4], top: u32, painted: u32, color: [u32; 3]) {
    let below = ONE - top;
    p[3] = (painted + below * p[3] as u32 / ONE) as u16;
    for i in 0..3 {
        p[i] = ((painted * color[i] + below * p[i] as u32) / ONE) as u16;
    }
}

#[inline(always)]
fn recolor(p: &mut [u16; 4], top: u32, color: [u32; 3]) {
    let below = ONE - top;
    let painted = top * p[3] as u32 / ONE;
    for i in 0..3 {
        p[i] = ((painted * color[i] + below * p[i] as u32) / ONE) as u16;
    }
}

const LUMA: [f32; 3] = [0.2126 * ONE as f32, 0.7152 * ONE as f32, 0.0722 * ONE as f32];
fn luma(c: [f32; 3]) -> f32 {
    (c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2]) / ONE as f32
}

/// The dab's hue and saturation with the pixel's own brightness.
fn colorize(p: &mut [u16; 4], top: u32, color: [u32; 3]) {
    const MAX: i32 = ONE as i32;
    let a = p[3] as u32;
    let straight: [u32; 3] = std::array::from_fn(|i| (ONE * p[i] as u32).checked_div(a).unwrap_or(0));
    let target = luma(straight.map(|c| c as f32)) as i32;
    let diff = target - luma(color.map(|c| c as f32)) as i32;
    let mut c = color.map(|c| c as i32 + diff);
    let lum = luma(c.map(|c| c as f32)) as i32;
    let min = c[0].min(c[1]).min(c[2]);
    let max = c[0].max(c[1]).max(c[2]);
    if min < 0 && lum != min {
        c = c.map(|c| lum + (c - lum) * lum / (lum - min));
    }
    if max > MAX && max != lum {
        c = c.map(|c| lum + (((c - lum) as i64 * (MAX - lum) as i64) / (max - lum) as i64) as i32);
    }
    let below = ONE - top;
    for i in 0..3 {
        let new = c[i].clamp(0, MAX) as u32 * a / ONE;
        p[i] = ((top * new + below * p[i] as u32) / ONE) as u16;
    }
}

/// The running average of a colour reading (`get_color_pixels_accumulate`).
pub struct Reading {
    paint: f32,
    interval: u32,
    rate: u32,
    weight: f32,
    color: [f32; 3],
    alpha: f32,
    random: u32,
}

impl Reading {
    /// `random` starts the choice of the pixels a large pigment reading samples.
    pub fn new(radius: f32, paint: f32, random: u32) -> Reading {
        // The pixels sampled grow with the radius, not with the area.
        let radius = radius.max(1.0);
        let interval = if radius <= 2.0 { 1 } else { (radius * 7.0) as u32 };
        Reading { paint, interval, rate: (1.0 / (7.0 * radius) * RAND_MAX as f32) as u32, weight: 0.0, color: [0.0; 3], alpha: 0.0, random }
    }

    pub fn shape(x: f32, y: f32, radius: f32) -> Shape {
        Shape::new(x, y, radius.max(1.0), 0.5, 0.5, 1.0, 0.0)
    }

    fn rand(&mut self) -> u32 {
        self.random = self.random.wrapping_mul(1_103_515_245).wrapping_add(12345);
        (self.random >> 16) & RAND_MAX
    }

    /// Adds a tile.
    pub fn add(&mut self, coverage: &Coverage, tile: &Pixels15) {
        if self.paint < 0.0 {
            let (mut weight, mut sum) = (0u32, [0u32; 4]);
            coverage.read(tile, |p, m| {
                weight += m;
                for i in 0..4 {
                    sum[i] += m * p[i] as u32 / ONE;
                }
            });
            self.weight += weight as f32;
            for i in 0..3 {
                self.color[i] += sum[i] as f32;
            }
            self.alpha += sum[3] as f32;
            return;
        }
        let mut light = self.color;
        let mut pigment = if self.paint > 0.0 { rgb_to_spectral(light[0], light[1], light[2]) } else { [0.0; 10] };
        let mut counter = 0;
        let mut this = std::mem::replace(self, Reading { ..*self });
        coverage.read(tile, |p, m| {
            if counter == 0 || this.rand() < this.rate {
                let a = m as f32 * p[3] as f32 / (1u32 << 30) as f32;
                let sum = a + this.alpha;
                this.weight += m as f32 / ONE as f32;
                let fac = if sum > 0.0 { a / sum } else { 1.0 };
                let rest = if sum > 0.0 { 1.0 - fac } else { 1.0 };
                if p[3] > 0 {
                    let straight: [f32; 3] = std::array::from_fn(|i| p[i] as f32 / p[3] as f32);
                    if this.paint > 0.0 {
                        let s = rgb_to_spectral(straight[0], straight[1], straight[2]);
                        pigment = std::array::from_fn(|i| fastpow(s[i], fac) * fastpow(pigment[i], rest));
                    }
                    if this.paint < 1.0 {
                        light = std::array::from_fn(|i| straight[i] * fac + light[i] * rest);
                    }
                }
                this.alpha += a;
            }
            counter = (counter + 1) % this.interval;
        });
        let spectral = spectral_to_rgb(&pigment);
        this.color = std::array::from_fn(|i| spectral[i] * this.paint + (1.0 - this.paint) * light[i]);
        *self = this;
    }

    /// Straight RGBA.
    pub fn finish(self) -> [f32; 4] {
        // Light averages are premultiplied sums; pigment averages are straight already.
        let alpha = self.alpha / self.weight;
        if self.weight <= 0.0 || alpha <= 0.0 {
            return [0.0, 1.0, 0.0, 0.0];
        }
        let scale = if self.paint < 0.0 { 1.0 / self.alpha } else { 1.0 };
        let [r, g, b] = self.color.map(|c| (c * scale).clamp(0.0, 1.0));
        [r, g, b, alpha.clamp(0.0, 1.0)]
    }
}

const RAND_MAX: u32 = 0x7fff;
