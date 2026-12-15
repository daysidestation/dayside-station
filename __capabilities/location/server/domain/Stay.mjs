/**
 * Stay: a stretch of time the user spent in one place, as the location store
 * detected it. Pure value object.
 *
 * @module location/domain/Stay
 */

/**
 * @param {Object} raw
 * @param {string} raw.id
 * @param {string} raw.placeName
 * @param {string} raw.arrivalAt - ISO
 * @param {string} raw.departureAt - ISO
 * @param {number} raw.lat
 * @param {number} raw.lng
 * @param {string|null} [raw.placeId] - the Dayside Station place it falls in, when it does
 */
export function createStay({ id, placeName, arrivalAt, departureAt, lat, lng, placeId = null }) {
  return Object.freeze({ id: String(id), placeName, arrivalAt, departureAt, lat, lng, placeId });
}

/** Whether a stay overlaps the window [from, to): starts before `to`, ends after `from`. */
export function stayOverlaps(stay, from, to) {
  return stay.arrivalAt < to && stay.departureAt > from;
}

/** Stays in arrival order. */
export function sortStays(stays) {
  return [...stays].sort((a, b) => a.arrivalAt.localeCompare(b.arrivalAt));
}
