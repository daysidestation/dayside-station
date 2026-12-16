/**
 * Phase 10, last: what is left of the legacy tree, `series/` (the program
 * journal, `series/<series>/journal/`, and anything else in it). The series
 * journal lives beside the date files (`<series>/journal/`) and is kept. Runs
 * after every other retirement step (which stay pending while a legacy series
 * has no series file); waits for a meeting to close first.
 */
import { LEGACY_ROOT, RETAIN, removeAfterWait } from './legacyRetirement.mjs';

const BEFORE = [
  '2026-12-31-remove-written-lists',
  '2026-12-31-remove-program-files',
  '2026-12-31-remove-legacy-backups',
  '2026-12-31-remove-legacy-series-files',
];

export default {
  id: '2026-12-31-remove-legacy-series-folder',
  describe: 'Archive and delete the rest of the legacy tree (series/)',
  retain: RETAIN,
  async run(ctx) {
    const waiting = BEFORE.find((id) => !ctx.completed(id));
    if (waiting && ctx.exists(LEGACY_ROOT)) return { outcome: 'pending', reason: `after_${waiting}`, expected: true };
    return removeAfterWait(ctx, [LEGACY_ROOT]);
  },
};
