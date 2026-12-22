import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionStanding } from './sessionStanding.js';

const standing = (extra = {}) => createSessionStanding({ namespace: 'gaming:piano-x', userId: 'kid-a', ...extra });

describe('session standing', () => {
  beforeEach(() => localStorage.clear());

  it('is read back for the session it names, and for no other session or player', () => {
    standing().write('s1', { ranked: false });
    expect(standing().read('s1')).toEqual({ session_id: 's1', ranked: false });
    expect(standing().read('s2')).toBeNull();
    expect(standing().read(null)).toBeNull();
    expect(standing({ userId: 'kid-b' }).read('s1')).toBeNull();
  });

  it('one that cannot be read is none', () => {
    localStorage.setItem('gaming:piano-x:standing:kid-b', '{');
    expect(standing({ userId: 'kid-b' }).read('s1')).toBeNull();
  });

  it('a full store is logged and never thrown into play', () => {
    const logger = { warn: vi.fn() };
    const storage = { getItem: () => null, setItem: () => { throw new Error('exceeded the quota'); } };
    expect(() => standing({ logger, storage }).write('s1', { ranked: false })).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith('game.standing.save-failed', expect.objectContaining({ sessionId: 's1' }));
  });
});
