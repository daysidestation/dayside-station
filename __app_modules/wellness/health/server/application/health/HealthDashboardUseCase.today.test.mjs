import { describe, expect, it, vi } from 'vitest';
import { HealthDashboardUseCase } from './HealthDashboardUseCase.mjs';

// 18:30 on 9 March in Los Angeles is already 10 March in UTC.
const EVENING = new Date('2026-03-10T01:30:00Z');

function build(timezone) {
  const healthService = { execute: vi.fn(async () => ({
    '2026-03-09': { date: '2026-03-09', weight: { lbs: 180 } },
    '2026-03-10': { date: '2026-03-10', weight: { lbs: 999 } },
  })) };
  const sessionService = { listSessionsByDate: vi.fn(async () => []) };
  const healthStore = { loadCoachingData: async () => ({ '2026-03-09': [{ note: 'tonight' }], '2026-03-10': [{ note: 'tomorrow' }] }) };
  const useCase = new HealthDashboardUseCase({ healthService, sessionService, healthStore, timezone, clock: () => EVENING, logger: {} });
  return { useCase, healthService, sessionService };
}

describe('the dashboard day', () => {
  it('is the reader\'s own day in the evening, not the UTC day', async () => {
    const { useCase, healthService, sessionService } = build(() => 'America/Los_Angeles');
    const { today, history } = await useCase.execute('alice');
    expect(today).toMatchObject({ date: '2026-03-09', weight: { lbs: 180 }, coaching: [{ note: 'tonight' }] });
    expect(sessionService.listSessionsByDate).toHaveBeenCalledWith('2026-03-09');
    expect(healthService.execute.mock.calls[0][2].toISOString().slice(0, 10)).toBe('2026-03-09');
    expect(history.daily.map((day) => day.date)).toEqual(['2026-03-09']);
  });

  it('follows each user\'s timezone', async () => {
    const { useCase } = build((userId) => (userId === 'alice' ? 'Asia/Seoul' : 'America/Los_Angeles'));
    expect((await useCase.execute('alice')).today.date).toBe('2026-03-10');
    expect((await useCase.execute('bob')).today.date).toBe('2026-03-09');
  });
});
