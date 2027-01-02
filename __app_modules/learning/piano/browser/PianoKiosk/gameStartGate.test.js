import { describe, expect, it } from 'vitest';
import { mayStartGame } from './gameStartGate.js';

const ready = { status: 'ready', unlocked: true };
const off = { disabledFor: ['kid-a'] };

describe('mayStartGame: may this screen\u2019s player start a game', () => {
  it('a game needs a signed-in player: nobody, or the guest, may not', () => {
    for (const playerId of [null, undefined, '', 'guest']) {
      expect(mayStartGame({ playerId, school: ready })).toEqual({ allowed: false, checking: false, reason: 'Pick who is playing first' });
    }
  });
  it('an admin lock refuses with its own reason, before the school check is asked', () => {
    expect(mayStartGame({ playerId: 'kid-a', gameAccess: off, school: { status: 'loading', unlocked: false } }))
      .toEqual({ allowed: false, checking: false, reason: 'Games are off for this player' });
  });
  it('a player kept one game under the admin lock may still start games', () => {
    expect(mayStartGame({ playerId: 'kid-a', gameAccess: { disabledFor: ['kid-a'], allow: { 'kid-a': ['tetris'] } }, school: ready }).allowed).toBe(true);
  });
  it('checking, locked, error and unlocked', () => {
    expect(mayStartGame({ playerId: 'kid-b', school: { status: 'loading', unlocked: false } })).toEqual({ allowed: false, checking: true, reason: null });
    expect(mayStartGame({ playerId: 'kid-b', school: { status: 'ready', unlocked: false } })).toMatchObject({ allowed: false, checking: false, reason: 'Finish school first' });
    expect(mayStartGame({ playerId: 'kid-b', school: { status: 'error', unlocked: false } })).toMatchObject({ allowed: false, reason: 'Games can\u2019t open right now' });
    expect(mayStartGame({ playerId: 'kid-b', school: ready })).toEqual({ allowed: true, checking: false, reason: null });
  });
  it('an early pass opens games only where the screen honours it', () => {
    const pass = { status: 'ready', unlocked: true, via: 'pass' };
    expect(mayStartGame({ playerId: 'kid-b', school: pass }).allowed).toBe(false);
    expect(mayStartGame({ playerId: 'kid-b', school: pass, allowPass: true }).allowed).toBe(true);
  });
  it('a config that has not arrived is still checking', () => {
    expect(mayStartGame({ playerId: 'kid-b', school: ready, configPending: true })).toEqual({ allowed: false, checking: true, reason: null });
  });
});
