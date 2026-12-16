/**
 * Phase 10: the legacy backup folders, each series' (`series/<series>/_backups/`)
 * and the root `_backups/`, hand-made copies of legacy files. Waits for a
 * meeting to close first.
 */
import { LEGACY_ROOT, RETAIN, adoptedSeriesIds, orphanSeriesIds, removeAfterWait } from './legacyRetirement.mjs';

export default {
  id: '2026-12-31-remove-legacy-backups',
  describe: 'Archive and delete the legacy backup folders',
  retain: RETAIN,
  async run(ctx) {
    return removeAfterWait(ctx, [...adoptedSeriesIds(ctx).map((seriesId) => `${LEGACY_ROOT}/${seriesId}/_backups`), '_backups'], { orphans: orphanSeriesIds(ctx) });
  },
};
