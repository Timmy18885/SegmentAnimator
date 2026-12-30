//! MyPaint's brush engine: libmypaint's `mypaint-brush.c` (ISC licence) in Rust, step for step. It turns pointer
//! events into dabs: each setting is worked out again at every dab from the pressure, the speed, the direction and the
//! other inputs. The surface it paints on only draws dabs and reads colours, so the same code runs once to learn which
//! pixels a stroke reaches and once to paint them.
//!
//! Positions are in the drawing's units, not its pixels: `scale` (pixels per unit) is applied where a dab leaves the
//! engine, so a brush behaves the same in a cel of any resolution.

use std::f64::consts::PI;

use super::brush::Brush;
use super::color::{hsl_to_rgb, hsv_to_rgb, mix_colors, rgb_to_hsl, rgb_to_hsv, WGM_EPSILON};
use super::rng::Rng;
use super::settings::{Input, Setting, INPUT_COUNT, SETTING_COUNT};

const RADIUS_MIN: f32 = 0.2;
const RADIUS_MAX: f32 = 1000.0;
const GRID_SIZE: f32 = 256.0;
/// Curves can ask for dabs without end; a stroke's events are a few pixels apart and need far fewer.
const MAX_DABS_PER_EVENT: usize = 20_000;
const SMUDGE_BUCKETS: usize = 256;

/// One dab as the surface draws it, in pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Dab {
    pub x: f32,
    pub y: f32,
    pub radius: f32,
    /// Straight RGB, 0 to 1.
    pub color: [f32; 3],
    pub opaque: f32,
    pub hardness: f32,
    pub softness: f32,
    /// The alpha the dab leaves: 1 paints, 0 erases.
    pub alpha: f32,
    pub aspect: f32,
    /// Degrees.
    pub angle: f32,
    pub lock_alpha: f32,
    pub colorize: f32,
    pub posterize: f32,
    pub posterize_num: f32,
    pub paint: f32,
}

pub trait Surface {
    /// Draws a dab; whether it could change a pixel.
    fn draw_dab(&mut self, dab: &Dab) -> bool;
    /// The colour under a soft round spot, straight RGBA. `paint` below 0 averages as light, otherwise as pigment in that proportion.
    fn get_color(&mut self, x: f32, y: f32, radius: f32, paint: f32) -> [f32; 4];
}

/// One pointer event. Tilt is −1 to 1 on each axis (1 is 60° from upright), `barrel` in turns, `dtime` in seconds.
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct Event {
    pub x: f32,
    pub y: f32,
    pub pressure: f32,
    pub xtilt: f32,
    pub ytilt: f32,
    pub dtime: f64,
    pub barrel: f32,
}

/// How the canvas is shown while painting: screen pixels per unit, and its rotation in radians.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    pub zoom: f32,
    pub rotation: f32,
}

impl Default for View {
    fn default() -> View {
        View { zoom: 1.0, rotation: 0.0 }
    }
}

#[derive(Clone, Copy, Debug, Default)]
struct Bucket {
    color: [f32; 4],
    sampled: [f32; 4],
    recentness: f32,
}

/// What changes during a stroke (`states` in libmypaint).
#[derive(Clone, Debug, Default)]
struct State {
    x: f32,
    y: f32,
    pressure: f32,
    partial_dabs: f32,
    actual_radius: f32,
    actual_x: f32,
    actual_y: f32,
    norm_dx_slow: f32,
    norm_dy_slow: f32,
    norm_speed1_slow: f32,
    norm_speed2_slow: f32,
    stroke: f32,
    stroke_started: bool,
    custom_input: f32,
    dab_ratio: f32,
    dab_angle: f32,
    direction_dx: f32,
    direction_dy: f32,
    direction_angle_dx: f32,
    direction_angle_dy: f32,
    declination: f32,
    ascension: f32,
    declination_x: f32,
    declination_y: f32,
    view_zoom: f32,
    view_rotation: f32,
    flip: f32,
    gridmap_x: f32,
    gridmap_y: f32,
    dabs_per_basic_radius: f32,
    dabs_per_actual_radius: f32,
    dabs_per_second: f32,
    barrel_rotation: f32,
}

struct Step {
    ddab: f32,
    dx: f32,
    dy: f32,
    dpressure: f32,
    declination: f32,
    ascension: f32,
    dtime: f32,
    declination_x: f32,
    declination_y: f32,
    barrel: f32,
}

struct Target {
    x: f32,
    y: f32,
    pressure: f32,
    ascension: f32,
    declination: f32,
    declination_x: f32,
    declination_y: f32,
    barrel: f32,
}

#[derive(Clone, Debug)]
pub struct BrushEngine {
    brush: Brush,
    scale: f32,
    /// Weighs the opacity the brush works out: the editor's opacity control (1 leaves the brush as it is).
    pub opacity: f32,
    state: State,
    values: [f32; SETTING_COUNT],
    buckets: Vec<Bucket>,
    speed: [(f32, f32, f32); 2],
    rng: Rng,
    random: f64,
    skip: f32,
    skip_last: (f32, f32),
    skipped_dtime: f32,
    fresh: bool,
}

/// What is left after `t` of something fading with the time constant `constant`.
fn exp_decay(constant: f32, t: f32) -> f32 {
    if constant <= 0.001 { 0.0 } else { (-t / constant).exp() }
}

/// The remainder that is never negative (`mod_arith`).
fn modulo(a: f32, n: f32) -> f32 {
    (a as f64 - n as f64 * (a / n).floor() as f64) as f32
}

fn angular_difference(a: f32, b: f32) -> f32 {
    let d = modulo((b - a) + 180.0, 360.0) - 180.0;
    if d > 180.0 {
        d - 360.0
    } else if d < -180.0 {
        d + 360.0
    } else {
        d
    }
}

fn degrees(rad: f32) -> f32 {
    (rad as f64 / (2.0 * PI) * 360.0) as f32
}
fn radians(deg: f32) -> f32 {
    (deg as f64 / 360.0 * 2.0 * PI) as f32
}

impl BrushEngine {
    pub fn new(brush: Brush, seed: u32, scale: f32) -> BrushEngine {
        // y = log(gamma + x)·m + q, with y = 0.5 and slope 0.015 at 45 pixels a second.
        let speed = [Setting::Speed1Gamma, Setting::Speed2Gamma].map(|s| {
            let gamma = brush.base(s).exp();
            let c1 = ((45.0f64 + gamma as f64).ln()) as f32;
            let m = 0.015 * (45.0 + gamma);
            (gamma, m, 0.5 - m * c1)
        });
        let buckets = if brush.get(Setting::SmudgeBucket).base > 0.0 || !brush.get(Setting::SmudgeBucket).constant() { SMUDGE_BUCKETS } else { 1 };
        BrushEngine {
            brush,
            scale,
            opacity: 1.0,
            state: State { flip: -1.0, ..State::default() },
            values: [0.0; SETTING_COUNT],
            buckets: vec![Bucket::default(); buckets],
            speed,
            rng: Rng::new(seed),
            random: 0.0,
            skip: 0.0,
            skip_last: (0.0, 0.0),
            skipped_dtime: 0.0,
            fresh: true,
        }
    }

    pub fn brush(&self) -> &Brush {
        &self.brush
    }

    fn value(&self, setting: Setting) -> f32 {
        self.values[setting as usize]
    }

    fn reset(&mut self) {
        self.skip = 0.0;
        self.skip_last = (0.0, 0.0);
        self.skipped_dtime = 0.0;
        self.state = State { flip: -1.0, ..State::default() };
        self.buckets.fill(Bucket::default());
    }

    /// Puts the brush on the canvas as if the pen had been hovering there: the first dabs then see its real tilt and spacing.
    pub fn start(&mut self, surface: &mut dyn Surface, at: Event, view: View) {
        self.fresh = true;
        self.stroke_to(surface, Event { pressure: 0.0, dtime: 10.0, ..at }, view);
        self.stroke_to(surface, Event { pressure: 0.0, dtime: 0.02, ..at }, view);
    }

    /// Leaves one dab where the brush is: what a tap paints with a brush that spaces its dabs by distance alone.
    pub fn dot(&mut self, surface: &mut dyn Surface, at: Event, view: View) {
        self.state.pressure = at.pressure;
        self.state.partial_dabs = 1.0;
        self.stroke_to(surface, Event { dtime: 0.001, ..at }, view);
    }

    /// Moves the brush to an event, drawing the dabs due on the way (`mypaint_brush_stroke_to`).
    pub fn stroke_to(&mut self, surface: &mut dyn Surface, event: Event, view: View) {
        const MAX_DTIME: f64 = 5.0;
        let Event { mut x, mut y, mut pressure, mut xtilt, mut ytilt, mut dtime, mut barrel } = event;
        let mut view = view;
        let (mut ascension, mut declination, mut declination_x, mut declination_y) = (0.0f32, 90.0f32, 90.0f32, 90.0f32);
        if (xtilt != 0.0 || ytilt != 0.0) && xtilt.is_finite() && ytilt.is_finite() {
            xtilt = xtilt.clamp(-1.0, 1.0);
            ytilt = ytilt.clamp(-1.0, 1.0);
            ascension = degrees((-xtilt).atan2(ytilt));
            declination = 90.0 - xtilt.hypot(ytilt) * 60.0;
            declination_x = xtilt * 60.0;
            declination_y = ytilt * 60.0;
        }
        if pressure.is_nan() || pressure <= 0.0 {
            pressure = 0.0;
        }
        if !x.is_finite() || !y.is_finite() || x.abs() > 1e10 || y.abs() > 1e10 {
            (x, y, pressure, barrel) = (0.0, 0.0, 0.0, 0.0);
            view = View { zoom: 0.0, rotation: 0.0 };
        }
        if dtime.is_nan() || dtime <= 0.0 {
            dtime = 0.0001;
        }
        if dtime > 0.1 && pressure != 0.0 && self.state.pressure == 0.0 {
            // Tablets that report nothing without pressure: do not spread the press over the pause before it.
            self.stroke_to(surface, Event { x, y, pressure: 0.0, xtilt: 90.0, ytilt: 0.0, dtime: dtime - 0.0001, barrel: 0.0 }, view);
            dtime = 0.0001;
        }

        // Steady tracking noise: some length of input is skipped.
        if self.skip > 0.001 {
            let dist = (self.skip_last.0 - x).hypot(self.skip_last.1 - y);
            self.skip_last = (x, y);
            self.skipped_dtime = (self.skipped_dtime as f64 + dtime) as f32;
            self.skip -= dist;
            dtime = self.skipped_dtime as f64;
            if self.skip > 0.001 && !(dtime > MAX_DTIME || self.fresh) {
                return;
            }
            self.skip = 0.0;
            self.skip_last = (0.0, 0.0);
            self.skipped_dtime = 0.0;
        }

        let tracking_noise = self.brush.base(Setting::TrackingNoise);
        if tracking_noise != 0.0 {
            let noise = self.brush.base(Setting::RadiusLogarithmic).exp() * tracking_noise;
            if noise > 0.001 {
                self.skip = 0.5 * noise;
                self.skip_last = (x, y);
                x += noise * self.rng.gauss();
                y += noise * self.rng.gauss();
            }
        }
        let fac = 1.0 - exp_decay(self.brush.base(Setting::SlowTracking), (100.0 * dtime) as f32);
        x = self.state.x + (x - self.state.x) * fac;
        y = self.state.y + (y - self.state.y) * fac;

        if dtime > MAX_DTIME || self.fresh {
            self.fresh = false;
            self.reset();
            self.random = self.rng.next();
            let s = &mut self.state;
            (s.x, s.y) = (x, y);
            (s.actual_x, s.actual_y) = (x, y);
            s.pressure = pressure;
            s.stroke = 1.0;
            return;
        }

        let target = Target { x, y, pressure, ascension, declination, declination_x, declination_y, barrel: barrel * 360.0 };
        let mut dtime_left = dtime;
        let mut dabs_moved = self.state.partial_dabs;
        let mut dabs_todo = self.count_dabs_to(x, y, dtime_left as f32);
        let mut drawn = 0;
        while dabs_moved + dabs_todo >= 1.0 && drawn < MAX_DABS_PER_EVENT {
            drawn += 1;
            let ddab = if dabs_moved > 0.0 { 1.0 - dabs_moved } else { 1.0 };
            dabs_moved = 0.0;
            // A dab already due where the brush stands takes none of the way.
            let frac = if dabs_todo > 0.0 { (ddab / dabs_todo).clamp(0.0, 1.0) } else { 0.0 };
            let step = self.step_towards(&target, frac, ddab, (frac as f64 * dtime_left) as f32);
            let step_dtime = step.dtime;
            self.advance(&step, view);
            self.state.flip *= -1.0;
            self.draw(surface);
            self.random = self.rng.next();
            dtime_left -= step_dtime as f64;
            dabs_todo = self.count_dabs_to(x, y, dtime_left as f32);
        }
        // To the event itself, without a dab: the radius can depend on what changes faster than the dabs come.
        let step = self.step_towards(&target, 1.0, dabs_todo, dtime_left as f32);
        self.advance(&step, view);
        self.state.partial_dabs = dabs_moved + dabs_todo;
    }

    fn step_towards(&self, t: &Target, frac: f32, ddab: f32, dtime: f32) -> Step {
        let s = &self.state;
        Step {
            ddab,
            dtime,
            dx: frac * (t.x - s.x),
            dy: frac * (t.y - s.y),
            dpressure: frac * (t.pressure - s.pressure),
            declination: frac * (t.declination - s.declination),
            declination_x: frac * (t.declination_x - s.declination_x),
            declination_y: frac * (t.declination_y - s.declination_y),
            ascension: frac * angular_difference(s.ascension, t.ascension),
            barrel: frac * angular_difference(s.barrel_rotation, t.barrel),
        }
    }

    /// How many dabs lie between the brush and a position `dt` seconds away.
    fn count_dabs_to(&mut self, x: f32, y: f32, dt: f32) -> f32 {
        let base_radius = self.brush.base(Setting::RadiusLogarithmic).exp().clamp(RADIUS_MIN, RADIUS_MAX);
        let s = &mut self.state;
        if s.actual_radius == 0.0 {
            s.actual_radius = base_radius;
        }
        let (dx, dy) = (x - s.x, y - s.y);
        let dist = if s.dab_ratio > 1.0 {
            let angle = radians(s.dab_angle);
            let (cs, sn) = ((angle as f64).cos() as f32, (angle as f64).sin() as f32);
            let yyr = (dy * cs - dx * sn) * s.dab_ratio;
            let xxr = dy * sn + dx * cs;
            (yyr * yyr + xxr * xxr).sqrt()
        } else {
            dx.hypot(dy)
        };
        let count = dist / s.actual_radius * s.dabs_per_actual_radius + dist / base_radius * s.dabs_per_basic_radius + dt * s.dabs_per_second;
        if count.is_nan() || count < 0.0 { 0.0 } else { count }
    }

    /// One simulation step: moves the state, then works out every setting (`update_states_and_setting_values`).
    fn advance(&mut self, step: &Step, view: View) {
        let dtime = if step.dtime <= 0.0 { 0.001 } else { step.dtime };
        let v = |s: Setting| self.values[s as usize];
        let base_radius = self.brush.base(Setting::RadiusLogarithmic).exp();
        let rotation = modulo(degrees(view.rotation) + 180.0, 360.0) - 180.0;

        let s = &mut self.state;
        s.x += step.dx;
        s.y += step.dy;
        s.pressure += step.dpressure;
        s.declination += step.declination;
        s.ascension += step.ascension;
        s.declination_x += step.declination_x;
        s.declination_y += step.declination_y;
        s.view_zoom = view.zoom;
        s.view_rotation = rotation;
        let size = v(Setting::GridmapScale).exp() * GRID_SIZE;
        let grid = |at: f32, scale: f32| {
            let g = modulo((at * scale).abs(), size) / size * GRID_SIZE;
            if at < 0.0 { GRID_SIZE - g } else { g }
        };
        s.gridmap_x = grid(s.actual_x, v(Setting::GridmapScaleX));
        s.gridmap_y = grid(s.actual_y, v(Setting::GridmapScaleY));
        s.barrel_rotation += step.barrel;
        if s.pressure <= 0.0 {
            s.pressure = 0.0;
        }
        let threshold = self.brush.base(Setting::StrokeThreshold);
        if !s.stroke_started && s.pressure > threshold + 0.0001 {
            s.stroke_started = true;
            s.stroke = 0.0;
        } else if s.stroke_started && s.pressure <= threshold * 0.9 + 0.0001 {
            s.stroke_started = false;
        }

        // Speed as seen on the screen; the length of the stroke relates to the size of the brush instead.
        let norm_dx = step.dx / dtime * s.view_zoom;
        let norm_dy = step.dy / dtime * s.view_zoom;
        let norm_speed = norm_dx.hypot(norm_dy);
        let norm_dist = (step.dx / dtime / base_radius).hypot(step.dy / dtime / base_radius) * dtime;

        let mut inputs = [0f32; INPUT_COUNT];
        let mut set = |i: Input, value: f32| inputs[i as usize] = value;
        set(Input::Pressure, s.pressure * self.brush.base(Setting::PressureGainLog).exp());
        let speed = |(gamma, m, q): (f32, f32, f32), slow: f32| ((((gamma + slow) as f64).ln()) * m as f64 + q as f64) as f32;
        set(Input::Speed1, speed(self.speed[0], s.norm_speed1_slow));
        set(Input::Speed2, speed(self.speed[1], s.norm_speed2_slow));
        set(Input::Random, self.random as f32);
        set(Input::Stroke, s.stroke.min(1.0));
        let dir_angle = s.direction_dy.atan2(s.direction_dx);
        set(Input::Direction, modulo(degrees(dir_angle) + rotation + 180.0, 180.0));
        let dir_angle_360 = degrees(s.direction_angle_dy.atan2(s.direction_angle_dx));
        set(Input::DirectionAngle, (dir_angle_360 + rotation + 360.0) % 360.0);
        set(Input::TiltDeclination, s.declination);
        set(Input::TiltAscension, modulo(s.ascension + rotation + 180.0, 360.0) - 180.0);
        let radius_log = self.brush.base(Setting::RadiusLogarithmic);
        set(Input::Viewzoom, radius_log - (base_radius / s.view_zoom).ln());
        set(Input::AttackAngle, angular_difference(s.ascension, modulo(dir_angle_360 + 90.0, 360.0)));
        set(Input::BrushRadius, radius_log);
        set(Input::GridmapX, s.gridmap_x.clamp(0.0, GRID_SIZE));
        set(Input::GridmapY, s.gridmap_y.clamp(0.0, GRID_SIZE));
        set(Input::TiltDeclinationx, s.declination_x);
        set(Input::TiltDeclinationy, s.declination_y);
        set(Input::Custom, s.custom_input);
        set(Input::BarrelRotation, modulo(s.barrel_rotation, 360.0));
        for i in &mut inputs {
            if i.is_nan() {
                *i = 0.0;
            }
        }
        self.brush.eval(&inputs, &mut self.values);

        let v = |s: Setting| self.values[s as usize];
        let s = &mut self.state;
        s.dabs_per_basic_radius = v(Setting::DabsPerBasicRadius);
        s.dabs_per_actual_radius = v(Setting::DabsPerActualRadius);
        s.dabs_per_second = v(Setting::DabsPerSecond);

        let fac = 1.0 - exp_decay(v(Setting::SlowTrackingPerDab), step.ddab);
        s.actual_x += (s.x - s.actual_x) * fac;
        s.actual_y += (s.y - s.actual_y) * fac;

        s.norm_speed1_slow += (norm_speed - s.norm_speed1_slow) * (1.0 - exp_decay(v(Setting::Speed1Slowness), dtime));
        s.norm_speed2_slow += (norm_speed - s.norm_speed2_slow) * (1.0 - exp_decay(v(Setting::Speed2Slowness), dtime));
        let time_constant = ((v(Setting::OffsetBySpeedSlowness) * 0.01).exp() - 1.0).max(0.002);
        let fac = 1.0 - exp_decay(time_constant, dtime);
        s.norm_dx_slow += (norm_dx - s.norm_dx_slow) * fac;
        s.norm_dy_slow += (norm_dy - s.norm_dy_slow) * fac;

        let (mut dx, mut dy) = (step.dx * s.view_zoom, step.dy * s.view_zoom);
        let fac = 1.0 - exp_decay((v(Setting::DirectionFilter) * 0.5).exp() - 1.0, dx.hypot(dy));
        s.direction_angle_dx += (dx - s.direction_angle_dx) * fac;
        s.direction_angle_dy += (dy - s.direction_angle_dy) * fac;
        // Turns of 180° do not count for the plain direction: the closer of the two ways is followed.
        let sqr = |n: f32| n * n;
        if sqr(s.direction_dx - dx) + sqr(s.direction_dy - dy) > sqr(s.direction_dx + dx) + sqr(s.direction_dy + dy) {
            (dx, dy) = (-dx, -dy);
        }
        s.direction_dx += (dx - s.direction_dx) * fac;
        s.direction_dy += (dy - s.direction_dy) * fac;

        s.custom_input += (v(Setting::CustomInput) - s.custom_input) * (1.0 - exp_decay(v(Setting::CustomInputSlowness), 0.1));

        let stroke = (s.stroke + norm_dist * (-v(Setting::StrokeDurationLogarithmic)).exp()).max(0.0);
        let wrap = 1.0 + v(Setting::StrokeHoldtime).max(0.0);
        // A hold above 9.9 lasts for ever.
        s.stroke = if stroke >= wrap && wrap > 9.9 + 1.0 {
            1.0
        } else if stroke >= wrap {
            stroke % wrap
        } else {
            stroke
        };

        let radius = v(Setting::RadiusLogarithmic).exp();
        s.actual_radius = if radius.is_nan() { RADIUS_MIN } else { radius.clamp(RADIUS_MIN, RADIUS_MAX) };
        s.dab_ratio = v(Setting::EllipticalDabRatio);
        s.dab_angle = modulo(v(Setting::EllipticalDabAngle) - rotation + 180.0, 180.0) - 180.0;
    }

    fn directional_offsets(&self, base_radius: f32) -> (f32, f32) {
        let v = |s: Setting| self.values[s as usize];
        let multiplier = v(Setting::OffsetMultiplier).exp();
        if !multiplier.is_finite() {
            return (0.0, 0.0);
        }
        let s = &self.state;
        let (mut dx, mut dy) = (v(Setting::OffsetX), v(Setting::OffsetY));
        let adjust = v(Setting::OffsetAngleAdj);
        let direction = (degrees(s.direction_angle_dy.atan2(s.direction_angle_dx)) - 90.0) % 360.0;
        let flip = s.flip;
        let mut add = |amount: f32, angle: f32| {
            if amount != 0.0 {
                let angle = radians(angle);
                dx += angle.cos() * amount;
                dy += angle.sin() * amount;
            }
        };
        add(v(Setting::OffsetAngle), direction + adjust);
        add(v(Setting::OffsetAngleAsc), s.ascension - s.view_rotation + adjust);
        add(v(Setting::OffsetAngleView), -(s.view_rotation + adjust));
        add(v(Setting::OffsetAngle2).max(0.0) * flip, direction + adjust * flip);
        add(v(Setting::OffsetAngle2Asc).max(0.0) * flip, s.ascension - s.view_rotation + adjust * flip);
        add(v(Setting::OffsetAngle2View).max(0.0) * flip, -(s.view_rotation + adjust));
        // Far enough for any use, and not for a dab at the other end of the world.
        let limit = 3240.0;
        let scale = base_radius * multiplier;
        ((dx * scale).clamp(-limit, limit), (dy * scale).clamp(-limit, limit))
    }

    /// Works out one dab from the current settings and has the surface draw it (`prepare_and_draw_dab`).
    fn draw(&mut self, surface: &mut dyn Surface) {
        let mut opaque = (self.value(Setting::Opaque).max(0.0) * self.value(Setting::OpaqueMultiply)).clamp(0.0, 1.0) * self.opacity;
        let linearize = self.brush.base(Setting::OpaqueLinearize);
        if linearize != 0.0 {
            // Dabs overlap: each gets the opacity that adds up to the one asked for.
            let dabs_per_pixel = ((self.state.dabs_per_actual_radius + self.state.dabs_per_basic_radius) * 2.0).max(1.0);
            let dabs_per_pixel = 1.0 + linearize * (dabs_per_pixel - 1.0);
            opaque = 1.0 - (1.0 - opaque).powf(1.0 / dabs_per_pixel);
        }

        let base_radius = self.brush.base(Setting::RadiusLogarithmic).exp();
        let (offset_x, offset_y) = self.directional_offsets(base_radius);
        let mut x = self.state.actual_x + offset_x;
        let mut y = self.state.actual_y + offset_y;
        let by_speed = self.value(Setting::OffsetBySpeed);
        if by_speed != 0.0 && self.state.view_zoom > 0.0 {
            x += self.state.norm_dx_slow * by_speed * 0.1 / self.state.view_zoom;
            y += self.state.norm_dy_slow * by_speed * 0.1 / self.state.view_zoom;
        }
        let by_random = self.value(Setting::OffsetByRandom);
        if by_random != 0.0 {
            let amplitude = by_random.max(0.0);
            x += self.rng.gauss() * amplitude * base_radius;
            y += self.rng.gauss() * amplitude * base_radius;
        }
        let mut radius = self.state.actual_radius;
        let radius_by_random = self.value(Setting::RadiusByRandom);
        if radius_by_random != 0.0 {
            let noise = self.rng.gauss() * radius_by_random;
            radius = (self.value(Setting::RadiusLogarithmic) + noise).exp().clamp(RADIUS_MIN, RADIUS_MAX);
            let ratio = self.state.actual_radius / radius;
            if ratio * ratio <= 1.0 {
                opaque *= ratio * ratio;
            }
        }
        // From here on in pixels.
        x *= self.scale;
        y *= self.scale;
        radius *= self.scale;
        if !(x.is_finite() && y.is_finite() && radius.is_finite() && opaque.is_finite()) {
            return;
        }

        let paint = self.value(Setting::PaintMode);
        let as_light = paint <= 0.0 && self.brush.get(Setting::PaintMode).constant();
        let mut color = hsv_to_rgb([self.brush.base(Setting::ColorH), self.brush.base(Setting::ColorS), self.brush.base(Setting::ColorV)]);

        let smudge = self.value(Setting::Smudge);
        let smudge_length = self.value(Setting::SmudgeLength);
        let bucket = (self.value(Setting::SmudgeBucket).round().max(0.0) as usize).min(self.buckets.len() - 1);
        if smudge_length < 1.0 && (smudge != 0.0 || !self.brush.get(Setting::Smudge).constant()) && !self.pick_up(surface, bucket, smudge_length, x, y, radius, as_light, paint) {
            return;
        }
        let mut alpha = 1.0;
        if smudge > 0.0 {
            // A part transparent colour on the brush erases towards that transparency.
            let held = self.buckets[bucket].color;
            let factor = smudge.min(1.0);
            alpha = ((1.0 - factor) + factor * held[3]).clamp(0.0, 1.0);
            if alpha > 0.0 {
                if as_light {
                    for i in 0..3 {
                        color[i] = (factor * held[i] + (1.0 - factor) * color[i]) / alpha;
                    }
                } else {
                    let mixed = mix_colors(held, [color[0], color[1], color[2], 1.0], factor, paint);
                    color.copy_from_slice(&mixed[..3]);
                }
            }
        }
        let eraser = self.value(Setting::Eraser);
        if eraser != 0.0 {
            alpha *= 1.0 - eraser;
        }

        let (hue, hsv_s, value) = (self.value(Setting::ChangeColorH), self.value(Setting::ChangeColorHsvS), self.value(Setting::ChangeColorV));
        if hue != 0.0 || hsv_s != 0.0 || value != 0.0 {
            let mut hsv = rgb_to_hsv(color);
            hsv[0] += hue;
            hsv[1] += hsv[1] * hsv[2] * hsv_s;
            hsv[2] += value;
            color = hsv_to_rgb(hsv);
        }
        let (lightness, hsl_s) = (self.value(Setting::ChangeColorL), self.value(Setting::ChangeColorHslS));
        if lightness != 0.0 || hsl_s != 0.0 {
            let mut hsl = rgb_to_hsl(color);
            hsl[2] += lightness;
            hsl[1] += hsl[1] * (1.0 - hsl[2]).abs().min(hsl[2].abs()) * 2.0 * hsl_s;
            color = hsl_to_rgb(hsl);
        }

        let mut hardness = self.value(Setting::Hardness).clamp(0.0, 1.0);
        let softness = self.value(Setting::Softness).clamp(0.0, 1.0);
        // The edge fades over at least `anti_aliasing` pixels; radius and hardness change together so the dab looks the same size.
        let fadeout = self.value(Setting::AntiAliasing);
        if radius * (1.0 - hardness) < fadeout {
            let optical = radius - (1.0 - hardness) * radius / 2.0;
            hardness = (optical - fadeout / 2.0) / (optical + fadeout / 2.0);
            radius = fadeout / (1.0 - hardness);
        }
        let snap = self.value(Setting::SnapToPixel);
        if snap > 0.0 {
            x += (x.floor() + 0.5 - x) * snap;
            y += (y.floor() + 0.5 - y) * snap;
            let mut snapped = ((radius * 2.0).round() / 2.0).max(0.5);
            if snap > 0.9999 {
                snapped -= 0.0001;
            }
            radius += (snapped - radius) * snap;
        }
        surface.draw_dab(&Dab {
            x,
            y,
            radius,
            color,
            opaque,
            hardness,
            softness,
            alpha,
            aspect: self.state.dab_ratio,
            angle: self.state.dab_angle,
            lock_alpha: self.value(Setting::LockAlpha),
            colorize: self.value(Setting::Colorize),
            posterize: self.value(Setting::Posterize),
            posterize_num: self.value(Setting::PosterizeNum),
            paint,
        });
    }

    /// Takes colour from the canvas onto the brush (`update_smudge_color`); false when the canvas there is too clear, or not
    /// clear enough, for the brush to paint.
    #[allow(clippy::too_many_arguments)]
    fn pick_up(&mut self, surface: &mut dyn Surface, bucket: usize, smudge_length: f32, x: f32, y: f32, radius: f32, as_light: bool, paint: f32) -> bool {
        let mut keep = smudge_length.max(0.01);
        let length_log = self.value(Setting::SmudgeLengthLog);
        let smudge_radius = (radius * self.value(Setting::SmudgeRadiusLog).exp()).clamp(RADIUS_MIN, RADIUS_MAX * self.scale.max(1.0));
        let limit = self.value(Setting::SmudgeTransparency);
        let b = &mut self.buckets[bucket];
        // Reading the canvas costs as much as a dab, so a recent colour is used again.
        let recentness = b.recentness * keep;
        b.recentness = recentness;
        if recentness < ((0.5 * keep).powf(length_log) + 1e-16).min(1.0) {
            if recentness == 0.0 {
                keep = 0.0;
            }
            b.recentness = 1.0;
            let sampled = surface.get_color((x + 0.5).floor(), (y + 0.5).floor(), smudge_radius, if as_light { -1.0 } else { paint });
            if (limit > 0.0 && sampled[3] < limit) || (limit < 0.0 && sampled[3] > -limit) {
                return false;
            }
            b.sampled = sampled;
        }
        let [r, g, bl, a] = b.sampled;
        if as_light {
            let new = (1.0 - keep) * a;
            b.color = [keep * b.color[0] + new * r, keep * b.color[1] + new * g, keep * b.color[2] + new * bl, (keep * b.color[3] + new).clamp(0.0, 1.0)];
        } else if a > WGM_EPSILON * 10.0 {
            b.color = mix_colors(b.color, b.sampled, keep, paint);
        } else {
            b.color[3] = (b.color[3] + a) / 2.0;
        }
        true
    }
}
