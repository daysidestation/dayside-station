// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { EmulatorLibraryService } from './EmulatorLibraryService.mjs';
import { buildCatalog, resolveGameRules } from './EmulatorCatalog.mjs';

const library = (config) => new EmulatorLibraryService({
  loadConfig: () => config, buildCatalog, resolveGameRules, logger: { warn() {} },
}).getLibrary();

describe('the library answer', () => {
  it('says for each game which catalog game it is and whether it can save here', () => {
    const { games } = library({
      systems: { gb: { core: 'gb' }, snes: { core: 'snes' } },
      games: [
        { id: 'sample-game', system: 'gb', saveMode: 'battery', catalogId: 'gb/sample-usa' },
        { id: 'sample-puzzle', system: 'gb', saveMode: 'none' },
        { id: 'sample-racer', system: 'snes', saveMode: 'battery', catalogId: 'snes/racer-usa' },
      ],
    });
    expect(games.map(({ id, catalogId, savesHere }) => ({ id, catalogId, savesHere }))).toEqual([
      { id: 'sample-game', catalogId: 'gb/sample-usa', savesHere: true },
      { id: 'sample-puzzle', catalogId: null, savesHere: false },
      { id: 'sample-racer', catalogId: 'snes/racer-usa', savesHere: false },
    ]);
  });

  it('gives each system its own rules when two use one game id', () => {
    const { games } = library({
      systems: { gb: { core: 'gb' }, gba: { core: 'gba' } },
      games: [{ id: 'sample', system: 'gb', saveMode: 'none' }, { id: 'sample', system: 'gba', saveMode: 'battery', saveOwner: 'child-a' }],
    });
    expect(games.map(({ saveMode, saveOwner, savesHere }) => [saveMode, saveOwner, savesHere]))
      .toEqual([['none', null, false], ['battery', 'child-a', true]]);
  });
});
