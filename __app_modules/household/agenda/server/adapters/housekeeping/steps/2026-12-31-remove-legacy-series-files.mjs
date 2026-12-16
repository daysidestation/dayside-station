/**
 * Phase 10: each legacy series document (`series/<series>/series.yml`). The
 * series file `<series>.yml` is the only series document read. Waits for a
 * meeting to close first.
 */
import { LEGACY_ROOT, RETAIN, adoptedSeriesIds, orphanSeriesIds, removeAfterWait } from './legacyRetirement.mjs';

export default {
  id: '2026-12-31-remove-legacy-series-files',
  describe: 'Archive and delete the legacy series documents (series/<series>/series.yml)',
  retain: RETAIN,
  async run(ctx) {
    return removeAfterWait(ctx, adoptedSeriesIds(ctx).map((seriesId) => `${LEGACY_ROOT}/${seriesId}/series.yml`), { orphans: orphanSeriesIds(ctx) });
  },
};
