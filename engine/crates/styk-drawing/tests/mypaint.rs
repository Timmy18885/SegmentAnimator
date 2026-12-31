//! Strokes painted by the port of MyPaint's engine.
//!
//! `fixtures/mypaint.json` was recorded from libmypaint itself (the C library, April 2026, built natively and painting on
//! its own tiled surface): one stroke of eleven of MyPaint's brushes over a canvas half empty, half in stripes of red,
//! green and blue, kept as the mean colour of each square of 16 pixels, in sixteenths. The brushes are from
//! mypaint-brushes (CC0) and cover pencils, smudging, watercolour, pigment mixing, curves over every kind of input,
//! elongated dabs, scattering and erasing.

use styk_doc::json::parse;
use styk_doc::{Obj, Value};
use styk_drawing::mask::Mask;
use styk_drawing::path_fill::{fill_path, PathFill};
use styk_drawing::stroke::{DrawingStroke, ReachStroke, SeedTile, StrokeEngine, StrokeSettings, EVENT_FLOATS};
use styk_drawing::tiles::{apply_tile_changes, TileChange, TileStore, TILE, TILE_BYTES};

fn get<'a>(v: &'a Value, key: &str) -> &'a Value {
    v.as_obj().and_then(|o| o.get(key)).unwrap_or(&Value::Null)
}
fn numbers(v: &Value) -> Vec<f64> {
    v.elements().map(|e| e.into_iter().filter_map(|v| v.as_f64()).collect()).unwrap_or_default()
}
fn settings(pairs: Vec<(&str, Value)>) -> Value {
    let mut o = Obj::new();
    for (k, v) in pairs {
        o.set(k, v);
    }
    Value::object(o)
}
fn list(values: &[f64]) -> Value {
    Value::array(values.iter().map(|&n| Value::Num(n)).collect())
}

/// Paints a whole stroke in batches, seeding the worker with what the interface's run says it reaches.
fn paint(store: &TileStore, value: &Value, events: &[f64], batch: usize, mask: Option<Mask>) -> Result<Vec<TileChange>, &'static str> {
    let mut path = ReachStroke::new(&StrokeSettings::from_value(value).map_err(|e| e.key)?);
    let mut engine = StrokeEngine::new();
    engine.begin(1, value, mask).map_err(|e| e.key)?;
    for (i, batch) in events.chunks(batch * EVENT_FLOATS).enumerate() {
        path.events(batch);
        let seeds = std::mem::take(&mut path.reach.tiles).into_iter().map(|(tx, ty)| SeedTile { tx, ty, pixels: store.get(tx, ty).map(|t| t.pixels.to_vec()) }).collect();
        engine.events(1, i as f64 + 1.0, batch, seeds).map_err(|e| e.key)?.unwrap();
    }
    Ok(engine.end(1).unwrap())
}

fn stripes() -> TileStore {
    let mut store = TileStore::new();
    for ty in 2..4 {
        for tx in 0..4 {
            let mut pixels = vec![0u8; TILE_BYTES];
            for (q, p) in pixels.chunks_exact_mut(4).enumerate() {
                p[((tx * TILE) as usize + q % 64) / 32 % 3] = 255;
                p[3] = 255;
            }
            store.set(tx, ty, Some(&pixels)).unwrap();
        }
    }
    store
}

/// A line across `y`, `n` events of `pressure` from `x0` to `x1`, pen down and up included.
fn line(x0: f64, x1: f64, y: f64, n: usize, pressure: f64) -> Vec<f64> {
    let mut events = Vec::new();
    for i in 0..n {
        let x = x0 + (x1 - x0) * i as f64 / (n - 1) as f64;
        events.extend([if i == 0 { 1.0 } else { 0.0 }, x, y, pressure, 0.0, 0.0, 0.008, 0.0]);
    }
    events.extend([2.0, x1, y, 0.0, 0.0, 0.0, 0.016, 0.0]);
    events
}

fn round_brush(size: f64) -> Vec<(&'static str, Value)> {
    let brush = parse(br#"{"opaque":1,"opaque_multiply":1,"hardness":0.9,"dabs_per_actual_radius":4}"#).unwrap();
    vec![("brush", brush), ("size", Value::Num(size)), ("color", list(&[200.0, 30.0, 40.0]))]
}

#[test]
fn strokes_match_libmypaint() {
    let path = format!("{}/tests/fixtures/mypaint.json", env!("CARGO_MANIFEST_DIR"));
    let root = parse(&std::fs::read(path).unwrap()).unwrap();
    let events: Vec<f64> = get(&root, "events").elements().unwrap().into_iter().flat_map(|e| numbers(&e)).collect();
    let mut failed = Vec::new();
    for case in get(&root, "cases").elements().unwrap() {
        let value = settings(vec![("brush", get(&case, "brush").clone()), ("color", get(&root, "color").clone()), ("seed", Value::Num(1000.0))]);
        let mut store = stripes();
        let changes = paint(&store, &value, &events, 7, None).unwrap();
        apply_tile_changes(&mut store, &changes, true).unwrap();
        let expected = numbers(get(&case, "grid"));
        let mut worst = 0f64;
        for cell in 0..256usize {
            let mut sum = [0f64; 4];
            for q in 0..256usize {
                let p = store.pixel(((cell % 16) * 16 + q % 16) as i64, ((cell / 16) * 16 + q / 16) as i64);
                let a = p[3] as f64 / 255.0;
                for i in 0..3 {
                    sum[i] += p[i] as f64 * a;
                }
                sum[3] += p[3] as f64;
            }
            for i in 0..4 {
                worst = worst.max((sum[i] / 256.0 - expected[cell * 4 + i] / 16.0).abs());
            }
        }
        eprintln!("{:?}: {worst:.3}", get(&case, "name").text());
        // Half a step of eight bits, and the sixteenth the recording rounds to.
        if worst > 0.75 {
            failed.push(format!("{:?} differs by {worst}", get(&case, "name").text()));
        }
    }
    assert!(failed.is_empty(), "{failed:#?}");
}

#[test]
fn the_batches_of_a_stroke_do_not_change_it() {
    let mut value = round_brush(24.0);
    value[0].1 = parse(br#"{"opaque":0.7,"opaque_multiply":1,"hardness":0.4,"dabs_per_actual_radius":3,"smudge":0.6,"smudge_length":0.7,"offset_by_random":0.8,"radius_by_random":0.2}"#).unwrap();
    let value = settings(value);
    let events = line(20.0, 230.0, 128.0, 40, 0.6);
    let whole = paint(&stripes(), &value, &events, 1000, None).unwrap();
    assert!(whole.len() > 3);
    for batch in [1, 5] {
        let mut parts = paint(&stripes(), &value, &events, batch, None).unwrap();
        parts.sort_by_key(|c| (c.tx, c.ty));
        let mut whole = whole.clone();
        whole.sort_by_key(|c| (c.tx, c.ty));
        assert_eq!(whole, parts, "batches of {batch}");
    }
}

#[test]
fn a_tap_leaves_a_dab_and_a_hover_nothing() {
    let value = settings(round_brush(10.0));
    let tap = [1.0, 32.0, 32.0, 0.5, 0.0, 0.0, 0.008, 0.0, 2.0, 32.0, 32.0, 0.0, 0.0, 0.0, 0.016, 0.0];
    let changes = paint(&TileStore::new(), &value, &tap, 10, None).unwrap();
    assert_eq!(changes.len(), 1);
    let mut store = TileStore::new();
    apply_tile_changes(&mut store, &changes, true).unwrap();
    let [r, g, b, a] = store.pixel(32, 32);
    assert!((r, g, b) == (200, 30, 40) && a > 250, "{a}");
    let hover = [1.0, 32.0, 32.0, 0.0, 0.0, 0.0, 0.008, 0.0, 2.0, 60.0, 32.0, 0.0, 0.0, 0.0, 0.016, 0.0];
    assert!(paint(&TileStore::new(), &value, &hover, 10, None).unwrap().is_empty());
}

#[test]
fn the_size_is_in_document_units() {
    let width = |scale: f64| {
        let mut value = round_brush(20.0);
        value.push(("pixelsPerUnit", Value::Num(scale)));
        let mut store = TileStore::new();
        let changes = paint(&store, &settings(value), &line(100.0, 300.0, 100.0, 30, 0.5), 9, None).unwrap();
        apply_tile_changes(&mut store, &changes, true).unwrap();
        (0..256).filter(|&y| store.pixel(200, y)[3] > 127).count()
    };
    let (small, large) = (width(1.0), width(4.0));
    assert!((19..=20).contains(&small) && (77..=80).contains(&large), "{small} {large}");
}

#[test]
fn erasing_locking_and_recolouring_keep_to_the_paint() {
    let events = line(20.0, 230.0, 128.0, 30, 0.5);
    let run = |key: Option<&'static str>| {
        let mut value = round_brush(40.0);
        value.extend(key.map(|k| (k, Value::Bool(true))));
        let mut store = stripes();
        let changes = paint(&store, &settings(value), &events, 9, None).unwrap();
        apply_tile_changes(&mut store, &changes, true).unwrap();
        [store.pixel(100, 120), store.pixel(100, 135)]
    };
    let color = [200, 30, 40, 255];
    assert_eq!(run(None), [color, color]);
    assert_eq!(run(Some("alphaLock")), [[0; 4], color]);
    assert_eq!(run(Some("erase")), [[0; 4], [0; 4]]);
    // Colorize takes the hue and keeps the brightness: red over red's own brightness.
    let [above, below] = run(Some("colorize"));
    assert_eq!(above, [0; 4]);
    assert_eq!(below[3], 255);
    assert_ne!(below, color);
}

#[test]
fn a_selection_clips_and_mirrors_repeat() {
    let mut value = round_brush(12.0);
    // Mirrored across x = 128.
    value.push(("mirrors", Value::array(vec![list(&[-1.0, 0.0, 0.0, 1.0, 256.0, 0.0])])));
    let value = settings(value);
    let events = line(20.0, 90.0, 40.0, 20, 0.5);
    let mask = Mask::dense(0, 0, 256, 40, vec![1; 256 * 40]);
    let mut store = TileStore::new();
    let changes = paint(&store, &value, &events, 6, Some(mask)).unwrap();
    apply_tile_changes(&mut store, &changes, true).unwrap();
    for x in 0..128 {
        for y in 30..50 {
            assert_eq!(store.pixel(x, y), store.pixel(255 - x, y), "{x},{y}");
        }
    }
    assert_eq!(store.pixel(60, 39)[3], 255);
    assert_eq!(store.pixel(60, 40)[3], 0);
}

#[test]
fn untouched_pixels_keep_their_bytes_and_faint_ones_add_up() {
    let mut store = TileStore::new();
    let pixels: Vec<u8> = (0..TILE_BYTES).map(|i| (i * 37 % 251) as u8).collect();
    store.set(0, 0, Some(&pixels)).unwrap();
    let before = store.clone();
    let mut value = round_brush(6.0);
    let changes = paint(&store, &settings(value.clone()), &line(5.0, 60.0, 10.0, 12, 0.5), 4, None).unwrap();
    apply_tile_changes(&mut store, &changes, true).unwrap();
    for y in 16..64 {
        for x in 0..64 {
            assert_eq!(store.pixel(x, y), before.pixel(x, y));
        }
    }
    // A hundredth of a step at a time still darkens the page.
    value[0].1 = parse(br#"{"opaque":0.002,"opaque_multiply":1,"hardness":1,"opaque_linearize":0,"dabs_per_actual_radius":60}"#).unwrap();
    let mut faint = TileStore::new();
    let changes = paint(&faint, &settings(value), &line(5.0, 60.0, 30.0, 12, 0.5), 4, None).unwrap();
    apply_tile_changes(&mut faint, &changes, true).unwrap();
    assert!((40..80).contains(&faint.pixel(32, 30)[3]), "{}", faint.pixel(32, 30)[3]);
}

#[test]
fn strokes_refuse_what_they_cannot_hold() {
    let mut value = round_brush(400.0);
    value.push(("workingBytes", Value::Num(1e6)));
    let error = paint(&TileStore::new(), &settings(value), &line(0.0, 900.0, 100.0, 30, 0.5), 9, None).unwrap_err();
    assert_eq!(error, "errors.drawingController.theStrokeExceedsTheDrawingWorkingMemoryLimit");
    for bad in [&br#"{"brush":{"opaque":"thick"}}"#[..], br#"{"brush":{"opaque":{"base_value":1,"inputs":{"pressure":[[1,0],[0,1]]}}}}"#, br#"{"brush":7}"#, br#"{"color":[1,2]}"#, br#"[]"#] {
        assert_eq!(StrokeSettings::from_value(&parse(bad).unwrap()).unwrap_err().key, "errors.drawingBrush.invalidBrushSettings");
    }
    let mut unseeded = DrawingStroke::new(&StrokeSettings::from_value(&settings(round_brush(10.0))).unwrap(), None);
    assert_eq!(unseeded.events(&line(0.0, 60.0, 30.0, 10, 0.5)).unwrap_err().key, "errors.drawingStrokeEngine.aBrushDabReachedDrawingPixelsThatWere");
}

#[test]
fn a_path_fills_smoothly_without_holes() {
    let options = PathFill { color: [10.0, 20.0, 30.0, 255.0], lock_alpha: false, clip: None, max_bytes: 1e9 };
    let mut store = TileStore::new();
    // Half a pixel in from the left, and a loop over itself: both windings are inside.
    let square = [(10.5, 10.0), (100.0, 10.0), (100.0, 100.0), (10.5, 100.0)];
    let twice: Vec<(f64, f64)> = square.iter().chain(&square).copied().collect();
    let changes = fill_path(&mut store, &twice, &options).unwrap();
    assert_eq!(changes.len(), 4);
    assert_eq!([store.pixel(9, 50)[3], store.pixel(10, 50)[3], store.pixel(11, 50)[3], store.pixel(99, 50)[3], store.pixel(100, 50)[3]], [0, 128, 255, 255, 0]);
    apply_tile_changes(&mut store, &changes, false).unwrap();
    assert!(store.is_empty());
    // A star drawn in one line keeps its middle.
    let star: Vec<(f64, f64)> = (0..5).map(|i| (i as f64 * 2.0 * std::f64::consts::TAU / 5.0).sin_cos()).map(|(s, c)| (100.0 + 60.0 * s, 100.0 - 60.0 * c)).collect();
    fill_path(&mut store, &star, &options).unwrap();
    assert_eq!(store.pixel(100, 100)[3], 255);
    let mut area = 0.0;
    store.iter().for_each(|t| area += t.pixels.chunks_exact(4).map(|p| p[3] as f64 / 255.0).sum::<f64>());
    assert!((area - 4041.0).abs() < 8.0, "{area}");
    // Clipped, locked, refused.
    let mut store = stripes();
    let clip = Mask::dense(0, 0, 50, 200, vec![1; 50 * 200]);
    let big = [(0.0, 100.0), (200.0, 100.0), (200.0, 180.0), (0.0, 180.0)];
    fill_path(&mut store, &big, &PathFill { lock_alpha: true, clip: Some(clip), ..options.clone() }).unwrap();
    assert_eq!([store.pixel(20, 110), store.pixel(20, 150), store.pixel(70, 150)], [[0; 4], [10, 20, 30, 255], [0, 0, 255, 255]]);
    assert!(fill_path(&mut store, &big, &PathFill { max_bytes: 1e4, ..options.clone() }).is_err());
    assert!(fill_path(&mut store, &big[..2], &options).unwrap().is_empty());
}
