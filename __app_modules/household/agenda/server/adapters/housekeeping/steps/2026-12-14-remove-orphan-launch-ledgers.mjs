import { OccurrenceId } from '../../../domain/ids.mjs';

/** Series folders: `_`- or `.`-prefixed folders under `series/` are not series. */
const seriesIds = (ctx) => ctx.list('series').filter((entry) => entry.directory && /^[A-Za-z0-9]/.test(entry.name)).map((entry) => entry.name);

/** Whether a launch ledger folder still names a plan file in some series. */
function namesAPlan(ctx, scope, series) {
  const qualified = OccurrenceId.tryParse(scope);
  if (qualified) return series.includes(qualified.seriesId) && ctx.exists(`series/${qualified.seriesId}/plans/${qualified.legacyPlanId()}.yml`);
  // A series-qualified scope this kernel cannot read (a series id outside its rule) is kept, never guessed at.
  if (series.some((seriesId) => scope.startsWith(`${seriesId}.`))) return true;
  return series.some((seriesId) => ctx.exists(`series/${seriesId}/plans/${scope}.yml`));
}

/**
 * Launch ledgers (`runtime/<scope>`) whose scope names no plan file in any
 * series, plus hand-made `runtime/_quarantine-*` ledgers. Nothing can launch
 * from them again.
 */
export default {
  id: '2026-12-14-remove-orphan-launch-ledgers',
  describe: 'Remove launch ledgers that name no plan, and quarantined ledgers',
  run(ctx) {
    const series = seriesIds(ctx);
    let removed = 0;
    for (const entry of ctx.list('runtime')) {
      if (!entry.directory) continue;
      const orphan = entry.name.startsWith('_quarantine-') || (/^[A-Za-z0-9]/.test(entry.name) && !namesAPlan(ctx, entry.name, series));
      if (orphan && ctx.remove(`runtime/${entry.name}`)) removed += 1;
    }
    return { outcome: removed ? 'done' : 'noop' };
  },
};
