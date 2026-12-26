/**
 * A hand-off's level (the sending screen's Master level, carried with a cast
 * or a move) is a one-video setting: the handed-over video plays as if the
 * Video channel stood at that level, by a per-source trim on that video's
 * binding only. Nothing is sent to the server mix and no toast shows; the
 * next video plays at the screen's own Video level. 0 or missing carries
 * nothing (the screen keeps its own level).
 */
import { dbFromLevel, snapLevel } from '../../../../../shared/contracts/audio-mix/levels.mjs';

/**
 * @param {number} level the carried level (0..100)
 * @param {object|null} view the screen's mix view (its Video level and curve)
 * @returns {number|null} the trim in dB (0.1 dB), or null for nothing to carry
 */
export function handoffTrimDb(level, view) {
  const carried = Number(level);
  if (typeof level !== 'number' || !Number.isFinite(carried) || carried <= 0) return null;
  const video = Number(view?.channels?.video?.level);
  if (!Number.isFinite(video)) return null;
  // The carried level and the Video level on the screen's own curve.
  const db = dbFromLevel(snapLevel(Math.min(100, carried)), view?.curve) - dbFromLevel(video, view?.curve);
  if (!Number.isFinite(db)) return null;
  return Math.round(db * 10) / 10 || 0; // no -0
}

/**
 * The fields a handed-over queue item carries: where it was on the screen it
 * came from (`handoffSeconds`) and its one-video trim (`handoffTrimDb`).
 * Only that item has them, so the next video plays at the Video level.
 * @param {{startSeconds?: number, masterVolume?: number}|null} handoff
 * @param {object|null} view the screen's mix view now
 */
export function handoffItemFields(handoff, view) {
  if (!handoff || typeof handoff !== 'object') return {};
  const out = {};
  const seconds = Number(handoff.startSeconds);
  if (handoff.startSeconds != null && Number.isFinite(seconds) && seconds >= 0) out.handoffSeconds = seconds;
  const trimDb = handoffTrimDb(handoff.masterVolume, view);
  if (trimDb != null && trimDb !== 0) out.handoffTrimDb = trimDb;
  return out;
}

export default handoffTrimDb;
