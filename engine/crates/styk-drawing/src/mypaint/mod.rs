//! MyPaint's brush engine (libmypaint, ISC licence) for the drawing workspace.
//!
//! | Module | libmypaint |
//! | --- | --- |
//! | [`settings`] | `brushsettings.json` |
//! | [`brush`] | `mypaint-mapping.c`, the `.myb` reader |
//! | [`engine`] | `mypaint-brush.c` |
//! | [`rng`] | `rng-double.c` |
//! | [`color`] | `helpers.c` |
//! | [`dab`] | `brushmodes.c`, the dab mask and colour reading of `mypaint-tiled-surface.c` |

pub mod brush;
pub mod color;
pub mod dab;
pub mod engine;
pub mod rng;
pub mod settings;
