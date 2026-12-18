import { isRunVisible } from '../../../shared/reflexBall.mjs';

const SLACK_MS = 90_000;
/**
 * Reflex Ball runs in a player's session history. The run service decides
 * which show (current anti-cheat mode); unverified and void runs never do.
 */
export class ReflexBallProvider {
  type = 'reflex-ball';
  constructor({ runService } = {}) {
    if (!runService) throw new Error('ReflexBallProvider requires runService');
    this.runService = runService;
  }
  async loadOverlapping(startMs, endMs, date, householdId) {
    const records = typeof this.runService.listVisibleByDate === 'function'
      ? await this.runService.listVisibleByDate(date, householdId) || []
      : (await this.runService.listByDate(date, householdId) || []).filter((record) => isRunVisible(record));
    return records.filter((record) => record?.run).map((record) => ({
      startMs: Date.parse(record.run.started_at), endMs: Date.parse(record.run.ended_at),
      participants: [record.rider.user_id],
      meta: { runId: record.run.id, streak: record.run.streak, endReason: record.run.end_reason, peakForce: record.run.stats?.peak_force ?? null },
    })).filter((item) => Number.isFinite(item.startMs) && item.startMs >= startMs - SLACK_MS && item.startMs <= endMs + SLACK_MS).sort((a, b) => a.startMs - b.startMs);
  }
}
