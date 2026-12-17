/**
 * The phone's side of a screen's sound mix (spec §5h, §6b, §6c).
 *
 * One remote-mix store per screen id, shared by every phone surface that
 * draws it (the bar's single control and the Sound sheet), so both show one
 * level and one pending change:
 *
 *   - reads `GET /device/:id/mix` when first watched, and again on a socket
 *     reconnect; follows `device-mix:<id>` live. A view with a lower revision
 *     than the one held is old news and is dropped.
 *   - each press is one command, `PUT /device/:id/session/mix
 *     { commandId, channel, step|level|toggleMute }`. Per channel one is in
 *     flight and the rest wait behind it in order (a run of absolute levels
 *     collapses to the newest). While any wait or fly, the row shows what was
 *     asked, never a broadcast that lags it.
 *   - a refusal (MIX_LOCKED, …) drops the channel's waiting presses, returns
 *     the row to the screen's own level and says why in plain words.
 *
 * Nothing here knows hardware: a screen whose real volume is hardware says
 * `phoneVolume: 'output'` and the caller keeps its own volume path for it.
 */
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { DEVICE_MIX_TOPIC } from '../../../../shared/contracts/media/topics.mjs';
import { isMixChannel } from '../../../../shared/contracts/audio-mix/channels.mjs';
import { applyMixValue } from '../../../../shared/contracts/audio-mix/mixCommand.mjs';
import { DEFAULT_STEP, snapLevel } from '../../../../shared/contracts/audio-mix/levels.mjs';
import { MIX_REFUSAL_WORDS } from '../runtime/mixCommandHandler.js';

/** A broadcast the asked level never met: the row goes back to the screen's after this long. */
export const SETTLE_MS = 3000;

const OTHER_WORDS = Object.freeze({
  DEVICE_NOT_FOUND: 'This screen has no sound mix',
  DEVICE_OFFLINE: 'Not sent — the screen is off',
  DEVICE_REFUSED: 'The screen did not answer',
  TIMEOUT: 'The screen did not answer',
  COMMAND_FAILED: 'The screen could not change its sound',
});

/** Plain words for a refusal or failure code (never the bare code). */
export function mixRefusalWords(code) {
  return MIX_REFUSAL_WORDS[code] ?? OTHER_WORDS[code] ?? 'The sound did not change';
}

/** The code a failed request carries: the answer's body, else the error's own. */
export function refusalCodeOf(error) {
  const code = error?.body?.code ?? error?.code ?? null;
  return typeof code === 'string' && code ? code : null;
}

/** True for a device id that can have a Device Mix (a configured screen, not a browser). */
export function hasRemoteMix(deviceId) {
  return typeof deviceId === 'string' && deviceId.length > 0 && !deviceId.startsWith('browser:');
}

export const mixPath = (deviceId) => `api/v1/device/${encodeURIComponent(deviceId)}/mix`;
export const sessionMixPath = (deviceId) => `api/v1/device/${encodeURIComponent(deviceId)}/session/mix`;

/**
 * The rows a phone draws: the advertised channels it knows, each present in
 * the view, Master first, each once. Unknown ids are dropped.
 */
export function phoneRows(view) {
  const advertised = view?.advertisement?.channels;
  const order = Array.isArray(advertised) ? advertised : [];
  const seen = new Set();
  const rows = order.filter((c) => isMixChannel(c) && view?.channels?.[c] && !seen.has(c) && seen.add(c));
  rows.sort((a, b) => (a === 'master' ? -1 : b === 'master' ? 1 : 0));
  return rows;
}

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const validView = (v) => isRecord(v) && isRecord(v.channels) && Number.isInteger(v.revision);

function defaultUuid() {
  try { if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID(); } catch { /* noop */ }
  return `mix-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * @param {{deviceId: string, http?: Function, ws?: object, randomUuid?: () => string,
 *          setTimeoutFn?: Function, clearTimeoutFn?: Function}} deps
 */
export function createRemoteMix({
  deviceId,
  http = DaysideAPI,
  ws = wsService,
  randomUuid = defaultUuid,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
}) {
  // base: the screen's view as last heard. asked: per channel, what the phone
  // asked and has not yet seen confirmed. queue/flying: per channel.
  let base = null;
  let status = 'idle'; // idle | loading | ready | none | error
  let refusal = null;
  const asked = {};
  const queues = {};
  const flying = {};
  const settleTimers = {};
  const listeners = new Set();
  let snapshot = null;
  let generation = 0;
  let offWs = () => {};
  let offStatus = () => {};

  const stepOf = () => (Number.isInteger(base?.step) && base.step > 0 ? base.step : DEFAULT_STEP);

  const build = () => {
    let view = base;
    const pending = {};
    if (base) {
      const channels = { ...base.channels };
      for (const [c, a] of Object.entries(asked)) {
        if (channels[c]) channels[c] = { ...a };
        pending[c] = true;
      }
      view = { ...base, channels };
    }
    snapshot = { view, advertisement: base?.advertisement ?? null, status, refusal, pending };
  };
  const emit = () => {
    build();
    for (const fn of [...listeners]) fn();
  };
  build();

  const clearSettle = (channel) => {
    if (settleTimers[channel]) { clearTimeoutFn(settleTimers[channel]); delete settleTimers[channel]; }
  };
  const busy = (channel) => Boolean(flying[channel]) || (queues[channel]?.length ?? 0) > 0;

  /** A newer (or equal) view replaces the held one; an older one is dropped. */
  const accept = (view) => {
    if (!validView(view)) return false;
    if (base && view.revision < base.revision) return false;
    base = view;
    // A row that is idle again shows the screen's own value from here on.
    for (const c of Object.keys(asked)) {
      if (!busy(c)) { delete asked[c]; clearSettle(c); }
    }
    return true;
  };

  const mergeApplied = (appliedAs) => {
    if (!base || !isRecord(appliedAs) || !isMixChannel(appliedAs.channel)) return false;
    const { channel, level, muted, revision } = appliedAs;
    if (Number.isInteger(revision) && revision < base.revision) return true; // the held view is newer still
    if (!base.channels[channel] || !Number.isInteger(level)) return false;
    base = {
      ...base,
      revision: Number.isInteger(revision) ? revision : base.revision,
      channels: { ...base.channels, [channel]: { level, muted: Boolean(muted) } },
    };
    return true;
  };

  const shown = (channel) => asked[channel] ?? base?.channels?.[channel] ?? null;

  const pump = (channel) => {
    if (flying[channel] || !(queues[channel]?.length)) return;
    const value = queues[channel].shift();
    flying[channel] = true;
    const gen = generation;
    const commandId = randomUuid();
    Promise.resolve()
      .then(() => http(sessionMixPath(deviceId), { commandId, ...value }, 'PUT'))
      .then((answer) => {
        if (gen !== generation) return;
        if (answer && answer.ok === false) throw Object.assign(new Error(answer.error ?? 'refused'), { code: answer.code });
        flying[channel] = false;
        const merged = mergeApplied(answer?.appliedAs);
        if (!busy(channel)) {
          if (merged) delete asked[channel];
          else {
            // No answer to read the level from: hold what was asked until the
            // screen's broadcast arrives, or a short while.
            clearSettle(channel);
            settleTimers[channel] = setTimeoutFn(() => {
              delete settleTimers[channel];
              if (gen !== generation || busy(channel)) return;
              delete asked[channel];
              emit();
            }, SETTLE_MS);
          }
        }
        emit();
        pump(channel);
      })
      .catch((error) => {
        if (gen !== generation) return;
        flying[channel] = false;
        queues[channel] = [];
        delete asked[channel];
        clearSettle(channel);
        const code = refusalCodeOf(error) ?? 'COMMAND_FAILED';
        refusal = { channel, code, words: mixRefusalWords(code) };
        emit();
      });
  };

  const enqueue = (channel, value) => {
    if (!base?.channels?.[channel]) return false;
    const current = shown(channel);
    const predicted = applyMixValue({ [channel]: current }, { channel, ...value }, { declared: [channel], step: stepOf() });
    if (!predicted.ok) return false;
    asked[channel] = predicted.next;
    clearSettle(channel);
    const queue = queues[channel] ?? (queues[channel] = []);
    const last = queue[queue.length - 1];
    if (value.level !== undefined && last && last.level !== undefined) queue[queue.length - 1] = { channel, ...value };
    else queue.push({ channel, ...value });
    // A new press is a new question: the last refusal's words go.
    refusal = null;
    emit();
    pump(channel);
    return true;
  };

  const load = async () => {
    const gen = generation;
    if (!base) { status = 'loading'; emit(); }
    try {
      const view = await http(mixPath(deviceId));
      if (gen !== generation) return;
      if (accept(view)) status = 'ready';
      else if (!base) status = 'error';
    } catch (error) {
      if (gen !== generation) return;
      if (!base) status = refusalCodeOf(error) === 'DEVICE_NOT_FOUND' || error?.status === 404 ? 'none' : 'error';
    }
    emit();
  };

  return {
    getState: () => snapshot,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    start() {
      generation += 1;
      const topic = DEVICE_MIX_TOPIC(deviceId);
      offWs = ws?.subscribe?.([topic], (msg) => {
        if (msg?.topic !== undefined && msg.topic !== topic) return;
        if (accept(msg?.mix)) { status = 'ready'; emit(); }
      }) ?? (() => {});
      let wasConnected = null;
      offStatus = ws?.onStatusChange?.(({ connected }) => {
        const reconnected = wasConnected === false && connected;
        wasConnected = Boolean(connected);
        if (reconnected) void load();
      }) ?? (() => {});
      return load();
    },
    stop() {
      generation += 1;
      offWs(); offStatus();
      offWs = () => {}; offStatus = () => {};
      for (const c of Object.keys(settleTimers)) clearSettle(c);
      for (const c of Object.keys(queues)) queues[c] = [];
      for (const c of Object.keys(flying)) flying[c] = false;
      for (const c of Object.keys(asked)) delete asked[c];
    },
    /** One step (+1 or −1) on the grid; a step also unmutes. */
    step: (channel, dir) => enqueue(channel, { step: dir > 0 ? 1 : -1 }),
    /** An absolute level, snapped to the grid; it unmutes. */
    setLevel: (channel, level) => enqueue(channel, { level: snapLevel(Number(level) || 0, stepOf()) }),
    toggleMute: (channel) => enqueue(channel, { toggleMute: true }),
    clearRefusal() { if (refusal) { refusal = null; emit(); } },
  };
}

// ── One store per screen id, kept while anything watches it ─────────────────

const registry = new Map();

/** The shared store for a screen, started on first watch and stopped on last release. */
export function acquireRemoteMix(deviceId, deps = {}) {
  let entry = registry.get(deviceId);
  if (!entry) {
    entry = { store: createRemoteMix({ deviceId, ...deps }), refs: 0 };
    registry.set(deviceId, entry);
  }
  entry.refs += 1;
  if (entry.refs === 1) void entry.store.start();
  let released = false;
  return {
    store: entry.store,
    release() {
      if (released) return;
      released = true;
      entry.refs -= 1;
      if (entry.refs <= 0) {
        entry.store.stop();
        if (registry.get(deviceId) === entry) registry.delete(deviceId);
      }
    },
  };
}

export function __resetRemoteMixForTests() {
  for (const { store } of registry.values()) store.stop();
  registry.clear();
}
