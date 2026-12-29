import { Session, serializeSession } from "../domain/entities/Session.mjs";
import { ValidationError } from '#domains/core/errors/index.mjs';

export { serializeSession };

/**
 * The one canonical ID of a save payload. A payload can name its session twice:
 * `sessionId` at the root and `session.id` in the nested v3 block. Both
 * spellings of one ID (`fs_20261010021500` and `20261010021500`) agree. Two
 * different IDs, or an ID that cannot be read, are refused, so a save never
 * reads one session and writes another.
 * @returns {string} 14 digits
 */
export function canonicalSaveId(data) {
  const given = [['sessionId', data?.sessionId], ['session.id', data?.session?.id]]
    .filter(([, value]) => value != null && value !== '');
  const ids = given.map(([field, value]) => {
    const id = Session.sanitizeSessionId(value);
    if (!id) throw new ValidationError('Valid sessionId is required', { code: 'INVALID_SESSION_ID', field });
    return id;
  });
  if (ids.length === 0) {
    throw new ValidationError('Valid sessionId is required', { code: 'INVALID_SESSION_ID', field: 'sessionId' });
  }
  if (ids.some((id) => id !== ids[0])) {
    throw new ValidationError('sessionId and session.id name different sessions', {
      code: 'SESSION_ID_MISMATCH', field: 'session.id',
    });
  }
  return ids[0];
}

/**
 * The session fields the HTTP API shows. Every viewer who may see a session gets
 * the same list: a signed-in person may open only a solo session of their own,
 * and a household screen may open any. Extension fields are server data and are
 * not on the list.
 */
export const PUBLIC_SESSION_FIELDS = Object.freeze([
  'version', 'sessionId', 'session', 'timezone', 'participants', 'startTime', 'endTime', 'durationMs',
  'roster', 'timeline', 'events', 'treasureBox', 'summary', 'strava', 'strava_notes', 'finalized',
  'provisional', 'entities', 'snapshots', 'metadata', 'timelapse', 'strength',
]);

/** `serializeSession`, limited to the public fields (minus any in `omit`). */
export function publicSession(session, { omit = [] } = {}) {
  const record = serializeSession(session);
  return Object.fromEntries(PUBLIC_SESSION_FIELDS
    .filter((key) => !omit.includes(key) && record?.[key] !== undefined)
    .map((key) => [key, record[key]]));
}

// Root keys of a stored record that the Session entity models, plus two that
// are never carried: the legacy `id` (read as sessionId) and the `integrity`
// stamp (recomputed on every save).
const MODELED_RECORD_FIELDS = new Set([
  'sessionId', 'id', 'startTime', 'endTime', 'durationMs', 'timezone', 'roster', 'timeline',
  'snapshots', 'metadata', 'version', 'events', 'participants', 'entities', 'treasureBox',
  'session', 'summary', 'strava', 'strava_notes', 'finalized', 'provisional', 'timelapse',
  'strength', 'integrity',
]);

/** The root fields of a stored record that the Session entity does not model. */
export function extensionFieldsOf(record) {
  const extensions = {};
  if (!record || typeof record !== 'object') return extensions;
  for (const [key, value] of Object.entries(record)) {
    if (!MODELED_RECORD_FIELDS.has(key)) extensions[key] = value;
  }
  return extensions;
}

/**
 * Reconstitute a Session from an adapter record, including the legacy `id` key.
 * Root fields the entity does not model are carried as extension fields, so a
 * load, edit and save by the server never drops them.
 */
export function reconstituteSession(record) {
  return new Session({
    ...record,
    sessionId: record.sessionId || record.id,
    extensions: extensionFieldsOf(record),
  });
}
