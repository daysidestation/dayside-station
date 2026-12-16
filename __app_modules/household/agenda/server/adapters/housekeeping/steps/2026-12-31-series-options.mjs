/**
 * Phase 10: a series' list-wide play options move from its program's
 * `metadata` (`resume`, `seconds`, `fixed_order`, ...) into the series file's
 * `options`, the only place the lists read them from now. An option the series
 * file already has is kept. The change goes through the series repository
 * under the series lock, as a planner save does: the file is archived, then
 * saved at the next version. A second run writes nothing.
 */
import { Series } from '../../../domain/entities/Series.mjs';
import { LEGACY_ROOT, RETAIN, legacySeriesIds } from './legacyRetirement.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const failure = (code, message) => Object.assign(new Error(message), { code });

export default {
  id: '2026-12-31-series-options',
  describe: "Copy each program's list-wide play options into its series file",
  retain: RETAIN,
  async run(ctx) {
    for (const seriesId of legacySeriesIds(ctx)) {
      const metadata = ctx.readYaml(`${LEGACY_ROOT}/${seriesId}/program.yml`)?.metadata;
      if (!metadata || typeof metadata !== 'object' || !Object.keys(metadata).length) continue;
      if (!ctx.exists(`${seriesId}.yml`)) {
        ctx.skip(`${seriesId}.yml`, 'no_series_file', { seriesId });
        continue;
      }
      if (!ctx.seriesModel?.update) throw failure('port_unavailable', 'The series repository is not installed');
      await ctx.seriesModel.update(seriesId, (series) => {
        const plain = series.toPlain();
        const options = { ...metadata, ...(plain.options ?? {}) };
        if (same(options, plain.options ?? {})) return null;
        // A value the series cannot hold fails the step before anything is written.
        return Series.fromPlain({ ...plain, options }, { version: series.version });
      });
    }
    return { outcome: 'noop' };
  },
};
