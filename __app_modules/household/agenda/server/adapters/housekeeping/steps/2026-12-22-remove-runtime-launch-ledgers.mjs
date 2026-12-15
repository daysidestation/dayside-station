import { OccurrenceId } from '../../../domain/ids.mjs';

/**
 * The legacy launch ledgers (`runtime/<scope>/*.yml`) once no open occurrence references them.
 * Since Phase 9 launches live in the launch context's repository in the container temp dir;
 * nothing reads these files any more, so a launch they recorded reads as no launch.
 *
 * A ledger is kept while its scope names an open occurrence: one whose date file is not closed,
 * or which has no date file and no closed date of its series after it (it may still close).
 * A scope that names no occurrence (a weekly plan's, a migration's, a quarantine) is never
 * referenced by one. Every removal archives, verifies, then deletes. While a ledger waits the
 * step is `pending` and runs again on the next pass; once `runtime/` is empty it goes too.
 */
const RUNTIME = 'runtime';

/** The closed state of each date file of a series, by file stem (`YYYYMMDD[-n]`). */
function datesOf(ctx, seriesId, cache) {
  if (!cache.has(seriesId)) {
    const dates = new Map();
    for (const entry of ctx.list(seriesId)) {
      const match = !entry.directory && /^(\d{8}(?:-\d+)?)\.yml$/.exec(entry.name);
      if (!match) continue;
      const doc = ctx.readYaml(`${seriesId}/${entry.name}`);
      dates.set(match[1], Boolean(doc?.closed));
    }
    cache.set(seriesId, dates);
  }
  return cache.get(seriesId);
}

/** Whether `occurrence` is still open: a date file not closed, or none and nothing closed after it. */
function isOpen(ctx, occurrence, cache) {
  const dates = datesOf(ctx, occurrence.seriesId, cache);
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
    let waiting = 0;
    let removed = 0;
    for (const entry of ctx.list(RUNTIME)) {
      const rel = `${RUNTIME}/${entry.name}`;
      const occurrence = entry.directory ? OccurrenceId.tryParse(entry.name) : null;
      if (occurrence && isOpen(ctx, occurrence, cache)) {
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
