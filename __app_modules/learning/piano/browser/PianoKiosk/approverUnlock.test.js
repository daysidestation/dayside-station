import { describe, it, expect } from 'vitest';
import { areasFor, areasToAsk, gamesLockedFor, grantedArea, unlockDeviceId } from './approverUnlock.js';

describe('parent-locked areas, the pure rules', () => {
  it('locks a parent profile\'s games on the open kiosk only', () => {
    const parents = ['parent_1'];
    expect(gamesLockedFor({ id: 'parent_1' }, { parents, kioskDeviceId: 'piano' })).toBe(true);
    expect(gamesLockedFor({ id: 'child_1', schoolLearner: true }, { parents, kioskDeviceId: 'piano' })).toBe(false);
    // A parent's own signed-in browser, no kiosk identity: not asked.
    expect(gamesLockedFor({ id: 'parent_1' }, { parents, signedInUserId: 'parent_1' })).toBe(false);
    expect(gamesLockedFor({ id: 'parent_1' }, { parents, kioskDeviceId: 'piano', signedInUserId: 'parent_1' })).toBe(true);
    // No parent list yet: fail closed for a profile School does not gate.
    expect(gamesLockedFor({ id: 'x', schoolLearner: false }, { kioskDeviceId: 'piano' })).toBe(true);
    expect(gamesLockedFor({ id: 'y', schoolLearner: true }, { kioskDeviceId: 'piano' })).toBe(false);
  });

  it('a parent unlock opens every area, anyone else only the curfew', () => {
    expect(areasFor('parent_1', ['parent_1'])).toEqual(['games', 'curfew', 'karaoke']);
    expect(areasFor('child_1', ['parent_1'])).toEqual(['curfew']);
    expect(areasToAsk('karaoke', 'parent_1', ['parent_1'])).toEqual(['karaoke', 'games', 'curfew']);
    // A yes to recording opens nothing else, for anyone.
    expect(areasToAsk('recorder', 'child_1', ['parent_1'])).toEqual(['recorder']);
    expect(areasToAsk('recorder', 'parent_1', ['parent_1'])).toEqual(['recorder']);
  });

  it('reads only a live, satisfied grant for this area, user and kiosk', () => {
    const item = (over) => ({ capabilityId: 'piano.curfew-lift', subject: { id: 'c' }, period: { id: 'parent-unlock:piano' },
      decision: 'granted', degraded: false, basisState: 'satisfied', validUntil: 2_000, ...over });
    const read = (items, area = 'curfew') => grantedArea({ items }, { area, subjectId: 'c', deviceId: 'piano', at: 1_000 });
    expect(read([item()])).toBeTruthy();
    expect(read([item()], 'games')).toBeNull();
    expect(read([item({ degraded: true })])).toBeNull();
    expect(read([item({ validUntil: 500 })])).toBeNull();
    expect(read([item({ period: { id: 'parent-unlock:other' } })])).toBeNull();
  });

  it('cleans a kiosk id into a period key', () => {
    expect(unlockDeviceId('Piano Tablet')).toBe('piano-tablet');
    expect(unlockDeviceId(null)).toBe('piano-browser');
  });
});
