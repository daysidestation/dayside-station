import { describe, it, expect } from 'vitest';
import { gateEntityState } from './entities.mjs';

describe('gateEntityState', () => {
  const ev = (state, startsAt) => ({ gateId: 'g.one', subject: { kind: 'learner', id: 'user_4' }, period: { startsAt, endsAt: startsAt + 10 }, state, reasons: [{ code: 'R' }], validUntil: startsAt + 10, householdRevision: 7 });
  it('takes the latest started period and reports on only when satisfied', () => {
    const s = gateEntityState([ev('unsatisfied', 100), ev('satisfied', 200), ev('unsatisfied', 999)], 'g.one', { kind: 'learner', id: 'user_4' }, 500);
    expect(s).toEqual({ on: true, available: true, attributes: { gate_id: 'g.one', subject: 'learner:user_4', state: 'satisfied', reasons: ['R'], expires_at: 210, revision: 7 } });
  });
  it('reports not_applicable as off but available', () => {
    expect(gateEntityState([ev('not_applicable', 0)], 'g.one', { kind: 'learner', id: 'user_4' }, 5)).toMatchObject({ on: false, available: true });
  });
  it('is unavailable when there is no evaluation, or it is indeterminate', () => {
    expect(gateEntityState([], 'g.one', { kind: 'learner', id: 'user_4' }, 0).available).toBe(false);
    expect(gateEntityState([ev('indeterminate', 0)], 'g.one', { kind: 'learner', id: 'user_4' }, 5).available).toBe(false);
  });
});
