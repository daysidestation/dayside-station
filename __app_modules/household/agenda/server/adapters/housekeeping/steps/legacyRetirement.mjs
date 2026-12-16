/**
 * What the Phase 10 retirement steps share (not a step). The legacy tree is
 * `series/<series>/` (program.yml, history.yml, program.digest, plans/,
 * _backups/, journal/, series.yml), with the root `_backups/` and the legacy
 * folders under `_purged/`; nothing in the running code reads any of it.
 *
 * Nothing is deleted at once. The marker step records when this build first
 * ran; every delete waits until a meeting dated after that day (in the
 * series' timezone) has closed (a
 * week's grace for a weekly series, in which reverting the build needs no file
 * put back; a close in the marker's own pass never counts). The wait is
 * expected, so it is never warned of. A household with no series file has no
 * meeting to wait for, so its leftovers go at once. Each delete archives first
 * (`_archive/<step-id>/`, kept indefinitely: `retain: 'forever'`) and is a
 * noop once the files are gone.
 *
 * A legacy series with no series file of its own (`<series>.yml`) is left as
 * it is: its legacy files may be the only copy of it. A step that would touch
 * it stays pending (`orphan_series`), warned of at once and then once a day
 * (`agenda.housekeeping.still_pending`, with the `seriesIds`), and is recorded
 * only when nothing of the legacy tree it removes is left; a series adopted
 * later is retired then.
 */
import { isSeriesId } from '../../../domain/ids.mjs';
import { localDateOf } from '../../../domain/value-objects/LocalDate.mjs';

export const LEGACY_ROOT = 'series';
export const MARKER_STEP = '2026-12-31-series-only-since';
/** Every retirement step keeps its archive: the legacy files have no other copy. */
export const RETAIN = 'forever';
const DATE_FILE = /^(\d{8})(-\d+)?\.yml$/;
const SERIES_FILE = /^(.+)\.yml$/;

/** The series folders under `series/`: their ids. */
export function legacySeriesIds(ctx) {
  return ctx.list(LEGACY_ROOT).filter((entry) => entry.directory && isSeriesId(entry.name)).map((entry) => entry.name);
}

/** The legacy series that have their own series file (`<series>.yml`): the only ones whose legacy files go. */
export function adoptedSeriesIds(ctx) {
  return legacySeriesIds(ctx).filter((seriesId) => ctx.exists(`${seriesId}.yml`));
}

/** The legacy series with no series file: kept, and logged when a delete would have touched them. */
export function orphanSeriesIds(ctx) {
  return legacySeriesIds(ctx).filter((seriesId) => !ctx.exists(`${seriesId}.yml`));
}

/** The household's series, by their series files (`<series>.yml`). */
function currentSeriesIds(ctx) {
  return ctx.listRoot()
    .filter((entry) => !entry.directory && SERIES_FILE.test(entry.name))
    .map((entry) => SERIES_FILE.exec(entry.name)[1])
    .filter((id) => isSeriesId(id));
}

/** One warning per file per pass for a date file that cannot be read; the file is passed over (a later close still counts). */
function unreadable(ctx, rel, error, reason = 'unreadable_date_file') {
  const warned = ctx.passMemo?.get('retire.unreadable') ?? new Set();
  ctx.passMemo?.set('retire.unreadable', warned);
  if (warned.has(rel)) return;
  warned.add(rel);
  ctx.skip(rel, reason, { code: error.code ?? null });
}

/**
 * The marker's date (yyyymmdd) in the series' timezone, or null (warned once a
 * pass) when the series file or its timezone cannot be read: that series then
 * starts nothing, which only waits longer.
 */
function markerDay(ctx, seriesId, since) {
  const rel = `${seriesId}.yml`;
  let timezone;
  try {
    timezone = ctx.readYaml(rel)?.recurrence?.timezone;
  } catch (error) {
    unreadable(ctx, rel, error, 'unreadable_series_file');
    return null;
  }
  try {
    if (typeof timezone !== 'string' || !timezone) throw Object.assign(new Error('No timezone'), { code: 'no_timezone' });
    return localDateOf(since, timezone).toString().replaceAll('-', '');
  } catch (error) {
    unreadable(ctx, rel, error, 'invalid_timezone');
    return null;
  }
}

/**
 * Null once a meeting dated after the marker's day has closed after the marker
 * ran (or when the household has no series to wait for); otherwise the step's
 * expected `pending` answer.
 */
export function waitForClosedMeeting(ctx) {
  const since = ctx.completedAt(MARKER_STEP);
  if (!since) return { outcome: 'pending', reason: 'not_marked', expected: true };
  const sinceMs = Date.parse(since);
  const series = currentSeriesIds(ctx);
  if (!series.length) {
    ctx.log.info?.('agenda.housekeeping.pending', { stepId: ctx.stepId, reason: 'no_series_to_wait_for', since, waiting: false });
    return null;
  }
  for (const seriesId of series) {
    if (!ctx.exists(seriesId)) continue;
    // The marker's day where the series meets: its date files are named by local dates.
    const sinceDay = markerDay(ctx, seriesId, since);
    if (!sinceDay) continue;
    for (const { name, directory } of ctx.list(seriesId)) {
      const date = DATE_FILE.exec(name);
      // A meeting on the marker's own day (or before) was not held on this build from the start.
      if (directory || !date || date[1] <= sinceDay) continue;
      const rel = `${seriesId}/${name}`;
      let document;
      try {
        document = ctx.readYaml(rel);
      } catch (error) {
        unreadable(ctx, rel, error);
        continue;
      }
      if (Date.parse(document?.closed?.at ?? '') > sinceMs) return null;
    }
  }
  ctx.log.info?.('agenda.housekeeping.pending', { stepId: ctx.stepId, reason: 'no_meeting_closed_since', since });
  return { outcome: 'pending', reason: 'no_meeting_closed_since', expected: true };
}

/**
 * Removes each of `paths` that exists (archived first), once a meeting has
 * closed since the marker. `orphans`: legacy series left as they are; while
 * any is left the step stays pending, reminded of daily. `beforeRemove(present)`
 * runs once the wait is over, right before the removals.
 */
export async function removeAfterWait(ctx, paths, { orphans = [], beforeRemove = null } = {}) {
  const present = paths.filter((rel) => ctx.exists(rel));
  if (!present.length && !orphans.length) return { outcome: 'noop' };
  const waiting = waitForClosedMeeting(ctx);
  if (waiting) return waiting;
  if (present.length && beforeRemove) await beforeRemove(present);
  for (const rel of present) ctx.remove(rel);
  if (orphans.length) {
    return { outcome: 'pending', reason: 'orphan_series', expected: true, remind: 'daily', details: { seriesIds: orphans } };
  }
  return { outcome: present.length ? 'done' : 'noop' };
}
