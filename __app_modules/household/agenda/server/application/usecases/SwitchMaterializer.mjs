/**
 * Switch where open dates are read from (Phase 8): `series` (the series
 * files) or `legacy` (the program) — the cutover's rollback, and its return,
 * without a hand edit. To `series`, every active series is synced first, and a
 * sync that fails leaves the flag as it was. Then the setting is written
 * (archived and logged), and every active series' written lists are rewritten
 * at once, so the TV shows the switch now, not at the next keep pass.
 *
 * Ports: `series.activeIds(householdId)`, `sync(ids)` (SyncSeriesFromProgram,
 * whatever the flag), `settings.set({householdId, key, value, actor})`,
 * `rewrite(ids)` (sync under the new flag, then write the open lists).
 */
const VALUES = new Set(['series', 'legacy']);
const refuse = (code, message) => Object.assign(new Error(message), { code });

export class SwitchMaterializer {
  constructor({ series, sync, settings, rewrite, logger = console }) {
    if (typeof series?.activeIds !== 'function' || typeof sync !== 'function' || typeof settings?.set !== 'function' || typeof rewrite !== 'function') {
      throw new Error('SwitchMaterializer dependencies required');
    }
    Object.assign(this, { series, sync, settings, rewrite, logger });
  }

  async execute({ householdId, to, actor = null }) {
    if (!VALUES.has(to)) throw refuse('invalid_request', 'The materializer is series or legacy');
    const seriesIds = await this.series.activeIds(householdId);
    if (to === 'series') {
      for (const seriesId of seriesIds) {
        try {
          await this.sync({ householdId, seriesId });
        } catch (error) {
          this.logger.warn?.('agenda.settings.switch_refused', { to, seriesId, code: error.code ?? null, message: error.message });
          throw refuse('sync_failed', `The series files of ${seriesId} could not be brought in step with the program`);
        }
      }
    }
    await this.settings.set({ householdId, key: 'materializer', value: to, actor });
    for (const seriesId of seriesIds) await this.rewrite({ householdId, seriesId });
    return { materializer: to, series: seriesIds };
  }
}
