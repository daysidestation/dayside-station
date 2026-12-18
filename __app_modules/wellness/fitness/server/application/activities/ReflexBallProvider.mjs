import { isRunVisible } from '../../../shared/reflexBall.mjs';

const SLACK_MS = 90_000;
/** Reflex Ball runs in a player's session history. Unverified runs never show. */
export class ReflexBallProvider {
  type = 'reflex-ball';
  constructor({ runService } = {}) {
    if (!runService) throw new Error('ReflexBallProvider requires runService');
    this.runService = runService;
  }
  async loadOverlapping(startMs, endMs, date, householdId) {
    const records = await this.runService.listByDate(date, householdId) || [];
    return records.filter((record) => record?.run && isRunVisible(record)).map((record) => ({
      startMs: Date.parse(record.run.started_at), endMs: Date.parse(record.run.ended_at),
      participants: [record.rider.user_id],
      meta: { runId: record.run.id, streak: record.run.streak, endReason: record.run.end_reason, peakForce: record.run.stats?.peak_force ?? null },
    })).filter((item) => Number.isFinite(item.startMs) && item.startMs >= startMs - SLACK_MS && item.startMs <= endMs + SLACK_MS).sort((a, b) => a.startMs - b.startMs);
  }
}
