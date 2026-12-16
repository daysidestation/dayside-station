/**
 * One meeting of a series on one date: the only module that builds or parses
 * an occurrence id. Shared by the server and the browser; no clock, no I/O.
 *
 * Canonical spelling: `<series>/<YYYY-MM-DD>`, or `<series>/<YYYY-MM-DD>-<n>`
 * for the n-th extra meeting on the same day (n ≥ 1). Legacy spellings, read
 * and written only until the legacy files go (Phase 10):
 *   - `occ-<date>[-<n>]`            a written list's plan id (unique only in its series)
 *   - `<series>.occ-<date>[-<n>]`   a launch scope id, launch ledger folder and
 *                                   the scope of a nameless seat's runtime id
 * A further meeting of a day (a bonus, Phase 9) has its own written list, so
 * its legacy spellings carry the sequence as the canonical one does.
 */
import { ValidationError } from './errors.mjs';

/** The safe series id: lower-case letters, digits and hyphens; no `/`, `.` or `:`. */
export const SERIES_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DATE = /^(\d{4})-(\d\d)-(\d\d)$/;
const CANONICAL = /^([^/]+)\/(\d{4}-\d\d-\d\d)(?:-([1-9]\d*))?$/;
const LEGACY_SCOPE = /^(.+)\.occ-(\d{4}-\d\d-\d\d)(?:-([1-9]\d*))?$/;
const LEGACY_PLAN = /^occ-(\d{4}-\d\d-\d\d)(?:-([1-9]\d*))?$/;
const LEGACY_PREFIX = 'occ-';

function invalid(value, message = 'Invalid occurrence id') {
  return new ValidationError(message, { code: 'invalid_occurrence_id', field: 'occurrence', value });
}

/** True for a real calendar date written `YYYY-MM-DD` (so `2030-02-30` is false). */
export function isCalendarDate(text) {
  const match = typeof text === 'string' ? DATE.exec(text) : null;
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/**
 * Folders the household's agendas folder keeps for itself, beside each series'
 * own date-file folder: a series with one of these ids would share its folder.
 * `config` is the agendas settings file, beside each series' `<series>.yml`.
 * (Names starting with `_` are already outside SERIES_ID.)
 */
export const RESERVED_SERIES_IDS = Object.freeze(new Set(['series', 'runtime', 'migrations', 'config']));

/** True for a series id this kernel accepts. */
export function isSeriesId(text) {
  return typeof text === 'string' && SERIES_ID.test(text) && !RESERVED_SERIES_IDS.has(text);
}

export class OccurrenceId {
  #series;
  #date;
  #sequence;

  constructor(seriesId, date, sequence) {
    this.#series = seriesId;
    this.#date = date;
    this.#sequence = sequence;
    Object.freeze(this);
  }

  /** The occurrence of `seriesId` on `date`; `sequence` 1+ names a further meeting that day. */
  static of(seriesId, date, sequence = 0) {
    const shown = `${seriesId}/${date}${sequence ? `-${sequence}` : ''}`;
    if (!isSeriesId(seriesId)) throw invalid(shown, 'Invalid series id');
    if (!isCalendarDate(date)) throw invalid(shown, 'Invalid meeting date');
    if (!Number.isInteger(sequence) || sequence < 0) throw invalid(shown, 'Invalid meeting sequence');
    return new OccurrenceId(seriesId, date, sequence);
  }

  /**
   * Any spelling of an occurrence id. A bare legacy plan id (`occ-<date>`)
   * needs `seriesId`; when `seriesId` is given, an id of another series is refused.
   */
  static parse(text, { seriesId } = {}) {
    if (typeof text !== 'string') throw invalid(text);
    let parsed;
    let match;
    if ((match = CANONICAL.exec(text))) {
      parsed = OccurrenceId.#build(text, match[1], match[2], match[3] ? Number(match[3]) : 0);
    } else if ((match = LEGACY_SCOPE.exec(text))) {
      parsed = OccurrenceId.#build(text, match[1], match[2], match[3] ? Number(match[3]) : 0);
    } else if ((match = LEGACY_PLAN.exec(text))) {
      if (seriesId === undefined || seriesId === null) throw invalid(text, 'Occurrence id needs its series');
      parsed = OccurrenceId.#build(text, seriesId, match[1], match[2] ? Number(match[2]) : 0);
    } else {
      throw invalid(text);
    }
    if (seriesId !== undefined && seriesId !== null && parsed.seriesId !== seriesId) {
      throw invalid(text, 'Occurrence id names another series');
    }
    return parsed;
  }

  /** `parse`, or null for text that is not an occurrence id. */
  static tryParse(text, options) {
    try {
      return OccurrenceId.parse(text, options);
    } catch (error) {
      if (error instanceof ValidationError) return null;
      throw error;
    }
  }

  static #build(text, seriesId, date, sequence) {
    if (!isSeriesId(seriesId) || !isCalendarDate(date)) throw invalid(text);
    return new OccurrenceId(seriesId, date, sequence);
  }

  get seriesId() { return this.#series; }
  get date() { return this.#date; }
  get sequence() { return this.#sequence; }

  toString() {
    return `${this.#series}/${this.#date}${this.#sequence ? `-${this.#sequence}` : ''}`;
  }

  toJSON() { return this.toString(); }

  equals(other) {
    return other instanceof OccurrenceId &&
      other.seriesId === this.#series && other.date === this.#date && other.sequence === this.#sequence;
  }

  /** The date file's stem: `20300106`, or `20300106-1`. For the Phase 6/8 adapters only. */
  fileStem() {
    return `${this.#date.replaceAll('-', '')}${this.#sequence ? `-${this.#sequence}` : ''}`;
  }

  /*
   * ---------- legacy spellings ----------
   * Kept after the legacy files went (Phase 10): a computed list still carries
   * its plan id, and launch scopes, resume keys and launch references already
   * handed out are spelled with them, so a respelling would orphan them.
   */

  #legacy() {
    return `${LEGACY_PREFIX}${this.#date}${this.#sequence ? `-${this.#sequence}` : ''}`;
  }

  /** The written list's plan id and file stem: `occ-2030-01-06`, or `occ-2030-01-06-1`. */
  legacyPlanId() { return this.#legacy(); }

  /** The launch scope id and ledger folder: `series-a.occ-2030-01-06`. */
  legacyScopeId() { return `${this.#series}.${this.#legacy()}`; }

  /**
   * The scope of a nameless seat's runtime id (`anon:<scope>:<slot>`): the
   * launch scope, `series-a.occ-2030-01-06`, so the seat's identity and its
   * runtime id can never be spelled apart.
   */
  legacyAnonymousScope() { return this.legacyScopeId(); }
}
