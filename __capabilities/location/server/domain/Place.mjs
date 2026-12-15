/**
 * Place: a named circle on the map the household cares about (home, a school,
 * a gym). Dayside Station's place list is the source of truth; the location store
 * only mirrors it. Pure.
 *
 * @module location/domain/Place
 */
import { validCoordinates } from './Point.mjs';
import { distanceMeters } from './geo.mjs';

export const PLACE_KINDS = Object.freeze(['home', 'school', 'work', 'gym', 'shop', 'other']);
export const PLACE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const PLACE_RADIUS = Object.freeze({ min: 50, max: 2000, default: 100 });
export const HOME_PLACE_ID = 'home';
const NAME_MAX = 100;

/** A slug id from a name: 'Lincoln Elementary' → 'lincoln-elementary'. */
export function placeIdFromName(name) {
  const slug = String(name ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '');
  return PLACE_ID.test(slug) ? slug : null;
}

/** An id not in `taken`: the slug, else the slug with -2, -3, ... */
export function uniquePlaceId(base, taken) {
  if (!taken.has(base)) return base;
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${base.slice(0, 60)}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  return null;
}

/**
 * Validate the editable fields of a place. `partial` accepts a subset (an update).
 * @returns {{ok: true, fields: Object} | {ok: false, field: string, reason: string}}
 */
export function validatePlaceFields(input, { partial = false } = {}) {
  const fields = {};
  const has = (key) => Object.hasOwn(input ?? {}, key) && input[key] !== undefined;
  const need = (key) => !partial || has(key);

  if (need('name')) {
    const name = typeof input?.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > NAME_MAX) return { ok: false, field: 'name', reason: 'invalid_name' };
    fields.name = name;
  }
  if (need('kind') || !partial) {
    const kind = has('kind') ? input.kind : 'other';
    if (!PLACE_KINDS.includes(kind)) return { ok: false, field: 'kind', reason: 'invalid_kind' };
    fields.kind = kind;
  }
  if (need('lat') || need('lng')) {
    if (!validCoordinates(input?.lat, input?.lng)) return { ok: false, field: 'lat', reason: 'invalid_coordinates' };
    fields.lat = input.lat;
    fields.lng = input.lng;
  }
  if (has('radiusM') || !partial) {
    const radiusM = has('radiusM') ? input.radiusM : PLACE_RADIUS.default;
    if (!Number.isFinite(radiusM) || radiusM < PLACE_RADIUS.min || radiusM > PLACE_RADIUS.max) {
      return { ok: false, field: 'radiusM', reason: 'invalid_radius' };
    }
    fields.radiusM = Math.round(radiusM);
  }
  if (has('geofence') || !partial) {
    const geofence = has('geofence') ? input.geofence : false;
    if (typeof geofence !== 'boolean') return { ok: false, field: 'geofence', reason: 'invalid_geofence' };
    fields.geofence = geofence;
  }
  if (has('users') || !partial) {
    const users = has('users') ? input.users : null;
    if (users !== null && (!Array.isArray(users) || users.some((user) => typeof user !== 'string' || !user))) {
      return { ok: false, field: 'users', reason: 'invalid_users' };
    }
    fields.users = users === null ? null : [...new Set(users)];
  }
  return { ok: true, fields };
}

/**
 * A complete place record.
 * `users: null` means every household user. `mirror` maps a user to the id the
 * location store gave its copy of this place.
 */
export function createPlace({ id, name, kind, lat, lng, radiusM, geofence, users, updatedAt, version = 1, mirror = {} }) {
  return Object.freeze({
    id, name, kind, lat, lng, radiusM, geofence, users: users ?? null, updatedAt, version, mirror: { ...mirror },
  });
}

/** Whether the place applies to a user. */
export function placeAppliesTo(place, user) {
  return place.users == null || place.users.includes(user);
}

/** Whether a position is inside the place, with `slackM` of tolerance. */
export function placeContains(place, position, slackM = 0) {
  if (!validCoordinates(position?.lat, position?.lng)) return false;
  return distanceMeters(place, position) <= place.radiusM + slackM;
}
