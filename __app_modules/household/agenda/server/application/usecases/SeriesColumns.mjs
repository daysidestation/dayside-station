/**
 * The open dates as the stored series has them, in the shape the planner
 * table and the list resolver read (a resolved table column): each open
 * column is the series' resolution of its date (OccurrenceResolver over the
 * series and the occurrence). When the series cannot be read (logged once per
 * error) the column resolved from the program projection stands.
 *
 * An item the series shows as the projected program does keeps the resolved
 * row as it is (its flags and source included); where they differ the series
 * wins. What only a date has shows on that date: one-off items (`oneOff`, by
 * their own id, after the items they were placed with), a hidden item
 * (`state: 'off'`, `hidden`), its own start time (`displayStart`) and title.
 * Every row of an open column names its series item (`itemId`: the item's
 * slug, or a one-off item's own id), which is what a date's own change is
 * addressed to.
 *
 * `held` is the held values of the closed occurrences, read as cursors (a
 * repeating item starts fresh).
 *
 * Bonus meetings (Phase 9): asked with `bonuses: {from?, through}`, each open
 * extra meeting meeting in that range is a column of its own (`bonus: true`,
 * `occurrenceId`, `basis`), in date order among the others (a same-day bonus
 * after its date's meeting), resolved from the series alone: the program has
 * no such date. Its series items carry their planner row ids, so a written
 * list puts each in its section with its setup. A template bonus walks the
 * rotations on, as the model says, so the dates after it read on from it. A
 * bonus column that cannot be read is left out, never written empty.
 */
import { OccurrenceId } from '../../domain/ids.mjs';
import { AgendaCalendar } from '../../domain/services/AgendaCalendar.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { ResolveOccurrence } from './ResolveOccurrence.mjs';

const NOT_OPTIONS = new Set(['input', 'action', 'title', 'label', 'uid', 'active']);

function sortedObject(value) {
  return Object.fromEntries(Object.entries(value ?? {}).sort(([a], [b]) => a.localeCompare(b)));
}

/** A resolved table row's item as shown, for telling whether the series says the same. */
function legacyShown({ itemId, title, label = null, item = {}, state }) {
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

/** A resolved series item as shown. */
function seriesShown(entry) {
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

/** A closed date's own facts (its picks, its hidden items) as if it were still open. */
function asOpen(occurrence) {
  const { closed, held, launchedAt, ...open } = occurrence.toPlain();
  return Occurrence.fromPlain({ ...open, status: open.status === 'held' ? 'planned' : open.status });
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function seriesItem(entry) {
  const item = { ...(entry.options ?? {}) };
  if (entry.target !== null && entry.target !== undefined && entry.state !== 'off') item.input = entry.target;
  if (entry.action) item.action = entry.action;
  return item;
}

export class SeriesColumns {
  #reported = new Set();

  constructor({ series, occurrences, logger = console }) {
    if (!series?.get || !occurrences?.get) throw new Error('SeriesColumns dependencies required');
    Object.assign(this, { series, occurrences, logger });
    this.resolver = new ResolveOccurrence();
  }

  /**
   * The open bonus meetings of a series (open extras), by the date they meet
   * on: `{occurrenceId, date, sequence, heldOn, closesAt, skipped, title}`.
   * None unless the stored series is read (the series flag, and not stood down).
   */
  async openBonuses(ids) {

    try {
      const aggregate = await this.series.get(ids);
      return (await this.bonusesOf(ids))
        .map((occurrence) => ({
          occurrenceId: occurrence.id.toString(),
          date: occurrence.id.date,
          sequence: occurrence.id.sequence,
          heldOn: occurrence.effectiveDate.toString(),
          closesAt: AgendaCalendar.closesAt(aggregate.recurrence, occurrence.effectiveDate),
          skipped: occurrence.status === 'skipped',
          title: occurrence.title,
        }));
    } catch (error) {
      this.report(ids, 'agenda.occurrence.series_read_failed', error);
      return [];
    }
  }

  /** Open extras, by effective date then sequence. */
  async bonusesOf(ids) {
    const open = await this.occurrences.listOpen({ householdId: ids.householdId, seriesId: ids.seriesId, invalid: [] });
    return open.filter((occurrence) => occurrence.origin === 'extra')
      .sort((a, b) => a.effectiveDate.compare(b.effectiveDate) || a.id.sequence - b.id.sequence);
  }

  /** The columns with a placeholder for each bonus in range, in the order they meet. */
  async withBonusColumns(ids, columns, range) {
    if (!range) return { columns, stored: new Map() };
    const stored = new Map();
    const placed = [...columns];
    for (const occurrence of await this.bonusesOf(ids)) {
      const day = occurrence.effectiveDate.toString();
      if ((range.from && day < range.from) || (range.through && day > range.through)) continue;
      const occurrenceId = occurrence.id.toString();
      stored.set(occurrenceId, occurrence);
      const column = { date: occurrence.id.date, occurrenceId, bonus: true, basis: occurrence.basis, skipped: false, heldOn: day, rows: [] };
      const at = placed.findIndex((other) => (other.heldOn ?? other.date) > day);
      placed.splice(at < 0 ? placed.length : at, 0, column);
    }
    return { columns: placed, stored };
  }

  /**
   * `{ids, program, columns, held, sequences, bonuses?}` → the open columns as
   * the series reads them; with `bonuses` ({from?, through}), the bonus
   * meetings in that range among them.
   */
  async overlay({ ids, program, columns: given, held = {}, sequences = {}, bonuses = null }) {
    // No open regular date left (that day's meeting closed): a further meeting on it still gets its column.
    if (!given?.length && !bonuses) return given;
    try {
      const aggregate = await this.series.get(ids);
      const { columns, stored } = await this.withBonusColumns(ids, given, bonuses);
      const occurrences = await Promise.all(columns.map((column) => (column.bonus ? stored.get(column.occurrenceId) : this.occurrences.get({
        householdId: ids.householdId, occurrenceId: OccurrenceId.of(ids.seriesId, column.date),
      }))));
      const played = {};
      for (const [rowId, value] of Object.entries(held ?? {})) {
        if (value === undefined || value === null) continue;
        const repeats = (program.rows?.[rowId]?.rule?.kind ?? 'repeat') === 'repeat';
        played[rowId] = { value, cursor: repeats ? null : value };
      }
      // A closed date among these columns keeps its legacy column, which the program resolved as
      // open; it is stepped through as open too, so the dates after it advance as the legacy ones do.
      const stepped = occurrences.map((occurrence) => (occurrence.isClosed && occurrence.status !== 'skipped' ? asOpen(occurrence) : occurrence));
      const resolved = this.resolver.resolveInOrder({ series: aggregate, occurrences: stepped, played, sequences });
      // Column by column: a date the series cannot show as the program does (a closed one) keeps its legacy column.
      // A bonus has no legacy column: one that cannot be read is left out.
      return columns.map((column, index) => {
        if (occurrences[index].isClosed) return column;
        try {
          return this.column({ program, aggregate, column, resolved: resolved[index], occurrence: occurrences[index] });
        } catch (error) {
          this.report(ids, 'agenda.occurrence.series_read_failed', { ...error, code: error.code, message: error.message, field: error.field, date: column.occurrenceId ?? column.date });
          return column.bonus ? null : column;
        }
      }).filter(Boolean);
    } catch (error) {
      this.report(ids, 'agenda.occurrence.series_read_failed', error);
      return given;
    }
  }

  /** One line per series and distinct cause. */
  report(ids, event, error) {
    const key = `${event}|${ids.seriesId}|${error.code ?? ''}|${error.message}`;
    if (this.#reported.has(key)) return;
    this.#reported.add(key);
    this.logger.warn?.(event, { seriesId: ids.seriesId, code: error.code ?? null, field: error.field ?? null, message: error.message, ...(error.date ? { date: error.date } : {}) });
  }

  column({ program, aggregate, column, resolved, occurrence }) {
    const skipped = occurrence.status === 'skipped';
    const heldOn = resolved.effectiveDate.toString();
    const own = {};
    if (occurrence.displayStart) own.displayStart = occurrence.displayStart;
    if (occurrence.title) own.title = occurrence.title;
    if (skipped) return { ...column, skipped: true, heldOn, rows: [], ...own };
    const legacyRows = new Map((column.skipped ? [] : column.rows).map((row) => [aggregate.canonicalItemId(row.rowId), row]));
    // A bonus's series items under their planner rows (the program's row id an item is aliased from).
    const plannerRow = new Map(Object.entries(aggregate.itemAliases ?? {}).filter(([rowId]) => program.rows?.[rowId]).map(([rowId, slug]) => [slug, rowId]));
    const rows = [];
    for (const entry of resolved.items) {
      const row = legacyRows.get(entry.itemId);
      legacyRows.delete(entry.itemId);
      if (row && entry.state !== 'hidden') {
        const old = legacyShown({ itemId: entry.itemId, title: program.rows?.[row.rowId]?.title, label: program.rows?.[row.rowId]?.label, item: row.item, state: row.state });
        if (same(old, seriesShown(entry))) {
          rows.push({ ...row, itemId: entry.itemId });
          continue;
        }
      }
      const hidden = entry.state === 'hidden';
      const written = {
        rowId: row?.rowId ?? (entry.scope === 'occurrence' ? entry.itemId : plannerRow.get(entry.itemId) ?? entry.itemId),
        itemId: entry.itemId,
        state: hidden ? 'off' : entry.state,
        item: seriesItem(entry),
        source: row?.source ?? entry.source,
        flags: row?.flags ?? [],
      };
      if (hidden) written.hidden = true;
      if (!row) Object.assign(written, { oneOff: entry.scope === 'occurrence', title: entry.title, ...(entry.label ? { label: entry.label } : {}), section: entry.section });
      if (!row && program.rows?.[written.rowId]) {
        // A bonus's series item: it is the planner's row, shown as the row is.
        delete written.title;
        delete written.label;
      }
      rows.push(written);
    }
    if (legacyRows.size) {
      const error = new Error('The series does not list every program item');
      error.code = 'series_missing_item';
      error.field = [...legacyRows.values()].map((row) => row.rowId).join(',');
      throw error;
    }
    return { ...column, skipped: false, heldOn, rows, ...own };
  }
}
