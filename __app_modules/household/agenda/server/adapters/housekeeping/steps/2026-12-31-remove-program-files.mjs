/**
 * Phase 10: each series' program, its held history and its digest
 * (`series/<series>/program.yml`, `history.yml`, `program.digest`). The
 * series files and the closed date files are the only source; nothing reads
 * these (the play options were copied first, 2026-12-31-series-options).
 * Waits for a meeting to close first.
 */
import { LEGACY_ROOT, legacySeriesIds, removeAfterWait } from './legacyRetirement.mjs';

const FILES = ['history.yml', 'program.yml', 'program.digest'];

export default {
  id: '2026-12-31-remove-program-files',
  describe: 'Archive and delete each program, its held history and its digest',
  async run(ctx) {
    if (!ctx.completed('2026-12-31-series-options')) return { outcome: 'pending', reason: 'options_not_copied', expected: true };
    return removeAfterWait(ctx, legacySeriesIds(ctx).flatMap((seriesId) => FILES.map((name) => `${LEGACY_ROOT}/${seriesId}/${name}`)));
  },
};
