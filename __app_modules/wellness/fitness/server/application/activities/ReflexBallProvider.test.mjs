import { describe, expect, it } from 'vitest';
import { ReflexBallProvider } from './ReflexBallProvider.mjs';

const record = (id, status = 'counted') => ({ run: { id, started_at: '2026-12-17T18:00:00.000Z', ended_at: '2026-12-17T18:00:09.000Z', streak: 21, end_reason: 'fumble', stats: { peak_force: 603 } }, rider: { user_id: 'player-a' }, verification: { status } });
const window = [Date.parse('2026-12-17T17:59:00Z'), Date.parse('2026-12-17T18:10:00Z'), '2026-12-17', 'home'];

describe('ReflexBallProvider', () => {
  it('projects runs into the player\'s session history, hiding unverified ones', async () => {
    const provider = new ReflexBallProvider({ runService: { listByDate: async () => [record('rb-1'), record('rb-2', 'unverified'), record('rb-3', 'verified')] } });
    expect(provider.type).toBe('reflex-ball');
    const items = await provider.loadOverlapping(...window);
    expect(items.map((i) => i.meta.runId)).toEqual(['rb-1', 'rb-3']);
    expect(items[0]).toMatchObject({ participants: ['player-a'], meta: { streak: 21, endReason: 'fumble', peakForce: 603 } });
  });

  it('asks the run service which runs show, so the current anti-cheat mode decides', async () => {
    const suspect = { ...record('rb-4'), verification: { status: 'counted', suspect: true } };
    const runService = { listVisibleByDate: async (date, householdId) => (date === '2026-12-17' && householdId === 'home' ? [record('rb-1')] : [suspect]), listByDate: async () => [record('rb-1'), suspect] };
    const items = await new ReflexBallProvider({ runService }).loadOverlapping(...window);
    expect(items.map((i) => i.meta.runId)).toEqual(['rb-1']);
  });
});
