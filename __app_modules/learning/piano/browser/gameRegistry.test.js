import { SOCIAL_GAMES } from '../../../../shared/contracts/games/socialGames.mjs';
import { describe, expect, it } from 'vitest';

import { gameOwnsEdgeHold, getGameEntry, getGameIds } from './gameRegistry.js';

describe('piano game registry ordering', () => {
  it('publishes Connect Four as the eighth game', () => {
    const gameIds = getGameIds();

    expect(gameIds[7]).toBe('connect-four');
    expect(getGameEntry(gameIds[7])).toMatchObject({
      label: 'Connect Four',
      status: 'released',
    });
  });

  it('registers 2048 last on the launcher, so no game already on it changes key', () => {
    const gameIds = getGameIds();
    const launcher = gameIds.filter((id) => !getGameEntry(id).officeHidden);

    expect(launcher.at(-1)).toBe('tiles-2048');
    expect(gameIds[7]).toBe('connect-four');
    expect(getGameEntry('tiles-2048')).toMatchObject({
      label: '2048',
      icon: 'game-2048',
      status: 'released',
      family: 'bound-action',
      exerciseGate: true,
      layout: 'replace',
    });
  });
});

describe('chess against a person', () => {
  it('is Chess\'s way of playing, not a game to pick: gated like Chess, off both menus, opened from the lobby', () => {
    const gameIds = getGameIds();
    expect(gameIds.at(-1)).toBe('chess-live');
    expect(getGameEntry('chess-live')).toMatchObject({
      label: 'Chess with a friend', icon: 'game-chess', status: 'released',
      exerciseGate: true, gateAs: 'chess', officeHidden: true, layout: 'replace',
    });
    expect(getGameEntry('chess-live').menuHidden).toBe(true);
    expect(getGameEntry('chess').personAs).toBe('chess-live');
  });
});

describe('games that use no game time', () => {
  it('are the ones played with a friend, by the same list as the server', () => {
    expect(getGameIds().filter((id) => getGameEntry(id).social)).toEqual([...SOCIAL_GAMES]);
  });
});

describe('the edge-key hold', () => {
  it('Sheet Music owns it (its menu); no game does', () => {
    expect(getGameEntry('sheet-music').ownsEdgeHold).toBe(true);
    expect(getGameIds().filter((id) => getGameEntry(id).ownsEdgeHold)).toEqual(['sheet-music']);
  });
});

describe('gameOwnsEdgeHold', () => {
  it('a crashed Sheet Music gives the hold back to the launcher, so the screen is never stuck', () => {
    expect(gameOwnsEdgeHold('sheet-music')).toBe(true);
    expect(gameOwnsEdgeHold('sheet-music', { crashed: true })).toBe(false);
    expect(gameOwnsEdgeHold('tetris')).toBe(false);
    expect(gameOwnsEdgeHold(null)).toBe(false);
  });
});
