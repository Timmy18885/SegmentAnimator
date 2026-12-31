//! The effect pipelines the open document will need, made before a frame draws them (`styk_render::effects::ahead`): worked out of the
//! document on an idle worker, then made one at a time while the interface has nothing to do, or while playback gets ready to start.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use styk_render::effects::ahead::{wanted, Wanted};
use wasm_bindgen::prelude::*;

use super::Stage;

/// [`Stage::warm_effects`]: every pipeline known to be needed is made; some are left (ask again shortly); a worker is still finding
/// out which are needed (ask again once the engine's progress counter advances).
const WARM: u32 = 0;
const WARMING: u32 = 1;
const FINDING: u32 = 2;

type Found = Arc<Mutex<Option<Vec<Wanted>>>>;

#[derive(Default)]
pub(super) struct Warming {
    /// The document revision the pipelines were worked out of.
    of: Option<u64>,
    finding: Option<Found>,
    left: VecDeque<Wanted>,
    /// The graphics process has not finished the last one made (WebGPU makes them in another process and answers when they are done):
    /// they never pile up there, in front of the frames.
    making: Option<Arc<AtomicBool>>,
}

#[wasm_bindgen]
impl Stage {
    /// Makes the next effect pipeline the document needs and none has asked for yet, if any: 0 when there is none left, 1 to be called
    /// again shortly, 2 to be called again when the engine reports progress. Never waits. A stage that draws on the workers has none to make.
    pub fn warm_effects(&mut self) -> u32 {
        if self.processor.is_some() || self.lost.get().is_some() {
            return WARM;
        }
        let (Some(gpu), Some(generation)) = (self.gpu.as_mut(), self.engine.generation()) else { return WARM };
        let warming = &mut self.warming;
        if warming.making.as_ref().is_some_and(|done| !done.load(Ordering::Acquire)) {
            return WARMING;
        }
        warming.making = None;
        if warming.of != Some(generation.id) {
            warming.of = Some(generation.id);
            let found = Found::default();
            warming.finding = Some(found.clone());
            self.engine.spawn_idle(move |_| {
                let list = wanted(&generation.prepared.doc);
                *found.lock().unwrap_or_else(|error| error.into_inner()) = Some(list);
            });
            return FINDING;
        }
        if let Some(found) = &warming.finding {
            // The worker holds the lock only to put its answer down.
            let Some(list) = found.try_lock().ok().and_then(|mut found| found.take()) else { return FINDING };
            warming.left = list.into();
            warming.finding = None;
        }
        while let Some(next) = warming.left.pop_front() {
            if gpu.renderer.create_effect(next) {
                if self.is_webgpu {
                    let done = Arc::new(AtomicBool::new(false));
                    let ended = done.clone();
                    gpu.queue.on_submitted_work_done(move || ended.store(true, Ordering::Release));
                    warming.making = Some(done);
                }
                return WARMING;
            }
        }
        WARM
    }
}
