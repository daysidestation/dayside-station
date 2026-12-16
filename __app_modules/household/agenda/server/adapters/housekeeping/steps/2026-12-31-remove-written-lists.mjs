/**
 * Phase 10: the written lists (`series/<series>/plans/`: `occ-*`, the retired
 * weekly plans, `_backups/`, `_rescheduled/`, `_broken/`). Lists are computed
 * on read; nothing reads these. Waits for a meeting to close first.
 */
import { LEGACY_ROOT, RETAIN, adoptedSeriesIds, orphanSeriesIds, removeAfterWait } from './legacyRetirement.mjs';

export default {
  id: '2026-12-31-remove-written-lists',
  describe: 'Archive and delete the written lists (series/<series>/plans/)',
  retain: RETAIN,
  async run(ctx) {
    return removeAfterWait(ctx, adoptedSeriesIds(ctx).map((seriesId) => `${LEGACY_ROOT}/${seriesId}/plans`), { orphans: orphanSeriesIds(ctx) });
  },
};
