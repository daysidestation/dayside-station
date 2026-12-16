/**
 * What the Phase 10 retirement steps share (not a step). The legacy tree is
 * `series/<series>/` (program.yml, history.yml, program.digest, plans/,
 * _backups/, journal/, series.yml), with the root `_backups/` and the legacy
 * folders under `_purged/`; nothing in the running code reads any of it.
 *
 * Nothing is deleted at once. The marker step records when this build first
 * ran; every delete waits until a meeting has closed after that (a week's
 * grace at most for a weekly series, in which reverting the build needs no
 * file put back). The wait is expected, so it is never warned of. Each delete
 * archives first (`_archive/<step-id>/`, kept 30 days) and is a noop once the
 * files are gone.
 */
import { isSeriesId } from '../../../domain/ids.mjs';

export const LEGACY_ROOT = 'series';
export const MARKER_STEP = '2026-12-31-series-only-since';
const DATE_FILE = /^\d{8}(-\d+)?\.yml$/;

/** The series folders under `series/`: their ids. */
export function legacySeriesIds(ctx) {
  return ctx.list(LEGACY_ROOT).filter((entry) => entry.directory && isSeriesId(entry.name)).map((entry) => entry.name);
}

/**
 * Null once a meeting of any series has closed after the marker step ran;
 * otherwise the step's expected `pending` answer.
 */
export function waitForClosedMeeting(ctx) {
  const since = ctx.completedAt(MARKER_STEP);
  if (!since) return { outcome: 'pending', reason: 'not_marked', expected: true };
  const sinceMs = Date.parse(since);
  for (const seriesId of legacySeriesIds(ctx)) {
    if (!ctx.exists(seriesId)) continue;
    for (const { name, directory } of ctx.list(seriesId)) {
      if (directory || !DATE_FILE.test(name)) continue;
      const closedAt = Date.parse(ctx.readYaml(`${seriesId}/${name}`)?.closed?.at ?? '');
      if (closedAt > sinceMs) return null;
    }
  }
  ctx.log.info?.('agenda.housekeeping.pending', { stepId: ctx.stepId, reason: 'no_meeting_closed_since', since });
  return { outcome: 'pending', reason: 'no_meeting_closed_since', expected: true };
}

/** Removes each of `paths` that exists (archived first), once a meeting has closed since the marker. */
export function removeAfterWait(ctx, paths) {
  const present = paths.filter((rel) => ctx.exists(rel));
  if (!present.length) return { outcome: 'noop' };
  const waiting = waitForClosedMeeting(ctx);
  if (waiting) return waiting;
  for (const rel of present) ctx.remove(rel);
  return { outcome: 'done' };
}
