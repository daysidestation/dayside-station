// tests/isolated/adapter/persistence/YamlMediaProgressMemory.readCache.test.mjs
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock FileIO so we can count parses (loadYaml) and control file metadata.
vi.mock('#system/utils/FileIO.mjs', () => ({
  loadYaml: vi.fn(() => ({ 'plex:1': { percent: 50, playhead: 10 } })),
  saveYaml: vi.fn(),
  copyFileOnce: vi.fn(),
  saveYamlToPathAtomic: vi.fn(),
  deleteYaml: vi.fn(),
  listYamlFiles: vi.fn(() => []),
  dirExists: vi.fn(() => false),
  getLinkStatsIfPresent: vi.fn(),
}));

const FileIO = await import('#system/utils/FileIO.mjs');
const { MediaProgress } = await import("../../../../__capabilities/content-catalog/server/domain/entities/MediaProgress.mjs");
const { YamlMediaProgressMemory } = await import(
  "../../../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs"
);

function makeMemory() {
  return new YamlMediaProgressMemory({ basePath: '/fake/base' });
}

describe('YamlMediaProgressMemory read cache', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    FileIO.getLinkStatsIfPresent.mockReturnValue({ isSymbolicLink: () => false, mtimeMs: 100 });
    FileIO.loadYaml.mockReturnValue({ 'plex:1': { percent: 50, playhead: 10 } });
  });

  it('parses the file once across repeated reads when mtime is unchanged', async () => {
    const memory = makeMemory();
    await memory.findProgress('plex:1', 'plex');
    await memory.findProgress('plex:1', 'plex');
    await memory.listProgress('plex');
    expect(FileIO.loadYaml).toHaveBeenCalledTimes(1);
  });

  it('re-parses when the file mtime changes', async () => {
    const memory = makeMemory();
    await memory.findProgress('plex:1', 'plex'); // parse 1
    FileIO.getLinkStatsIfPresent.mockReturnValue({ isSymbolicLink: () => false, mtimeMs: 200 });
    await memory.findProgress('plex:1', 'plex'); // parse 2
    expect(FileIO.loadYaml).toHaveBeenCalledTimes(2);
  });

  it('reads current data for a write and invalidates the display cache on commit', async () => {
    const memory = makeMemory();
    await memory.findProgress('plex:1', 'plex'); // parse 1, cache populated
    await memory.saveProgress(
      new MediaProgress({ contentId: 'plex:1', playhead: 20, duration: 100 }),
      'plex'
    ); // invalidates
    expect(FileIO.loadYaml).toHaveBeenCalledTimes(2); // parse 2, fresh for write
    await memory.findProgress('plex:1', 'plex'); // parse 3
    expect(FileIO.loadYaml).toHaveBeenCalledTimes(3);
  });

  it('caches per storage path independently', async () => {
    const memory = makeMemory();
    await memory.findProgress('plex:1', 'plex');
    await memory.findProgress('plex:1', 'scripture');
    expect(FileIO.loadYaml).toHaveBeenCalledTimes(2);
  });
});
