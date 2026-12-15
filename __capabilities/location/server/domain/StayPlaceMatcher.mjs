/**
 * StayPlaceMatcher: which household place a stay happened at. The store
 * detects stays; this only names the Dayside Station place each one falls inside,
 * choosing the smallest when places overlap. Pure.
 *
 * @module location/domain/StayPlaceMatcher
 */
import { placeAppliesTo, placeContains } from './Place.mjs';
import { createStay } from './Stay.mjs';

/**
 * @param {Object} stay - a domain Stay
 * @param {Object[]} places - domain Places
 * @param {string} user
 * @returns {string|null} the place id, or null
 */
export function matchStayPlace(stay, places, user) {
  let best = null;
  for (const place of places ?? []) {
    if (!placeAppliesTo(place, user) || !placeContains(place, stay)) continue;
    if (!best || place.radiusM < best.radiusM) best = place;
  }
  return best?.id ?? null;
}

/** The stays with `placeId` set where one matches. */
export function withPlaceIds(stays, places, user) {
  return stays.map((stay) => createStay({ ...stay, placeId: matchStayPlace(stay, places, user) }));
}
