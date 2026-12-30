/** One game, one shape, and one set of facts, from search, its console's list and its own page. */
import { describe, it, expect } from 'vitest';
import { RetroArchAdapter } from './RetroArchAdapter.mjs';
import { artOf } from '../../../domain/media/mediaArt.mjs';

const game = { id: 'sample', title: 'Sample Game (USA)', rom: '/g/s.rom', thumbnail: 'c/s.png', thumbRatio: 0.7, lastPlayed: '2026-01-01' };
const adapter = (games) => new RetroArchAdapter({
  config: { launch: { package: 'p', activity: 'a' }, consoles: { c: { label: 'Sample Console', core: 'c.so', menuStyle: 'arcade' } } },
  catalog: { games: { c: games }, overrides: {} },
});

describe('a game has one shape', () => {
  it.each([[0.7, 'landscape'], [1, 'square'], [1.4, 'tall'], [undefined, 'square']])('height over width %s: %s', async (thumbRatio, shape) => {
    const retro = adapter([{ ...game, thumbRatio }]);
    const rows = [(await retro.search({ text: 'sample' })).items[0], (await retro.getList('retroarch:c'))[0], await retro.getItem('retroarch:c/sample')];
    expect(rows.map((row) => artOf(row).shape)).toEqual([shape, shape, shape]);
    expect(new Set(rows.map(({ id, title, thumbnail, metadata: { parentTitle, lastPlayed } }) => JSON.stringify([id, title, thumbnail, parentTitle, lastPlayed]))).size).toBe(1);
  });
});
