/**
 * One meeting of a series (one OccurrenceId), the aggregate a date's facts and
 * its closing live on.
 *
 * While open its status is `planned` or `skipped`. Closing is terminal, as
 * `held`, `skipped` or `lapsed` (S4): a date is held only if an item on it was
 * launched (`launchedAt`, an instant, never a launch id: H1), otherwise it
 * lapses. The one closed transition is the owner's correction `lapsed → held`,
 * made by `close('held', snapshot)`. Every other change to a closed occurrence
 * throws (C4), and closing again with the same outcome changes nothing.
 *
 * `version` is the aggregate version it was read at; the repository saves with
 * it as the expected version and refuses a stale one (C4). A missing date reads
 * as `Occurrence.planned(id)` (M4). Phase 7 adds the item and presence commands.
 */
import { OccurrenceId, ValidationError } from '../ids.mjs';
import { LocalDate } from '../value-objects/LocalDate.mjs';
import { HeldRecord } from './HeldRecord.mjs';

const OPEN = new Set(['planned', 'skipped']);
const CLOSED = new Set(['held', 'skipped', 'lapsed']);
const ORIGINS = new Set(['recurring', 'extra']);

const invalid = (field, value, message = 'Invalid occurrence') => new ValidationError(message, { code: 'invalid_occurrence', field, value });

function instantOrNull(value, field) {
  if (value === undefined || value === null) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw invalid(field, value);
  return date;
}

export class Occurrence {
  #id;
  #version;
  #origin;
  #status;
  #closed;
  #launchedAt;
  #movedTo;
  #held;

  constructor({ id, version = 0, origin = 'recurring', status = 'planned', closed = null, launchedAt = null, movedTo = null, held = null }) {
    this.#id = id;
    this.#version = version;
    this.#origin = origin;
    this.#status = status;
    this.#closed = closed;
    this.#launchedAt = launchedAt;
    this.#movedTo = movedTo;
    this.#held = held;
  }

  /** The occurrence of a date with nothing stored for it. */
  static planned(id, { origin = 'recurring' } = {}) {
    if (!(id instanceof OccurrenceId)) throw invalid('id', id);
    if (!ORIGINS.has(origin)) throw invalid('origin', origin);
    return new Occurrence({ id, origin });
  }

  /** From the plain form; `version` is what the repository read it at. */
  static fromPlain(plain, { version = 0 } = {}) {
    if (!plain || typeof plain !== 'object') throw invalid('occurrence', plain);
    const id = OccurrenceId.parse(plain.id);
    const origin = plain.origin ?? 'recurring';
    if (!ORIGINS.has(origin)) throw invalid('origin', origin);
    const closed = plain.closed ?? null;
    const status = plain.status ?? 'planned';
    if (closed ? !CLOSED.has(status) : !OPEN.has(status)) throw invalid('status', status);
    if (!Number.isInteger(version) || version < 0) throw invalid('version', version);
    let closedFacts = null;
    if (closed) {
      if (typeof closed !== 'object') throw invalid('closed', closed);
      closedFacts = { at: instantOrNull(closed.at, 'closed.at'), on: LocalDate.parse(closed.on) };
      if (!closedFacts.at) throw invalid('closed.at', closed.at);
      if (closed.backfilled === true) closedFacts.backfilled = true;
    }
    if ((status === 'held') !== Boolean(plain.held) || (status === 'held' && !closed)) throw invalid('held', plain.held ?? null);
    const movedTo = plain.movedTo ? LocalDate.parse(plain.movedTo) : null;
    return new Occurrence({
      id,
      version,
      origin,
      status,
      closed: closedFacts,
      launchedAt: instantOrNull(plain.launchedAt, 'launchedAt'),
      movedTo: movedTo && movedTo.toString() !== id.date ? movedTo : null,
      held: plain.held ? HeldRecord.from(plain.held) : null,
    });
  }

  get id() { return this.#id; }
  get version() { return this.#version; }
  get origin() { return this.#origin; }
  get status() { return this.#status; }
  get isClosed() { return this.#closed !== null; }
  get closed() { return this.#closed ? { ...this.#closed } : null; }
  get launchedAt() { return this.#launchedAt ? new Date(this.#launchedAt) : null; }
  get movedTo() { return this.#movedTo; }
  get held() { return this.#held; }

  /** The date it meets on: where it was moved to, else its own date. */
  get effectiveDate() { return this.#movedTo ?? LocalDate.parse(this.#id.date); }

  /** Nothing differs from what the series would make of the date (O12). */
  isDefault() {
    return !this.isClosed && this.#status === 'planned' && this.#origin === 'recurring' && !this.#launchedAt && !this.#movedTo;
  }

  /** The outcome rollover gives it: skipped stays skipped, launched holds, the rest lapses. */
  outcomeAtClose() {
    if (this.#status === 'skipped') return 'skipped';
    return this.#launchedAt ? 'held' : 'lapsed';
  }

  #assertOpen() {
    if (this.isClosed) {
      throw new ValidationError('This meeting is closed', { code: 'occurrence_closed', field: 'occurrence', value: this.#id.toString() });
    }
  }

  /** Records the first launch's instant; a later launch changes nothing. Returns whether it changed. */
  markLaunched(at) {
    this.#assertOpen();
    const instant = instantOrNull(at, 'launchedAt');
    if (!instant) throw invalid('launchedAt', at);
    if (this.#launchedAt) return false;
    this.#launchedAt = instant;
    return true;
  }

  skip() {
    this.#assertOpen();
    this.#status = 'skipped';
  }

  /** Keeps `movedTo` (S10); the collision check is the calendar's (Phase 7). */
  unskip() {
    this.#assertOpen();
    this.#status = 'planned';
  }

  /** Meets on `to` instead; moving back to its own date is not moved. */
  move(to) {
    this.#assertOpen();
    const date = LocalDate.from(to);
    this.#movedTo = date.toString() === this.#id.date ? null : date;
  }

  /**
   * Close as `outcome` at instant `at`, local date `on`. `held` needs the
   * frozen `snapshot` (a HeldRecord). Idempotent: closing a closed occurrence
   * with its own outcome returns false and changes nothing. Returns true when it changed.
   */
  close(outcome, { at, on, snapshot = null, backfilled = false } = {}) {
    if (!CLOSED.has(outcome)) throw new ValidationError('Invalid outcome', { code: 'invalid_close', field: 'outcome', value: outcome });
    if (this.isClosed) {
      if (outcome === this.#status) return false;
      if (!(this.#status === 'lapsed' && outcome === 'held')) this.#assertOpen();
    } else if ((this.#status === 'skipped') !== (outcome === 'skipped')) {
      throw new ValidationError(`A ${this.#status} meeting cannot close as ${outcome}`, { code: 'invalid_close', field: 'outcome', value: outcome });
    }
    if (outcome === 'held' && !(snapshot instanceof HeldRecord)) {
      throw new ValidationError('A held meeting needs what it showed', { code: 'invalid_close', field: 'snapshot', value: null });
    }
    const closedAt = instantOrNull(at, 'closed.at');
    if (!closedAt) throw invalid('closed.at', at);
    this.#closed = { at: closedAt, on: LocalDate.from(on), ...(backfilled ? { backfilled: true } : {}) };
    this.#status = outcome;
    this.#held = outcome === 'held' ? snapshot : null;
    return true;
  }

  toPlain() {
    const plain = { id: this.#id.toString(), origin: this.#origin, status: this.#status };
    if (this.#movedTo) plain.movedTo = this.#movedTo.toString();
    if (this.#launchedAt) plain.launchedAt = this.#launchedAt.toISOString();
    if (this.#closed) {
      plain.closed = { at: this.#closed.at.toISOString(), on: this.#closed.on.toString() };
      if (this.#closed.backfilled) plain.closed.backfilled = true;
    }
    if (this.#held) plain.held = this.#held.toPlain();
    return plain;
  }
}
