import { describe, expect, it } from 'vitest';
import { silverOnTheWay } from './RewardsBoardService.mjs';
import { contestReading } from '../domain/earnings/rewards.mjs';

const priced = { rate: { rings: 100, silver: 1 }, thresholds: [{ at: 500, reward: { silver: 10, gems: 0 } }], multiplier: 1 };
const learner = (...sessions) => ({ lines: [{ kind: 'ring-threshold', priced, sessions }] });
const AT = Date.parse('2026-01-05T20:35:00Z');

describe('silverOnTheWay', () => {
  it('prices what the unfinished workouts add to the finished ones, bonus included', () => {
    expect(silverOnTheWay(learner({ rings: 450, final: true }, { rings: 120, final: false, finalAtMs: AT })))
      .toEqual({ amount: 11, at: '2026-01-05T20:35:00.000Z' });
  });
  it('waits for the last of two workouts', () => {
    expect(silverOnTheWay(learner({ rings: 100, final: false, finalAtMs: AT }, { rings: 100, final: false, finalAtMs: AT + 60_000 })))
      .toEqual({ amount: 2, at: '2026-01-05T20:36:00.000Z' });
  });
  it('is nothing when all is final, no new step is reached, or there is no ring line', () => {
    expect(silverOnTheWay(learner({ rings: 450, final: true }))).toBeNull();
    expect(silverOnTheWay(learner({ rings: 110, final: true }, { rings: 20, final: false, finalAtMs: AT }))).toBeNull();
    expect(silverOnTheWay({ lines: [] })).toBeNull();
    expect(silverOnTheWay(undefined)).toBeNull();
  });
});

describe('contestReading', () => {
  const contest = (over) => ({ status: 'pending', unit: 'rings', standings: [], leaderIds: [], holderIds: [], contenderIds: [], ...over });
  it.each([
    ['no-scores', contest()],
    ['nobody-gained', contest({ unit: 'percent-vs-last-week', standings: [{ learnerId: 'a', value: -4 }] })],
    ['not-eligible', contest({ standings: [{ learnerId: 'a', value: 9 }], leaderIds: ['a'] })],
    ['unreadable', contest({ status: 'unknown' })],
    [null, contest({ standings: [{ learnerId: 'a', value: 9 }], leaderIds: ['a'], contenderIds: ['a'] })],
  ])('says %s', (why, row) => expect(contestReading(row).why).toBe(why));
});
