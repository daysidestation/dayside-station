/**
 * Applies a batch of agenda commands under one op id (C3, O9, Y3). Each
 * command names one aggregate: `aggregate: 'series'` or an occurrence id;
 * `addBonus` names a date and creates the extra occurrence it lands on. One-off
 * contents, presence, skips, moves and bonuses are all commands here, not use
 * cases of their own.
 *
 * Under the series' serialisation (C4) the batch is applied in memory first,
 * so a refused command (a collision, a closed date) writes nothing. Then every
 * command is journaled `pending` (the command as applied, with any minted id,
 * and the fragment it leaves), each aggregate is saved once at the version it
 * was read, and its commands are journaled `applied` with their inverses.
 *
 * A repeated op id replays: nothing is written and the first results are
 * returned, so a retried `addItem` gets the id it minted the first time (O2).
 * An op interrupted after its pending records is finished from them by a
 * retry or by `resume` at boot: an aggregate on which every fragment the op
 * touched already reads as recorded is only journaled; any other is read
 * again as stored (nothing is assumed about it) and its commands applied
 * again. A command refused then (a date taken since, a closed date) ends the
 * op: its unfinished commands are journaled `failed` with the refusal, the op
 * is logged, and a later retry of that op id gets the same refusal. `resume`
 * goes on with the next op.
 *
 * A command may name the occurrence an earlier `addBonus` of the same batch
 * created: `aggregate: {bonusOf: <index of the addBonus>}`. A date's
 * parameters are stamped with the item's type when they are written, so a
 * later type change is reported rather than misapplied (O8).
 */
import { AgendaCalendar } from '../../domain/services/AgendaCalendar.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { OccurrenceId, ValidationError, isValidationError } from '../../domain/ids.mjs';
import { LocalDate, localDateOf } from '../../domain/value-objects/LocalDate.mjs';
import { isSeriesRepository } from '../ports/ISeriesRepository.mjs';
import { isOccurrenceRepository } from '../ports/IOccurrenceRepository.mjs';
import { isJournal } from '../ports/IJournal.mjs';
import { isClock } from '../ports/IClock.mjs';
import { SAID_BYTES_MAX } from '../../domain/agendaPolicy.mjs';

const OP_ID = /^[A-Za-z0-9_:.-]{1,128}$/;
const SERIES = 'series';
const SCHEDULE_CHANGES = new Set(['move', 'unskip']);

/** JSON with sorted keys, so two equal fragments compare equal. */
export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function refuse(code, message, field, value) {
  return new ValidationError(message, { code, field, value });
}


/** The journal fields `meta` adds: an actor and device (text) and the planner's words (`said`, a small object). */
function metaOf(meta) {
  if (!meta || typeof meta !== 'object') return {};
  const out = {};
  for (const key of ['actor', 'device']) if (typeof meta[key] === 'string' && meta[key]) out[key] = meta[key];
  const said = meta.said;
  if (said && typeof said === 'object' && !Array.isArray(said) && JSON.stringify(said).length <= SAID_BYTES_MAX) out.said = said;
  return out;
}

/** The latest record per command index. */
export function latestByIndex(records) {
  const latest = new Map();
  for (const record of records) latest.set(record.index, record);
  return [...latest.values()].sort((a, b) => a.index - b.index);
}

export class ApplyCommands {
  /**
   * `beforeCommit({householdId, seriesId, series, occurrences})`, optional: asked
   * with the series and the dates as this op leaves them, before anything is
   * journaled or written; a throw refuses the op with nothing written (the
   * planner on the series refuses an op whose program it could not show).
   */
  constructor({ series, occurrences, journal, clock, serialization, logger = console, beforeCommit = null }) {
    if (!isSeriesRepository(series) || !isOccurrenceRepository(occurrences) || !isJournal(journal) || !isClock(clock) || typeof serialization?.run !== 'function') {
      throw new Error('ApplyCommands dependencies required');
    }
    Object.assign(this, { series, occurrences, journal, clock, serialization, logger, beforeCommit });
  }

  /** `{householdId, seriesId, opId, commands}` → `{opId, replayed, results}`. */
  execute(input) {
    return this.serialization.run({ householdId: input.householdId, seriesId: input.seriesId }, () => this.applyWithin(input));
  }

  /**
   * Finishes every interrupted op of a series (at boot), oldest first. One
   * that fails is logged and left (a refused one is journaled `failed` and
   * never tried again); the rest still run. Returns the op ids finished.
   */
  resume({ householdId, seriesId }) {
    return this.serialization.run({ householdId, seriesId }, async () => {
      const finished = [];
      for (const opId of await this.journal.unfinished()) {
        const records = await this.journal.find(opId);
        if (!records.some((record) => record.seriesId === seriesId && record.householdId === householdId)) continue;
        try {
          await this.applyWithin({ householdId, seriesId, opId, commands: [] });
          finished.push(opId);
        } catch (error) {
          if (!isValidationError(error)) {
            this.logger.error?.('agenda.command.resume_failed', { seriesId, opId, code: error.code ?? null, message: error.message });
          }
        }
      }
      return finished;
    });
  }

  /**
   * `execute` for a caller already inside the series' serialisation (Undo, ChangeRecurrence, PromoteOneOff).
   * `meta` (`{actor, device, said}`, each optional) is journaled on the op's records for display only:
   * who made the change, from where, and the planner's own words for it. It is never read back.
   */
  async applyWithin({ householdId, seriesId, opId, commands = [], removeDefaults = false, meta = null }) {
    if (typeof opId !== 'string' || !OP_ID.test(opId)) throw refuse('invalid_op_id', 'Invalid op id', 'opId', opId);
    const records = await this.journal.find(opId);
    if (records.length) return this.#finish({ householdId, seriesId, opId, records });
    if (!Array.isArray(commands) || !commands.length) throw refuse('invalid_command', 'An op needs commands', 'commands', commands);

    const now = this.clock();
    const shown = metaOf(meta);
    const session = await this.#session({ householdId, seriesId, now });
    await this.#prepare(session, commands);
    const applied = commands.map((command, index) => ({ index, ...this.#applyOne(session, command, index) }));
    if (typeof this.beforeCommit === 'function') {
      const changedDates = [...session.loaded.values()].filter((target) => target.kind === 'occurrence').map((target) => target.aggregate);
      await this.beforeCommit({ householdId, seriesId, series: session.loaded.get(SERIES).aggregate, occurrences: changedDates });
    }
    for (const entry of applied) {
      const target = session.loaded.get(entry.aggregate);
      await this.journal.append({
        householdId, seriesId, opId, index: entry.index, aggregate: entry.aggregate, state: 'pending',
        command: entry.command, inverse: entry.inverse, ...shown,
        fragment: { key: entry.fragment, value: target.aggregate.fragment(entry.fragment) },
        expectedVersion: target.version, result: entry.result,
      });
    }
    let savedAny = false;
    for (const aggregate of new Set(applied.map((entry) => entry.aggregate))) {
      const target = session.loaded.get(aggregate);
      const entries = applied.filter((entry) => entry.aggregate === aggregate);
      let resultingVersion;
      try {
        resultingVersion = await this.#save({ householdId, target, removeDefaults });
      } catch (error) {
        // Refused before anything was written: the op ends failed. After a save, resume finishes it.
        if (error.code === 'stale_version' && !savedAny) {
          await this.#fail({ opId, seriesId, pending: latestByIndex(await this.journal.find(opId)), error });
        }
        throw error;
      }
      savedAny = true;
      for (const entry of entries) {
        await this.journal.append({
          householdId, seriesId, opId, index: entry.index, aggregate, state: 'applied',
          command: entry.command, inverse: entry.inverse, ...shown,
          fragment: { key: entry.fragment, value: target.aggregate.fragment(entry.fragment) },
          expectedVersion: target.version, resultingVersion, result: entry.result,
        });
      }
    }
    return { opId, replayed: false, results: applied.map((entry) => entry.result) };
  }

  /** Replays a finished op, or finishes an interrupted one from its records. */
  async #finish({ householdId, seriesId, opId, records }) {
    const latest = latestByIndex(records);
    const failed = latest.find((record) => record.state === 'failed');
    if (failed) throw refuse(failed.error?.code ?? 'op_failed', failed.error?.message ?? 'This change was refused', failed.error?.field ?? 'opId', failed.error?.value ?? opId);
    const pending = latest.filter((record) => record.state === 'pending');
    if (pending.length) {
      const now = this.clock();
      const session = await this.#session({ householdId, seriesId, now });
      const groups = new Map();
      for (const record of pending) groups.set(record.aggregate, [...(groups.get(record.aggregate) ?? []), record]);
      for (const [aggregate, group] of groups) {
        let target = await this.#load(session, aggregate);
        const landed = group.every((record) => stableJson(target.aggregate.fragment(record.fragment.key)) === stableJson(record.fragment.value));
        let resultingVersion = target.version;
        const done = [];
        if (landed) {
          for (const record of group) done.push({ ...record, inverse: record.inverse, result: record.result });
        } else {
          try {
            for (const record of group) {
              const out = this.#applyOne(session, record.command, record.index);
              done.push({ ...record, inverse: out.inverse, result: out.result });
            }
          } catch (error) {
            if (!isValidationError(error)) throw error;
            await this.#fail({ opId, seriesId, pending: latestByIndex(await this.journal.find(opId)).filter((record) => record.state === 'pending'), error });
            throw error;
          }
          target = session.loaded.get(aggregate);
          resultingVersion = await this.#save({ householdId, target });
        }
        for (const record of done) {
          await this.journal.append({
            ...record, state: 'applied',
            fragment: { key: record.fragment.key, value: target.aggregate.fragment(record.fragment.key) },
            resultingVersion,
          });
        }
      }
      const finished = latestByIndex(await this.journal.find(opId));
      return { opId, replayed: false, resumed: true, results: finished.map((record) => record.result) };
    }
    return { opId, replayed: true, results: latest.map((record) => record.result) };
  }

  /** Ends a refused op: each unfinished command journaled `failed` with the refusal, and the op logged. */
  async #fail({ opId, seriesId, pending, error }) {
    const refusal = { code: error.code ?? null, message: error.message, field: error.field ?? null, value: error.value ?? null };
    for (const record of pending) await this.journal.append({ ...record, state: 'failed', error: refusal });
    this.logger.warn?.('agenda.command.op_failed', { seriesId, opId, code: refusal.code, field: refusal.field, commands: pending.length });
  }

  async #session({ householdId, seriesId, now }) {
    const series = await this.series.get({ householdId, seriesId });
    const today = localDateOf(now, series.recurrence.timezone);
    const open = await this.occurrences.listOpen({ householdId, seriesId });
    const loaded = new Map();
    loaded.set(SERIES, { kind: SERIES, aggregate: series, version: series.version, touched: false });
    return { householdId, seriesId, now, today, series, open, loaded, bonuses: new Map() };
  }

  /** The aggregate as stored (a missing date reads as planned); never anything assumed about it. */
  async #load(session, aggregate) {
    if (session.loaded.has(aggregate)) return session.loaded.get(aggregate);
    const occurrenceId = OccurrenceId.parse(aggregate, { seriesId: session.seriesId });
    const occurrence = await this.occurrences.get({ householdId: session.householdId, occurrenceId });
    const target = { kind: 'occurrence', aggregate: occurrence, version: occurrence.version };
    session.loaded.set(aggregate, target);
    return target;
  }

  /** The stored occurrences as they stand in this session (the open set, with this batch's changes). */
  #stored(session) {
    const byId = new Map(session.open.map((occurrence) => [occurrence.id.toString(), occurrence]));
    for (const [key, target] of session.loaded) if (target.kind === 'occurrence') byId.set(key, target.aggregate);
    return [...byId.values()];
  }

  /** The aggregate key a command names: `series`, an occurrence id, or the bonus an earlier command added. */
  #aggregateOf(session, command, index) {
    const named = command.aggregate;
    if (named === SERIES) return SERIES;
    if (named && typeof named === 'object') {
      const created = Number.isInteger(named.bonusOf) && named.bonusOf < index ? session.bonuses.get(named.bonusOf) : undefined;
      if (!created) throw refuse('invalid_command', 'A command can only name a bonus added earlier in the same change', 'aggregate', named);
      return created;
    }
    return OccurrenceId.parse(String(named), { seriesId: session.seriesId }).toString();
  }

  /** Whether a date is a meeting: stored, added in this change, or named by a meeting-day rule. */
  #isMeeting(session, target) {
    const occurrence = target.aggregate;
    if (target.version > 0 || occurrence.origin === 'extra') return true;
    if (occurrence.id.sequence) return false;
    const { recurrence } = session.series;
    return recurrence.produces(occurrence.id.date) || recurrence.matchesSupersededRule(occurrence.id.date);
  }

  /** A date's parameters, stamped with the type of the item they are for when they carry none. */
  #stamped(session, target, body) {
    const parameters = body.change?.parameters;
    if (body.type !== 'changeItem' || !parameters || typeof parameters !== 'object' || parameters.itemType || typeof parameters.toPlain === 'function') return body;
    const itemId = String(body.itemId);
    let itemType = null;
    let schemaVersion = 0;
    const oneOff = target.aggregate.oneOffItems.find((item) => item.id.toString() === itemId);
    if (oneOff) itemType = oneOff.itemType;
    else {
      const template = session.series.item(session.series.canonicalItemId(itemId));
      itemType = template?.itemType ?? null;
      if (itemType && template.defaults.itemType === itemType) schemaVersion = template.defaults.schemaVersion;
    }
    if (!itemType) return body;
    return { ...body, change: { ...body.change, parameters: { schemaVersion, ...parameters, itemType } } };
  }

  /** Applies one command in memory; returns `{aggregate, command, inverse, fragment, result}`. */
  #applyOne(session, command, index) {
    if (!command || typeof command !== 'object') throw refuse('invalid_command', 'Invalid command', 'command', command);
    const ctx = { today: session.today };
    if (command.type === 'addBonus') {
      const out = this.#addBonus(session, command);
      session.bonuses.set(index, out.aggregate);
      return out;
    }
    const aggregate = this.#aggregateOf(session, command, index);
    let body = { ...command };
    delete body.aggregate;
    const target = session.loaded.get(aggregate);
    if (!target) throw new Error(`aggregate ${aggregate} not loaded`);
    if (target.kind === 'occurrence' && !this.#isMeeting(session, target)) {
      throw refuse('not_a_meeting', 'There is no meeting on that date', 'aggregate', aggregate);
    }
    if (target.kind === 'occurrence') body = this.#stamped(session, target, body);
    if (target.kind === 'occurrence' && SCHEDULE_CHANGES.has(body.type)) {
      const change = body.type === 'move'
        ? { kind: 'move', occurrence: target.aggregate, to: LocalDate.from(body.to) }
        : { kind: 'unskip', occurrence: target.aggregate };
      const collision = AgendaCalendar.collides({ seriesId: session.seriesId, recurrence: session.series.recurrence, stored: this.#stored(session), change, now: session.now });
      if (collision) throw refuse(collision.code, collision.message, 'occurrence', collision.occurrenceId?.toString() ?? target.aggregate.id.toString());
    }
    const out = target.aggregate.apply(body, ctx);
    target.touched = true;
    return { aggregate, command: { ...out.command, aggregate }, inverse: { ...out.inverse, aggregate }, fragment: out.fragment, result: out.result };
  }

  #addBonus(session, command) {
    const date = LocalDate.from(command.date);
    if (date.compare(session.today) < 0) throw refuse('bonus_into_past', 'A meeting cannot be added in the past', 'date', date.toString());
    const id = command.occurrenceId
      ? OccurrenceId.parse(command.occurrenceId, { seriesId: session.seriesId })
      : AgendaCalendar.nextSequence({ seriesId: session.seriesId, recurrence: session.series.recurrence, stored: this.#stored(session), date });
    const aggregate = id.toString();
    const basis = command.basis ?? 'template';
    const existing = session.loaded.get(aggregate);
    if (existing && !existing.aggregate.isDefault()) {
      throw refuse('date_taken', 'Another meeting already has that id', 'occurrence', aggregate);
    }
    const occurrence = Occurrence.extra(id, { basis });
    session.loaded.set(aggregate, { kind: 'occurrence', aggregate: occurrence, version: existing?.version ?? 0, touched: true });
    return {
      aggregate,
      command: { type: 'addBonus', date: date.toString(), basis, occurrenceId: aggregate },
      inverse: { type: 'skip', aggregate },
      fragment: 'origin',
      result: { occurrenceId: aggregate },
    };
  }

  /** Loads every aggregate a batch names, before any command runs. */
  async #prepare(session, commands) {
    for (const command of commands) {
      if (command?.type === 'addBonus' && !command.occurrenceId) continue;
      const aggregate = command?.type === 'addBonus' ? command.occurrenceId : command?.aggregate;
      if (aggregate === SERIES || (aggregate && typeof aggregate === 'object')) continue;
      await this.#load(session, OccurrenceId.parse(String(aggregate), { seriesId: session.seriesId }).toString());
    }
  }

  /** `removeDefaults`: a date put back to its default is removed (a carried meeting day and its undo). */
  async #save({ householdId, target, removeDefaults = false }) {
    if (target.kind === SERIES) return this.series.save({ householdId, series: target.aggregate, expectedVersion: target.version });
    return this.occurrences.save({ householdId, occurrence: target.aggregate, expectedVersion: target.version, ...(removeDefaults ? { removeDefault: true } : {}) });
  }
}
