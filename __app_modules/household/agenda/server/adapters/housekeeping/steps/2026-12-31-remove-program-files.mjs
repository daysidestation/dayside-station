/**
 * Phase 10: each series' program, its held history and its digest
 * (`series/<series>/program.yml`, `history.yml`, `program.digest`). The
 * series files and the closed date files are the only source; nothing reads
 * these (the play options were copied first, 2026-12-31-series-options; a
 * series given its series file later has them copied here, once, right
 * before its program goes; a series that already holds any of its program's
 * options was copied, and an option removed by hand since stays removed).
 * Waits for a meeting to close first.
 */
import { LEGACY_ROOT, RETAIN, adoptedSeriesIds, orphanSeriesIds, removeAfterWait } from './legacyRetirement.mjs';
import { copyProgramOptions } from './2026-12-31-series-options.mjs';

const FILES = ['history.yml', 'program.yml', 'program.digest'];

export default {
  id: '2026-12-31-remove-program-files',
  describe: 'Archive and delete each program, its held history and its digest',
  retain: RETAIN,
  async run(ctx) {
    if (!ctx.completed('2026-12-31-series-options')) return { outcome: 'pending', reason: 'options_not_copied', expected: true };
    const adopted = adoptedSeriesIds(ctx);
    return removeAfterWait(ctx, adopted.flatMap((seriesId) => FILES.map((name) => `${LEGACY_ROOT}/${seriesId}/${name}`)), {
      orphans: orphanSeriesIds(ctx),
      // Once, right before the programs go: a series the options step never reached gets them now.
      beforeRemove: async () => { for (const seriesId of adopted) await copyProgramOptions(ctx, seriesId, { unlessCopied: true }); },
    });
  },
};
