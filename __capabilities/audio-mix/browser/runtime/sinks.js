/**
 * Sinks: the only code that turns a resolved gain into sound. Each is
 * `{ kind, apply(gain, { assetKey }) }`. Hardware specifics (MIDI CC7) live
 * here and nowhere else; mix code speaks gains.
 */
import { getMixLogger } from './mixLog.js';

const clampedAssets = new Set();

export function __resetSinkLogsForTests() {
  clampedAssets.clear();
}

/**
 * An HTMLMediaElement. Element volume cannot exceed 1, so a positive trim is
 * clamped here and logged once per asset per page load (spec §5d rule 2).
 */
export function mediaElementSink(el) {
  return {
    kind: 'media-element',
    apply(gain, { assetKey = null } = {}) {
      const g = Number.isFinite(gain) ? Math.max(0, gain) : 0;
      if (g > 1) {
        const key = assetKey ?? '(unnamed)';
        if (!clampedAssets.has(key)) {
          clampedAssets.add(key);
          getMixLogger().warn('audio-mix.trim-clamped', { assetKey: key, gain: Number(g.toFixed(4)) });
        }
      }
      el.volume = Math.min(1, g);
      el.muted = g === 0;
    },
  };
}

/**
 * An HTMLMediaElement with a transient fade (0..1) under the mix gain, for a
 * renderer that fades its own source in and out (crossfades). The fade is a
 * multiplier, never a level: it does not mute, so a faded-out element is
 * still audible to the autoplay policy exactly as a volume-0 element was.
 * Only a silent mix gain mutes.
 */
export function fadingElementSink(el, { fade: initialFade = 1 } = {}) {
  let gain = 0;
  let fade = clamp01(initialFade);
  let key = null;
  const write = () => {
    const g = gain * fade;
    if (gain > 1) {
      const k = key ?? '(unnamed)';
      if (!clampedAssets.has(k)) {
        clampedAssets.add(k);
        getMixLogger().warn('audio-mix.trim-clamped', { assetKey: k, gain: Number(gain.toFixed(4)) });
      }
    }
    el.volume = Math.min(1, g);
    el.muted = gain === 0;
  };
  return {
    kind: 'media-element-fading',
    apply(next, { assetKey = null } = {}) {
      gain = Number.isFinite(next) ? Math.max(0, next) : 0;
      if (assetKey) key = assetKey;
      write();
    },
    setFade(next) {
      fade = clamp01(next);
      write();
    },
    getFade: () => fade,
  };
}

/**
 * An HTMLMediaElement a shared renderer (the Player) also writes on every
 * track. The binding stays the one writer of volume: a foreign volume write
 * is put back on the next `volumechange`. Mute is shared: the mix's own mute
 * (gain 0) is guarded the same way, but a mute someone else set (a lock
 * holding the screen silent) is a hold the binding never lifts — not on the
 * guard, not on the next mix change — until its owner unmutes. `dispose()`
 * (called by unbind) stops guarding.
 */
export function guardedElementSink(el) {
  const inner = mediaElementSink(el);
  let want = null;
  let held = false;
  const restore = () => {
    if (!want) return;
    if (el.volume !== want.volume) el.volume = want.volume;
    if (want.muted) {
      held = false;
      if (!el.muted) el.muted = true;
    } else {
      held = Boolean(el.muted);
    }
  };
  el.addEventListener?.('volumechange', restore);
  return {
    kind: 'media-element-guarded',
    apply(gain, opts) {
      const hold = held || Boolean(el.muted && !(want?.muted));
      inner.apply(gain, opts);
      want = { volume: el.volume, muted: el.muted };
      if (hold && !want.muted) { held = true; el.muted = true; }
    },
    dispose() {
      want = null;
      el.removeEventListener?.('volumechange', restore);
    },
  };
}

function clamp01(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}

/** A WebAudio GainNode: ~50 ms ramp to avoid clicks; may exceed 1. */
export function webAudioSink(gainNode, ctx) {
  return {
    kind: 'web-audio',
    apply(gain) {
      const g = Number.isFinite(gain) ? Math.max(0, gain) : 0;
      gainNode.gain.setTargetAtTime(g, ctx?.currentTime ?? 0, 0.015);
    },
  };
}

/**
 * MIDI channel volume (CC7, 0..127) on an instrument's own voice. Repeated
 * equal values are not re-sent; `reassert()` re-sends the last one (after a
 * MIDI reconnect).
 */
export function midiCc7Sink(sendControlChange) {
  let lastValue = null;
  const send = (value) => {
    try { sendControlChange(7, value); } catch (err) {
      getMixLogger().warn('audio-mix.cc7-send-failed', { error: err?.message });
    }
  };
  return {
    kind: 'midi-cc7',
    apply(gain) {
      const g = Number.isFinite(gain) ? Math.max(0, Math.min(1, gain)) : 0;
      const value = Math.round(g * 127);
      if (value === lastValue) return;
      lastValue = value;
      send(value);
    },
    reassert() {
      if (lastValue != null) send(lastValue);
    },
  };
}
