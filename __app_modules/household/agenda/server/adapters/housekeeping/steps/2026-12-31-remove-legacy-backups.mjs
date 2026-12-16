/**
 * Phase 10: the legacy backup folders, each series' (`series/<series>/_backups/`)
 * and the root `_backups/`, hand-made copies of legacy files. Waits for a
 * meeting to close first.
 */
import { LEGACY_ROOT, legacySeriesIds, removeAfterWait } from './legacyRetirement.mjs';

export default {
  id: '2026-12-31-remove-legacy-backups',
  describe: 'Archive and delete the legacy backup folders',
  async run(ctx) {
    return removeAfterWait(ctx, [...legacySeriesIds(ctx).map((seriesId) => `${LEGACY_ROOT}/${seriesId}/_backups`), '_backups']);
  },
};
