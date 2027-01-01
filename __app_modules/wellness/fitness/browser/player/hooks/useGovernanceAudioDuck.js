import { useEffect, useRef } from 'react';
import getLogger from '@/lib/logging/Logger.js';
import { getCueAudioElement, isCueAudioUnlocked } from "./audioCuePlayer.js";
import { cueHolding, playFitnessCue } from "../../audio/fitnessCues.js";

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'governance-audio-duck' });
  return _logger;
}

/**
 * Play a one-shot cue on the shared cue element (the one a gesture primed,
 * see audioCuePlayer). The mix sets its loudness from `asset`; nothing here
 * writes a volume. Used for fire-and-forget chimes (the fingerprint-unlock
 * success sound, rest-timer ticks) from anywhere in the fitness UI.
 *
 * It yields: while a governance cue or the powerdown sound has the element, the
 * one-shot is dropped. One of those, or a later one-shot, may replace it.
 *
 * `onDone(reason)` fires exactly once: on the cue's end, when it is stopped
 * or superseded on the shared element, on an autoplay reject, or at once when
 * it yields or there is no element, so a caller that holds UI open for the chime never
 * hangs on a silent device.
 *
 * @param {{ asset: string, sound: string, onDone?: (reason: string) => void }} cue - `sound` is a media-relative path
 * @returns {boolean} true if play was attempted
 */
export function playCueOnce({ asset, sound, onDone } = {}) {
  if (!sound) return false;
  const element = getCueAudioElement();
  if (!element) { logger().warn('fitness.cue.no_element', { sound }); if (typeof onDone === 'function') onDone('no_element'); return false; }
  const to = cueHolding(element);
  if (to) { logger().info('fitness.cue.yielded', { asset, sound, to }); if (typeof onDone === 'function') onDone('yielded'); return false; }
  logger().info('fitness.cue.play', { asset, sound, unlocked: isCueAudioUnlocked() });
  playFitnessCue(asset, { sound, element, onDone, oneShot: true });
  return true;
}

/**
 * Start a cue session: play the cue's SFX on the shared element through the
 * mix. Its duck (declared on the asset) dips every playing channel while it
 * plays and lifts on end, error, stop or the TTL; the mix owns all of that.
 */
function startSession({ audioDuck }) {
  if (!audioDuck) return null;
  const element = getCueAudioElement();
  if (!element) {
    logger().warn('fitness.audio_duck.no_element', { cueId: audioDuck.cueId, token: audioDuck.token });
    return null;
  }
  const asset = `governance.${audioDuck.cueId}`;
  const ctrl = new AbortController();
  let active = true;
  let stopReason = null;
  logger().info('fitness.audio_duck.start', {
    cueId: audioDuck.cueId, asset, token: audioDuck.token, sound: audioDuck.sound, unlocked: isCueAudioUnlocked(),
  });
  playFitnessCue(asset, { sound: audioDuck.sound, element, signal: ctrl.signal }).then(({ ended }) => {
    active = false;
    logger().info('fitness.audio_duck.end', {
      cueId: audioDuck.cueId, token: audioDuck.token, reason: ended ? 'ended' : (stopReason ?? 'stopped'),
    });
  });
  return {
    token: audioDuck.token,
    trigger: audioDuck.trigger,
    isActive: () => active,
    stop(reason) {
      if (!active) return;
      stopReason = reason;
      ctrl.abort();
    },
  };
}

/** Stop a session (its cue stops only if it still owns the shared element). Idempotent. */
function stopSession(session, reason = 'stopped') {
  session?.stop(reason);
}

/**
 * Plays a governance cue (asset `governance.<cueId>`) through the audio mix
 * when the GovernanceEngine emits an `audioDuck` descriptor; the mix ducks
 * every playing channel by the asset's declared duck while it plays. Cue starts react to the token, not the descriptor object, which the
 * engine rebuilds every tick. Explicit lifecycle inputs below control
 * cancellation independently of event emissions. Each distinct token plays at
 * most once per mount (see firedTokensRef), so stable stage tokens survive
 * warning/lock interruptions without replaying.
 *
 * A null descriptor means no new event. Explicit lifecycle inputs cancel
 * current playback: suppress for bypass/base hard lock, suppressCycle for
 * unavailable cadence only, and itemKey when the current video changes.
 *
 * @param {object} params
 * @param {{ cueId:string, trigger?:string, sound:string, token:string }|null} params.audioDuck
 * @param {boolean} [params.suppress=false] - suppress all governance cues
 * @param {boolean} [params.suppressCycle=false] - suppress only cycle_* cues
 * @param {string|null} [params.itemKey=null] - current media item identity
 */
export function useGovernanceAudioDuck({ audioDuck, suppress = false, suppressCycle = false, itemKey = null }) {
  const latestRef = useRef({ audioDuck });
  useEffect(() => { latestRef.current = { audioDuck }; });

  const sessionRef = useRef(null);
  const itemKeyRef = useRef(itemKey);
  // Every token that has ever started a session this mount. Warning/lock
  // episodes interleave their own (timestamped, unique) tokens between a
  // challenge's stable stage tokens; when a stage token comes back after the
  // interruption it must not re-announce the stage. Episode-scoped cues stay
  // replayable because their tokens embed a timestamp.
  const firedTokensRef = useRef(new Set());
  const token = audioDuck?.token || null;

  useEffect(() => {
    const isCycleCue = (cue) => typeof cue?.trigger === 'string' && cue.trigger.startsWith('cycle_');
    const itemChanged = itemKeyRef.current !== itemKey;
    itemKeyRef.current = itemKey;
    if (itemChanged || suppress || (suppressCycle && isCycleCue(sessionRef.current))) {
      stopSession(sessionRef.current, itemChanged ? 'item_changed' : (suppress ? 'suppressed' : 'cycle_sensor_unavailable'));
      sessionRef.current = null;
    }
    if (suppress || (suppressCycle && isCycleCue(latestRef.current.audioDuck))) return;
    // Transient cycle edge descriptors are followed by null on ordinary ticks.
    // Let the active cue complete unless a lifecycle input above cancels it.
    if (!token) return;
    if (firedTokensRef.current.has(token)) return;
    firedTokensRef.current.add(token);
    if (firedTokensRef.current.size > 200) {
      // Bounded memory: drop the oldest entry (Sets iterate in insertion order).
      firedTokensRef.current.delete(firedTokensRef.current.values().next().value);
    }
    stopSession(sessionRef.current, 'superseded');
    sessionRef.current = startSession(latestRef.current);
  }, [token, suppress, suppressCycle, itemKey]);

  useEffect(() => () => {
    stopSession(sessionRef.current, 'unmount');
    sessionRef.current = null;
  }, []);
}

export default useGovernanceAudioDuck;
