/**
 * playCue: play one short asset through the mix.
 *
 * The cue's element is bound like any source. When the resolved asset has a
 * `duck`, every duckable channel dips for the cue's duration (decision 4) and
 * lifts on `ended`, on `error`, on a rejected `play()`, on abort, or at the
 * TTL (duration + 2 s, at most 60 s) when nothing arrives (Review Focus 2).
 * At the TTL an element still playing keeps following the mix (stays bound)
 * until it ends, errors, pauses, is aborted or superseded; only then is it
 * released, so no element ever plays unbound.
 * A duration from the file's metadata re-arms the TTL when none was given.
 *
 * Resolves `{ ended: true }` when the cue played to its end, else
 * `{ ended: false }`. Never rejects.
 *
 * `element`: play on a caller-owned element instead of a fresh one (a kiosk
 * may only let an element play that a real gesture primed). The element
 * carries one cue at a time: a new cue on it supersedes the one before,
 * which then resolves `{ ended: false }` and lifts its duck without pausing
 * anything; an abort pauses the element only while it still carries its
 * own cue.
 */
import { bindSource, resolveBoundAsset } from './bindSource.js';
import { getDuckManager, duckTtlMs } from './ducks.js';
import { getMixLogger } from './mixLog.js';

let owners = new WeakMap(); // supplied element -> the cue playing on it

export function __resetCueOwnersForTests() {
  owners = new WeakMap();
}

const MEDIA_ERR_ABORTED = 1;

/**
 * @param {string} assetId
 * @param {{src: string, durationMs?: number, signal?: AbortSignal, element?: HTMLMediaElement, contentSelectors?: string[], sourceTrimDb?: number}} opts
 *   contentSelectors: content trims the cue takes (first present wins), as bindSource
 *   sourceTrimDb: a trim on this one play, as bindSource
 * @returns {Promise<{ended: boolean}>}
 */
export function playCue(assetId, { src, durationMs, signal, element = null, contentSelectors, sourceTrimDb = 0 } = {}) {
  return new Promise((resolve) => {
    const ducks = getDuckManager();
    const audio = element ?? new Audio(src);
    const owner = { supersede: () => { finish(false, 'superseded'); release(); } };
    if (element) {
      const previous = owners.get(element);
      owners.set(element, owner);
      previous?.supersede();
      element.src = src;
      try { element.currentTime = 0; } catch { /* not seekable yet */ }
    }
    const ownsElement = () => !element || owners.get(element) === owner;
    const unbind = bindSource(audio, assetId, { ...(contentSelectors && { contentSelectors }), sourceTrimDb, transient: true });
    const asset = resolveBoundAsset(assetId);
    const duckId = asset.duck ? ducks.start({ factor: asset.duck, durationMs }) : null;
    let done = false;
    let released = false;
    let guard = null;

    const arm = (ms) => {
      if (guard != null) clearTimeout(guard);
      guard = setTimeout(timeUp, duckTtlMs(ms));
    };

    const onEnded = () => { finish(true); release(); };
    const onError = () => {
      // A superseded load is not this cue failing; the TTL still guards it.
      if (element && audio.error?.code === MEDIA_ERR_ABORTED) return;
      finish(false, 'error');
      release();
    };
    // After the time limit a cue still playing stays bound until it stops.
    const onPause = () => { if (done) release(); };
    const onMeta = () => {
      const d = Number(audio.duration);
      if (durationMs != null || !Number.isFinite(d) || d <= 0) return;
      if (duckId != null) ducks.retime(duckId, d * 1000);
      arm(d * 1000);
    };
    const onAbort = () => {
      if (ownsElement()) {
        try { audio.pause(); } catch { /* already gone */ }
      }
      finish(false, 'aborted');
      release();
    };

    // The cue is over for its caller: the duck lifts and the promise resolves.
    function finish(ended, reason) {
      if (done) return;
      done = true;
      if (guard != null) clearTimeout(guard);
      if (duckId != null) ducks.end(duckId);
      if (!ended && reason !== 'aborted' && reason !== 'superseded') getMixLogger().warn('audio-mix.cue-failed', { assetId, reason });
      resolve({ ended });
    }

    // The element stops following the mix: only once nothing can be heard
    // from it (never an element playing unbound).
    function release() {
      if (released) return;
      released = true;
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('loadedmetadata', onMeta);
      signal?.removeEventListener?.('abort', onAbort);
      unbind();
      if (element && owners.get(element) === owner) owners.delete(element);
    }

    function timeUp() {
      finish(false, 'timeout');
      if (audio.paused || audio.ended) release();
    }

    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('loadedmetadata', onMeta);
    if (signal) {
      if (signal.aborted) { onAbort(); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    arm(durationMs);

    let played;
    try {
      played = audio.play();
    } catch {
      finish(false, 'play-rejected');
      release();
      return;
    }
    if (played && typeof played.catch === 'function') played.catch(() => { finish(false, 'play-rejected'); release(); });
  });
}
