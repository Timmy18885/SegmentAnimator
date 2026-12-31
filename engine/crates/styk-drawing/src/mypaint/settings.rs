//! Every brush setting and every input of MyPaint's brush engine, from libmypaint's `brushsettings.json`
//! (ISC licence, see THIRD_PARTY_NOTICES.md): the names are the ones `.myb` files use.
//!
//! One default differs: `paint_mode` (pigment mixing) is 0 here and 1 in libmypaint 1.6. Brushes that do not
//! mention it were made before it existed, for plain mixing.

/// What a setting is: its `.myb` name, its range and the value it has when a brush does not mention it.
pub struct SettingInfo {
    pub name: &'static str,
    /// Constant during a stroke: inputs cannot change it.
    pub constant: bool,
    pub min: f32,
    pub default: f32,
    pub max: f32,
}

macro_rules! settings {
    ($($variant:ident $name:literal $constant:literal $min:literal $default:literal $max:literal;)*) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        #[repr(usize)]
        pub enum Setting { $($variant),* }
        pub const SETTINGS: &[SettingInfo] = &[$(SettingInfo { name: $name, constant: $constant, min: $min, default: $default, max: $max }),*];
        impl Setting {
            pub const ALL: &'static [Setting] = &[$(Setting::$variant),*];
            pub fn named(name: &str) -> Option<Setting> {
                match name { $($name => Some(Setting::$variant),)* _ => None }
            }
        }
    };
}

macro_rules! inputs {
    ($($variant:ident $name:literal;)*) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        #[repr(usize)]
        pub enum Input { $($variant),* }
        impl Input {
            pub const ALL: &'static [Input] = &[$(Input::$variant),*];
            pub fn name(self) -> &'static str {
                match self { $(Input::$variant => $name),* }
            }
            pub fn named(name: &str) -> Option<Input> {
                match name { $($name => Some(Input::$variant),)* _ => None }
            }
        }
    };
}

settings! {
    Opaque "opaque" false 0.0 1.0 2.0;
    OpaqueMultiply "opaque_multiply" false 0.0 0.0 2.0;
    OpaqueLinearize "opaque_linearize" true 0.0 0.9 2.0;
    RadiusLogarithmic "radius_logarithmic" false -2.0 2.0 6.0;
    Hardness "hardness" false 0.0 0.8 1.0;
    Softness "softness" false 0.0 0.0 1.0;
    AntiAliasing "anti_aliasing" false 0.0 1.0 5.0;
    DabsPerBasicRadius "dabs_per_basic_radius" false 0.0 0.0 200.0;
    DabsPerActualRadius "dabs_per_actual_radius" false 0.0 2.0 200.0;
    DabsPerSecond "dabs_per_second" false 0.0 0.0 200.0;
    GridmapScale "gridmap_scale" false -10.0 0.0 10.0;
    GridmapScaleX "gridmap_scale_x" false 0.0 1.0 10.0;
    GridmapScaleY "gridmap_scale_y" false 0.0 1.0 10.0;
    RadiusByRandom "radius_by_random" false 0.0 0.0 1.5;
    Speed1Slowness "speed1_slowness" false 0.0 0.04 0.2;
    Speed2Slowness "speed2_slowness" false 0.0 0.8 3.0;
    Speed1Gamma "speed1_gamma" true -8.0 4.0 8.0;
    Speed2Gamma "speed2_gamma" true -8.0 4.0 8.0;
    OffsetByRandom "offset_by_random" false 0.0 0.0 25.0;
    OffsetY "offset_y" false -40.0 0.0 40.0;
    OffsetX "offset_x" false -40.0 0.0 40.0;
    OffsetAngle "offset_angle" false -40.0 0.0 40.0;
    OffsetAngleAsc "offset_angle_asc" false -40.0 0.0 40.0;
    OffsetAngleView "offset_angle_view" false -40.0 0.0 40.0;
    OffsetAngle2 "offset_angle_2" false 0.0 0.0 40.0;
    OffsetAngle2Asc "offset_angle_2_asc" false 0.0 0.0 40.0;
    OffsetAngle2View "offset_angle_2_view" false 0.0 0.0 40.0;
    OffsetAngleAdj "offset_angle_adj" false -180.0 0.0 180.0;
    OffsetMultiplier "offset_multiplier" false -2.0 0.0 3.0;
    OffsetBySpeed "offset_by_speed" false -3.0 0.0 3.0;
    OffsetBySpeedSlowness "offset_by_speed_slowness" false 0.0 1.0 15.0;
    SlowTracking "slow_tracking" true 0.0 0.0 10.0;
    SlowTrackingPerDab "slow_tracking_per_dab" false 0.0 0.0 10.0;
    TrackingNoise "tracking_noise" true 0.0 0.0 12.0;
    ColorH "color_h" true 0.0 0.0 1.0;
    ColorS "color_s" true -0.5 0.0 1.5;
    ColorV "color_v" true -0.5 0.0 1.5;
    RestoreColor "restore_color" true 0.0 0.0 1.0;
    ChangeColorH "change_color_h" false -2.0 0.0 2.0;
    ChangeColorL "change_color_l" false -2.0 0.0 2.0;
    ChangeColorHslS "change_color_hsl_s" false -2.0 0.0 2.0;
    ChangeColorV "change_color_v" false -2.0 0.0 2.0;
    ChangeColorHsvS "change_color_hsv_s" false -2.0 0.0 2.0;
    Smudge "smudge" false 0.0 0.0 1.0;
    PaintMode "paint_mode" false 0.0 0.0 1.0;
    SmudgeTransparency "smudge_transparency" false -1.0 0.0 1.0;
    SmudgeLength "smudge_length" false 0.0 0.5 1.0;
    SmudgeLengthLog "smudge_length_log" false 0.0 0.0 20.0;
    SmudgeBucket "smudge_bucket" false 0.0 0.0 255.0;
    SmudgeRadiusLog "smudge_radius_log" false -1.6 0.0 1.6;
    Eraser "eraser" false 0.0 0.0 1.0;
    StrokeThreshold "stroke_threshold" true 0.0 0.0 0.5;
    StrokeDurationLogarithmic "stroke_duration_logarithmic" false -1.0 4.0 14.0;
    StrokeHoldtime "stroke_holdtime" false 0.0 0.0 10.0;
    CustomInput "custom_input" false -5.0 0.0 5.0;
    CustomInputSlowness "custom_input_slowness" false 0.0 0.0 10.0;
    EllipticalDabRatio "elliptical_dab_ratio" false 1.0 1.0 10.0;
    EllipticalDabAngle "elliptical_dab_angle" false 0.0 90.0 180.0;
    DirectionFilter "direction_filter" false 0.0 2.0 10.0;
    LockAlpha "lock_alpha" false 0.0 0.0 1.0;
    Colorize "colorize" false 0.0 0.0 1.0;
    Posterize "posterize" false 0.0 0.0 1.0;
    PosterizeNum "posterize_num" false 0.01 0.05 1.28;
    SnapToPixel "snap_to_pixel" false 0.0 0.0 1.0;
    PressureGainLog "pressure_gain_log" true -1.8 0.0 1.8;
}

inputs! {
    Pressure "pressure";
    Random "random";
    Stroke "stroke";
    Direction "direction";
    TiltDeclination "tilt_declination";
    TiltAscension "tilt_ascension";
    Speed1 "speed1";
    Speed2 "speed2";
    Custom "custom";
    DirectionAngle "direction_angle";
    AttackAngle "attack_angle";
    TiltDeclinationx "tilt_declinationx";
    TiltDeclinationy "tilt_declinationy";
    GridmapX "gridmap_x";
    GridmapY "gridmap_y";
    Viewzoom "viewzoom";
    BrushRadius "brush_radius";
    BarrelRotation "barrel_rotation";
}

pub const SETTING_COUNT: usize = SETTINGS.len();
pub const INPUT_COUNT: usize = Input::ALL.len();
