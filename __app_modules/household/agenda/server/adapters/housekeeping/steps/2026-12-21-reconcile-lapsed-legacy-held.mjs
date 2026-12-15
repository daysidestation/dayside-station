/**
 * Phase 9 reconcile: a date the legacy held history holds, whose date file is
 * `lapsed` or missing, is written `held` from the held list, as the Phase 6
 * backfill writes it (what it showed, with `played` and the cursor worked
 * forward over every held date), and marked `reconciled`.
 *
 * Until plain rows recorded launches, a night where only plain rows played
 * closed `lapsed` in the date files while the legacy job held it; the catch-up
 * floor left other such dates with no file. This brings the date files level
 * with the history before held reads switch to them.
 *
 * `lapsed → held` is the only change it makes (the one closed transition the
 * aggregate allows). A lapsed file is archived and verified before it is
 * rewritten, and keeps the instant it closed at; a missing one is created at
 * its closing time. A held, skipped or open date file is left as it is (an
 * open one is the closing job's), and a date the program skipped is not
 * counted, as the planner never counts it. A held list that cannot be read is
 * held with nothing shown, as the backfill and the planner read it (logged).
 * A second run writes nothing. A step id runs once: running it again before the
 * held read switch takes a new step id over this same code.
 */
import { Occurrence } from '../../../domain/entities/Occurrence.mjs';
import { LocalDate } from '../../../domain/value-objects/LocalDate.mjs';
import { isSeriesId } from '../../../domain/ids.mjs';
import { heldDates, heldRecordOf } from './2026-12-15-backfill-closed-occurrences.mjs';

/** One series' corrections, all decided (history read whole) before anything is written. */
async function corrections(ctx, seriesId) {
  const pending = [];
  for await (const held of heldDates(ctx, seriesId)) {
    const stored = await ctx.occurrences.get(held.id);
    if (stored.version === 0) {
      pending.push({ held, stored: null });
    } else if (stored.status === 'lapsed') {
      pending.push({ held, stored });
    } else if (!stored.isClosed) {
      ctx.skip(`${seriesId}/${held.id.fileStem()}.yml`, 'date_open', { seriesId, date: held.id.date });
    }
  }
  return pending;
}

async function reconcile(ctx, { held, stored }) {
  if (stored) {
    const { at, on, snapshot } = heldRecordOf(held, stored, stored.closed.at);
    stored.close('held', { at, on: stored.closed.on ?? on, snapshot, reconciled: true });
    await ctx.occurrences.update(stored);
    return;
  }
  const occurrence = Occurrence.planned(held.id);
  if (held.facts.held_on && held.facts.held_on !== held.id.date) occurrence.move(LocalDate.parse(held.facts.held_on));
  const { at, on, snapshot } = heldRecordOf(held, occurrence);
  occurrence.close('held', { at, on, snapshot, reconciled: true });
  await ctx.occurrences.create(occurrence);
}

export default {
  id: '2026-12-21-reconcile-lapsed-legacy-held',
  describe: 'Write held, from the held history, each date the history holds whose date file lapsed or is missing',
  async run(ctx) {
    if (!ctx.occurrences) throw Object.assign(new Error('The occurrence repository is not wired'), { code: 'feature_unavailable' });
    const pending = [];
    for (const { name, directory } of ctx.list('series')) {
      if (directory && isSeriesId(name)) pending.push(...await corrections(ctx, name));
    }
    for (const correction of pending) await reconcile(ctx, correction);
    return { outcome: 'noop' };
  },
};
