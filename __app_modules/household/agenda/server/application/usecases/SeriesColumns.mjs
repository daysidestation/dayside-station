/**
 * Phase 8 cutover: the open dates as the series files have them, in the
 * shape the planner table and the list writer read (a legacy resolved
 * column). Under the materializer flag `series` each open column is the
 * series' resolution of its date (OccurrenceResolver over the series and
 * the date file); otherwise, or when the series cannot be read (logged once
 * per error), the legacy column stands.
 *
 * The program is kept in step with the series (SyncSeriesFromProgram), so an
 * item the series shows as the program does keeps the legacy row as it is
 * (its flags and source included); where they differ the series wins. What
 * only a date has shows on that date: one-off items (`oneOff`, by their own
 * id, after the items they were placed with), a hidden item (`state: 'off'`,
 * `hidden`), its own start time (`displayStart`) and title. Every row of an
 * open column names its series item (`itemId`: the item's slug, or a one-off
 * item's own id), which is what a date's own change is addressed to.
 *
 * `held` is the held values as the `held_reads` setting reads them (the legacy
 * history, or the closed date files after the Phase 9 switch), read as
 * cursors (a repeating item starts fresh).
 */
import { OccurrenceId } from '../../domain/ids.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { ResolveOccurrence } from './ResolveOccurrence.mjs';
import { legacyShown, seriesShown } from './CompareOccurrences.mjs';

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

  /** `syncState`: a series whose last sync failed stands down to the program until one succeeds. */
  constructor({ series, occurrences, materializer, syncState = null, logger = console }) {
    if (!series?.get || !occurrences?.get || typeof materializer !== 'function') throw new Error('SeriesColumns dependencies required');
    Object.assign(this, { series, occurrences, materializer, syncState, logger });
    this.resolver = new ResolveOccurrence();
  }

  /** `{ids, program, columns, held, sequences}` → the open columns as the series reads them. */
  async overlay({ ids, program, columns, held = {}, sequences = {} }) {
    if (!columns?.length || this.materializer() !== 'series') return columns;
    if (this.syncState?.stoodDown(ids)) {
      this.report(ids, 'agenda.occurrence.series_stood_down', { code: 'sync_failed', message: 'The last sync failed' });
      return columns;
    }
    try {
      const aggregate = await this.series.get(ids);
      const occurrences = await Promise.all(columns.map((column) => this.occurrences.get({
        householdId: ids.householdId, occurrenceId: OccurrenceId.of(ids.seriesId, column.date),
      })));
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
      this.#reported.delete(`agenda.occurrence.series_stood_down|${ids.seriesId}|sync_failed|The last sync failed`);
      // Column by column: a date the series cannot show as the program does (a closed one) keeps its legacy column.
      return columns.map((column, index) => {
        if (occurrences[index].isClosed) return column;
        try {
          return this.column({ program, aggregate, column, resolved: resolved[index], occurrence: occurrences[index] });
        } catch (error) {
          this.report(ids, 'agenda.occurrence.series_read_failed', { ...error, code: error.code, message: error.message, field: error.field, date: column.date });
          return column;
        }
      });
    } catch (error) {
      this.report(ids, 'agenda.occurrence.series_read_failed', error);
      return columns;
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
        rowId: row?.rowId ?? entry.itemId,
        itemId: entry.itemId,
        state: hidden ? 'off' : entry.state,
        item: seriesItem(entry),
        source: row?.source ?? entry.source,
        flags: row?.flags ?? [],
      };
      if (hidden) written.hidden = true;
      if (!row) Object.assign(written, { oneOff: entry.scope === 'occurrence', title: entry.title, ...(entry.label ? { label: entry.label } : {}), section: entry.section });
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
