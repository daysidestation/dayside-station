/**
 * Where a play goes on from, defined once for both sides of the wire: the page that offers it
 * (Media's householdModel.js `resumePlan`) and the server that starts it (mediaSpots.mjs `placeToResume`).
 *
 * In words:
 *   1. The last place counts, on whatever device it was, when it is a real place and not a short look
 *      (`isResumeWorthy`). A play goes on from it.
 *   2. A place left open on another device counts as well, unless the item was finished after it. When the last
 *      place is only a short look, a play goes on from the newest of these.
 *   3. With places on more than one device the page asks which; without an answer the first of the list is taken.
 *   4. With none, and after a finish, the item starts at its beginning.
 *
 * Carry on is another question: it keeps an item while any device has it unfinished, also after a finish on another.
 * Its row then stands for that device's place, and pressing it plays that very place (householdMediaList.mjs).
 */

/**
 * isResumeWorthy — whether a saved spot is a real place someone stopped, or
 * just a peek at the opening (picked a film, watched 25 seconds, backed out).
 * A peek starts the next play from the top.
 *
 * A spot is worth resuming when both the spot and the time actually watched
 * reach the floor: RESUME_MIN_SEC (3 minutes), or a tenth of the item's length
 * when that is shorter, so a 3-minute song or a short clip still resumes.
 * Watch time counts only when recorded (> 0); older records without it are
 * judged by the spot alone. A long jump ahead without watching is already kept
 * out of the record by isProgressCommittable.
 *
 * @param {{ playhead:number, duration:number, watchTime?:number }} progress
 * @param {{ minSec?: number }} [opts]
 * @returns {boolean}
 */
export const RESUME_MIN_SEC = 180;
export const RESUME_MIN_SHARE = 0.1;

export function resumeFloorSec(duration, minSec = RESUME_MIN_SEC) {
  const d = Number(duration);
  if (!(d > 0)) return minSec;
  return Math.min(minSec, d * RESUME_MIN_SHARE);
}

export function isResumeWorthy({ playhead, duration, watchTime } = {}, { minSec = RESUME_MIN_SEC } = {}) {
  const at = Number(playhead);
  if (!(at > 0)) return false;
  const floor = resumeFloorSec(duration, minSec);
  if (at < floor) return false;
  const watched = Number(watchTime);
  if (watched > 0 && watched < floor) return false;
  return true;
}

/** Listening has no peek: a book, a talk or a song resumes from 30 s in, the line the phone's Continue listening uses. */
export const AUDIO_RESUME_MIN_SEC = 30;
const AUDIO_TYPES = new Set(['audio', 'track', 'audiobook', 'podcast']);
export const isAudioType = (mediaType) => AUDIO_TYPES.has(String(mediaType ?? '').toLowerCase());
export const resumeMinSec = (mediaType) => (isAudioType(mediaType) ? AUDIO_RESUME_MIN_SEC : RESUME_MIN_SEC);

/**
 * The places an item can go on from, the one a play takes first.
 * @param {object} known
 * @param {{ deviceId: string|null, playhead: number, duration: number }} known.last the last place, on any device
 * @param {Array<object>} known.others the open places, newest first, without any from before a finish
 * @param {boolean} [known.finished] the last place is the end
 * @param {number} [known.watchTime]
 * @param {string|null} [mediaType]
 * @returns {Array<object>} the same objects
 */
export function resumePlaces({ last, others = [], finished = false, watchTime }, mediaType = null) {
  if (finished) return [];
  const counts = (place) => isResumeWorthy({ ...place, watchTime }, { minSec: resumeMinSec(mediaType) });
  const elsewhere = others.filter((place) => (place.deviceId ?? null) !== (last.deviceId ?? null) && counts(place));
  return counts(last) ? [last, ...elsewhere] : elsewhere;
}
