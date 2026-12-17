/**
 * Depth-counted ducks (spec §5d rule 3).
 *
 * Each duck dips a set of channels to a factor; the deepest (smallest)
 * active factor on a channel wins and the channel restores only when its last
 * duck ends. Every duck has a TTL of its duration + 2 s, never more than
 * 60 s, so a cue whose `ended` never arrives cannot leave sound stuck down
 * (Review Focus 2). Master and Effects are never ducked.
 *
 * A duck is never persisted and never lifted by a dial change.
 */
import { DUCKABLE_CHANNELS } from '../../../../shared/contracts/audio-mix/channels.mjs';
import { getMixLogger } from './mixLog.js';

export const DUCK_GRACE_MS = 2000;
export const DUCK_MAX_MS = 60000;
const NEVER_DUCKED = new Set(['master', 'effects']);

export const duckTtlMs = (durationMs) => {
  const d = Number(durationMs);
  const base = Number.isFinite(d) && d >= 0 ? d : DUCK_MAX_MS - DUCK_GRACE_MS;
  return Math.min(base + DUCK_GRACE_MS, DUCK_MAX_MS);
};

export function createDuckManager({ now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, logger = null } = {}) {
  const log = () => logger ?? getMixLogger();
  const active = new Map(); // id -> { factor, channels:Set, timer, startedAt }
  const listeners = new Set();
  let seq = 0;

  const emit = () => {
    for (const fn of [...listeners]) {
      try { fn(); } catch { /* listeners never break ducking */ }
    }
  };

  const arm = (id, durationMs) => {
    const duck = active.get(id);
    if (!duck) return;
    if (duck.timer != null) clearTimer(duck.timer);
    duck.timer = setTimer(() => {
      if (!active.has(id)) return;
      log().info('audio-mix.duck.expired', { id, factor: duck.factor, heldMs: now() - duck.startedAt });
      end(id);
    }, duckTtlMs(durationMs));
  };

  function start({ factor, channels = DUCKABLE_CHANNELS, durationMs } = {}) {
    const id = ++seq;
    const f = Number(factor);
    const targets = new Set((channels ?? []).filter((c) => !NEVER_DUCKED.has(c)));
    if (!Number.isFinite(f) || f <= 0 || f > 1 || targets.size === 0) return id; // nothing to dip
    active.set(id, { factor: f, channels: targets, timer: null, startedAt: now() });
    arm(id, durationMs);
    log().debug?.('audio-mix.duck.started', { id, factor: f, channels: [...targets], durationMs: durationMs ?? null });
    emit();
    return id;
  }

  function end(id) {
    const duck = active.get(id);
    if (!duck) return;
    if (duck.timer != null) clearTimer(duck.timer);
    active.delete(id);
    log().debug?.('audio-mix.duck.ended', { id });
    emit();
  }

  /** Re-arm a duck's TTL from now, once its real duration is known. */
  function retime(id, durationMs) {
    if (active.has(id)) arm(id, durationMs);
  }

  function factorFor(channel) {
    let f = 1;
    for (const duck of active.values()) if (duck.channels.has(channel) && duck.factor < f) f = duck.factor;
    return f;
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return { start, end, retime, factorFor, subscribe };
}

let manager = null;

export function getDuckManager() {
  if (!manager) manager = createDuckManager();
  return manager;
}

export function __resetDuckManagerForTests() {
  manager = null;
}
