import { OccurrenceId } from '../../../domain/ids.mjs';

/**
 * The legacy launch ledgers (`runtime/<scope>/*.yml`) once no open occurrence references them.
 * Since Phase 9 launches live in the launch context's repository in the container temp dir;
 * nothing reads these files any more, so a launch they recorded reads as no launch.
 *
 * A ledger is kept only while its scope names an open occurrence of a series that still has a
 * folder, dated within OPEN_REFERENCE_DAYS of now: its date file is not closed, or it has no
 * date file and no closed date of its series after it. Everything else is unreferenced: a scope
 * that names no occurrence (a weekly plan's, a migration's, a quarantine), a removed series, or
 * an old date that never closed. Every removal archives, verifies, then deletes. While a ledger
 * waits the step is `pending` and runs again next pass; the age bound means it waits days, not
 * forever, so its `agenda.housekeeping.pending` line cannot repeat indefinitely.
 */
const RUNTIME = 'runtime';
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * A date this many days old is past any meeting's close (a date closes the day after it is held,
 * and a held-on-another-day move is within the week), so an old date still open is abandoned.
 */
const OPEN_REFERENCE_DAYS = 14;

/** The closed state of each date file of a series, by file stem (`YYYYMMDD[-n]`); null when the series has no folder. */
function datesOf(ctx, seriesId, cache) {
  if (!cache.has(seriesId)) {
    let dates = null;
    if (ctx.exists(seriesId)) {
      dates = new Map();
      for (const entry of ctx.list(seriesId)) {
        const match = !entry.directory && /^(\d{8}(?:-\d+)?)\.yml$/.exec(entry.name);
        if (!match) continue;
        const doc = ctx.readYaml(`${seriesId}/${entry.name}`);
        dates.set(match[1], Boolean(doc?.closed));
      }
    }
    cache.set(seriesId, dates);
  }
  return cache.get(seriesId);
}

/** Whether `occurrence` is still open and recent enough to be referenced. */
function isOpen(ctx, occurrence, cache, now) {
  const dates = datesOf(ctx, occurrence.seriesId, cache);
  if (!dates) return false;
  const dated = Date.parse(`${occurrence.date}T00:00:00Z`);
  if (!Number.isFinite(dated) || now.getTime() - dated > OPEN_REFERENCE_DAYS * DAY_MS) return false;
  const stem = occurrence.fileStem();
  if (dates.has(stem)) return dates.get(stem) === false;
  return ![...dates].some(([other, closed]) => closed && other > stem);
}

export default {
  id: '2026-12-22-remove-runtime-launch-ledgers',
  describe: 'Archive and delete the legacy launch ledgers once no open occurrence references them',
  run(ctx) {
    if (!ctx.exists(RUNTIME)) return { outcome: 'noop' };
    const cache = new Map();
    const now = ctx.now?.() ?? new Date();
    let waiting = 0;
    let removed = 0;
    for (const entry of ctx.list(RUNTIME)) {
      const rel = `${RUNTIME}/${entry.name}`;
      const occurrence = entry.directory ? OccurrenceId.tryParse(entry.name) : null;
      if (occurrence && isOpen(ctx, occurrence, cache, now)) {
        waiting += 1;
        ctx.log.info?.('agenda.housekeeping.pending', { stepId: ctx.stepId, path: rel, occurrenceId: occurrence.toString(), reason: 'open occurrence' });
        continue;
      }
      if (ctx.remove(rel)) removed += 1;
    }
    if (waiting) return { outcome: 'pending' };
    if (ctx.list(RUNTIME).length === 0 && ctx.remove(RUNTIME)) removed += 1;
    return { outcome: removed ? 'done' : 'noop' };
  },
};
