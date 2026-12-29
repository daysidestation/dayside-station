import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveFormat } from '../../../domain/utils/resolveFormat.mjs';
import { plainMediaDescriber } from '../../../application/MediaDescriber.mjs';
import { RetroArchAdapter } from './RetroArchAdapter.mjs';

const config = {
  consoles: { gb: { label: 'Handheld', core: 'sample_core.so' } },
  launch: { package: 'org.example.player', activity: '.Main' },
};
const catalog = { games: { gb: [
  { id: 'sample-usa', title: 'Sample (USA)', rom: '/roms/sample.gb' },
  { id: 'racer-usa', title: 'Racer (USA)', rom: '/roms/racer.gb' },
  { id: 'plain-usa', title: 'Plain (USA)', rom: '/roms/plain.gb' },
] } };
const links = {
  'gb/sample-usa': { system: 'gb', gameId: 'sample', saveMode: 'battery', savesHere: true, saveOwner: 'child-a' },
  'gb/racer-usa': { system: 'snes', gameId: 'racer', saveMode: 'battery', savesHere: false, saveOwner: null },
};
const native = { runtimes: ['native'] };
const EXPECTED = [
  ['gb/sample-usa', { runtimes: ['native', 'library'], library: { system: 'gb', gameId: 'sample', saves: true } }],
  ['gb/racer-usa', { runtimes: ['native', 'library'], library: { system: 'snes', gameId: 'racer', saves: false } }],
  ['gb/plain-usa', native],
];

describe('a catalog game says it is a game and what can run it', () => {
  let adapter, libraryLink;
  beforeEach(() => {
    libraryLink = vi.fn((id) => links[id] ?? null);
    adapter = new RetroArchAdapter({ config, catalog, libraryLink });
  });
  const facts = ({ metadata: { runtimes, library } }) => (library ? { runtimes, library } : { runtimes });

  it('is of format game and kind game, never a video', async () => {
    const item = await adapter.getItem('retroarch:gb/sample-usa');
    expect(adapter.contentFormat).toBe('game');
    expect(resolveFormat(item, adapter)).toBe('game');
    const listed = await adapter.getList('retroarch:gb');
    const { items: found } = await adapter.search({ text: 'sample' });
    const [console_] = await adapter.getList('');
    for (const each of [item, listed[0], found[0], console_]) expect(plainMediaDescriber.kindOf(each)).toBe('game');
  });

  it.each(EXPECTED)('%s: item, list and search agree', async (id, expected) => {
    const of = (items) => items.find((item) => item.id === `retroarch:${id}`);
    expect(facts(await adapter.getItem(`retroarch:${id}`))).toEqual(expected);
    expect(facts(of(await adapter.getList('retroarch:gb')))).toEqual(expected);
    expect(facts(of((await adapter.search({ text: '' })).items))).toEqual(expected);
  });

  it('asks for the link by the id without its prefix', async () => {
    await adapter.getItem('retroarch:gb/sample-usa');
    expect(libraryLink.mock.calls).toEqual([['gb/sample-usa']]);
  });

  it('runs only on its own console emulator where there is no web library', async () => {
    adapter = new RetroArchAdapter({ config, catalog });
    expect(facts(await adapter.getItem('retroarch:gb/sample-usa'))).toEqual(native);
  });
});
