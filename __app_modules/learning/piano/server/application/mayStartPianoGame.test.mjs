import { describe, expect, it, vi } from 'vitest';
import { mayStartPianoGame } from './mayStartPianoGame.mjs';

const now = 1_000;
const day = { decision: 'granted', period: { startsAt: 0, endsAt: 2_000 } };
const ask = (activityId, { items = [day], balance = { enabled: true, secondsLeft: 0 } } = {}) => mayStartPianoGame(
  { activityId, learnerId: 'kid-a' },
  { now, readEntitlements: async () => ({ items }), readBalance: vi.fn(async () => balance) },
);

describe('whether a supervised child may start a piano game', () => {
  it('asks for game time left, as before', async () => {
    expect(await ask('piano:game:chess')).toBe(false);
    expect(await ask('piano:game:chess', { balance: { enabled: true, secondsLeft: 1 } })).toBe(true);
    expect(await ask('piano:game:chess', { balance: { enabled: false } })).toBe(true);
  });

  it('does not ask for game time for a game with a friend', async () => {
    expect(await ask('piano:game:chess-live')).toBe(true);
  });

  it.each([
    ['a denied day', [{ ...day, decision: 'denied' }]],
    ['no decision', []],
    ['a day that is over', [{ ...day, period: { startsAt: 0, endsAt: now } }]],
    ['a decision that ran out', [{ ...day, validUntil: now }]],
  ])('needs the school day for both: %s', async (_what, items) => {
    for (const game of ['piano:game:chess', 'piano:game:chess-live']) {
      expect(await ask(game, { items, balance: { enabled: false } })).toBe(false);
    }
  });
});
