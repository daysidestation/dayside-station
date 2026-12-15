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
 * as `Occurrence.planned(id)` (M4).
 *
 * One-off changes never touch the series (O1): `itemChanges` change a series
 * item for this date by its id, `oneOffItems` are whole items of this date
 * only, `presence` is `{away, added}` against the standing people (H6), and
 * `title`, `note` and `displayStart` are this date's (display only: a start
 * time changes no date, closing or rotation). An extra meeting (`origin:
 * extra`) starts from the series' items (`basis: template`) or from nothing
 * (`basis: empty`) (O6).
 *
 * Commands go through `apply(command, ctx)`, which returns the command as
 * applied (with any minted id), its inverse and the fragment it touched, so
 * the journal can undo it (O9, Y3). Every command refuses a closed date.
 */
import { OccurrenceId, ParticipantRef, ValidationError } from '../ids.mjs';
import { LocalDate } from '../value-objects/LocalDate.mjs';
import { ItemId } from '../value-objects/ItemId.mjs';
import { HeldRecord } from './HeldRecord.mjs';
import { ItemChange, ITEM_CHANGE_FIELDS } from './ItemChange.mjs';
import { OneOffItem, ONE_OFF_FIELDS } from './OneOffItem.mjs';

const OPEN = new Set(['planned', 'skipped']);
const CLOSED = new Set(['held', 'skipped', 'lapsed']);
const ORIGINS = new Set(['recurring', 'extra']);
const BASES = new Set(['template', 'empty']);
const PRESENCE_STATES = new Set(['away', 'added', 'none']);
const DISPLAY_START = /^([01]\d|2[0-3]):([0-5]\d)$/;
const TEXT_FIELDS = Object.freeze({ setTitle: 'title', setNote: 'note', setDisplayStart: 'displayStart' });

const invalid = (field, value, message = 'Invalid occurrence') => new ValidationError(message, { code: 'invalid_occurrence', field, value });

const invalidCommand = (field, value, message = 'Invalid command') => new ValidationError(message, { code: 'invalid_command', field, value });

function refText(ref, field) {
  const parsed = ref instanceof ParticipantRef ? ref : ParticipantRef.tryParse(ref);
  if (!parsed) throw invalid(field, ref);
  return parsed.toString();
}

function textOrNull(value, field) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalid(field, value);
  if (field === 'displayStart' && !DISPLAY_START.test(value)) throw invalid(field, value);
  return value;
}

function readPresence(plain) {
  if (plain === undefined || plain === null) return { away: [], added: [] };
  if (typeof plain !== 'object') throw invalid('presence', plain);
  const list = (key) => {
    if (plain[key] === undefined) return [];
    if (!Array.isArray(plain[key])) throw invalid(`presence.${key}`, plain[key]);
    return [...new Set(plain[key].map((ref) => refText(ref, `presence.${key}`)))];
  };
  return { away: list('away'), added: list('added') };
}

function readItemChanges(plain) {
  const changes = new Map();
  if (plain === undefined || plain === null) return changes;
  if (typeof plain !== 'object' || Array.isArray(plain)) throw invalid('itemChanges', plain);
  for (const [key, value] of Object.entries(plain)) {
    const itemId = ItemId.parse(key);
    if (itemId.scope !== 'series') throw invalid(`itemChanges.${key}`, key);
    const change = ItemChange.from(value);
    if (!change.isEmpty()) changes.set(itemId.toString(), change);
  }
  return changes;
}

function readOneOffItems(plain) {
  if (plain === undefined || plain === null) return [];
  if (!Array.isArray(plain)) throw invalid('oneOffItems', plain);
  const items = plain.map((item) => OneOffItem.from(item));
  if (new Set(items.map((item) => item.id.toString())).size !== items.length) throw invalid('oneOffItems', plain.map((item) => item?.id));
  return items;
}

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
  #basis;
  #title;
  #note;
  #displayStart;
  #presence;
  #itemChanges;
  #oneOffItems;

  constructor({
    id, version = 0, origin = 'recurring', status = 'planned', closed = null, launchedAt = null, movedTo = null, held = null,
    basis = 'template', title = null, note = null, displayStart = null, presence = { away: [], added: [] }, itemChanges = new Map(), oneOffItems = [],
  }) {
    this.#id = id;
    this.#version = version;
    this.#origin = origin;
    this.#status = status;
    this.#closed = closed;
    this.#launchedAt = launchedAt;
    this.#movedTo = movedTo;
    this.#held = held;
    this.#basis = basis;
    this.#title = title;
    this.#note = note;
    this.#displayStart = displayStart;
    this.#presence = presence;
    this.#itemChanges = itemChanges;
    this.#oneOffItems = oneOffItems;
  }

  /** An extra meeting (a bonus) on its id's date, from the series' items or from nothing (O6). */
  static extra(id, { basis = 'template' } = {}) {
    if (!(id instanceof OccurrenceId)) throw invalid('id', id);
    if (!BASES.has(basis)) throw invalid('basis', basis);
    return new Occurrence({ id, origin: 'extra', basis });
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
      if (closed.reconciled === true) closedFacts.reconciled = true;
    }
    if ((status === 'held') !== Boolean(plain.held) || (status === 'held' && !closed)) throw invalid('held', plain.held ?? null);
    const movedTo = plain.movedTo ? LocalDate.parse(plain.movedTo) : null;
    const basis = plain.basis ?? 'template';
    if (!BASES.has(basis) || (origin !== 'extra' && basis !== 'template')) throw invalid('basis', plain.basis);
    return new Occurrence({
      basis,
      title: textOrNull(plain.title, 'title'),
      note: textOrNull(plain.note, 'note'),
      displayStart: textOrNull(plain.displayStart, 'displayStart'),
      presence: readPresence(plain.presence),
      itemChanges: readItemChanges(plain.itemChanges),
      oneOffItems: readOneOffItems(plain.oneOffItems),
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
  get basis() { return this.#basis; }
  get title() { return this.#title; }
  get note() { return this.#note; }
  get displayStart() { return this.#displayStart; }
  /** `{away: [ref string], added: [ref string]}`. */
  get presence() { return { away: [...this.#presence.away], added: [...this.#presence.added] }; }
  /** Series item id string → ItemChange. */
  get itemChanges() { return new Map(this.#itemChanges); }
  get oneOffItems() { return [...this.#oneOffItems]; }

  /** The date it meets on: where it was moved to, else its own date. */
  get effectiveDate() { return this.#movedTo ?? LocalDate.parse(this.#id.date); }

  /** Nothing differs from what the series would make of the date (O12). */
  isDefault() {
    return !this.isClosed && this.#status === 'planned' && this.#origin === 'recurring' && !this.#launchedAt && !this.#movedTo &&
      this.#title === null && this.#note === null && this.#displayStart === null &&
      !this.#presence.away.length && !this.#presence.added.length && !this.#itemChanges.size && !this.#oneOffItems.length;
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
   * Apply one command for this date: `{type, …}`. `ctx` is `{opId, today}`.
   * Returns `{command, inverse, fragment, result}`: the command as applied
   * (a minted id written in), the command that undoes it, the key of the
   * fragment it touched (see `fragment`), and what it produced.
   */
  apply(command, ctx = {}) {
    this.#assertOpen();
    const type = command?.type;
    if (type === 'addItem') return this.#addItem(command);
    if (type === 'removeItem') return this.#removeItem(command);
    if (type === 'changeItem') return this.#changeItem(command.itemId, command.change, command);
    if (type === 'hide') return this.#changeItem(command.itemId, { hidden: command.hidden ?? true }, command, { seriesOnly: true });
    if (type === 'place') return this.#changeItem(command.itemId, { placement: command.placement }, command);
    if (type === 'setPresence') return this.#setPresence(command);
    if (type === 'skip' || type === 'unskip') {
      const wasSkipped = this.#status === 'skipped';
      if (type === 'skip') this.skip();
      else this.unskip();
      return { command, inverse: { type: wasSkipped ? 'skip' : 'unskip' }, fragment: 'status', result: {} };
    }
    if (type === 'move') {
      const to = LocalDate.from(command.to);
      if (ctx.today && to.compare(ctx.today) < 0) {
        throw new ValidationError('A meeting cannot move into the past', { code: 'move_into_past', field: 'to', value: to.toString() });
      }
      const previous = this.effectiveDate.toString();
      this.move(to);
      return { command: { type, to: to.toString() }, inverse: { type: 'move', to: previous }, fragment: 'movedTo', result: {} };
    }
    if (Object.hasOwn(TEXT_FIELDS, type)) {
      const field = TEXT_FIELDS[type];
      const value = textOrNull(command.value, field);
      const previous = this.#textField(field);
      this.#setTextField(field, value);
      return { command: { type, value }, inverse: { type, value: previous }, fragment: field, result: {} };
    }
    throw invalidCommand('type', type, 'Unknown command');
  }

  /** The plain value of one fragment (`item:<id>`, `presence:<ref>`, `status`, `origin`, `movedTo`, `title`, `note`, `displayStart`). */
  fragment(key) {
    if (key.startsWith('item:')) {
      const itemId = key.slice('item:'.length);
      const oneOff = this.#oneOffItems.find((item) => item.id.toString() === itemId);
      if (oneOff) return oneOff.toPlain();
      return this.#itemChanges.get(itemId)?.toPlain() ?? null;
    }
    if (key.startsWith('presence:')) return this.#presenceOf(key.slice('presence:'.length));
    if (key === 'status') return this.#status;
    if (key === 'origin') return { origin: this.#origin, basis: this.#basis };
    if (key === 'movedTo') return this.#movedTo?.toString() ?? null;
    if (Object.values(TEXT_FIELDS).includes(key)) return this.#textField(key);
    return null;
  }

  #textField(field) {
    if (field === 'title') return this.#title;
    if (field === 'note') return this.#note;
    return this.#displayStart;
  }

  #setTextField(field, value) {
    if (field === 'title') this.#title = value;
    else if (field === 'note') this.#note = value;
    else this.#displayStart = value;
  }

  #addItem(command) {
    const input = command.item;
    if (!input || typeof input !== 'object') throw invalidCommand('item', input);
    const taken = new Set(this.#oneOffItems.map((item) => item.id.toString()));
    const id = input.id ? ItemId.parse(input.id) : ItemId.mint('occurrence', input.title, taken);
    if (taken.has(id.toString())) throw invalidCommand('item.id', id.toString(), 'This date already has that item');
    const item = OneOffItem.from({ ...input, id });
    const index = Number.isInteger(command.index) ? Math.min(Math.max(command.index, 0), this.#oneOffItems.length) : this.#oneOffItems.length;
    this.#oneOffItems.splice(index, 0, item);
    const itemId = id.toString();
    return {
      command: { type: 'addItem', item: item.toPlain(), ...(Number.isInteger(command.index) ? { index } : {}) },
      inverse: { type: 'removeItem', itemId },
      fragment: `item:${itemId}`,
      result: { itemId },
    };
  }

  #removeItem(command) {
    const itemId = String(command.itemId);
    const index = this.#oneOffItems.findIndex((item) => item.id.toString() === itemId);
    if (index < 0) throw invalidCommand('itemId', itemId, 'This date has no such item of its own');
    const [item] = this.#oneOffItems.splice(index, 1);
    return { command: { type: 'removeItem', itemId }, inverse: { type: 'addItem', item: item.toPlain(), index }, fragment: `item:${itemId}`, result: {} };
  }

  #changeItem(rawId, change, command, { seriesOnly = false } = {}) {
    const itemId = ItemId.parse(rawId);
    const key = itemId.toString();
    const replace = command.replace === true;
    if (!change || typeof change !== 'object') throw invalidCommand('change', change);
    const keys = Object.keys(change);
    if (itemId.scope === 'occurrence') {
      if (seriesOnly) throw invalidCommand('itemId', key, 'Remove an item of this date instead of hiding it');
      const index = this.#oneOffItems.findIndex((item) => item.id.toString() === key);
      if (index < 0) throw invalidCommand('itemId', key, 'This date has no such item of its own');
      if (keys.some((name) => !ONE_OFF_FIELDS.includes(name))) throw invalidCommand('change', keys);
      const previous = this.#oneOffItems[index];
      this.#oneOffItems[index] = previous.with(change, { replace });
      return {
        command: { type: 'changeItem', itemId: key, change, ...(replace ? { replace } : {}) },
        inverse: { type: 'changeItem', itemId: key, change: previous.pick(keys), replace: true },
        fragment: `item:${key}`,
        result: {},
      };
    }
    if (keys.some((name) => !ITEM_CHANGE_FIELDS.includes(name))) throw invalidCommand('change', keys);
    const previous = this.#itemChanges.get(key) ?? ItemChange.empty();
    const next = previous.with(change, { replace });
    if (next.isEmpty()) this.#itemChanges.delete(key);
    else this.#itemChanges.set(key, next);
    return {
      command: { type: 'changeItem', itemId: key, change, ...(replace ? { replace } : {}) },
      inverse: { type: 'changeItem', itemId: key, change: previous.pick(keys), replace: true },
      fragment: `item:${key}`,
      result: {},
    };
  }

  #presenceOf(ref) {
    if (this.#presence.away.includes(ref)) return 'away';
    if (this.#presence.added.includes(ref)) return 'added';
    return 'none';
  }

  #setPresence(command) {
    const ref = refText(command.ref, 'ref');
    if (!PRESENCE_STATES.has(command.state)) throw invalidCommand('state', command.state);
    const previous = this.#presenceOf(ref);
    const away = this.#presence.away.filter((entry) => entry !== ref);
    const added = this.#presence.added.filter((entry) => entry !== ref);
    if (command.state === 'away') away.push(ref);
    if (command.state === 'added') added.push(ref);
    this.#presence = { away, added };
    return { command: { type: 'setPresence', ref, state: command.state }, inverse: { type: 'setPresence', ref, state: previous }, fragment: `presence:${ref}`, result: {} };
  }

  /**
   * Close as `outcome` at instant `at`, local date `on`. `held` needs the
   * frozen `snapshot` (a HeldRecord). Idempotent: closing a closed occurrence
   * with its own outcome returns false and changes nothing. Returns true when it changed.
   * `backfilled` marks a record written from the held history (Phase 6); `reconciled`, a
   * lapsed date corrected to held from that history (Phase 9).
   */
  close(outcome, { at, on, snapshot = null, backfilled = false, reconciled = false } = {}) {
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
    this.#closed = { at: closedAt, on: LocalDate.from(on), ...(backfilled ? { backfilled: true } : {}), ...(reconciled ? { reconciled: true } : {}) };
    this.#status = outcome;
    this.#held = outcome === 'held' ? snapshot : null;
    return true;
  }

  toPlain() {
    const plain = { id: this.#id.toString(), origin: this.#origin };
    if (this.#origin === 'extra') plain.basis = this.#basis;
    plain.status = this.#status;
    if (this.#movedTo) plain.movedTo = this.#movedTo.toString();
    if (this.#title !== null) plain.title = this.#title;
    if (this.#note !== null) plain.note = this.#note;
    if (this.#displayStart !== null) plain.displayStart = this.#displayStart;
    if (this.#presence.away.length || this.#presence.added.length) {
      plain.presence = {};
      if (this.#presence.away.length) plain.presence.away = [...this.#presence.away];
      if (this.#presence.added.length) plain.presence.added = [...this.#presence.added];
    }
    if (this.#itemChanges.size) {
      plain.itemChanges = Object.fromEntries([...this.#itemChanges].sort(([a], [b]) => a.localeCompare(b)).map(([key, change]) => [key, change.toPlain()]));
    }
    if (this.#oneOffItems.length) plain.oneOffItems = this.#oneOffItems.map((item) => item.toPlain());
    if (this.#launchedAt) plain.launchedAt = this.#launchedAt.toISOString();
    if (this.#closed) {
      plain.closed = { at: this.#closed.at.toISOString(), on: this.#closed.on.toString() };
      if (this.#closed.backfilled) plain.closed.backfilled = true;
      if (this.#closed.reconciled) plain.closed.reconciled = true;
    }
    if (this.#held) plain.held = this.#held.toPlain();
    return plain;
  }
}
