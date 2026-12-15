/**
 * Switch where held values, held columns and cursors are read from (Phase 9):
 * `closed` (the closed date files) or `legacy` (the held history, still
 * written until Phase 10). The held read switch's rollback, and its return,
 * without a hand edit: the setting is written (archived and logged), then
 * every active series' written lists are rewritten at once, so the TV shows
 * what the new reads resolve now, not at the next keep pass.
 *
 * Ports: `series.activeIds(householdId)`, `settings.set({householdId, key,
 * value, actor})`, `rewrite(ids)` (write the open lists).
 */
import { HELD_READS } from '../heldHistory.mjs';

const VALUES = new Set(HELD_READS);
const refuse = (code, message) => Object.assign(new Error(message), { code });

export class SwitchHeldReads {
  constructor({ series, settings, rewrite, logger = console }) {
    if (typeof series?.activeIds !== 'function' || typeof settings?.set !== 'function' || typeof rewrite !== 'function') {
      throw new Error('SwitchHeldReads dependencies required');
    }
    Object.assign(this, { series, settings, rewrite, logger });
  }

  async execute({ householdId, to, actor = null }) {
    if (!VALUES.has(to)) throw refuse('invalid_request', 'Held reads are closed or legacy');
    const seriesIds = await this.series.activeIds(householdId);
    await this.settings.set({ householdId, key: 'held_reads', value: to, actor });
    for (const seriesId of seriesIds) await this.rewrite({ householdId, seriesId });
    return { heldReads: to, series: seriesIds };
  }
}
