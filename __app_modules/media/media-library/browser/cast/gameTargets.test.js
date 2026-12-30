import { describe, it, expect } from 'vitest';
import { gameFacts, holdsGames, isGame, sameContent, takesGame } from './gameTargets.js';

const GAME = { id: 'retroarch:gb/sample-game', type: 'game', title: 'Sample Game' };

describe('what a game is, for sending', () => {
  it('knows a game by its id or its type, and nothing else', () => {
    expect(isGame(GAME)).toBe(true);
    expect(isGame({ contentId: 'arcade:gb/sample-game' })).toBe(true);
    expect(isGame({ id: 'x:1', metadata: { type: 'game' } })).toBe(true);
    expect(isGame({ id: 'plex:1', type: 'movie' })).toBe(false);
    expect(isGame(null)).toBe(false);
  });

  it('knows a console, which holds games and is not one', () => {
    expect(holdsGames({ id: 'retroarch:gb', type: 'console' })).toBe(true);
    expect(holdsGames(GAME)).toBe(false);
  });

  it('reads its copy for the web, tells no copy from not known yet', () => {
    expect(gameFacts(GAME)).toBeNull();
    expect(gameFacts({ ...GAME, metadata: { runtimes: ['native'] } })).toEqual({ library: null });
    const library = { system: 'gb', gameId: 'sample', saves: true };
    expect(gameFacts({ ...GAME, metadata: { runtimes: ['native', 'library'], library } })).toEqual({ library });
  });

  it('goes only to a device that says it runs the system on a page', () => {
    expect(takesGame({ games: ['gb:web', 'nes:web'] }, 'gb')).toBe(true);
    expect(takesGame({ games: ['nes:web'] }, 'gb')).toBe(false);
    expect(takesGame({ games: ['gb:native'] }, 'gb')).toBe(false);
    expect(takesGame({ load: ['play'] }, 'gb')).toBe(false);
    expect(takesGame(null, 'gb')).toBe(false);
    // Its system is not read yet: any page that runs games.
    expect(takesGame({ games: ['nes:web'] })).toBe(true);
    expect(takesGame({ games: ['nes:native'] })).toBe(false);
  });

  it('matches a game with what a screen reports it as', () => {
    expect(sameContent('retroarch:gb/sample-game', 'arcade:gb/sample-game')).toBe(true);
    expect(sameContent('retroarch:gb/sample-game', 'arcade:gb/other')).toBe(false);
    expect(sameContent('plex:1', 'plex:1')).toBe(true);
    expect(sameContent('plex:1', 'jellyfin:1')).toBe(false);
  });
});
