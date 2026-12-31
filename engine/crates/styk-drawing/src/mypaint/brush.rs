//! A MyPaint brush: its settings, each a base value plus curves over the inputs (`mypaint-mapping.c`), read from the
//! JSON of a `.myb` file or from the compact form the editor keeps.

use styk_doc::Value;

use super::settings::{Input, Setting, INPUT_COUNT, SETTINGS, SETTING_COUNT};
use crate::error::{fail, Result};

/// Points one curve may have (libmypaint's own limit).
pub const MAX_CURVE_POINTS: usize = 64;

#[derive(Clone, Debug, PartialEq)]
pub struct Curve {
    pub input: Input,
    /// Two or more points, with x never decreasing.
    pub points: Vec<(f32, f32)>,
}

impl Curve {
    fn eval(&self, x: f32) -> f32 {
        let p = &self.points;
        let (mut x0, mut y0) = p[0];
        let (mut x1, mut y1) = p[1];
        for &(x2, y2) in &p[2..] {
            if x <= x1 {
                break;
            }
            (x0, y0) = (x1, y1);
            (x1, y1) = (x2, y2);
        }
        if x0 == x1 || y0 == y1 { y0 } else { (y1 * (x - x0) + y0 * (x1 - x)) / (x1 - x0) }
    }
}

/// How one setting is worked out at every dab.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Mapping {
    pub base: f32,
    pub curves: Vec<Curve>,
}

impl Mapping {
    pub fn eval(&self, inputs: &[f32; INPUT_COUNT]) -> f32 {
        self.curves.iter().fold(self.base, |sum, c| sum + c.eval(inputs[c.input as usize]))
    }
    pub fn constant(&self) -> bool {
        self.curves.is_empty()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Brush {
    settings: Vec<Mapping>,
}

impl Default for Brush {
    /// Every setting at its default; opacity follows the pen's pressure, as in a new MyPaint brush.
    fn default() -> Brush {
        let mut brush = Brush { settings: SETTINGS.iter().map(|s| Mapping { base: s.default, curves: Vec::new() }).collect() };
        brush.settings[Setting::OpaqueMultiply as usize].curves.push(Curve { input: Input::Pressure, points: vec![(0.0, 0.0), (1.0, 1.0)] });
        brush
    }
}

fn number(value: &Value) -> Result<f32> {
    match value.as_f64() {
        Some(n) if n.is_finite() && n.abs() < 1e9 => Ok(n as f32),
        _ => fail("errors.drawingBrush.invalidBrushSettings"),
    }
}

/// `[[x, y], …]` or the flat `[x, y, …]`.
fn points(value: &Value) -> Result<Vec<(f32, f32)>> {
    let invalid = || fail("errors.drawingBrush.invalidBrushSettings");
    let flat: Vec<f32> = if let Some(nums) = value.as_nums() {
        nums.iter().map(|n| n as f32).collect()
    } else if let Some(items) = value.as_arr() {
        let mut out = Vec::new();
        for item in items {
            match (item.as_nums(), item.as_arr()) {
                (Some(pair), _) if pair.len() == 2 => out.extend(pair.iter().map(|n| n as f32)),
                (_, Some(pair)) if pair.len() == 2 => out.extend([number(&pair[0])?, number(&pair[1])?]),
                _ => return invalid(),
            }
        }
        out
    } else {
        return invalid();
    };
    let out: Vec<(f32, f32)> = flat.chunks_exact(2).map(|p| (p[0], p[1])).collect();
    if out.len() > MAX_CURVE_POINTS || flat.len() % 2 != 0 || flat.iter().any(|n| !n.is_finite()) || out.windows(2).any(|w| w[1].0 < w[0].0) {
        return invalid();
    }
    Ok(out)
}

impl Brush {
    /// The `settings` object of a `.myb` file: `{name: {base_value, inputs: {input: [[x, y], …]}}}`, or a plain number for a
    /// setting without curves. A setting the object leaves out has its default. Settings and inputs MyPaint does not have
    /// (or no longer has) are ignored, as MyPaint ignores them.
    pub fn from_settings(value: &Value) -> Result<Brush> {
        let Some(object) = value.as_obj() else { return fail("errors.drawingBrush.invalidBrushSettings") };
        let mut brush = Brush::default();
        for i in 0..SETTING_COUNT {
            let Some(v) = object.get(SETTINGS[i].name) else { continue };
            let mut mapping = Mapping::default();
            match v.as_obj() {
                None => mapping.base = number(v)?,
                Some(o) => {
                    mapping.base = o.get("base_value").map_or(Ok(SETTINGS[i].default), number)?;
                    if let Some(inputs) = o.get("inputs").and_then(Value::as_obj) {
                        for &input in Input::ALL {
                            let Some(curve) = inputs.get(input.name()) else { continue };
                            let points = points(curve)?;
                            // One point is no curve; MyPaint refuses it and its settings page never writes it.
                            if points.len() >= 2 && !SETTINGS[i].constant {
                                mapping.curves.push(Curve { input, points });
                            }
                        }
                    }
                }
            }
            brush.settings[i] = mapping;
        }
        Ok(brush)
    }

    pub fn get(&self, setting: Setting) -> &Mapping {
        &self.settings[setting as usize]
    }
    pub fn base(&self, setting: Setting) -> f32 {
        self.settings[setting as usize].base
    }
    pub fn set_base(&mut self, setting: Setting, base: f32) {
        self.settings[setting as usize].base = base;
    }
    /// Fixes a setting at one value, without curves.
    pub fn fix(&mut self, setting: Setting, base: f32) {
        self.settings[setting as usize] = Mapping { base, curves: Vec::new() };
    }
    pub(super) fn eval(&self, inputs: &[f32; INPUT_COUNT], out: &mut [f32; SETTING_COUNT]) {
        for (value, mapping) in out.iter_mut().zip(&self.settings) {
            *value = mapping.eval(inputs);
        }
    }
}
