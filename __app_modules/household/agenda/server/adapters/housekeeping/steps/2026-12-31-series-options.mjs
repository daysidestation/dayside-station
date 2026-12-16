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

/**
 * Copies one adopted series' program options into its series file (a noop when
 * there is no program, no option, or nothing new). Also used by
 * 2026-12-31-remove-program-files right before a program goes, so a series
 * given its series file after this step ran keeps its options. `unlessCopied`:
 * a series that already holds any of the program's options was copied before,
 * and is left as it is (an option removed by hand since stays removed).
 */
export async function copyProgramOptions(ctx, seriesId, { unlessCopied = false } = {}) {
  const metadata = ctx.readYaml(`${LEGACY_ROOT}/${seriesId}/program.yml`)?.metadata;
  if (!metadata || typeof metadata !== 'object' || !Object.keys(metadata).length) return;
  if (!ctx.seriesModel?.update) throw failure('port_unavailable', 'The series repository is not installed');
  await ctx.seriesModel.update(seriesId, (series) => {
    const plain = series.toPlain();
    if (unlessCopied && Object.keys(metadata).some((key) => Object.hasOwn(plain.options ?? {}, key))) return null;
    const options = { ...metadata, ...(plain.options ?? {}) };
    if (same(options, plain.options ?? {})) return null;
    // A value the series cannot hold fails the step before anything is written.
    return Series.fromPlain({ ...plain, options }, { version: series.version });
  });
}

export default {
  id: '2026-12-31-series-options',
  describe: "Copy each program's list-wide play options into its series file",
  retain: RETAIN,
  async run(ctx) {
    for (const seriesId of legacySeriesIds(ctx)) {
      if (!ctx.exists(`${seriesId}.yml`)) {
        // Copied by the program-files step instead, once the series has its file.
        if (ctx.exists(`${LEGACY_ROOT}/${seriesId}/program.yml`)) ctx.skip(`${seriesId}.yml`, 'no_series_file', { seriesId });
        continue;
      }
      await copyProgramOptions(ctx, seriesId);
    }
    return { outcome: 'noop' };
  },
};
