//! Colour conversions of libmypaint's `helpers.c`: HSV, HSL, and the ten-band spectral mixing behind MyPaint's pigment brushes.

fn clamp(v: f32, a: f32, b: f32) -> f32 {
    if v < a {
        a
    } else if v > b {
        b
    } else {
        v
    }
}

pub fn rgb_to_hsv(rgb: [f32; 3]) -> [f32; 3] {
    let [r, g, b] = rgb.map(|c| clamp(c, 0.0, 1.0));
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let delta = max - min;
    if delta <= 0.0001 {
        return [0.0, 0.0, max];
    }
    let mut h = if r == max {
        let h = (g - b) / delta;
        if h < 0.0 { h + 6.0 } else { h }
    } else if g == max {
        2.0 + (b - r) / delta
    } else {
        4.0 + (r - g) / delta
    };
    h /= 6.0;
    [h, delta / max, max]
}

pub fn hsv_to_rgb(hsv: [f32; 3]) -> [f32; 3] {
    let h = hsv[0] - hsv[0].floor();
    let s = clamp(hsv[1], 0.0, 1.0) as f64;
    let v = clamp(hsv[2], 0.0, 1.0) as f64;
    if s == 0.0 {
        return [v as f32; 3];
    }
    let hue = if h == 1.0 { 0.0 } else { h as f64 * 6.0 };
    let i = hue as i32;
    let f = hue - i as f64;
    let w = v * (1.0 - s);
    let q = v * (1.0 - s * f);
    let t = v * (1.0 - s * (1.0 - f));
    let (r, g, b) = match i {
        0 => (v, t, w),
        1 => (q, v, w),
        2 => (w, v, t),
        3 => (w, q, v),
        4 => (t, w, v),
        _ => (v, w, q),
    };
    [r as f32, g as f32, b as f32]
}

pub fn rgb_to_hsl(rgb: [f32; 3]) -> [f32; 3] {
    let [r, g, b] = rgb.map(|c| clamp(c, 0.0, 1.0) as f64);
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) / 2.0;
    if max == min {
        return [0.0, 0.0, l as f32];
    }
    let s = if l <= 0.5 { (max - min) / (max + min) } else { (max - min) / (2.0 - max - min) };
    let delta = max - min;
    let mut h = if r == max {
        (g - b) / delta
    } else if g == max {
        2.0 + (b - r) / delta
    } else {
        4.0 + (r - g) / delta
    };
    h /= 6.0;
    if h < 0.0 {
        h += 1.0;
    }
    [h as f32, s as f32, l as f32]
}

fn hsl_value(n1: f64, n2: f64, hue: f64) -> f64 {
    let hue = if hue > 6.0 {
        hue - 6.0
    } else if hue < 0.0 {
        hue + 6.0
    } else {
        hue
    };
    if hue < 1.0 {
        n1 + (n2 - n1) * hue
    } else if hue < 3.0 {
        n2
    } else if hue < 4.0 {
        n1 + (n2 - n1) * (4.0 - hue)
    } else {
        n1
    }
}

pub fn hsl_to_rgb(hsl: [f32; 3]) -> [f32; 3] {
    let h = (hsl[0] - hsl[0].floor()) as f64;
    let s = clamp(hsl[1], 0.0, 1.0) as f64;
    let l = clamp(hsl[2], 0.0, 1.0) as f64;
    if s == 0.0 {
        return [l as f32; 3];
    }
    let m2 = if l <= 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let m1 = 2.0 * l - m2;
    [hsl_value(m1, m2, h * 6.0 + 2.0) as f32, hsl_value(m1, m2, h * 6.0) as f32, hsl_value(m1, m2, h * 6.0 - 2.0) as f32]
}

pub const WGM_EPSILON: f32 = 0.001;
pub type Spectrum = [f32; 10];

const T_MATRIX: [Spectrum; 3] = [
    [0.026595621, 0.049779426, 0.02244985, -0.21845369, -0.25689488, 0.4458817, 0.7723659, 0.19449876, 0.014038158, 0.0076872645],
    [-0.032601673, -0.061021043, -0.05249, 0.2066591, 0.57249634, 0.31783725, -0.021216624, -0.019387669, -0.001521339, -0.0008351816],
    [0.33947547, 0.6354014, 0.7715208, 0.11322264, -0.055251114, -0.04822258, -0.012966666, -0.0015238145, -0.00009471895, -0.000051604595],
];
const SPECTRAL_R: Spectrum = [0.009281363, 0.009732627, 0.011254253, 0.015105579, 0.024797924, 0.083622586, 0.97786504, 1.0, 0.99996105, 1.0];
const SPECTRAL_G: Spectrum = [0.0028541274, 0.0039175897, 0.012132152, 0.7482592, 1.0, 0.86569595, 0.03747747, 0.02281679, 0.02174742, 0.02138494];
const SPECTRAL_B: Spectrum = [0.53705215, 0.5466464, 0.5755018, 0.25877884, 0.041709922, 0.012662639, 0.007485593, 0.0067669007, 0.006699765, 0.00667622];

pub fn rgb_to_spectral(r: f32, g: f32, b: f32) -> Spectrum {
    let offset = 1.0 - WGM_EPSILON;
    let r = r * offset + WGM_EPSILON;
    let g = g * offset + WGM_EPSILON;
    let b = b * offset + WGM_EPSILON;
    std::array::from_fn(|i| SPECTRAL_R[i] * r + SPECTRAL_G[i] * g + SPECTRAL_B[i] * b)
}

pub fn spectral_to_rgb(s: &Spectrum) -> [f32; 3] {
    let offset = 1.0 - WGM_EPSILON;
    std::array::from_fn(|c| {
        let sum: f32 = (0..10).map(|i| T_MATRIX[c][i] * s[i]).sum();
        clamp((sum - WGM_EPSILON) / offset, 0.0, 1.0)
    })
}

/// `fastpow` of fastapprox (Paul Mineiro, BSD licence): what libmypaint mixes pixels with.
#[inline]
pub fn fastpow(x: f32, p: f32) -> f32 {
    let bits = x.to_bits();
    let mantissa = f32::from_bits((bits & 0x007F_FFFF) | 0x3f00_0000);
    let y = bits as f32 * 1.192_092_9e-7;
    let log2 = y - 124.225_52 - 1.498_030_3 * mantissa - 1.725_88 / (0.352_088_72 + mantissa);
    let p = p * log2;
    let offset = if p < 0.0 { 1.0 } else { 0.0 };
    let clipped = if p < -126.0 { -126.0 } else { p };
    let z = clipped - (clipped as i32) as f32 + offset;
    f32::from_bits(((1u32 << 23) as f32 * (clipped + 121.274_06 + 27.728_024 / (4.842_525_5 - z) - 1.490_129_1 * z)) as u32)
}

/// Mixes the colour `a` (weight `fac`) into `b`, both straight RGBA, as light and as pigment in the proportion `paint` (`mix_colors`).
pub fn mix_colors(a: [f32; 4], b: [f32; 4], fac: f32, paint: f32) -> [f32; 4] {
    let opa_a = fac;
    let opa_b = 1.0 - opa_a;
    let mut out = [0.0, 0.0, 0.0, clamp(opa_a * a[3] + opa_b * b[3], 0.0, 1.0)];
    let sfac_a = if a[3] == 0.0 { 0.0 } else { opa_a * a[3] / (a[3] + b[3] * opa_b) };
    let sfac_b = 1.0 - sfac_a;
    if paint > 0.0 {
        let sa = rgb_to_spectral(a[0], a[1], a[2]);
        let sb = rgb_to_spectral(b[0], b[1], b[2]);
        let mix: Spectrum = std::array::from_fn(|i| sa[i].powf(sfac_a) * sb[i].powf(sfac_b));
        out[..3].copy_from_slice(&spectral_to_rgb(&mix));
    }
    if paint < 1.0 {
        for i in 0..3 {
            out[i] = out[i] * paint + (1.0 - paint) * (a[i] * opa_a + b[i] * opa_b);
        }
    }
    out
}
