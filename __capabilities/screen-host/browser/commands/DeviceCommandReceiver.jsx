import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { useWebSocketSubscription } from '../../../../frontend/src/hooks/useWebSocket.js';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { buildCommandAck, validateCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { COMMAND_HANDLER_PRESENCE_TOPIC, SCREEN_COMMAND_TOPIC } from '@shared-contracts/media/topics.mjs';
import { CAPABILITY_GROUPS, capabilityOfCommand, normalizeCapabilities } from '@shared-contracts/media/capabilities.mjs';
import { DeviceStatePublisher } from '../publishers/DeviceStatePublisher.jsx';

/**
 * DeviceCommandReceiver: the one receiver every surface mounts to be controlled from a phone (remote-control
 * protocol step 5; ops audit 2026-12-17).
 *
 * A surface gives it a deviceId and a HANDLER TABLE
 *   { transport: { play: fn, ... }, queue: { remove: fn, ... }, config: { volume: fn, ... },
 *     input: { home: fn, ... }, load: { 'play-now': fn, display: fn }, other: { system: fn, ... } }
 * where the groups are the contract's (shared/contracts/media/capabilities.mjs) and `other` holds the commands the
 * contract does not list (system, session, handoff, adopt-snapshot). The receiver
 *   - hears the exact topic `screen:<deviceId>` (plus `topics`, the transitional ones such as wake-and-load's
 *     `homeline:<id>` until step 6 moves it) and, where a surface still needs it, a wildcard (`wildcard: true`);
 *   - runs a command once per commandId;
 *   - refuses a command with no handler at once, UNSUPPORTED, never a timeout;
 *   - ADVERTISES exactly the words of the handler table on its presence frame, derived from it on every beat, so the
 *     list the phone draws and the server enforces cannot drift from what is handled.
 * A handler is `(envelope, ctx) => void | result | Promise<result>`; `ctx.ack(fields)` answers the command (a handler
 * that acks on receipt or by outcome calls it when it likes). A handler that returns `{ ok, ... }` (or a promise of
 * one) is acked with it unless it has already answered; one that throws is answered COMMAND_FAILED.
 *
 * The component form mounts the state publisher with it, so "online" (device-state) and "controllable" (a handler
 * is here) are one mount and cannot diverge.
 */

export const PRESENCE_INTERVAL_MS = 10_000;
export const ACK_DEDUPE_TTL_MS = 60_000;
const SEEN_TTL_MS = 600_000;

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'DeviceCommandReceiver' });
  return _logger;
}

const isFn = (v) => typeof v === 'function';

/** The five capability lists of a handler table: the keys of each group, in table order. */
export function deriveCapabilities(handlers) {
  const out = {};
  for (const group of CAPABILITY_GROUPS) {
    out[group] = Object.entries(handlers?.[group] ?? {}).filter(([, handler]) => isFn(handler)).map(([word]) => word);
  }
  return out;
}

/** One handler for each of `words`: how a surface that treats a whole group alike fills its table. */
export function handlerFor(words, handler) {
  return Object.fromEntries(words.map((word) => [word, handler]));
}

/**
 * Answers commands: builds the ack frame and sends it, at most once per commandId in the TTL window.
 * @returns {{ ack: (commandId: string, fields?: object) => boolean, clear: () => void }}
 */
export function createAckSender({ deviceId, send = (frame) => wsService.send(frame), ttlMs = ACK_DEDUPE_TTL_MS, now = Date.now } = {}) {
  const recent = new Map();
  return {
    ack(commandId, fields = {}) {
      if (typeof commandId !== 'string' || commandId.length === 0) {
        logger().debug('ack-skipped-no-commandId', { ok: fields.ok });
        return false;
      }
      for (const [id, at] of recent) if (now() - at >= ttlMs) recent.delete(id);
      if (recent.has(commandId)) {
        logger().debug('ack-deduped', { commandId });
        return false;
      }
      recent.set(commandId, now());
      try {
        send(buildCommandAck({ deviceId, commandId, appliedAt: new Date().toISOString(), ...fields }));
        logger().debug('ack-sent', { commandId, ok: fields.ok, ...(fields.appliedAs ? { appliedAs: fields.appliedAs } : {}) });
        return true;
      } catch (err) {
        logger().warn('ack-build-failed', { commandId, error: String(err?.message ?? err) });
        return false;
      }
    },
    clear() { recent.clear(); },
  };
}

/**
 * Says this device has a command handler: a frame now and every PRESENCE_INTERVAL_MS, carrying what it takes
 * (`getCapabilities()`, null = say none), and an offline frame, naming nothing, when stopped.
 * @returns {() => void} stop
 */
export function announcePresence({ deviceId, getCapabilities = () => null, send = (frame) => wsService.send(frame), intervalMs = PRESENCE_INTERVAL_MS }) {
  const topic = COMMAND_HANDLER_PRESENCE_TOPIC(deviceId);
  const beat = (online) => {
    try {
      const capabilities = online ? getCapabilities() : null;
      send({ topic, deviceId, online, ts: new Date().toISOString(), ...(capabilities ? { capabilities } : {}) });
    } catch (err) {
      logger().warn('presence-send-failed', { error: String(err?.message ?? err) });
    }
  };
  beat(true);
  const timer = setInterval(() => beat(true), intervalMs);
  return () => { clearInterval(timer); beat(false); };
}

const REJECT_ALL = () => false;
const ENVELOPES = (msg) => Boolean(msg) && typeof msg === 'object' && msg.type === 'command' && validateCommandEnvelope(msg).valid;

/** Which handler takes this envelope: [handler, group, word]; handler is undefined when the table has none. */
function resolve(handlers, envelope) {
  const needed = capabilityOfCommand(envelope);
  if (needed) return [handlers?.[needed.group]?.[needed.word], needed.group, needed.word];
  return [handlers?.other?.[envelope.command], null, envelope.command];
}

const defaultRefusal = (envelope, { group, word }) => ({
  code: 'UNSUPPORTED',
  error: group ? `This screen does not take "${word}"` : `This screen does not take "${envelope.command}" commands`,
});

/**
 * @param {object} opts
 * @param {string|null} opts.deviceId  identity for presence and acks; the exact topic is `screen:<deviceId>`.
 *   With none the receiver answers nothing and only hears when `wildcard` is on.
 * @param {object} opts.handlers       the handler table (read at message time, so it may change between renders)
 * @param {boolean} [opts.enabled=true] false: hears nothing, announces nothing
 * @param {string[]} [opts.topics] more exact topics to hear (transitional: wake-and-load's `homeline:<id>` until step 6)
 * @param {boolean} [opts.wildcard=false] also hear every well-formed envelope on any topic (a screen's own topic)
 * @param {boolean} [opts.announce=true] send presence (with a deviceId); false when another mount does it
 * @param {boolean} [opts.dedupe=true] run a commandId once
 * @param {(envelope: object) => boolean} [opts.accept] a surface's own addressing and guardrails
 * @param {(envelope: object, what: {group: string|null, word: string}) => {code: string, error: string}} [opts.refusal]
 * @param {(error: string) => string} [opts.failureMessage] words for COMMAND_FAILED
 * @param {(envelope: object, refusal: object) => void} [opts.onRefused]
 * @param {(envelope: object, error: string) => void} [opts.onFailed]
 * @returns {{ ack: (commandId: string, fields?: object) => boolean }}
 */
export function useDeviceCommandReceiver({
  deviceId, handlers, enabled = true, topics = [], wildcard = false, announce = true, dedupe = true,
  accept, refusal = defaultRefusal, failureMessage, onRefused, onFailed,
} = {}) {
  const live = useRef({});
  live.current = { handlers, accept, refusal, failureMessage, onRefused, onFailed, dedupe };

  const sender = useMemo(() => createAckSender({ deviceId }), [deviceId]);
  useEffect(() => () => sender.clear(), [sender]);
  const ack = useCallback((commandId, fields) => (deviceId ? sender.ack(commandId, fields) : false), [sender, deviceId]);

  const seen = useRef(new Map());
  useEffect(() => { seen.current = new Map(); }, [deviceId]);

  const onMessage = useCallback((envelope) => {
    if (!ENVELOPES(envelope)) return;
    const { handlers: table, accept: take, refusal: refuseWith, failureMessage: failWith, onRefused: told, onFailed: failedTo, dedupe: once } = live.current;
    const deviceHere = deviceId;
    if (take) { if (!take(envelope)) return; } else if (envelope.targetDevice && envelope.targetDevice !== deviceHere) return;
    const { commandId } = envelope;
    if (once) {
      const now = Date.now();
      for (const [id, at] of seen.current) if (now - at >= SEEN_TTL_MS) seen.current.delete(id);
      if (seen.current.has(commandId)) return;
      seen.current.set(commandId, now);
    }
    const [handler, group, word] = resolve(table, envelope);
    let answered = false;
    const answer = (fields) => { answered = true; return ack(commandId, fields); };
    if (!isFn(handler)) {
      const refused = refuseWith(envelope, { group, word });
      try { told?.(envelope, refused); } catch { /* telemetry never stops an answer */ }
      answer({ ok: false, ...refused });
      return;
    }
    const failed = (err) => {
      const error = String(err?.message ?? err);
      logger().error('command-failed', { commandId, command: envelope.command, error });
      try { failedTo?.(envelope, error); } catch { /* telemetry never stops an answer */ }
      // A command that throws still answers, so the phone never waits out its timeout.
      if (!answered) answer({ ok: false, code: 'COMMAND_FAILED', error: failWith ? failWith(error) : `The screen could not run the command: ${error}` });
    };
    const settle = (result) => {
      if (!answered && result && typeof result === 'object' && typeof result.ok === 'boolean') answer(result);
    };
    try {
      const result = handler(envelope, { commandId, deviceId: deviceHere, group, word, ack: answer, answered: () => answered });
      if (result && isFn(result.then)) result.then(settle, failed); else settle(result);
    } catch (err) {
      failed(err);
    }
  }, [deviceId, ack]);

  const topicKey = deviceId ? [SCREEN_COMMAND_TOPIC(deviceId), ...topics].join('|') : '';
  const exact = useMemo(() => (topicKey ? topicKey.split('|') : []), [topicKey]);
  const filter = useMemo(() => {
    if (!enabled) return REJECT_ALL;
    if (wildcard) return ENVELOPES;
    return exact.length ? exact : REJECT_ALL;
  }, [enabled, wildcard, exact]);
  useWebSocketSubscription(filter, onMessage, [onMessage]);

  useEffect(() => {
    if (!enabled || !announce || !deviceId) return undefined;
    logger().info('mounted', { deviceId });
    const stop = announcePresence({
      deviceId,
      // Derived from the table as it is now: what is advertised is what is handled.
      getCapabilities: () => normalizeCapabilities(deriveCapabilities(live.current.handlers)),
    });
    return () => { stop(); logger().info('unmounted', { deviceId }); };
  }, [enabled, announce, deviceId]);

  return { ack };
}

/**
 * The receiver and the state publisher as one mount. `state` is the publisher element (default: the registry-backed
 * DeviceStatePublisher for a surface outside the screen framework); `false` mounts none. `appId` names the app that
 * publisher reports as running.
 */
export function DeviceCommandReceiver({ deviceId, appId, handlers, state, children, ...options }) {
  useDeviceCommandReceiver({ deviceId, handlers, ...options });
  const publisher = state === undefined ? (deviceId ? <DeviceStatePublisher deviceId={deviceId} appId={appId} /> : null) : state;
  return <>{publisher || null}{children ?? null}</>;
}

export default DeviceCommandReceiver;
