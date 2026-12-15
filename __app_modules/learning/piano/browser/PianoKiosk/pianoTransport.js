// pianoTransport.js — the page's door to the Dayside Station app's sequencer and recorder
// (window.daylight.piano.seq). Playback and capture run on the app's clock; the page
// only sends commands and draws what the app says it is doing.
//
// Frames (seq.state, seq.ended, rec.state) arrive on the page bridge's single note
// subscription (usePianoBridgeNotes), which hands them to dispatchTransportFrame.

import { pagePiano } from './bridgeMidiOut.js';

/** Rows per seq.load part: well under the bridge's 256 KB argument cap. */
export const LOAD_PART_ROWS = 2000;

/** True when the app offers the sequencer (an app build with piano.seq). */
export function hasTransport() {
  return typeof pagePiano()?.seq === 'function';
}

let featureCache = null;

/**
 * What the app's sequencer understands beyond load/play/pause/seek/speed/stop
 * ("keep", "open", "queue", "trim": app 49 and later), asked once per bridge. An older
 * app answers seq.status without the list, so a caller that needs one falls back to
 * the page clock.
 */
export function transportFeatures() {
  const piano = pagePiano();
  if (typeof piano?.seq !== 'function') return [];
  if (featureCache?.piano === piano) return featureCache.list;
  const reply = pianoSeq('seq.status');
  const list = Array.isArray(reply?.features) ? reply.features.filter((f) => typeof f === 'string') : [];
  featureCache = { piano, list };
  return list;
}

/** True when the app offers the sequencer and every named feature. */
export function hasTransportFeatures(names = []) {
  if (!hasTransport()) return false;
  if (!names.length) return true;
  const have = transportFeatures();
  return names.every((name) => have.includes(name));
}

/**
 * One transport call. Returns the app's reply ({ok, ...}), or null when there is no
 * transport or the app refused the call.
 */
export function pianoSeq(method, arg) {
  const piano = pagePiano();
  if (typeof piano?.seq !== 'function') return null;
  try { return piano.seq(method, arg || {}) || null; } catch { return null; }
}

/**
 * Loads a take's rows in parts. The last part's reply ({ok, loaded, events, durationMs}) or
 * the first failure. `open`: the take waits at its end for seq.queue (app 49+).
 */
export function loadTake(id, rows, { open = false } = {}) {
  const parts = Math.max(1, Math.ceil(rows.length / LOAD_PART_ROWS));
  let reply = null;
  for (let part = 0; part < parts; part++) {
    reply = pianoSeq('seq.load', {
      id, part, parts, rows: rows.slice(part * LOAD_PART_ROWS, (part + 1) * LOAD_PART_ROWS),
      ...(open ? { open: true } : {}),
    });
    if (!reply?.ok) return reply;
  }
  return reply;
}

const listeners = new Set();

/** Listen for seq.* and rec.* frames. Returns the unsubscribe. */
export function onTransportFrame(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Called by the page bridge's frame reader. True if the frame was a transport frame. */
export function dispatchTransportFrame(msg) {
  const type = msg?.type;
  if (typeof type !== 'string' || !(type.startsWith('seq.') || type.startsWith('rec.'))) return false;
  for (const fn of listeners) {
    try { fn(msg); } catch { /* a bad listener must not break the note feed */ }
  }
  return true;
}

/**
 * Where the take is now, by the app's last word: while playing, the anchor plus the
 * wall time since it. The page and the app share one device clock, so Date.now() is
 * comparable with anchorEpochMs.
 */
export function positionAt(anchor, nowMs, durationMs) {
  if (!anchor) return 0;
  const pos = anchor.playing
    ? anchor.anchorPosMs + (nowMs - anchor.anchorEpochMs) * (anchor.speed || 1)
    : anchor.anchorPosMs;
  return Math.max(0, Math.min(durationMs ?? Infinity, pos));
}
