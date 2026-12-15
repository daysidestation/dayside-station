/**
 * The content id of an agenda list: the only module that builds or parses
 * one. Shared by the server and the browser; no clock, no I/O.
 *
 *   agenda:<series>                 the series (its current list)
 *   agenda:<series>/current         the current list
 *   agenda:<series>/weeks           past weeks
 *   agenda:<series>/plans/<planId>  a list by plan id: a written list (`occ-<date>`),
 *                                   or a retired weekly plan (`ap_…`, `migration-…`)
 *   agenda:<series>/<date>[-<n>]    an occurrence by date (read now; written from Phase 8)
 *
 * Today an occurrence is written `agenda:<series>/plans/occ-<date>` (`forOccurrence`).
 */
import { ValidationError } from './errors.mjs';
import { OccurrenceId, SERIES_ID, isCalendarDate } from './OccurrenceId.mjs';

const PREFIX = 'agenda:';
const PLAN_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const DATE_SEGMENT = /^(\d{4}-\d\d-\d\d)(?:-([1-9]\d*))?$/;

function invalid(value, message = 'Invalid agenda content id') {
  return new ValidationError(message, { code: 'invalid_content_id', field: 'content_id', value });
}

export class AgendaContentId {
  #series;
  #route;
  #occurrence;
  #planId;

  constructor(seriesId, route, occurrence = null, planId = null) {
    this.#series = seriesId;
    this.#route = route;
    this.#occurrence = occurrence;
    this.#planId = planId;
    Object.freeze(this);
  }

  /**
   * `aliases` maps a retired weekly plan id to its meeting date (the series
   * history's aliases), so such an id parses to the occurrence it became.
   * `local: true` also accepts the id without its `agenda:` prefix.
   */
  static parse(text, { aliases = null, local = false } = {}) {
    if (typeof text !== 'string') throw invalid(text);
    let body;
    if (text.startsWith(PREFIX)) body = text.slice(PREFIX.length);
    else if (local) body = text;
    else throw invalid(text);
    const parts = body.split('/');
    const [seriesId, segment, planId] = parts;
    if (!SERIES_ID.test(seriesId ?? '')) throw invalid(text, 'Invalid series id');
    if (parts.length === 1) return new AgendaContentId(seriesId, 'series');
    if (parts.length === 2 && (segment === 'current' || segment === 'weeks')) {
      return new AgendaContentId(seriesId, segment);
    }
    if (parts.length === 2) {
      const match = DATE_SEGMENT.exec(segment);
      if (!match || !isCalendarDate(match[1])) throw invalid(text);
      return new AgendaContentId(seriesId, 'occurrence', OccurrenceId.of(seriesId, match[1], match[2] ? Number(match[2]) : 0));
    }
    if (parts.length === 3 && segment === 'plans') {
      if (!PLAN_ID.test(planId)) throw invalid(text, 'Invalid plan id');
      const written = OccurrenceId.tryParse(planId, { seriesId });
      if (written) return new AgendaContentId(seriesId, 'occurrence', written, planId);
      const aliased = aliases && Object.hasOwn(aliases, planId) ? aliases[planId] : null;
      if (isCalendarDate(aliased)) {
        return new AgendaContentId(seriesId, 'occurrence', OccurrenceId.of(seriesId, aliased), planId);
      }
      return new AgendaContentId(seriesId, 'plan', null, planId);
    }
    throw invalid(text);
  }

  /** `parse`, or null for text that is not an agenda content id. */
  static tryParse(text, options) {
    try {
      return AgendaContentId.parse(text, options);
    } catch (error) {
      if (error instanceof ValidationError) return null;
      throw error;
    }
  }

  /** An occurrence's list, in today's spelling: `agenda:<series>/plans/occ-<date>`. */
  static forOccurrence(occurrenceId) {
    if (!(occurrenceId instanceof OccurrenceId)) throw invalid(occurrenceId, 'Occurrence id required');
    return new AgendaContentId(occurrenceId.seriesId, 'occurrence', occurrenceId, occurrenceId.legacyPlanId());
  }

  static forSeries(seriesId) { return AgendaContentId.#forRoute(seriesId, 'series'); }
  static forCurrent(seriesId) { return AgendaContentId.#forRoute(seriesId, 'current'); }
  static forWeeks(seriesId) { return AgendaContentId.#forRoute(seriesId, 'weeks'); }

  /** A list by plan id. A written list's id (`occ-<date>`) comes back as its occurrence. */
  static forPlan(seriesId, planId) {
    if (!SERIES_ID.test(seriesId ?? '')) throw invalid(seriesId, 'Invalid series id');
    if (typeof planId !== 'string' || !PLAN_ID.test(planId)) throw invalid(planId, 'Invalid plan id');
    const written = OccurrenceId.tryParse(planId, { seriesId });
    return new AgendaContentId(seriesId, written ? 'occurrence' : 'plan', written, planId);
  }

  static #forRoute(seriesId, route) {
    if (!SERIES_ID.test(seriesId ?? '')) throw invalid(seriesId, 'Invalid series id');
    return new AgendaContentId(seriesId, route);
  }

  get seriesId() { return this.#series; }
  /** One of `series`, `current`, `weeks`, `occurrence`, `plan`. */
  get route() { return this.#route; }
  /** The OccurrenceId of an `occurrence` route, else undefined. */
  get occurrence() { return this.#occurrence ?? undefined; }
  /** The plan id the content id was spelled with (`plans/<planId>`), else undefined. */
  get planId() { return this.#planId ?? undefined; }

  /** The id without `agenda:`: `<series>/plans/occ-2030-01-06`. Safe in a URL path. */
  path() {
    const series = encodeURIComponent(this.#series);
    switch (this.#route) {
      case 'series': return series;
      case 'current':
      case 'weeks': return `${series}/${this.#route}`;
      default:
        if (this.#planId !== null) return `${series}/plans/${encodeURIComponent(this.#planId)}`;
        return `${series}/${this.#occurrence.toString().slice(this.#series.length + 1)}`;
    }
  }

  toString() { return PREFIX + this.path(); }

  toJSON() { return this.toString(); }

  /** Same list: occurrences compare by OccurrenceId, whatever their spelling. */
  equals(other) {
    if (!(other instanceof AgendaContentId) || other.seriesId !== this.#series || other.route !== this.#route) return false;
    if (this.#route === 'occurrence') return this.#occurrence.equals(other.occurrence);
    if (this.#route === 'plan') return this.#planId === other.planId;
    return true;
  }
}
