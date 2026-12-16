/**
 * Phase 10: a series' list-wide play options move from its program's
 * `metadata` (`resume`, `seconds`, `fixed_order`, ...) into the series file's
 * `options`, the only place the lists read them from now. An option the series
 * file already has is kept. The series file is archived first; a second run
 * writes nothing.
 */
import { Series } from '../../../domain/entities/Series.mjs';
import { LEGACY_ROOT, legacySeriesIds } from './legacyRetirement.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export default {
  id: '2026-12-31-series-options',
  describe: "Copy each program's list-wide play options into its series file",
  async run(ctx) {
    for (const seriesId of legacySeriesIds(ctx)) {
      const metadata = ctx.readYaml(`${LEGACY_ROOT}/${seriesId}/program.yml`)?.metadata;
      if (!metadata || typeof metadata !== 'object' || !Object.keys(metadata).length) continue;
      if (!ctx.exists(`${seriesId}.yml`)) {
        ctx.skip(`${seriesId}.yml`, 'no_series_file', { seriesId });
        continue;
      }
      ctx.rewriteYaml(`${seriesId}.yml`, (document) => {
        const options = { ...metadata, ...(document.options ?? {}) };
        if (same(options, document.options ?? {})) return document;
        const next = { ...document, options };
        // A value the series cannot hold fails the step before anything is written.
        Series.fromPlain(next);
        return next;
      });
    }
    return { outcome: 'noop' };
  },
};
