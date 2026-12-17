/**
 * playCue: play one short asset through the mix.
 *
 * The cue's element is bound like any source. When the resolved asset has a
 * `duck`, every duckable channel dips for the cue's duration (decision 4) and
 * lifts on `ended`, on `error`, on a rejected `play()`, on abort, or at the
 * TTL (duration + 2 s, at most 60 s) when nothing arrives (Review Focus 2).
 * A duration from the file's metadata re-arms the TTL when none was given.
 *
 * Resolves `{ ended: true }` when the cue played to its end, else
 * `{ ended: false }`. Never rejects.
 */
import { bindSource, resolveBoundAsset } from './bindSource.js';
import { getDuckManager, duckTtlMs } from './ducks.js';
import { getMixLogger } from './mixLog.js';

/**
 * @param {string} assetId
 * @param {{src: string, durationMs?: number, signal?: AbortSignal}} opts
 * @returns {Promise<{ended: boolean}>}
 */
export function playCue(assetId, { src, durationMs, signal } = {}) {
  return new Promise((resolve) => {
    const ducks = getDuckManager();
    const audio = new Audio(src);
    const unbind = bindSource(audio, assetId);
    const asset = resolveBoundAsset(assetId);
    const duckId = asset.duck ? ducks.start({ factor: asset.duck, durationMs }) : null;
    let done = false;
    let guard = null;

    const arm = (ms) => {
      if (guard != null) clearTimeout(guard);
      guard = setTimeout(() => finish(false, 'timeout'), duckTtlMs(ms));
    };

    const onEnded = () => finish(true);
    const onError = () => finish(false, 'error');
    const onMeta = () => {
      const d = Number(audio.duration);
      if (durationMs != null || !Number.isFinite(d) || d <= 0) return;
      if (duckId != null) ducks.retime(duckId, d * 1000);
      arm(d * 1000);
    };
    const onAbort = () => {
      try { audio.pause(); } catch { /* already gone */ }
      finish(false, 'aborted');
    };

    function finish(ended, reason) {
      if (done) return;
      done = true;
      if (guard != null) clearTimeout(guard);
      if (duckId != null) ducks.end(duckId);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      audio.removeEventListener('loadedmetadata', onMeta);
      signal?.removeEventListener?.('abort', onAbort);
      unbind();
      if (!ended && reason !== 'aborted') getMixLogger().warn('audio-mix.cue-failed', { assetId, reason });
      resolve({ ended });
    }

    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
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
      return;
    }
    if (played && typeof played.catch === 'function') played.catch(() => finish(false, 'play-rejected'));
  });
}
