import { describe, expect, it } from 'vitest';
import { GAME_DEFINITION_FILE, GAME_DEFINITIONS_FOLDER, GAME_MANIFESTS_FOLDER, createGameDataFiles } from './gameDataFiles.mjs';
import { createGameDataFiles as published } from '../../participants.mjs';

describe('the game data layout a launcher housekeeping is handed', () => {
  const layout = createGameDataFiles();

  it('is published from the participants entry', () => {
    expect(published()).toEqual(layout);
  });

  it('names the definition files the definition store reads', () => {
    expect(layout.definitions).toMatchObject({ folder: GAME_DEFINITIONS_FOLDER, file: GAME_DEFINITION_FILE });
    expect(layout.definitions.segment.test('game-a')).toBe(true);
    expect(layout.definitions.segment.test('../x')).toBe(false);
  });

  it('names exactly the manifest files the manifest store loads: .yml or .yaml, any case', () => {
    expect(layout.manifests.folder).toBe(GAME_MANIFESTS_FOLDER);
    for (const name of ['game-a.yml', 'game-a.yaml', 'Game-B.YML']) expect(layout.manifests.file.test(name)).toBe(true);
    for (const name of ['notes.txt', 'game-a.json']) expect(layout.manifests.file.test(name)).toBe(false);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(layout) && Object.isFrozen(layout.definitions) && Object.isFrozen(layout.manifests)).toBe(true);
  });
});
