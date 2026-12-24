import React, { useMemo, useRef } from 'react';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { getPlayerQueueOpRegistry } from '../../../../../__capabilities/playback/browser/contracts.mjs';
import {
  DeviceCommandReceiver, deriveCapabilities, handlerFor,
} from '../../../../../__capabilities/screen-host/browser/commands.mjs';
import { DeviceStatePublisher } from '../../../../../__capabilities/screen-host/browser/publishers.mjs';
import { usePianoMix } from './usePianoMix.js';
import { useStage } from './stage/StageContext.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'piano-cast-receiver' });
  return _logger;
}

const NOTHING_PLAYING = Object.freeze({ ok: false, code: 'PLAYBACK_OWNER_UNAVAILABLE', error: 'Nothing is playing on the piano screen' });

/**
 * The piano kiosk's handler table for DeviceCommandReceiver (remote-control protocol step 5b). Its words ARE the
 * advertisement. It takes only what it really does:
 *   - transport play / pause on the foreground Player (a lesson video or karaoke), answered by the Player's own result.
 *     Seek, stop and speed are NOT taken: a lesson's skip governor and speed gate live in the kiosk's own controls and
 *     a phone must not step round them.
 *   - config volume: the kiosk's media level (the software level of its video/karaoke audio), 0..100 -> 0..1.
 *   - stage: a card, a score or a song for a live event run from a phone (stage/StageProvider.jsx). Not on the
 *     advertisement: the contract lists no word for it. A page that is not the tablet returns nothing, so it never acks.
 * No queue edits, no load, no input: the kiosk has no handler for them, so the phone is told so at once.
 *
 * @param {object} deps
 * @param {() => ((level: number) => void)|undefined} [deps.getSetMediaLevel]  read at command time
 * @param {(envelope: object) => object|Promise<object>|undefined} [deps.runStage]
 */
export function createPianoHandlers({ getSetMediaLevel = () => undefined, runStage = () => undefined } = {}) {
  const transport = (envelope, ctx) => {
    const op = ctx.word; // 'play' | 'pause': the Player's own op names
    const pending = getPlayerQueueOpRegistry().dispatchForResult({ op, commandId: envelope.commandId });
    logger().info('piano.cast.transport', { commandId: envelope.commandId, op, dispatched: !!pending });
    if (!pending) return NOTHING_PLAYING;
    return pending.then((outcome) => (outcome.ok ? { ok: true } : { ok: false, code: outcome.code, error: outcome.error }));
  };
  const volume = (envelope) => {
    const value = envelope.params?.value;
    const n = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN;
    if (!Number.isFinite(n)) return { ok: false, code: 'INVALID_VALUE', error: 'volume requires a number from 0 to 100' };
    const setLevel = getSetMediaLevel();
    if (typeof setLevel !== 'function') return { ok: false, code: 'COMMAND_FAILED', error: 'The piano screen could not change its volume' };
    const level = Math.max(0, Math.min(100, n)) / 100;
    setLevel(level);
    logger().info('piano.cast.volume', { commandId: envelope.commandId, level });
    return { ok: true };
  };
  return {
    transport: handlerFor(['play', 'pause'], transport),
    queue: {},
    config: { volume },
    input: {},
    load: {},
    other: { stage: (envelope) => runStage(envelope) },
  };
}

/** What the kiosk announces on its presence frame: derived from the table, never a second list. */
export const PIANO_CAST_CAPABILITIES = Object.freeze(Object.fromEntries(
  Object.entries(deriveCapabilities(createPianoHandlers())).map(([group, words]) => [group, Object.freeze(words)]),
));

export function usePianoCastReceiverOptions({ deviceId, setMediaLevel, runStage } = {}) {
  const levelRef = useRef(setMediaLevel);
  levelRef.current = setMediaLevel;
  const stageRef = useRef(runStage);
  stageRef.current = runStage;
  const handlers = useMemo(() => createPianoHandlers({
    getSetMediaLevel: () => levelRef.current,
    runStage: (envelope) => stageRef.current?.(envelope),
  }), []);
  return useMemo(() => ({
    deviceId,
    handlers,
    refusal: (envelope, { group, word }) => ({
      code: 'UNSUPPORTED',
      error: group ? `The piano screen does not take "${word}"` : `The piano screen does not take "${envelope.command}" commands`,
    }),
    onRefused: (envelope, refused) => logger().info('piano.cast.refused', { commandId: envelope.commandId, command: envelope.command, code: refused.code }),
    onFailed: (envelope, error) => logger().error('piano.cast.command_failed', { commandId: envelope.commandId, command: envelope.command, error }),
    failureMessage: (error) => `The piano screen could not run the command: ${error}`,
  }), [deviceId, handlers]);
}

/**
 * The kiosk's one mount for being controlled from a phone: its command receiver and its device-state publisher
 * together, so "online" and "controllable" cannot diverge. Mounts inside PianoMixProvider (it drives the media level).
 */
export function PianoCastReceiver({ deviceId }) {
  const { setMediaLevel } = usePianoMix();
  const { run: runStage } = useStage();
  const options = usePianoCastReceiverOptions({ deviceId, setMediaLevel, runStage });
  return <DeviceCommandReceiver {...options} state={<DeviceStatePublisher deviceId={deviceId ?? null} />} />;
}

export default PianoCastReceiver;
