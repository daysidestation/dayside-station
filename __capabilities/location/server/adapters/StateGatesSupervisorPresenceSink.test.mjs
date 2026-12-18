import { describe, expect, it, vi } from 'vitest';
import { StateGatesSupervisorPresenceSink } from './StateGatesSupervisorPresenceSink.mjs';

describe('StateGatesSupervisorPresenceSink', () => {
  it('asserts one open-ended household claim with a strictly increasing source revision', async () => {
    const observe = vi.fn(async () => ({ result: 'observed' }));
    const sink = new StateGatesSupervisorPresenceSink({ householdId: 'home', observe });
    await sink.publish({ home: true, observedAt: 5_000 });
    await sink.publish({ home: false, observedAt: 5_000 });
    const [first] = observe.mock.calls[0];
    const [second] = observe.mock.calls[1];
    expect(first).toEqual({
      assertionId: 'supervisor-presence:home',
      claimTypeId: 'household.supervisor-home',
      subject: { kind: 'household', id: 'home' },
      period: { kind: 'interval', id: 'supervisor-presence', startsAt: 0, endsAt: null },
      value: true,
      sourceRevision: 5_000,
      observedAt: 5_000,
      validFrom: 5_000,
      evidenceRef: 'supervisor-presence',
    });
    // No validUntil: a republish must never move a dependent decision's boundary.
    expect(first).not.toHaveProperty('validUntil');
    expect(second.value).toBe(false);
    expect(second.sourceRevision).toBe(5_001);
  });

  it('lets a publish failure reach the caller', async () => {
    const sink = new StateGatesSupervisorPresenceSink({ householdId: 'home', observe: async () => { throw new Error('nope'); } });
    await expect(sink.publish({ home: true, observedAt: 1 })).rejects.toThrow('nope');
  });
});
