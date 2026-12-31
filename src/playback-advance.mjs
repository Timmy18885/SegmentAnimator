/**
 * Which tick playback shows next (docs/PERFORMANCE-MODE.md, "Every frame, or the speed of the animation").
 *
 * Two ways to keep time, chosen in Settings, Animation ("Playback frames"):
 *   every frame   the tick after the one on show, once its time has come and it is prepared. A scene the computer cannot draw in
 *                 time plays slower, and the sound stops while a frame is waited for. Nothing is left out.
 *   keep speed    the tick the clock (or the sound) has reached. The ones it passed meanwhile are left out, the sound never stops,
 *                 and a tick that is not prepared yet leaves the picture on show until one is.
 * Automatic skips in the performance mode, and where frames are drawn without a graphics card; otherwise it shows every frame.
 *
 * Nothing here draws or touches the document: `step()` says what to show, and app.mjs does it.
 */
import {playbackStartupWindow} from './playback-window.mjs';

export const PLAYBACK_FRAMES = Object.freeze(['auto', 'all', 'skip']);
export const normalizePlaybackFrames = value => PLAYBACK_FRAMES.includes(value) ? value : 'auto';
/** Whether playback leaves frames out to keep its speed. */
export const skipsFrames = (choice, {performanceMode = false, presentsLater = false} = {}) =>
  choice === 'skip' || normalizePlaybackFrames(choice) === 'auto' && (performanceMode || presentsLater);

/** How long the start waits for the effects' graphics pipelines before it plays without the rest of them. */
export const EFFECTS_WAIT_MS = 6000;
/** How long a frame drawn on the engine's threads is waited for when every frame is shown (a picture that never comes must not end playback). */
const PICTURE_WAIT_MS = 5000;

const NOTHING = Object.freeze({});

/**
 * `playback` is the prepared frames (`get(tick)`, `bufferedAhead`, `stats`), `audio` the sound (`running`, `starting`, `hasAudio`,
 * `position`, `start(from, to)`, `stop()`).
 * `reset(tick, now)` begins a playback at `tick`; `step(options)` is asked once per animation frame and answers
 *   {show: {tick, packet}}   a frame to show now
 *   {waiting: tick}          nothing to show: `tick` is to be prepared (`hold` when the picture and the sound go on meanwhile)
 *   {ended: true}            the end of a range that does not loop
 *   {}                       nothing yet
 */
export function createPlaybackAdvance({playback, audio, onError = () => {}, cores = () => globalThis.navigator?.hardwareConcurrency || 4}) {
  let first = 0, current = 0, started = false, deadline = 0, startup = 2, began = 0, waited = false;
  /** Keep speed: the clock's tick and when it was, and the tick asked for while none is ready. */
  let anchor = {tick: 0, time: 0}, asked = -1;
  /** Every frame, drawn on the engine's threads: since when the picture of the frame on show is waited for. */
  let pictureSince = null;

  const sound = (tick, fps, range) => void Promise.resolve(audio.start(tick / fps, range.end / fps)).catch(onError);
  const show = (tick, packet, now) => { current = tick; asked = -1; waited = false; pictureSince = now; return {show: {tick, packet}}; };
  const wait = (tick, hold = false) => { waited = true; return {waiting: tick, hold}; };

  function start({now, fps, range, effectsReady}) {
    const packet = playback.get(first);
    // One read of the engine's statistics (each is a JSON answer), not one per field.
    const {lastCompileMs, compileMs, preparedFrames} = playback.stats;
    startup = Math.max(startup, playbackStartupWindow(fps, Math.max(lastCompileMs, compileMs / Math.max(1, preparedFrames)), cores()));
    if (!packet || !playback.bufferedAhead(first, startup, range.end) || (effectsReady && now - began < EFFECTS_WAIT_MS && !effectsReady())) return wait(first);
    if (audio.hasAudio) sound(first, fps, range);
    started = true;
    deadline = now + 1000 / fps;
    anchor = {tick: first, time: now};
    return show(first, packet, now);
  }

  function every({now, fps, range, loop, waitsForPicture}) {
    const interval = 1000 / fps;
    if (now < deadline || audio.running && audio.position + .00001 < (current + 1) / fps) return NOTHING;
    if (waitsForPicture && pictureSince !== null && now - pictureSince < PICTURE_WAIT_MS) return NOTHING;
    let next = current + 1;
    if (next >= range.end) {
      if (!loop) return {ended: true};
      next = range.start;
    }
    const packet = playback.get(next);
    if (!packet) { audio.stop(); return wait(next); }
    if (audio.hasAudio && (!audio.running || next < current || audio.position > (next + 1.5) / fps)) sound(next, fps, range);
    deadline = waited ? now + interval : Math.max(deadline + interval, now);
    return show(next, packet, now);
  }

  function clocked({now, fps, range, loop}) {
    const interval = 1000 / fps, span = range.end - range.start;
    let due = audio.running ? Math.floor(audio.position * fps + .001) : anchor.tick + Math.floor((now - anchor.time) / interval + .001), from = current;
    if (due >= range.end) {
      if (!loop) {
        // The animation ends on its last frame, shown whatever was left out before it.
        const last = range.end - 1, packet = current < last ? playback.get(last) : null;
        return packet ? show(last, packet, now) : {ended: true};
      }
      due = range.start + (due - range.start) % span;
      from = range.start - 1;
      anchor = {tick: due, time: now};
      if (audio.hasAudio) { audio.stop(); sound(due, fps, range); }
    } else if (audio.hasAudio && !audio.running) sound(due, fps, range);
    if (current < range.start || current >= range.end) from = range.start - 1;
    for (let tick = due; tick > from; tick--) {
      const packet = playback.get(tick);
      if (packet) return show(tick, packet, now);
    }
    // Nothing the clock passed is ready: the picture stays, and what is asked for is as far ahead as it has fallen behind, so it is in time.
    if (due <= from || asked >= due) return NOTHING;
    asked = Math.min(range.end - 1, due + Math.max(1, due - from));
    return wait(asked, true);
  }

  return {
    get started() { return started; },
    reset(tick, now) { first = tick; current = tick; started = false; startup = 2; began = deadline = now; waited = false; asked = -1; pictureSince = null; anchor = {tick, time: now}; },
    /** The picture of a prepared frame drawn on the engine's threads is on show. */
    pictureShown() { pictureSince = null; },
    /**
     * `{now, fps, range, loop, audioReady, skip, waitsForPicture, effectsReady}`: `skip` keeps the speed (`skipsFrames`);
     * `waitsForPicture` says frames are shown later than they are asked for; `effectsReady()` makes the next pipeline the
     * document's effects need and is true when none is left.
     */
    step(options) {
      if (!options.audioReady || audio.starting) return NOTHING;
      if (!started) return start(options);
      if (options.skip) return clocked(options);
      // The setting changed while playing: the clock goes on from the frame on show.
      anchor = {tick: current, time: Math.max(anchor.time, deadline - 1000 / options.fps)};
      return every(options);
    },
  };
}
