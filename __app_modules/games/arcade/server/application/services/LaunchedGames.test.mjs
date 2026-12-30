import { describe, expect, it } from 'vitest';
import { LaunchedGames } from './LaunchedGames.mjs';

const MINUTE = 60_000;
const played = (rest = {}) => ({ deviceId: 'den-tv', contentId: 'arcade:gb/sample', loadId: 'load-1', ...rest });

function setup(startedBy = 'adult-a') {
  const clock = { now: 1_000_000 };
  const games = new LaunchedGames({ clock: () => clock.now });
  games.record({ deviceId: 'den-tv', contentId: 'arcade:gb/sample', startedBy });
  return { clock, games };
}

describe('LaunchedGames', () => {
  it('names who started the game on that device, and nobody else\'s', () => {
    const { games } = setup();
    for (const other of [{ deviceId: 'hall-tv' }, { contentId: 'arcade:gb/other' }, { contentId: null }]) expect(games.find(played(other))).toBeNull();
    expect(games.find(played())).toEqual({ startedBy: 'adult-a', player: null });
  });

  it('says that somebody unknown started it', () => {
    expect(setup(null).games.find(played())).toEqual({ startedBy: null, player: null });
  });

  it('pays for one load, however long it lasts, and not for the next one', () => {
    const { clock, games } = setup();
    games.find(played());
    expect(games.find(played({ loadId: 'load-2' }))).toBeNull();
    clock.now += 600 * MINUTE;
    expect(games.find(played())).toMatchObject({ startedBy: 'adult-a' });
  });

  it('ends after five minutes in which the game was not seen', () => {
    const { clock, games } = setup();
    clock.now += 5 * MINUTE;
    expect(games.find(played({ loadId: null }))).toMatchObject({ startedBy: 'adult-a' });
    clock.now += 1;
    expect(games.find(played())).toBeNull();
  });

  it('keeps only the latest launch on a device', () => {
    const { games } = setup();
    games.record({ deviceId: 'den-tv', contentId: 'arcade:gb/sample', startedBy: null });
    expect(games.find(played())).toEqual({ startedBy: null, player: null });
    games.record({ deviceId: 'den-tv', contentId: 'arcade:gb/other', startedBy: 'child-a' });
    expect(games.find(played())).toBeNull();
  });
});
