/**
 * Which stays of one day to count when the same time was recorded under more
 * than one location account.
 *
 * Saved history keeps the stays of earlier accounts (`sourceKey`), so after an
 * account change one evening at home can be held twice under different ids. A
 * stay is left out when stays from newer accounts, at the same place, already
 * cover at least half of its time that day. Anything less certain is kept: a
 * stay elsewhere, a short overlap, or two stays from one account. Nothing is
 * removed from storage.
 *
 * @module lifelog/domain/countedStays
 */
const SAME_PLACE_METERS = 150;
const COVERED_SHARE = 0.5;
const METERS_PER_DEGREE = 111_320;

function samePlace(a, b) {
  const points = [a.latitude, a.longitude, b.latitude, b.longitude];
  if (!points.every(Number.isFinite)) return Boolean(a.placeName) && a.placeName === b.placeName;
  const north = (a.latitude - b.latitude) * METERS_PER_DEGREE;
  const east = (a.longitude - b.longitude) * METERS_PER_DEGREE * Math.cos((a.latitude * Math.PI) / 180);
  return Math.hypot(north, east) <= SAME_PLACE_METERS;
}

const overlap = (a, b) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from));

/**
 * @param {Array<{ sourceKey?: string, from: number, to: number, placeName?: string, latitude?: number, longitude?: number }>} stays
 *   one day's stays, `from` and `to` in ms and already cut to that day, in the
 *   order they are saved: the account written last is the newest
 * @returns {Array} the stays to count, in the same order
 */
export function countedStays(stays) {
  const rank = new Map(stays.map((stay, index) => [stay.sourceKey, index]));
  return stays.filter((stay) => {
    const covered = stays
      .filter((other) => rank.get(other.sourceKey) > rank.get(stay.sourceKey) && samePlace(stay, other))
      .reduce((sum, other) => sum + overlap(stay, other), 0);
    return covered < (stay.to - stay.from) * COVERED_SHARE;
  });
}

export default countedStays;
