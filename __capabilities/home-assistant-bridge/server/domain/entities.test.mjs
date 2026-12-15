import { describe, it, expect } from 'vitest';
import { gateEntityState, nextGateChangeAt } from './entities.mjs';

describe('gateEntityState', () => {
  const ev = (state, startsAt) => ({ gateId: 'g.one', subject: { kind: 'learner', id: 'user_4' }, period: { startsAt, endsAt: startsAt + 10 }, state, reasons: [{ code: 'R' }], validUntil: startsAt + 10, householdRevision: 7 });
  it('takes the latest started period that covers now and reports on only when satisfied', () => {
    const s = gateEntityState([ev('unsatisfied', 100), ev('satisfied', 200), ev('unsatisfied', 999)], 'g.one', { kind: 'learner', id: 'user_4' }, 205);
    expect(s).toEqual({ on: true, available: true, attributes: { gate_id: 'g.one', subject: 'learner:user_4', state: 'satisfied', reasons: ['R'], expires_at: 210, revision: 7 } });
  });
  it('reports not_applicable as off but available', () => {
    expect(gateEntityState([ev('not_applicable', 0)], 'g.one', { kind: 'learner', id: 'user_4' }, 5)).toMatchObject({ on: false, available: true });
  });
  it('is unavailable when there is no evaluation, or it is indeterminate', () => {
    expect(gateEntityState([], 'g.one', { kind: 'learner', id: 'user_4' }, 0).available).toBe(false);
    expect(gateEntityState([ev('indeterminate', 0)], 'g.one', { kind: 'learner', id: 'user_4' }, 5).available).toBe(false);
  });
  const S = { kind: 'learner', id: 'user_4' };
  it('is unavailable once the period has ended', () => {
    expect(gateEntityState([ev('satisfied', 0)], 'g.one', S, 10)).toMatchObject({ available: false, on: false });
    expect(gateEntityState([ev('satisfied', 0)], 'g.one', S, 9).available).toBe(true);
  });
  it('is unavailable once validUntil has passed, even inside the period', () => {
    const early = { ...ev('satisfied', 0), validUntil: 4 };
    expect(gateEntityState([early], 'g.one', S, 4).available).toBe(false);
    expect(gateEntityState([early], 'g.one', S, 3).available).toBe(true);
  });
  it('treats an open-ended period without validUntil as current', () => {
    const open = { ...ev('satisfied', 0), period: { startsAt: 0, endsAt: null }, validUntil: null };
    expect(gateEntityState([open], 'g.one', S, 1e12)).toMatchObject({ available: true, on: true });
  });
  it('uses a newer evaluation that covers now in place of one that has ended', () => {
    const s = gateEntityState([ev('satisfied', 0), ev('unsatisfied', 10)], 'g.one', S, 12);
    expect(s).toMatchObject({ available: true, on: false, attributes: { state: 'unsatisfied', expires_at: 20 } });
  });
});

describe('nextGateChangeAt', () => {
  const S = { kind: 'learner', id: 'user_4' };
  const ev = (startsAt, endsAt, validUntil = endsAt, gateId = 'g.one') => ({ gateId, subject: S, period: { startsAt, endsAt }, state: 'satisfied', validUntil });
  it('is the earliest future validUntil, period end or period start for the gate and subject', () => {
    expect(nextGateChangeAt([ev(0, 100, 40), ev(100, 200)], 'g.one', S, 10)).toBe(40);
    expect(nextGateChangeAt([ev(0, 100), ev(60, 200)], 'g.one', S, 10)).toBe(60);
    expect(nextGateChangeAt([ev(0, 100), ev(0, 5, 5, 'other')], 'g.one', S, 1)).toBe(100);
  });
  it('is null when nothing changes in the future', () => {
    expect(nextGateChangeAt([ev(0, null, null)], 'g.one', S, 10)).toBeNull();
    expect(nextGateChangeAt([ev(0, 10)], 'g.one', S, 10)).toBeNull();
    expect(nextGateChangeAt([], 'g.one', S, 10)).toBeNull();
  });
});
