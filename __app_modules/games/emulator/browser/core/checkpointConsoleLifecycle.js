import { createCheckpointSession } from './checkpointSession.js';
import { faultOf, ownCheckpointBytes } from './checkpointClient.js';

/** Own each native result before the next native call can reuse/grow its heap. */
export function captureCheckpoint(engine, saveMode) {
  const state = ownCheckpointBytes(engine?.captureState?.());
  const battery = saveMode === 'battery' ? ownCheckpointBytes(engine?.captureSave?.()) : null;
  if (!state || (saveMode === 'battery' && !battery)) throw Object.assign(new Error('Game progress could not be captured. Your previous save is protected.'), { code: 'ECHECKPOINTINVALID' });
  return { state, battery };
}

/** How long autosaves may fail quietly before play stops for a review. */
export const SAVE_BEHIND_LIMIT_MS = 10 * 60 * 1000;

/** `leaveWhenKept`: how long closing waits for the server. Whoever sends another item gives up after 15 seconds. */
export const CLOSE_LIMIT_MS = 8000;
/** How long the screen says that the save is kept here, before the game closes. */
export const KEPT_WORDS_MS = 3000;
const KEPT_WORDS = 'This game was sent here too long ago to be saved. Your game is kept on this screen: send it here again to save it.';
const after = ms => new Promise(resolve => { setTimeout(resolve, ms); });

/**
 * UI lifecycle boundary; it can retain a recovery decision across an engine reboot.
 *
 * `leaveWhenKept`: `exit()` may end as `deferred`, once the last save is on this device's disk and the server cannot
 * be reached, does not answer within `closeLimitMs`, or no longer takes saves under this send (`game_not_sent`). The
 * page sends it later by itself (keptSaves.js), or the next opening of this game for this player on this device does.
 * Without it, leaving waits for the server.
 */
export function createCheckpointConsoleLifecycle({ engine: initialEngine, key, saveMode,
  client, journal, sendId, startCard, makeId, logger, onStateChange, isHeld = () => false,
  now = () => Date.now(), behindLimitMs = SAVE_BEHIND_LIMIT_MS, leaveWhenKept = false,
  closeLimitMs = CLOSE_LIMIT_MS, keptWordsMs = KEPT_WORDS_MS } = {}) {
  let engine = initialEngine, held = false, disposed = false, verified = false;
  let localFault = null, exitPromise = null, lastPhase = null, selectedVariant = 'wasm';
  const operations = new Set();
  const session = createCheckpointSession({ key, saveMode, client, journal, sendId, startCard, makeId, now, onStateChange: publish });
  let behindLogged = false;
  function getState() {
    const state = session.getState();
    return { ...state, phase: localFault ? 'error' : state.phase, error: localFault || state.error,
      canSave: state.canSave && !held && !disposed && !localFault,
      canPlay: state.canPlay && !held && !disposed && !localFault };
  }
  function publish() {
    if (disposed) return;
    const state = getState();
    engine?.setProgressPlayable?.(state.canPlay);
    if (!state.canPlay) engine?.pause?.();
    if (state.phase !== lastPhase) {
      lastPhase = state.phase;
      logger?.info?.('emulator.progress.state', { ...key, phase: state.phase, revision: state.revision,
        pendingCount: state.pendingCount, code: state.error?.code ?? null });
    }
    onStateChange?.(state);
  }
  function remember(promise) {
    operations.add(promise);
    const remove = () => operations.delete(promise);
    promise.then(remove, remove);
    return promise;
  }
  function fail(reason) {
    localFault = faultOf(reason, 'Could not save progress. Retry before leaving.');
    held = true; publish();
    logger?.warn?.('emulator.progress.blocked', { ...key, ...localFault, detail: reason?.detail ?? reason?.message });
    return localFault;
  }
  function resume() {
    publish();
    if (getState().canPlay && !isHeld()) engine?.resume?.();
  }
  const capture = () => captureCheckpoint(engine, saveMode);
  function saving({ close = false, retry = false } = {}) {
    try {
      if (close || retry) { held = true; engine?.pause?.(); publish(); }
      const captured = capture();
      const operation = retry && !session.getState().canSave ? session.retry(captured) : session.save(captured);
      return remember(Promise.resolve(operation).then(async result => {
        if (result.status === 'deferred') {
          if (close && leaveWhenKept && await session.kept()) {
            logger?.warn?.('emulator.progress.kept-here', { ...key, code: result.code, pendingCount: session.getState().pendingCount });
            return result;
          }
          // A save-server blip during play: keep playing, the queue uploads on the next save.
          const since = session.getState().behindSince ?? now();
          if (close || retry || now() - since >= behindLimitMs) {
            return fail(close || retry ? result : { code: 'ECHECKPOINTSTALE',
              error: 'Progress has not saved for 10 minutes. Retry saving to keep playing.' });
          }
          if (!behindLogged) {
            behindLogged = true;
            logger?.warn?.('emulator.progress.deferred', { ...key, code: result.code, error: result.error,
              pendingCount: session.getState().pendingCount });
          }
          publish(); return result;
        }
        if (result.code === 'game_not_sent' && leaveWhenKept && await session.kept()) {
          const alreadySaid = localFault?.code === result.code;
          fail({ code: result.code, error: KEPT_WORDS });
          if (!close) return localFault;
          if (!alreadySaid) await after(keptWordsMs);
          return { status: 'deferred', code: result.code };
        }
        if (result.status === 'error') return fail(result);
        if (behindLogged) {
          behindLogged = false;
          logger?.info?.('emulator.progress.caught-up', { ...key, revision: result.data?.head?.revision });
        }
        if (result.status === 'skipped') return fail({ code: 'ECHECKPOINTRESTORE', error: 'Reload saved progress to continue.' });
        logger?.info?.('emulator.progress.saved', { ...key, revision: result.data?.head?.revision,
          snapshotHash: result.data?.head?.artifacts?.snapshot?.hash ?? null });
        return result;
      }).catch(fail));
    } catch (reason) { return Promise.resolve(fail(reason)); }
  }
  /** The last save, or `deferred` when the server takes too long and the save is on this device's disk. */
  async function savingInTime() {
    const last = saving({ close: true, retry: true });
    if (!leaveWhenKept) return last;
    const slow = {};
    if (await Promise.race([last, after(closeLimitMs).then(() => slow)]) !== slow || !await session.kept()) return last;
    logger?.warn?.('emulator.progress.kept-here', { ...key, code: 'ECHECKPOINTSLOW', pendingCount: session.getState().pendingCount });
    return { status: 'deferred', code: 'ECHECKPOINTSLOW' };
  }
  async function retry() {
    localFault = null; exitPromise = null;
    const result = await saving({ retry: true });
    if (result.status === 'ok') { verified = true; held = false; resume(); }
    return result;
  }
  return {
    getState,
    abortBoot() { verified = false; held = true; publish(); },
    prepare(options = {}) {
      selectedVariant = options.variant || 'wasm';
      return remember(options.claimCapture ? session.prepareClaim(options.claimCapture, options) : session.prepare(options));
    },
    /** `prepare` for a new game: the player's progress is put back to the beginning first. */
    async prepareNew({ variant = 'wasm', captureId } = {}) {
      selectedVariant = variant;
      const point = await remember(session.prepareNew({ variant, captureId }));
      if (point.status === 'ready') logger?.info?.('emulator.progress.new-game', { ...key, revision: session.getState().revision, sendId: sendId ?? null });
      return point;
    },
    chooseResume(id) { return session.chooseResume(id); },
    async restore(point) {
      try {
        if (disposed || point?.status !== 'ready') return { status: 'skipped' };
        const proof = await engine.restoreCheckpoint(point.resume);
        if (disposed) return { status: 'skipped' };
        const result = point.recovery ? await session.confirmRecoveryRestored(proof) : session.confirmRestored(proof);
        if (result.status !== 'ok') return fail(result);
        verified = true; localFault = null; held = false;
        logger?.info?.('emulator.progress.restored', { ...key, revision: session.getState().revision,
          artifactHash: proof.artifactHash, requestId: proof.requestId ?? null });
        resume(); return result;
      } catch (reason) { return fail(reason); }
    },
    save() { return getState().canSave ? saving() : Promise.resolve({ status: 'skipped' }); },
    retry,
    cancelRecovery() { return verified ? retry() : Promise.resolve({ status: 'skipped' }); },
    exit() {
      if (exitPromise) return exitPromise;
      held = true; engine?.pause?.(); publish();
      exitPromise = !verified ? Promise.resolve({ status: 'ok' }) : savingInTime();
      exitPromise.then(result => { if (['ok', 'deferred'].includes(result.status)) verified = false; else exitPromise = null; });
      return exitPromise;
    },
    interrupted() {
      if (!verified || disposed) return Promise.resolve({ status: 'skipped' });
      return saving({ close: true, retry: true });
    },
    async reset() {
      try {
        held = true; engine?.pause?.(); publish();
        const result = await remember(session.resetProgress(capture()));
        if (result.status !== 'ok') return fail(result);
        verified = false; return result;
      } catch (reason) { return fail(reason); }
    },
    async resetFromRecovery() {
      held = true; engine?.pause?.(); publish();
      const result = await remember(session.resetFromRecovery());
      if (result.status !== 'ok') return fail(result);
      verified = false; return result;
    },
    async inspectRecovery(options = {}) {
      try {
        held = true; engine?.pause?.(); publish();
        const result = await session.inspectRecovery({ ...options, variant: options.variant || selectedVariant, captured: verified ? capture() : undefined });
        if (result.status === 'ok') { localFault = null; publish(); }
        return result;
      } catch (reason) { return fail(reason); }
    },
    selectRecovery: choice => session.selectRecovery(choice),
    attachEngine(nextEngine) { engine = nextEngine; held = true; verified = false; publish(); },
    detachEngine() { engine = null; },
    dispose() { disposed = true; session.dispose(); engine = null; },
    settled: () => Promise.allSettled([...operations, session.flush()]),
  };
}
