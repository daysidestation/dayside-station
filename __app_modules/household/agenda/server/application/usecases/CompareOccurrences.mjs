/**
 * The side-by-side check of Phase 8: every planner and screen read resolves
 * its open dates a second time through the target model, from the legacy
 * program translated in memory (`programToSeries`) and `ResolveOccurrence`,
 * and compares the two. Held dates are not compared: held reads stay on the
 * legacy history until Phase 9 (amendment of 2026-12-15).
 *
 * Compared per open date, on what a screen shows: skipped, the date it meets
 * on, the items in order, and per item its title, label, target, action,
 * state and play options; and the people present (as a set: the legacy list
 * keeps program order, the new one standing first). Flags are not compared.
 *
 * A difference is logged as `agenda.occurrence.diff` at most once per series,
 * date and surface for each distinct difference, so planner and TV polling
 * cannot flood the log; a date that agrees is logged once (and again after
 * a difference) as `agenda.occurrence.same`, so a quiet log proves the check ran. A read only: it never writes and never throws
 * into its caller (a failure is logged as `agenda.occurrence.compare_failed`).
 */
import { Series } from '../../domain/entities/Series.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { localDateOf } from '../../domain/value-objects/LocalDate.mjs';
import { programToSeries } from '../../domain/services/programToSeries.mjs';
import { ResolveOccurrence } from './ResolveOccurrence.mjs';
import { personPresent } from '../../../portable/presence.mjs';

const SHOWN = ['title', 'label', 'target', 'action', 'state', 'options'];
const NOT_OPTIONS = new Set(['input', 'action', 'title', 'label', 'uid', 'active']);

function sortedObject(value) {
  return Object.fromEntries(Object.entries(value ?? {}).sort(([a], [b]) => a.localeCompare(b)));
}

/** A legacy list item (a resolved table row's item, or a written list item) as compared. */
export function legacyShown({ itemId, title, label = null, item = {}, state }) {
  const options = {};
  for (const [key, value] of Object.entries(item)) if (!NOT_OPTIONS.has(key) && value !== undefined) options[key] = value;
  return {
    itemId,
    title: item.title ?? title,
    label: item.label ?? label ?? null,
    target: item.input ?? null,
    action: item.action ?? null,
    state,
    options: sortedObject(options),
  };
}

/** A resolved item of the target model as compared. */
export function seriesShown(entry) {
  return {
    itemId: entry.itemId,
    title: entry.title,
    label: entry.label ?? null,
    target: entry.target ?? null,
    action: entry.action ?? null,
    state: entry.state,
    options: sortedObject(entry.options),
  };
}

/** The differences between two compared dates; empty when they agree. */
export function diffDate(legacy, series) {
  const diff = {};
  if (legacy.skipped !== series.skipped) diff.skipped = { legacy: legacy.skipped, series: series.skipped };
  if (legacy.heldOn !== series.heldOn) diff.heldOn = { legacy: legacy.heldOn, series: series.heldOn };
  if (!legacy.skipped && !series.skipped) {
    const old = new Map(legacy.items.map((item) => [item.itemId, item]));
    const now = new Map(series.items.map((item) => [item.itemId, item]));
    const missing = [...old.keys()].filter((key) => !now.has(key));
    const extra = [...now.keys()].filter((key) => !old.has(key));
    const changed = [];
    for (const [itemId, item] of old) {
      const other = now.get(itemId);
      if (!other) continue;
      for (const field of SHOWN) {
        if (JSON.stringify(item[field]) !== JSON.stringify(other[field])) changed.push({ itemId, field, legacy: item[field], series: other[field] });
      }
    }
    const order = (list) => list.map((item) => item.itemId).filter((key) => old.has(key) && now.has(key));
    if (missing.length) diff.missing = missing;
    if (extra.length) diff.extra = extra;
    if (changed.length) diff.changed = changed;
    if (JSON.stringify(order(legacy.items)) !== JSON.stringify(order(series.items))) diff.order = { legacy: order(legacy.items), series: order(series.items) };
  }
  if (legacy.participants && series.participants) {
    const a = new Set(legacy.participants);
    const b = new Set(series.participants);
    const absent = [...a].filter((ref) => !b.has(ref)).sort();
    const added = [...b].filter((ref) => !a.has(ref)).sort();
    if (absent.length || added.length) diff.participants = { onlyInLegacy: absent, onlyInSeries: added };
  }
  if (series.notAMeeting) diff.notAMeeting = true;
  return diff;
}

/** The people present on a legacy date, as refs (a nameless seat has none). */
export function legacyParticipants(program, date) {
  return (program.people ?? [])
    .filter((entry) => entry.person && personPresent(entry, date))
    .map((entry) => `${entry.person.kind}:${entry.person.id}`);
}

export class CompareOccurrences {
  /**
   * @param {object} [deps.clock]  now, for the daily heartbeat
   * @param {string} [deps.timezone]  the household's, for the heartbeat's day
   */
  constructor({ logger = console, clock = () => new Date(), timezone = 'UTC' } = {}) {
    this.logger = logger;
    this.clock = clock;
    this.timezone = timezone;
    // `household|series|date|surface` -> the day `same` was last logged (the heartbeat)
    this.sameOn = new Map();
    this.resolver = new ResolveOccurrence();
    // `household|series|date|surface` -> the signature last logged (null: same)
    this.logged = new Map();
  }

  /**
   * The target model's open dates for a legacy program, in memory:
   * `{series, program, dates, held, sequences}` → `{series (aggregate), byDate: Map(date → compared), diagnostics}`.
   * `held`: legacy row id → the value it last played at a held date.
   */
  translate({ series: legacySeries, program, dates, held = {}, sequences = {} }) {
    const translated = programToSeries({ series: legacySeries, program, from: dates[0] ?? null });
    const series = Series.fromPlain(translated.series);
    // Held cursors from the legacy held lists ({played} shape). A repeating
    // item's own value is not a position: the legacy resolver starts it fresh.
    const played = {};
    for (const [rowId, value] of Object.entries(held ?? {})) {
      if (value === undefined || value === null) continue;
      const repeats = (program.rows?.[rowId]?.rule?.kind ?? 'repeat') === 'repeat';
      played[rowId] = { value, cursor: repeats ? null : value };
    }
    const occurrences = dates.map((date) => {
      const plain = translated.occurrences.get(date);
      return plain ? Occurrence.fromPlain(plain) : Occurrence.planned(OccurrenceId.of(series.id, date));
    });
    const resolved = this.resolver.resolveInOrder({ series, occurrences, played, sequences });
    const byDate = new Map();
    resolved.forEach((entry, index) => {
      const date = dates[index];
      const occurrence = occurrences[index];
      byDate.set(date, {
        date,
        skipped: occurrence.status === 'skipped',
        heldOn: entry.effectiveDate.toString(),
        notAMeeting: !series.recurrence.produces(date),
        items: entry.items.map(seriesShown),
        participants: entry.participants.map((person) => person.ref),
      });
    });
    return { series, byDate, diagnostics: translated.diagnostics };
  }

  /**
   * Compare the planner's resolved open columns.
   * `{householdId, seriesId, series, program, columns: [{date, skipped, heldOn, rows}], held, sequences}`.
   * Returns `{byDate, diffs}` (diffs: date → diff), or null when the check failed.
   */
  comparePlanner({ householdId, seriesId, series, program, columns, held, sequences }) {
    try {
      const open = columns.filter((column) => !column.held);
      if (!open.length) return { byDate: new Map(), diffs: new Map() };
      const { series: aggregate, byDate, diagnostics } = this.translate({ series, program, dates: open.map((column) => column.date), held, sequences });
      const diffs = new Map();
      for (const column of open) {
        const legacy = {
          date: column.date,
          skipped: Boolean(column.skipped),
          heldOn: column.heldOn ?? column.date,
          items: (column.rows ?? []).map((row) => legacyShown({
            itemId: aggregate.canonicalItemId(row.rowId),
            title: program.rows?.[row.rowId]?.title,
            label: program.rows?.[row.rowId]?.label,
            item: row.item,
            state: row.state,
          })),
          participants: legacyParticipants(program, column.date),
        };
        const diff = diffDate(legacy, byDate.get(column.date));
        diffs.set(column.date, diff);
        this.report({ householdId, seriesId, date: column.date, surface: 'planner', diff, diagnostics });
      }
      return { byDate, diffs, series: aggregate };
    } catch (error) {
      this.failed({ seriesId, surface: 'planner', error });
      return null;
    }
  }

  /**
   * Compare the written list a screen shows against the target model's date.
   * `{householdId, seriesId, plan, aggregate, compared}`: the written list, and
   * the date as `translate` resolved it.
   */
  compareWritten({ householdId, seriesId, plan, aggregate, compared }) {
    try {
      const items = (plan.list?.sections ?? []).flatMap((section) => section.items ?? []);
      const legacy = {
        date: plan.meeting_on,
        skipped: compared.skipped,
        heldOn: compared.heldOn,
        items: items.map((item) => legacyShown({ itemId: aggregate.canonicalItemId(item.uid), title: item.title, label: item.label, item, state: item.active === false ? 'off' : 'on' })),
        participants: (plan.participants ?? []).filter((entry) => entry.person).map((entry) => `${entry.person.kind}:${entry.person.id}`),
      };
      const diff = diffDate(legacy, compared);
      this.report({ householdId, seriesId, date: plan.meeting_on, surface: 'menu', diff, diagnostics: [] });
      return diff;
    } catch (error) {
      this.failed({ seriesId, surface: 'menu', error });
      return null;
    }
  }

  report({ householdId, seriesId, date, surface, diff, diagnostics }) {
    const same = Object.keys(diff).length === 0;
    const signature = same ? null : JSON.stringify(diff);
    const key = [householdId, seriesId, date, surface].join('|');
    if (same) {
      // A heartbeat: `same` again once a day, so a quiet day is told apart from a check that is not running.
      const day = localDateOf(this.clock(), this.timezone).toString();
      if (this.logged.has(key) && this.logged.get(key) === null && this.sameOn.get(key) === day) return;
      this.logged.set(key, null);
      this.sameOn.set(key, day);
      this.logger.info?.('agenda.occurrence.same', { seriesId, date, surface, day });
      return;
    }
    if (this.logged.get(key) === signature) return;
    this.logged.set(key, signature);
    this.logger.warn?.('agenda.occurrence.diff', { seriesId, date, surface, ...diff, diagnostics: diagnostics.map((entry) => entry.code) });
  }

  failed({ seriesId, surface, error }) {
    const key = `failed|${seriesId}|${surface}|${error.code ?? ''}|${error.message}`;
    if (this.logged.has(key)) return;
    this.logged.set(key, true);
    this.logger.warn?.('agenda.occurrence.compare_failed', { seriesId, surface, code: error.code ?? null, field: error.field ?? null, message: error.message });
  }
}
