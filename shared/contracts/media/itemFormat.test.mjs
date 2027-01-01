import { describe, expect, it } from 'vitest';
import { gameReference, resolveGameReference, formatOf, isGameId, playedGameId } from './itemFormat.mjs';

describe('formatOf', () => {
  it.each([
    ['its own format', { format: 'audio', type: 'game' }, 'audio'],
    ['a game by its type', { type: 'game' }, 'game'],
    ['a game by its catalog type', { metadata: { type: 'game' } }, 'game'],
    ['a game by its content id alone', { contentId: 'retroarch:gb/sample-usa' }, 'game'],
    ['a game by its catalog id alone', { id: 'arcade:gb/sample' }, 'game'],
    ['a game an old record calls a video', { contentId: 'retroarch:gb/sample-usa', format: 'video' }, 'game'],
    ['video, for one that says nothing', {}, 'video'],
    ['video, for no item', null, 'video'],
  ])('%s', (_name, item, format) => expect(formatOf(item)).toBe(format));
});

describe('isGameId', () => {
  it.each(['retroarch:gb/sample-usa', 'arcade:homebrew/sample'])('%s is a game', (id) => expect(isGameId(id)).toBe(true));
  // A console's own page, the arcade menu and a lighting hold (`arcade:<effect>`) are not games.
  it.each(['retroarch:gb', 'retroarch:', 'retroarch:gb/', 'arcade:menu', 'arcade:sample_lights', 'arcade:gb/a/b', 'plex:1', 'files:arcade:gb/x', '', null, undefined, 7])(
    '%j is not', (id) => expect(isGameId(id)).toBe(false));
});

describe('playedGameId', () => {
  it('is the game\'s place in the catalog, or its library\'s own', () => {
    expect(playedGameId({ system: 'gb', id: 'sample', catalogId: 'gbc/sample-usa' })).toBe('arcade:gbc/sample-usa');
    expect(playedGameId({ system: 'gb', id: 'sample', catalogId: null })).toBe('arcade:gb/sample');
    expect(isGameId(playedGameId({ system: 'gb', id: 'sample' }))).toBe(true);
  });
});

describe('portable game references', () => {
  it('distinguishes the console from the playable across aliases', () => {
    expect(gameReference('retroarch:snes')).toBe('console:snes');
    expect(isGameId('console:snes')).toBe(false);
    expect(resolveGameReference('console:snes')).toBe('retroarch:snes');
    for (const prefix of ['game', 'retroarch', 'arcade']) {
      const ref = gameReference(prefix + ':snes/sample');
      expect(ref).toBe('game:snes/sample');
      expect(isGameId(ref)).toBe(true);
      expect(resolveGameReference(ref)).toBe('retroarch:snes/sample');
    }
  });
  it.each(['game:snes', 'console:snes/sample', 'game:a/b/c', 'arcade:menu', 'plex:123'])('leaves %s alone', id => {
    expect(gameReference(id)).toBeNull();
    expect(resolveGameReference(id)).toBe(id);
  });
});
