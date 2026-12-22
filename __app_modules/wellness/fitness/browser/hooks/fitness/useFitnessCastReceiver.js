import { useEffect, useRef } from 'react';
import { wsService } from '../../../../../../frontend/src/services/WebSocketService.js';
import { buildCommandAck, validateCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { HOMELINE_TOPIC, SCREEN_COMMAND_TOPIC, COMMAND_HANDLER_PRESENCE_TOPIC } from '@shared-contracts/media/topics.mjs';
import getLogger from '../../../../../../frontend/src/lib/logging/Logger.js';
import { getPlayerQueueOpRegistry } from '../../../../../../__capabilities/playback/browser/contracts.mjs';
import { setPlaybackFit, isFitMode, requestPlaybackFullscreen } from '../../../../../../__capabilities/playback/browser/playback-fit.mjs';
import { getActionBus } from '../../../../../../__capabilities/screen-host/browser/input.mjs';
import { getPlaybackTarget } from '../../lib/remoteButtons/remotePlaybackTarget.js';
import { pickMoveParams } from '@shared-contracts/media/move.mjs';
import { beginReceiving, beginSending } from '../../../../../../frontend/src/composition/screens/move/moveProgress.js';
import { handleMixConfig } from '../../../../../../__capabilities/audio-mix/browser/public.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'fitness-cast-receiver' });
  return _logger;
}

const PRESENCE_INTERVAL_MS = 10_000;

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

/**
 * What this receiver takes, announced on its presence frame (the phone draws only these, the server refuses the
 * rest at once). It must match interpretCastCommand: useFitnessCastReceiver.test.js checks every word of the
 * contract against it. The kiosk plays one Plex item (`play-now`) and edits no queue; its D-pad is OK
 * (play/pause), the arrows (seek and the screen's Master), Back and Home.
 */
export const FITNESS_CAST_CAPABILITIES = Object.freeze({
  transport: Object.freeze(['play', 'pause', 'stop', 'seekAbs', 'seekRel', 'rate']),
  queue: Object.freeze([]),
  config: Object.freeze(['volume', 'fit', 'fullscreen', 'mix']),
  input: Object.freeze(['navigate', 'select', 'escape', 'home']),
  load: Object.freeze(['play-now']),
});

const PLAY_PAUSE_DONE = new Set(['play', 'pause', 'toggle']);

const NOTHING_PLAYING = Object.freeze({ ok: false, code: 'PLAYBACK_OWNER_UNAVAILABLE', error: 'Nothing is playing on the garage screen' });
const GOVERNED = Object.freeze({ ok: false, code: 'GOVERNED', error: 'The workout has the video locked' });
const OVERRIDE_UNAVAILABLE = Object.freeze({ ok: false, code: 'OVERRIDE_UNAVAILABLE', error: 'This screen cannot unlock the video with a fingerprint' });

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
    if (['volume', 'mix', 'fit', 'fullscreen'].includes(params.setting)) {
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
 * useFitnessCastReceiver — makes the fitness kiosk a Media-app cast target.
 *
 * Screen-framework screens get this from useScreenCommands +
 * CommandAckPublisher; the fitness app is not a screen-framework screen, so
 * without this the backend's homeline command reached nobody and every
 * "Play on garage" timed out. It:
 *   - announces a live command handler (command-handler-presence) so
 *     WakeAndLoad takes the WS-first path,
 *   - acks each command on receipt (device-ack),
 *   - hands a Plex id to `onPlay`, which runs the normal /fitness/play path
 *     (governance, presence gate and unlock still apply), with where the item
 *     was when another screen handed it over,
 *   - runs transport (play, pause, stop, seek, speed) on the foreground Player,
 *     the same registry a screen-framework screen uses,
 *   - takes Home through `onHome`, and Back as the open video's own Back (its
 *     close) or, with no video up, through `onHome` too,
 *   - takes the D-pad on the open video through FitnessPlayer's own controls
 *     (registerPlaybackTarget, the ones a Bluetooth remote's buttons use), and
 *     refuses it at once when no video is up,
 *   - takes the screen's sound (`mix`, and the legacy single `volume` as
 *     Master) through the audio mix, with or without a video, and its fit,
 *   - shows the move card while an item arrives or leaves (see moveProgress.js).
 * "Now playing" is confirmed by the existing DeviceStatePublisher +
 * FitnessPlayer's usePlayerSessionBinding.
 *
 * @param {object} opts
 * @param {string|null} opts.deviceId — explicit kiosk identity; inert when falsy.
 * @param {function} opts.onPlay — (plexId, { commandId, start, move }) => void
 * @param {function} [opts.onHome] — (action: 'home'|'escape') => void
 */
export function useFitnessCastReceiver({ deviceId, onPlay, onHome } = {}) {
  const onPlayRef = useRef(onPlay);
  onPlayRef.current = onPlay;
  const onHomeRef = useRef(onHome);
  onHomeRef.current = onHome;

  useEffect(() => {
    if (!deviceId) return undefined;
    const seen = new Set();

    const acked = new Set();
    const ack = (commandId, fields) => {
      acked.add(commandId);
      try {
        wsService.send(buildCommandAck({ deviceId, commandId, appliedAt: new Date().toISOString(), ...fields }));
      } catch (err) {
        logger().warn('fitness.cast.ack_failed', { commandId, error: String(err?.message ?? err) });
      }
    };

    // The screen's sound mix (spec §6b): screen-scoped, so it needs no video. Acks by
    // its outcome (what it applied, or the refusal's code).
    const applyMix = (commandId, setting, value) => (
      handleMixConfig({ setting, value, commandId }).then((res) => {
        if (!res.ok) logger().info('fitness.cast.mix_refused', { commandId, setting, code: res.code });
        ack(commandId, res.ok ? { ok: true, appliedAs: res.appliedAs } : { ok: false, code: res.code, error: res.error });
      }).catch((err) => {
        logger().warn('fitness.cast.mix_failed', { commandId, error: String(err?.message ?? err) });
        ack(commandId, { ok: false, code: 'COMMAND_FAILED', error: `The screen could not change its sound: ${String(err?.message ?? err)}` });
      })
    );

    const run = (decision, msg) => {
      const { commandId } = msg;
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
        ack(commandId, { ok: true });
        try {
          onPlayRef.current?.(decision.play, { commandId, start, move });
        } catch (err) {
          logger().error('fitness.cast.play_failed', { commandId, error: String(err?.message ?? err) });
        }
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
            if (typeof target?.requestGovernanceOverride !== 'function') { ack(commandId, OVERRIDE_UNAVAILABLE); return; }
            ack(commandId, { ok: true, appliedAs: 'fingerprint-requested' });
            Promise.resolve(target.requestGovernanceOverride({ commandId })).then((verdict) => {
              logger().info('fitness.cast.override_result', { commandId, granted: verdict?.granted === true, reason: verdict?.reason ?? null, userId: verdict?.userId ?? null });
              if (verdict?.granted === true) getPlayerQueueOpRegistry().dispatch({ op: 'play', commandId });
            }).catch((err) => logger().warn('fitness.cast.override_failed', { commandId, error: String(err?.message ?? err) }));
            return;
          }
          logger().info('fitness.cast.transport', { commandId, op, dispatched: false, governed: true });
          ack(commandId, GOVERNED);
          return;
        }
        const dispatched = getPlayerQueueOpRegistry().dispatch({ op, ...(value !== undefined ? { value } : {}), commandId });
        logger().info('fitness.cast.transport', { commandId, op, dispatched, ...(move?.moveId ? { moveId: move.moveId } : {}) });
        if (!dispatched) {
          ack(commandId, { ok: false, code: 'PLAYBACK_OWNER_UNAVAILABLE', error: 'Nothing is playing on the garage screen' });
          return;
        }
        // A move's pause: "Playing on <target>" over the paused frame, then Home once the target starts.
        if (op === 'pause' && move?.moveId) beginSending({ ...move, commandId }, { contentId: null });
        ack(commandId, { ok: true });
        return;
      }
      if (decision.key) {
        const { op, value } = decision.key;
        const target = getPlaybackTarget();
        logger().info('fitness.cast.key', { commandId, op, ...(value !== undefined ? { value } : {}), player: Boolean(target) });
        // Up/down are the screen's Master, video or not (origin remote: the toast shows it).
        if (op === 'volume-up' || op === 'volume-down') {
          void applyMix(commandId, 'mix', { channel: 'master', step: op === 'volume-up' ? 1 : -1 });
          return;
        }
        if (!target) { ack(commandId, NOTHING_PLAYING); return; }
        if (op === 'seek-rel') {
          const dispatched = getPlayerQueueOpRegistry().dispatch({ op, value, commandId });
          ack(commandId, dispatched ? { ok: true } : NOTHING_PLAYING);
          return;
        }
        if (op === 'play-pause') {
          const result = target.playPause?.();
          if (result === 'governed') { ack(commandId, GOVERNED); return; }
          // Only a press that played or paused something is done.
          ack(commandId, PLAY_PAUSE_DONE.has(result) ? { ok: true } : NOTHING_PLAYING);
          return;
        }
        ack(commandId, { ok: false, code: 'UNSUPPORTED', error: `This screen does not take "${op}"` });
        return;
      }
      if (decision.input) {
        logger().info('fitness.cast.input', { commandId, action: decision.input });
        ack(commandId, { ok: true });
        // Back on an open video is the video's own Back (FitnessPlayer's close).
        const target = decision.input === 'escape' ? getPlaybackTarget() : null;
        if (typeof target?.close === 'function') {
          try { target.close(); } catch (err) {
            logger().error('fitness.cast.back_failed', { commandId, error: String(err?.message ?? err) });
          }
          return;
        }
        try { onHomeRef.current?.(decision.input); } catch (err) {
          logger().error('fitness.cast.home_failed', { commandId, error: String(err?.message ?? err) });
        }
        return;
      }
      if (decision.config) {
        const { setting, value } = decision.config;
        logger().info('fitness.cast.config', { commandId, setting, value });
        if (setting === 'fit') {
          if (!setPlaybackFit(value)) { ack(commandId, { ok: false, code: 'INVALID_VALUE', error: 'fit requires fit|zoom|fill' }); return; }
          ack(commandId, { ok: true });
          return;
        }
        if (setting === 'fullscreen') {
          // The player offers its fullscreen while it is open (FitnessPlayer) and answers
          // what it did; with no offer, say so at once.
          const result = requestPlaybackFullscreen(value);
          if (result === false) ack(commandId, NOTHING_PLAYING);
          else if (result === 'layout') ack(commandId, { ok: false, code: 'LAYOUT_FULLSCREEN', error: 'The garage screen is too short for the sidebar layout, so it stays fullscreen' });
          else if (result === 'study') ack(commandId, { ok: false, code: 'UNSUPPORTED', error: 'The garage player keeps its layout for this video' });
          else if (result === 'applied' || result === true) ack(commandId, { ok: true });
          else ack(commandId, { ok: false, code: 'UNSUPPORTED', error: `The garage player did not change its layout (${String(result)})` });
          return;
        }
        if (setting === 'mix' || setting === 'volume') {
          // A legacy single `volume` is Master (the phone's one control).
          void applyMix(commandId, setting, value);
          return;
        }
        ack(commandId, { ok: false, code: 'UNSUPPORTED', error: `This screen does not take the "${setting}" setting` });
      }
    };

    // Commands come on two topics: a load (wake-and-load) on homeline:<id>, and
    // transport, volume, fit, the D-pad (SessionControlService) on screen:<id>.
    // Listening on homeline alone left every seek, play and volume unheard: the
    // phone waited out the 5 s ack and got a 502. One command seen on both runs once.
    const unsubscribe = wsService.subscribe([HOMELINE_TOPIC(deviceId), SCREEN_COMMAND_TOPIC(deviceId)], (msg) => {
      const decision = interpretCastCommand(msg, deviceId);
      if (!decision) return;
      const { commandId } = msg;
      if (seen.has(commandId)) return;
      seen.add(commandId);
      if (decision.reject) {
        logger().warn('fitness.cast.rejected', { commandId, command: msg.command, op: msg.params?.op ?? null, ...decision.reject });
        ack(commandId, { ok: false, ...decision.reject });
        return;
      }
      // A command that throws still answers, so the phone never waits out its timeout.
      try {
        run(decision, msg);
      } catch (err) {
        const error = String(err?.message ?? err);
        logger().error('fitness.cast.command_failed', { commandId, command: msg.command, error });
        if (!acked.has(commandId)) ack(commandId, { ok: false, code: 'COMMAND_FAILED', error: `The garage screen could not run the command: ${error}` });
      }
    });

    // The move card says Home once the target has started: the same Home as a press.
    const unsubscribeHome = getActionBus().subscribe('home', () => {
      try { onHomeRef.current?.('home'); } catch (err) {
        logger().error('fitness.cast.home_failed', { error: String(err?.message ?? err) });
      }
    });

    const presenceTopic = COMMAND_HANDLER_PRESENCE_TOPIC(deviceId);
    const sendPresence = (online) => {
      try {
        wsService.send({ topic: presenceTopic, deviceId, online, ts: new Date().toISOString(), ...(online ? { capabilities: FITNESS_CAST_CAPABILITIES } : {}) });
      } catch (err) {
        logger().warn('fitness.cast.presence_failed', { error: String(err?.message ?? err) });
      }
    };
    sendPresence(true);
    const timer = setInterval(() => sendPresence(true), PRESENCE_INTERVAL_MS);
    logger().info('fitness.cast.receiver_mounted', { deviceId });

    return () => {
      clearInterval(timer);
      sendPresence(false);
      unsubscribe?.();
      unsubscribeHome?.();
      logger().info('fitness.cast.receiver_unmounted', { deviceId });
    };
  }, [deviceId]);
}

export default useFitnessCastReceiver;
