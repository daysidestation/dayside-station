/**
 * Move in progress: what a screen shows while something it played moves to another
 * screen, or while something moves to it (the phone's Move).
 *
 * One small store, one state at a time:
 *   - `receiving`: a play-now that hands an item over from another device arrived.
 *     The move card (blurred thumbnail, title, "Moving from <source>", a thin bar)
 *     covers the screen at once, before any fetch, and fades out on the new
 *     item's first decoded frame.
 *   - `sending`: a pause carrying a move id arrived. "Playing on <target>" sits
 *     over the paused frame until the target's start status says the move
 *     started; then the screen goes Home (the same unwind as a Home press).
 *
 * Log lines (component `screen-move`), all with `moveId`: move.received,
 * move.old-cleared, move.fetch-done, move.first-frame, move.source-paused,
 * move.source-released. Contract: shared/contracts/media/move.mjs.
 *
 * The Android kiosk is told a move is in progress (`dayside.activity('move', …)`)
 * from the card's first state until its first frame, timeout, release or
 * abandonment, so its idle close (webview.closeIdleSec) cannot shut the window
 * while the screen is silent between the old item and the new one.
 */
import getLogger from '../../../lib/logging/Logger.js';
import { reportActivity } from '../../../lib/kioskBridge.js';
import { formatOf } from '@shared-contracts/media/itemFormat.mjs';
import { sourceMediaKind } from '../../../../../__capabilities/content-catalog/browser/source-media.mjs';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'screen-move' });
  return _logger;
}

const now = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
  ? performance.now() : Date.now());

/** Media this screen plays for itself (ambient sound, ArtMode music) is never "the old media". */
export const PROGRAMME_MEDIA_SELECTOR = 'video:not([data-role]), audio:not([data-role]), dash-video';

const listeners = new Set();
let state = null;

export function getMoveState() { return state; }

export function subscribeMove(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Is a move holding the kiosk open? From the card until the new item's first
// frame (receiving), or until the source lets go or gives up (sending).
const holdsKiosk = (s) => !!s && !(s.role === 'receiving' && s.phase !== 'covering');
let kioskHeldFor = null;

function setState(next) {
  state = next;
  // Said once per move (a new move restarts the app's 2 min hold), and once when it ends.
  const holdFor = holdsKiosk(next) ? next.moveId : null;
  if (holdFor !== kioskHeldFor) {
    kioskHeldFor = holdFor;
    reportActivity('move', holdFor !== null);
  }
  for (const listener of [...listeners]) {
    try { listener(state); } catch { /* a listener never breaks the store */ }
  }
}

/** Test seam: forget any move. */
export function resetMoveProgress() { mutedByMove.clear(); setState(null); }

const nonEmpty = (v) => typeof v === 'string' && v.trim().length > 0;
const bareDeviceId = (id) => String(id ?? '').replace(/^fleet:/, '');

/**
 * A device's display name from its id when no name came with the command:
 * `office-tv` → "Office TV", `fleet:livingroom-tv` → "Livingroom TV".
 */
export function deviceLabel(id, name) {
  if (nonEmpty(name)) return name.trim();
  const bare = bareDeviceId(id);
  if (!bare) return null;
  return bare.split(/[-_\s]+/).filter(Boolean).map((word) => (
    /^(tv|pc|hd)$/i.test(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)
  )).join(' ');
}

/**
 * Is this queue command a hand-off from another device? A move id, or a start
 * position with an origin that is another device (not this screen). Only a
 * play-now: an Add or Play next takes nothing off the screen.
 */
export function isMoveCommand(payload, ownDeviceId = null) {
  if (!payload || payload.op !== 'play-now' || payload.appliedAs === 'add') return false;
  if (nonEmpty(payload.moveId)) return true;
  if (payload.startSeconds == null || payload.startSeconds === '') return false;
  if (!Number.isFinite(Number(payload.startSeconds))) return false;
  const origin = payload.origin;
  if (origin?.kind !== 'device') return false;
  const from = bareDeviceId(origin.id);
  return !!from && from !== bareDeviceId(ownDeviceId);
}

/** video, audio or game (the card's glyph when there is no picture). */
export function kindOf(payload = {}) {
  const item = payload.item && typeof payload.item === 'object' ? payload.item : {};
  if (formatOf({ ...item, contentId: item.contentId ?? payload.contentId, format: item.format ?? payload.format }) === 'game') return 'game';
  const declared = [item.mediaType, item.format, payload.mediaType, payload.format].find(nonEmpty);
  if (declared) return /audio|music|track|podcast|book/i.test(declared) ? 'audio' : 'video';
  const source = String(payload.contentId ?? '').split(':')[0];
  return sourceMediaKind(source) ?? 'video';
}

const finiteOrNull = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Number(v)));
const positiveOrNull = (v) => { const n = finiteOrNull(v); return n != null && n > 0 ? n : null; };

/** The new item's length, once its player knows it: the card's timeline gets its end. */
export function noteDuration(moveId, seconds) {
  const s = state;
  if (s?.role !== 'receiving' || s.moveId !== moveId || s.durationSec != null) return;
  const n = positiveOrNull(seconds);
  if (n != null) setState({ ...s, durationSec: n });
}

/** 5:07 or 1:39:06, for the card's timeline. */
export function clockText(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

function pick(...values) { return values.find(nonEmpty)?.trim() ?? null; }

/**
 * A move arrived on this screen. Shows the card in the same tick (before any fetch),
 * takes the sound off the media being replaced, and starts timing the move.
 * @returns {object} the receiving state
 */
export function beginReceiving(payload = {}, { doc = (typeof document !== 'undefined' ? document : null) } = {}) {
  const item = payload.item && typeof payload.item === 'object' ? payload.item : {};
  const originId = payload.origin?.kind === 'device' ? payload.origin.id : null;
  const sourceId = pick(payload.moveFrom) ?? null;
  const moveId = pick(payload.moveId) ?? `handoff-${payload.commandId ?? Date.now()}`;
  const oldMedia = doc ? [...doc.querySelectorAll(PROGRAMME_MEDIA_SELECTOR)] : [];
  const receivedAt = now();
  const next = {
    role: 'receiving',
    moveId,
    commandId: payload.commandId ?? null,
    contentId: payload.contentId ?? null,
    title: pick(item.title, payload.title),
    thumbnail: pick(item.thumbnail, item.image, payload.thumbnail),
    kind: kindOf(payload),
    sourceName: sourceId || nonEmpty(payload.moveFromName) ? deviceLabel(sourceId, payload.moveFromName) : null,
    receivedAt,
    // Where in the item it was handed over, and how long the item is (when the command or the new
    // player says): the card's timeline.
    startSeconds: finiteOrNull(payload.startSeconds),
    durationSec: positiveOrNull(item.duration ?? payload.duration),
    oldMedia,
    fetched: false,
    phase: 'covering',
  };
  setState(next);
  logger().info('move.received', {
    moveId, commandId: next.commandId, contentId: next.contentId, from: sourceId ?? null,
    origin: originId ?? null, startSeconds: payload.startSeconds ?? null, oldMedia: oldMedia.length,
  });
  // The picture is covered by the card in this same commit; the sound must stop too.
  // Muted, never paused: a Player that saw a pause would keep it as the owner's intent.
  for (const el of oldMedia) {
    if (el.muted) continue;
    try { el.muted = true; mutedByMove.add(el); } catch { /* a custom element may refuse */ }
  }
  return next;
}

// Elements this module muted. One still on the page once the move is over (a Player
// that kept its element for the new item) gets its sound back.
const mutedByMove = new Set();
function restoreMuted() {
  for (const el of mutedByMove) {
    if (el.isConnected) { try { el.muted = false; } catch { /* best effort */ } }
  }
  mutedByMove.clear();
}

/** Old media gone (detached, or the screen holds nothing of it any more). Logged once. */
export function noteOldCleared(moveId, { remaining = 0 } = {}) {
  const s = state;
  if (s?.role !== 'receiving' || s.moveId !== moveId || s.oldCleared) return;
  const ms = Math.round(now() - s.receivedAt);
  setState({ ...s, oldCleared: true, oldMedia: [] });
  logger().info('move.old-cleared', { moveId, ms, count: s.oldMedia.length, remaining });
}

export function noteFetchDone(contentId) {
  const s = state;
  if (s?.role !== 'receiving' || s.fetched) return;
  if (s.contentId && contentId && s.contentId !== contentId) return;
  setState({ ...s, fetched: true });
  logger().info('move.fetch-done', { moveId: s.moveId, ms: Math.round(now() - s.receivedAt), contentId: contentId ?? null });
}

/** The new item's first decoded frame: the card starts fading. */
export function noteFirstFrame(moveId) {
  const s = state;
  if (s?.role !== 'receiving' || s.moveId !== moveId || s.phase !== 'covering') return;
  setState({ ...s, phase: 'revealing' });
  reportActivity('media', true);
  restoreMuted();
  logger().info('move.first-frame', { moveId, ms: Math.round(now() - s.receivedAt), contentId: s.contentId });
}

/** The card gave up waiting (the Player's own held or error card takes over). */
export function noteFirstFrameTimeout(moveId, waitedMs) {
  const s = state;
  if (s?.role !== 'receiving' || s.moveId !== moveId || s.phase !== 'covering') return;
  setState(null);
  restoreMuted();
  logger().warn('move.first-frame-timeout', { moveId, waitedMs, contentId: s.contentId, fetched: s.fetched });
}

/** The fade finished. */
export function finishReceiving(moveId) {
  if (state?.role === 'receiving' && state.moveId === moveId) setState(null);
}

/** A pause carrying a move id: "Playing on <target>" over the paused frame. */
export function beginSending(payload = {}, { contentId = null } = {}) {
  const moveId = pick(payload.moveId);
  if (!moveId) return null;
  const targetId = pick(payload.moveTo);
  const next = {
    role: 'sending',
    moveId,
    commandId: payload.commandId ?? null,
    targetId: targetId ? bareDeviceId(targetId) : null,
    targetName: targetId || nonEmpty(payload.moveToName) ? deviceLabel(targetId, payload.moveToName) : null,
    contentId,
    pausedAt: now(),
    status: 'waiting',
  };
  setState(next);
  logger().info('move.source-paused', { moveId, to: next.targetId, contentId, commandId: next.commandId });
  return next;
}

/** The target did not start: say so, stay paused (the person can resume here). */
export function noteTargetFailed(moveId, error) {
  const s = state;
  if (s?.role !== 'sending' || s.moveId !== moveId || s.status !== 'waiting') return;
  setState({ ...s, status: 'failed' });
  logger().warn('move.target-failed', { moveId, to: s.targetId, error: error ?? null });
}

/**
 * The target started: this screen lets go. Returns true when it did (the caller
 * then sends Home), false when the confirmation is not for the move in hand.
 */
export function releaseSource(moveId, via) {
  const s = state;
  if (s?.role !== 'sending' || s.moveId !== moveId) return false;
  setState(null);
  logger().info('move.source-released', { moveId, ms: Math.round(now() - s.pausedAt), via, to: s.targetId });
  return true;
}

/** Anything that takes the screen elsewhere (Home, the person resuming) ends the move here. */
export function abandonMove(reason) {
  const s = state;
  if (!s) return;
  setState(null);
  restoreMuted();
  logger().info('move.abandoned', { moveId: s.moveId, role: s.role, reason });
}
