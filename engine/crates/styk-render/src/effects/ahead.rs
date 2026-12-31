//! The effect pipelines a document will need, known before a frame draws them: a pipeline takes the browser and the driver tens to
//! hundreds of milliseconds to make, and the frame that asks for the first ones waits for all of them, so an animation stopped where
//! its effects start. The stage has them worked out on a worker from the document ([`wanted`]) and makes them one at a time while
//! nobody is waiting (`Renderer::create_effect`).
//!
//! What a pass is fixed to ([`Variant`]) follows an effect's options and a few thresholds of its sizes, never the artwork: recording
//! the document's stacks on a small layer, at the sizes a view may give them, names the pipelines without drawing. It is a forecast:
//! one it misses is made by the frame that needs it, as before.

use std::collections::HashSet;
use std::sync::Arc;

use styk_eval::doc::Document;
use styk_eval::vfx::{is_active, Effect};

use super::recipe::{record, Frame, Texel, Variant};

/// A pipeline to make: what its shader is fixed to and what its target holds.
pub type Wanted = (Variant, Texel);

/// Side of the layer the stacks are recorded on, and the scales they are recorded at (a view zoomed out, one to one, zoomed in):
/// a wide blur reads halved images, a narrow one does not, and they are different pipelines. The two ends are for a value being
/// dragged from very small to very large, which meets the pipelines of the others on its way.
const SIDE: u32 = 256;
const SCALES: [f64; 6] = [0.12, 0.35, 0.75, 1.5, 3.0, 8.0];
/// Stacks recorded for one document at most, so a document of thousands of poses with effects is a bounded read.
const MAX_STACKS: usize = 1024;
/// Movieclips inside movieclips looked into.
const MAX_DEPTH: usize = 8;

/// The pipelines the effects of `doc` need, in the order they appear in time; none for a document without effects.
pub fn wanted(doc: &Document) -> Vec<Wanted> {
    let mut found = Found::default();
    found.document(doc, 0);
    found.order
}

#[derive(Default)]
struct Found {
    order: Vec<Wanted>,
    seen: HashSet<Wanted>,
    stacks: usize,
}

impl Found {
    fn document(&mut self, doc: &Document, depth: usize) {
        if let Some(clips) = &doc.vfx_clips {
            let mut clips: Vec<_> = clips.clips.iter().filter(|clip| clip.enabled && clip.strength != 0.0 && clip.has_filters()).collect();
            clips.sort_by(|a, b| a.start.total_cmp(&b.start));
            for clip in clips {
                // The options and sizes at the clip's start and at every key (between two keys a size only passes through).
                let mut ticks: Vec<f64> = clip.channels.iter().flat_map(|channel| channel.keys.iter().map(|key| clip.start + key.tick - clip.offset)).filter(|&tick| clip.contains(tick)).collect();
                ticks.push(clip.start);
                ticks.sort_by(f64::total_cmp);
                ticks.dedup();
                for tick in ticks {
                    self.stack(&clip.sample(tick, false));
                }
            }
        }
        for frame in doc.keyframes.iter().chain(doc.frame_sources.values()).filter(|frame| frame.has_vfx) {
            for stacks in frame.vfx.iter().chain(frame.objects.iter().filter_map(|object| object.vfx.as_ref())) {
                for (_, stack) in &stacks.entries {
                    self.stack(stack);
                }
            }
        }
        if depth < MAX_DEPTH {
            for clip in doc.figures.iter().filter_map(|figure| figure.movieclip.as_ref()) {
                self.document(&clip.document, depth + 1);
            }
        }
    }

    /// The passes of `stack` as a whole, and of each effect by itself: the last pass of a stack writes the layer's own format, and
    /// which effect is last changes as clips overlap and effects are switched.
    fn stack(&mut self, stack: &[Arc<Effect>]) {
        if self.stacks >= MAX_STACKS {
            return;
        }
        self.stacks += 1;
        self.record(stack);
        if stack.iter().filter(|effect| is_active(effect)).count() > 1 {
            for effect in stack {
                self.record(std::slice::from_ref(effect));
            }
        }
    }

    fn record(&mut self, stack: &[Arc<Effect>]) {
        for scale in SCALES {
            let mut records = Vec::new();
            let side = SIDE as f64;
            let run = record(&mut records, stack, Frame { scale, origin: [0.0; 2], output_size: [side; 2] }, [SIDE; 2]);
            for step in &run.steps {
                let wanted = (Variant::of(step.op, &records[step.uniform as usize]), run.images[step.target as usize].texel);
                if self.seen.insert(wanted) {
                    self.order.push(wanted);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use styk_eval::vfx::registry::{Blur, Glow, Params};

    fn effect(params: Params) -> Arc<Effect> {
        Arc::new(Effect { id: "e".into(), enabled: true, params })
    }

    fn of(stack: &[Arc<Effect>]) -> Vec<Wanted> {
        let mut found = Found::default();
        found.stack(stack);
        found.order
    }

    #[test]
    fn a_stack_names_every_pipeline_its_passes_use_at_any_size() {
        let stack = [effect(Params::Glow(Glow { radius: 24.0, ..Default::default() })), effect(Params::Blur(Blur { radius: 6.0, ..Default::default() }))];
        let wanted = of(&stack);
        assert!(!wanted.is_empty());
        for scale in [0.35, 0.5, 1.0, 1.25, 2.0, 3.0] {
            for size in [[64, 64], [640, 480]] {
                let mut records = Vec::new();
                let run = record(&mut records, &stack, Frame { scale, origin: [3.5, -7.25], output_size: [size[0] as f64, size[1] as f64] }, size);
                for step in &run.steps {
                    let key = (Variant::of(step.op, &records[step.uniform as usize]), run.images[step.target as usize].texel);
                    assert!(wanted.contains(&key), "{key:?} at {scale}");
                }
            }
        }
    }

    #[test]
    fn an_effect_alone_and_a_switched_off_one() {
        let glow = effect(Params::Glow(Glow { radius: 24.0, ..Default::default() }));
        let mut off = (*glow).clone();
        off.enabled = false;
        assert!(of(&[Arc::new(off)]).is_empty());
        // Each effect of a stack may be the last one of a frame.
        let blur = effect(Params::Blur(Blur { radius: 6.0, ..Default::default() }));
        let both = of(&[glow.clone(), blur]);
        assert!(of(&[glow]).iter().all(|wanted| both.contains(wanted)));
    }
}
