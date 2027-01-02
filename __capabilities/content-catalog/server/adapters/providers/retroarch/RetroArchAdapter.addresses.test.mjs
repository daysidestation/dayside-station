import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RetroArchAdapter } from './RetroArchAdapter.mjs';

const config = {
  consoles: { gb: { label: 'Handheld', core: 'sample_core.so' } },
  launch: { package: 'org.example.player', activity: '.Main' },
};
const catalog = {
  games: { gb: [
    { id: 'sample-usa', title: 'Sample (USA)', rom: '/roms/sample.gb' },
    { id: 'sample', title: 'Sample (Europe)', rom: '/roms/sample-eu.gb' },
    { id: 'racer-usa', title: 'Racer (USA)', rom: '/roms/racer.gb' },
    { id: 'hidden-usa', title: 'Hidden (USA)', rom: '/roms/hidden.gb' },
  ] },
  overrides: { 'gb/hidden-usa': { hidden: true } },
};
const links = {
  'gb/sample-usa': { system: 'gb', gameId: 'sample-web', savesHere: true },
  'gb/racer-usa': { system: 'gb', gameId: 'racer', savesHere: false },
  'gb/hidden-usa': { system: 'gb', gameId: 'hidden', savesHere: false },
};

describe('what a game and a console answer to', () => {
  let adapter, logger;
  beforeEach(() => {
    logger = { warn: vi.fn() };
    adapter = new RetroArchAdapter({ config, catalog, logger, libraryLink: (id) => links[id] ?? null });
  });

  it('opens a game by the name its web library gives it', async () => {
    const item = await adapter.getItem('retroarch:gb/racer');
    expect(item).toMatchObject({ id: 'retroarch:gb/racer-usa', title: 'Racer' });
  });

  it('takes the catalog name first when both are in use', async () => {
    expect((await adapter.getItem('retroarch:gb/sample')).id).toBe('retroarch:gb/sample');
  });

  it('keeps a hidden game hidden under either name', async () => {
    expect(await adapter.getItem('retroarch:gb/hidden')).toBeNull();
  });

  it('has a record for a console', async () => {
    const item = await adapter.getItem('retroarch:gb');
    expect(item).toMatchObject({ id: 'retroarch:gb', title: 'Handheld', metadata: { type: 'console', gameCount: 4 } });
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
