import { useEffect, useMemo, useRef } from 'react';
import { validateCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import getLogger from '../../../../../../frontend/src/lib/logging/Logger.js';
import { getPlayerQueueOpRegistry, OUTCOME_WAIT_MS } from '../../../../../../__capabilities/playback/browser/contracts.mjs';
import { setPlaybackFit, setPlaybackPicture, isFitMode, requestPlaybackFullscreen } from '../../../../../../__capabilities/playback/browser/playback-fit.mjs';
import { getActionBus } from '../../../../../../__capabilities/screen-host/browser/input.mjs';
import { getPlaybackTarget } from '../../lib/remoteButtons/remotePlaybackTarget.js';
import { pickMoveParams } from '@shared-contracts/media/move.mjs';
import { beginReceiving, beginSending, abandonMove } from '../../../../../../frontend/src/composition/screens/move/moveProgress.js';
import { handleMixConfig } from '../../../../../../__capabilities/audio-mix/browser/public.js';
import { useDeviceCommandReceiver, deriveCapabilities, handlerFor } from '../../../../../../__capabilities/screen-host/browser/commands.mjs';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'fitness-cast-receiver' });
  return _logger;
}

const TRANSPORT_OPS = Object.freeze({
  play: 'play', pause: 'pause', stop: 'stop', seekAbs: 'seek-abs', seekRel: 'seek-rel', rate: 'set-rate',
});

// The phone's D-pad: OK plays or pauses, left/right seek, up/down step the
// screen's Master (the audio mix). Home and Back stay separate.
const DPAD_SEEK_SECONDS = 10;
const DPAD_KEYS = Object.freeze({
  left: { op: 'seek-rel', value: -DPAD_SEEK_SECONDS },
  right: { op: 'seek-rel', value: DPAD_SEEK_SECONDS },
  up: { op: 'volume-up' },
  down: { op: 'volume-down' },
});

const PLAY_PAUSE_DONE = new Set(['play', 'pause', 'toggle']);

const NOTHING_PLAYING = Object.freeze({ ok: false, code: 'PLAYBACK_OWNER_UNAVAILABLE', error: 'Nothing is playing on the garage screen' });
const GOVERNED = Object.freeze({ ok: false, code: 'GOVERNED', error: 'The workout has the video locked' });
const OVERRIDE_UNAVAILABLE = Object.freeze({ ok: false, code: 'OVERRIDE_UNAVAILABLE', error: 'This screen cannot unlock the video with a fingerprint' });

// An owner's outcome ({ ok, code?, error? }) as the ack's fields.
const answerOf = (ack) => (outcome) => ack(outcome.ok ? { ok: true } : { ok: false, code: outcome.code, error: outcome.error });

/**
 * What a callback the app handed the receiver (load, Home) answered, as the ack's fields: an explicit `{ ok: false }` is
 * its refusal, anything else (nothing, a value) means it ran. A promise is waited for, up to OUTCOME_WAIT_MS: a callback
 * still working then has accepted the command and is answered ok (a late refusal would be a lie, and a phone would retry).
 * @param {() => *} run  calls the app's callback
 * @param {{ failedCode: string, failedWords: (error: string) => string }} how  the typed code and words for a throw
 * @param {(fields: object) => void} answer
 */
function answerByOutcome(run, { failedCode, failedWords }, answer) {
  const refusal = (value) => (value && typeof value === 'object' && value.ok === false
    ? { ok: false, code: value.code ?? failedCode, error: value.error ?? failedWords(value.code ?? 'refused') } : { ok: true });
  const failed = (err) => { answer({ ok: false, code: failedCode, error: failedWords(String(err?.message ?? err)) }); };
  let result;
  try { result = run(); } catch (err) { failed(err); return result; }
  if (result && typeof result.then === 'function') {
    const timer = setTimeout(() => answer({ ok: true }), OUTCOME_WAIT_MS);
    result.then((value) => { clearTimeout(timer); answer(refusal(value)); }, (err) => { clearTimeout(timer); failed(err); });
    return result;
  }
  answer(refusal(result));
  return result;
}

const finite = (v) => (v == null || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

/**
 * Decide what a command means for the fitness kiosk. Pure, for tests.
 * The kiosk plays one Plex item now (Media app "Play on", or a move from another
 * screen), takes the transport the phone shows (play, pause, stop, seek, speed),
 * a Home or Back press, the D-pad (OK, arrows), and the screen's volume, fit and
 * fullscreen. Queue edits, adds and
 * the rest are refused with a reason so the sender fails fast instead of waiting
 * out a timeout.
 *
 * @returns {object | null} one of
 *   `{ play, start?, move? }`, `{ transport: { op, value?, move? } }`,
 *   `{ input: 'home'|'escape' }`, `{ key: { op, value? } }`, `{ config: { setting, value } }`,
 *   `{ reject: { code, error } }`; null = not a command for this device.
 */
export function interpretCastCommand(msg, deviceId) {
  if (!msg || msg.type !== 'command' || !deviceId) return null;
  if (msg.targetDevice && msg.targetDevice !== deviceId) return null;
  if (!validateCommandEnvelope(msg).valid) return null;
  const { command, params = {} } = msg;
  if (command === 'transport') {
    const op = TRANSPORT_OPS[params.action];
    if (!op) return { reject: { code: 'UNSUPPORTED', error: `The garage screen does not take "${params.action}"` } };
    const move = params.action === 'pause' ? pickMoveParams(params) : {};
    return { transport: { op, ...(params.value !== undefined ? { value: params.value } : {}), ...(move.moveId ? { move } : {}),
      ...(op === 'play' && params.override === 'governance' ? { override: 'governance' } : {}) } };
  }
  if (command === 'input') {
    if (params.action === 'home' || params.action === 'escape') return { input: params.action };
    if (params.action === 'select') return { key: { op: 'play-pause' } };
    if (params.action === 'navigate' && DPAD_KEYS[params.direction]) return { key: { ...DPAD_KEYS[params.direction] } };
    return { reject: { code: 'UNSUPPORTED', error: `The garage screen does not take "${params.action}"` } };
  }
  if (command === 'config') {
    if (['volume', 'mix', 'fit', 'picture', 'fullscreen'].includes(params.setting)) {
      return { config: { setting: params.setting, value: params.value } };
    }
    return { reject: { code: 'UNSUPPORTED', error: `The garage screen does not take the "${params.setting}" setting` } };
  }
  if (command !== 'queue') {
    return { reject: { code: 'UNSUPPORTED', error: `The garage screen does not take "${command}" commands` } };
  }
  const op = params.op ?? 'play-now';
  if (op !== 'play-now') {
    return { reject: { code: 'UNSUPPORTED', error: 'The garage screen plays one item at a time' } };
  }
  const contentId = typeof params.contentId === 'string' ? params.contentId : null;
  const match = contentId && contentId.match(/^plex:(\d+)$/);
  if (!match) {
    return { reject: { code: 'UNSUPPORTED_SOURCE', error: 'The garage screen plays Plex items only' } };
  }
  // A move or a hand-off brings where the item was (seconds), how fast and whether it was
  // paused, the volume it was heard at and how its picture fit the screen it was on.
  const startSeconds = finite(params.startSeconds);
  const playbackRate = finite(params.playbackRate);
  const masterVolume = finite(params.masterVolume);
  const start = {
    ...(startSeconds != null && startSeconds >= 0 ? { startSeconds } : {}),
    ...(playbackRate != null && playbackRate >= 0.25 && playbackRate <= 4 ? { playbackRate } : {}),
    ...(params.paused === true || params.paused === 'true' || params.paused === '1' ? { paused: true } : {}),
    // 0 or none carries no level (the screen keeps its own).
    ...(masterVolume != null && masterVolume > 0 ? { masterVolume: Math.min(100, masterVolume) } : {}),
    ...(isFitMode(params.fit) ? { fit: params.fit } : {}),
  };
  const move = pickMoveParams(params);
  return {
    play: match[1],
    ...(Object.keys(start).length ? { start } : {}),
    ...(move.moveId ? { move: { ...move, contentId, ...(startSeconds != null ? { startSeconds } : {}) } } : {}),
  };
}


/**
 * The kiosk's handler table (what DeviceCommandReceiver runs and advertises): its words are the table's keys, so
 * the list the phone draws and the server enforces is derived from the handlers, never kept beside them.
 * useFitnessCastReceiver.test.js still pins every word of the contract against interpretCastCommand, both ways.
 * The kiosk plays one Plex item (`play-now`) and edits no queue; its D-pad is OK (play/pause), the arrows (seek and
 * the screen's Master), Back and Home.
 *
 * @param {{ deviceId: string|null, onPlay: () => (function|undefined), onHome: () => (function|undefined) }} deps
 *   `onPlay` / `onHome` read the latest callbacks at command time.
 */
export function createCastHandlers({ deviceId, onPlay = () => undefined, onHome = () => undefined } = {}) {
  // Every command comes through here: what interpretCastCommand makes of it, run, and answered by its own rule.
  const run = (msg, ctx) => {
    const decision = interpretCastCommand(msg, deviceId);
    if (!decision) return;
    const { commandId } = msg;
    const ack = (fields) => ctx.ack(fields);
    if (decision.reject) {
      logger().warn('fitness.cast.rejected', { commandId, command: msg.command, op: msg.params?.op ?? null, ...decision.reject });
      ack({ ok: false, ...decision.reject });
      return;
    }

    // The screen's sound mix (spec §6b): screen-scoped, so it needs no video. Acks by
    // its outcome (what it applied, or the refusal's code).
    const applyMix = (setting, value) => (
      handleMixConfig({ setting, value, commandId }).then((res) => {
        if (!res.ok) logger().info('fitness.cast.mix_refused', { commandId, setting, code: res.code });
        ack(res.ok ? { ok: true, appliedAs: res.appliedAs } : { ok: false, code: res.code, error: res.error });
      }).catch((err) => {
        logger().warn('fitness.cast.mix_failed', { commandId, error: String(err?.message ?? err) });
        ack({ ok: false, code: 'COMMAND_FAILED', error: `The screen could not change its sound: ${String(err?.message ?? err)}` });
      })
    );

    if (decision.play) {
      const { start, move } = decision;
      logger().info('fitness.cast.received', {
        commandId, plexId: decision.play, origin: msg.origin ?? null,
        ...(start?.startSeconds != null ? { startSeconds: start.startSeconds } : {}),
        ...(move?.moveId ? { moveId: move.moveId } : {}),
      });
      if (move?.moveId) {
        beginReceiving({ ...move, op: 'play-now', commandId, origin: msg.origin, contentId: `plex:${decision.play}` });
      }
      if (start?.fit) setPlaybackFit(start.fit);
      // Answered by what the fitness app did with it, not by the load having arrived.
      const play = onPlay();
      const answerLoad = (fields) => {
        if (!fields.ok) {
          logger().warn('fitness.cast.play_failed', { commandId, code: fields.code, error: fields.error });
          if (move?.moveId) abandonMove('load-failed');
        }
        ack(fields);
      };
      if (typeof play !== 'function') {
        answerLoad({ ok: false, code: 'LOAD_UNAVAILABLE', error: 'The fitness screen is not ready to take a video' });
        return;
      }
      answerByOutcome(() => play(decision.play, { commandId, start, move }),
        { failedCode: 'LOAD_FAILED', failedWords: (error) => `The fitness screen could not start the video: ${error}` }, answerLoad);
      // The level it was heard at (start.masterVolume: the source screen's
      // Master LEVEL, ScreenRemote/ScreenCommands.carried) is a one-video
      // setting: it rides with the item to the player, which plays that
      // video alone at it (audio/handoffLevel.js). Nothing goes to the
      // screen's mix and no toast shows; the next video is at the Video level.
      return;
    }
    if (decision.transport) {
      const { op, value, move, override } = decision.transport;
      // Play is the one transport that can undo the workout's lock: refuse it the
      // way the D-pad's OK is refused. Pause, stop and seek leave the lock alone.
      if (op === 'play' && getPlaybackTarget()?.playIsGoverned?.() === true) {
        // Play anyway: the phone's word lifts nothing. The player asks for a fingerprint at this
        // screen's own reader, from a person the household authorised for governance_bypass; only
        // that match lifts the lock, for this video, and the play follows it. The ack says the
        // question was asked (the answer can take a minute: the person is at the reader, not the phone).
        if (override === 'governance') {
          const target = getPlaybackTarget();
          logger().info('fitness.cast.override', { commandId, requested: typeof target?.requestGovernanceOverride === 'function' });
          if (typeof target?.requestGovernanceOverride !== 'function') { ack(OVERRIDE_UNAVAILABLE); return; }
          ack({ ok: true, appliedAs: 'fingerprint-requested' });
          Promise.resolve(target.requestGovernanceOverride({ commandId })).then((verdict) => {
            logger().info('fitness.cast.override_result', { commandId, granted: verdict?.granted === true, reason: verdict?.reason ?? null, userId: verdict?.userId ?? null });
            if (verdict?.granted === true) getPlayerQueueOpRegistry().dispatch({ op: 'play', commandId });
          }).catch((err) => logger().warn('fitness.cast.override_failed', { commandId, error: String(err?.message ?? err) }));
          return;
        }
        logger().info('fitness.cast.transport', { commandId, op, dispatched: false, governed: true });
        ack(GOVERNED);
        return;
      }
      // Answered by the owner's own result (the Player's, through the registry), not by the command having been handed over.
      const pending = getPlayerQueueOpRegistry().dispatchForResult({ op, ...(value !== undefined ? { value } : {}), commandId });
      logger().info('fitness.cast.transport', { commandId, op, dispatched: !!pending, ...(move?.moveId ? { moveId: move.moveId } : {}) });
      if (!pending) {
        ack({ ok: false, code: 'PLAYBACK_OWNER_UNAVAILABLE', error: 'Nothing is playing on the garage screen' });
        return;
      }
      // A move's pause: "Playing on <target>" over the paused frame, then Home once the target starts.
      if (op === 'pause' && move?.moveId) beginSending({ ...move, commandId }, { contentId: null });
      return pending.then(answerOf(ack));
    }
    if (decision.key) {
      const { op, value } = decision.key;
      const target = getPlaybackTarget();
      logger().info('fitness.cast.key', { commandId, op, ...(value !== undefined ? { value } : {}), player: Boolean(target) });
      // Up/down are the screen's Master, video or not (origin remote: the toast shows it).
      if (op === 'volume-up' || op === 'volume-down') {
        void applyMix('mix', { channel: 'master', step: op === 'volume-up' ? 1 : -1 });
        return;
      }
      if (!target) { ack(NOTHING_PLAYING); return; }
      if (op === 'seek-rel') {
        const pending = getPlayerQueueOpRegistry().dispatchForResult({ op, value, commandId });
        if (!pending) { ack(NOTHING_PLAYING); return; }
        return pending.then(answerOf(ack));
      }
      if (op === 'play-pause') {
        const result = target.playPause?.();
        if (result === 'governed') { ack(GOVERNED); return; }
        // Only a press that played or paused something is done.
        ack(PLAY_PAUSE_DONE.has(result) ? { ok: true } : NOTHING_PLAYING);
        return;
      }
      ack({ ok: false, code: 'UNSUPPORTED', error: `This screen does not take "${op}"` });
      return;
    }
    if (decision.input) {
      logger().info('fitness.cast.input', { commandId, action: decision.input });
      // Answered once it has run: ok, or INPUT_NOT_HANDLED when nothing was there to take the press.
      const failedWords = (error) => `The fitness screen could not go ${decision.input === 'home' ? 'home' : 'back'}: ${error}`;
      const answerInput = (fields) => {
        if (!fields.ok) logger().warn('fitness.cast.input_failed', { commandId, action: decision.input, code: fields.code, error: fields.error });
        ack(fields);
      };
      // Back on an open video is the video's own Back (FitnessPlayer's close).
      const target = decision.input === 'escape' ? getPlaybackTarget() : null;
      if (typeof target?.close === 'function') {
        answerByOutcome(() => target.close(), { failedCode: 'COMMAND_FAILED', failedWords }, answerInput);
        return;
      }
      const goHome = onHome();
      if (typeof goHome !== 'function') {
        answerInput({ ok: false, code: 'INPUT_NOT_HANDLED', error: 'Nothing on the fitness screen took the press' });
        return;
      }
      answerByOutcome(() => goHome(decision.input), { failedCode: 'COMMAND_FAILED', failedWords }, answerInput);
      return;
    }
    if (decision.config) {
      const { setting, value } = decision.config;
      logger().info('fitness.cast.config', { commandId, setting, value });
      if (setting === 'fit') {
        if (!setPlaybackFit(value)) { ack({ ok: false, code: 'INVALID_VALUE', error: 'fit requires fit|zoom|fill' }); return; }
        ack({ ok: true });
        return;
      }
      if (setting === 'picture') {
        const done = setPlaybackPicture(value);
        ack(done === 'applied' ? { ok: true } : done === 'nothing' ? NOTHING_PLAYING : { ok: false, code: 'INVALID_VALUE', error: 'picture requires { zoom: 1..4, x: 0..1, y: 0..1 }' });
        return;
      }
      if (setting === 'fullscreen') {
        // The player offers its fullscreen while it is open (FitnessPlayer) and answers
        // what it did; with no offer, say so at once.
        const result = requestPlaybackFullscreen(value);
        if (result === false) ack(NOTHING_PLAYING);
        else if (result === 'layout') ack({ ok: false, code: 'LAYOUT_FULLSCREEN', error: 'The garage screen is too short for the sidebar layout, so it stays fullscreen' });
        else if (result === 'study') ack({ ok: false, code: 'UNSUPPORTED', error: 'The garage player keeps its layout for this video' });
        else if (result === 'applied' || result === true) ack({ ok: true });
        else ack({ ok: false, code: 'UNSUPPORTED', error: `The garage player did not change its layout (${String(result)})` });
        return;
      }
      if (setting === 'mix' || setting === 'volume') {
        // A legacy single `volume` is Master (the phone's one control).
        void applyMix(setting, value);
        return;
      }
      ack({ ok: false, code: 'UNSUPPORTED', error: `This screen does not take the "${setting}" setting` });
    }
  };

  return {
    transport: handlerFor(['play', 'pause', 'stop', 'seekAbs', 'seekRel', 'rate'], run),
    queue: {},
    config: handlerFor(['volume', 'fit', 'picture', 'fullscreen', 'mix'], run),
    input: handlerFor(['navigate', 'select', 'escape', 'home'], run),
    load: handlerFor(['play-now'], run),
  };
}

/**
 * What this receiver takes, announced on its presence frame (the phone draws only these, the server refuses the
 * rest at once): the words of its handler table, not a second list.
 */
export const FITNESS_CAST_CAPABILITIES = Object.freeze(Object.fromEntries(
  Object.entries(deriveCapabilities(createCastHandlers())).map(([group, words]) => [group, Object.freeze(words)]),
));

/**
 * What a kiosk surface hands DeviceCommandReceiver: its handler table, the topics it still hears besides
 * screen:<id> (none now: a load from wake-and-load comes on screen:<id> too, and the receiver's shim still takes
 * one on homeline:<id> for one release), its own words for a refusal and for a failure, and the move card's Home.
 */
export function useFitnessCastReceiverOptions({ deviceId, onPlay, onHome } = {}) {
  const onPlayRef = useRef(onPlay);
  onPlayRef.current = onPlay;
  const onHomeRef = useRef(onHome);
  onHomeRef.current = onHome;

  const handlers = useMemo(
    () => createCastHandlers({ deviceId, onPlay: () => onPlayRef.current, onHome: () => onHomeRef.current }),
    [deviceId],
  );

  // The move card says Home once the target has started: the same Home as a press.
  useEffect(() => {
    if (!deviceId) return undefined;
    const unsubscribeHome = getActionBus().subscribe('home', () => {
      try { onHomeRef.current?.('home'); } catch (err) {
        logger().error('fitness.cast.home_failed', { error: String(err?.message ?? err) });
      }
    });
    logger().info('fitness.cast.receiver_mounted', { deviceId });
    return () => {
      unsubscribeHome?.();
      logger().info('fitness.cast.receiver_unmounted', { deviceId });
    };
  }, [deviceId]);

  return useMemo(() => ({
    deviceId,
    handlers,
    topics: [],
    // A command outside the table is refused in the words interpretCastCommand has for it.
    refusal: (envelope) => interpretCastCommand(envelope, deviceId)?.reject
      ?? { code: 'UNSUPPORTED', error: 'This screen does not take that command' },
    onRefused: (envelope, refused) => logger().warn('fitness.cast.rejected', {
      commandId: envelope.commandId, command: envelope.command, op: envelope.params?.op ?? null, ...refused,
    }),
    onFailed: (envelope, error) => logger().error('fitness.cast.command_failed', { commandId: envelope.commandId, command: envelope.command, error }),
    failureMessage: (error) => `The garage screen could not run the command: ${error}`,
  }), [deviceId, handlers]);
}

/**
 * useFitnessCastReceiver: makes the fitness kiosk a Media-app cast target, on the shared DeviceCommandReceiver.
 * The fitness app mounts <FitnessCastReceiver> (this plus the state publisher, one mount); the bare hook stays for
 * specs and for anything that publishes state itself.
 *
 *   - announces a live command handler (command-handler-presence) with the words of its table,
 *   - hears screen:<id> (a load, transport, volume, fit, the D-pad; plus the receiver's homeline:<id> shim), a command once,
 *   - hands a Plex id to `onPlay`, which runs the normal /fitness/play path (governance, presence gate and unlock
 *     still apply), with where the item was when another screen handed it over,
 *   - runs transport (play, pause, stop, seek, speed) on the foreground Player, the same registry a
 *     screen-framework screen uses,
 *   - takes Home through `onHome`, and Back as the open video's own Back (its close) or, with no video up,
 *     through `onHome` too,
 *   - takes the D-pad on the open video through FitnessPlayer's own controls (registerPlaybackTarget, the ones a
 *     Bluetooth remote's buttons use), and refuses it at once when no video is up,
 *   - takes the screen's sound (`mix`, and the legacy single `volume` as Master) through the audio mix, with or
 *     without a video, and its fit,
 *   - shows the move card while an item arrives or leaves (see moveProgress.js).
 * "Now playing" is confirmed by the state publisher + FitnessPlayer's usePlayerSessionBinding.
 *
 * @param {object} opts
 * @param {string|null} opts.deviceId  explicit kiosk identity; inert when falsy.
 * @param {function} opts.onPlay       (plexId, { commandId, start, move }) => void
 * @param {function} [opts.onHome]     (action: 'home'|'escape') => void
 */
export function useFitnessCastReceiver(props = {}) {
  useDeviceCommandReceiver(useFitnessCastReceiverOptions(props));
}

export default useFitnessCastReceiver;
