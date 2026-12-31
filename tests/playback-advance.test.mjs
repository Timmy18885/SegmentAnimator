import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizeEditorSettings} from '../src/settings.mjs';
import {createPlaybackAdvance, normalizePlaybackFrames, skipsFrames, EFFECTS_WAIT_MS} from '../src/playback-advance.mjs';

const FPS = 10, STEP = 100;
/** A playback over `ready` ticks (a Set, or a function), with a silent sound unless `audio` is given. */
function harness({ready = () => true, audio = {running: false, starting: false, hasAudio: false, position: 0, start() {}, stop() {}}, from = 0} = {}) {
  const has = typeof ready === 'function' ? ready : tick => ready.has(tick);
  const playback = {get: tick => has(tick) ? {tick} : null, bufferedAhead: () => true, stats: {lastCompileMs: 0, compileMs: 0, preparedFrames: 1}};
  const advance = createPlaybackAdvance({playback, audio, cores: () => 4});
  advance.reset(from, 0);
  const step = (now, options = {}) => advance.step({now, fps: FPS, range: {start: 0, end: 20}, loop: false, audioReady: true, ...options});
  return {advance, step, shown: (now, options) => step(now, options).show?.tick};
}

test('automatic leaves frames out in the performance mode only, or where a picture is shown later', () => {
  assert.equal(normalizePlaybackFrames('nonsense'), 'auto');
  assert.equal(skipsFrames('auto'), false);
  assert.equal(skipsFrames('auto', {performanceMode: true}), true);
  assert.equal(skipsFrames('auto', {presentsLater: true}), true);
  assert.equal(skipsFrames('all', {performanceMode: true, presentsLater: true}), false);
  assert.equal(skipsFrames('skip'), true);
});

test('every frame: a late frame delays the ones after it, and none is left out', () => {
  const {shown} = harness();
  assert.equal(shown(0), 0);
  assert.equal(shown(50), undefined);
  assert.equal(shown(100), 1);
  assert.equal(shown(900), 2, 'the drawing took 800 ms');
  assert.equal(shown(901), 3, 'time is made up for one frame at a time');
  assert.equal(shown(950), undefined);
});

test('keeping the speed: a late frame is followed by the one the clock has reached', () => {
  const {shown} = harness();
  const skip = {skip: true};
  assert.equal(shown(0, skip), 0);
  assert.equal(shown(100, skip), 1);
  assert.equal(shown(900, skip), 9);
  assert.equal(shown(950, skip), undefined);
  assert.equal(shown(1000, skip), 10);
});

test('keeping the speed: a frame that is not ready never stops playback', () => {
  const {step} = harness({ready: tick => tick < 3 || tick > 6});
  const skip = {skip: true};
  step(0, skip); step(200, skip);
  const waiting = step(300, skip);
  assert.ok(waiting.hold && waiting.waiting > 3, 'a tick ahead of the clock is asked for');
  assert.deepEqual(step(350, skip), {}, 'and asked for once');
  assert.equal(step(700, skip).show.tick, 7);
});

test('keeping the speed: a loop goes on in time, and an animation that does not loop ends on its last frame', () => {
  const looping = harness({from: 18}), skip = {skip: true, loop: true};
  assert.equal(looping.shown(0, skip), 18);
  assert.equal(looping.shown(500, skip), 3, '18 and five frames, over twenty');
  assert.equal(looping.shown(600, skip), 4);
  const ending = harness({from: 15});
  assert.equal(ending.shown(0, {skip: true}), 15);
  assert.equal(ending.shown(2000, {skip: true}), 19);
  assert.equal(ending.step(2010, {skip: true}).ended, true);
});

test('keeping the speed follows the sound, and never stops it', () => {
  let stopped = 0, started = 0;
  const audio = {running: false, starting: false, hasAudio: true, position: 0, start(from) { started++; this.running = true; this.position = from; }, stop() { stopped++; this.running = false; }};
  const {shown, step} = harness({audio, ready: tick => tick !== 5});
  assert.equal(shown(0, {skip: true}), 0);
  audio.position = .82;
  assert.equal(shown(100, {skip: true}), 8, 'the sound is ahead of the clock');
  assert.equal(started, 1);
  assert.equal(stopped, 0);
  // Every frame waits for the one that is not ready, and the sound with it.
  const every = harness({audio: Object.assign(audio, {running: false, position: 0}), ready: tick => tick !== 1});
  every.step(0);
  audio.position = .1;
  assert.equal(every.step(STEP).waiting, 1);
  assert.equal(stopped, 1);
  assert.ok(step);
});

test('playback starts once the effects are ready, or without them after a while', () => {
  let ready = false;
  const {step} = harness(), options = {effectsReady: () => ready};
  assert.equal(step(0, options).waiting, 0);
  assert.equal(step(200, options).waiting, 0);
  ready = true;
  assert.equal(step(300, options).show.tick, 0);
  const never = harness();
  assert.equal(never.step(EFFECTS_WAIT_MS, {effectsReady: () => false}).show.tick, 0);
});

test('every frame, drawn on the engine threads, waits for its picture', () => {
  const {advance, shown} = harness(), later = {waitsForPicture: true};
  assert.equal(shown(0, later), 0);
  assert.equal(shown(100, later), undefined);
  advance.pictureShown();
  assert.equal(shown(300, later), 1);
  assert.equal(shown(20000, later), 2, 'a picture that never comes does not end playback');
});

test('The performance mode is off and playback keeps time on its own until someone chooses otherwise', () => {
  assert.equal(normalizeEditorSettings().performanceMode, false);
  assert.equal(normalizeEditorSettings({performanceMode: true}).performanceMode, true);
  assert.equal(normalizeEditorSettings().playbackFrames, 'auto');
  assert.equal(normalizeEditorSettings({playbackFrames: 'skip'}).playbackFrames, 'skip');
  assert.equal(normalizeEditorSettings({playbackFrames: 'half of them'}).playbackFrames, 'auto');
});
