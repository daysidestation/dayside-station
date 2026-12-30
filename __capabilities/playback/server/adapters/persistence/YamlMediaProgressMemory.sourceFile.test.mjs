// @vitest-environment node
// 2026-12-08: a talk series kept its progress in talk.yml (one file, no talk/
// folder). Listing the source read only a folder, so the queue saw no talk ever
// heard: a hand-off of the conference restarted the talk being heard at 0 s.
import { describe, test, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { YamlMediaProgressMemory } from './YamlMediaProgressMemory.mjs';
import { MediaProgress } from '../../../../content-catalog/server/domain/entities/MediaProgress.mjs';

describe('YamlMediaProgressMemory: the last finish', () => {
  test('is kept, also by a writer that does not know it; a mark can clear it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'progress-last-finish-'));
    const memory = new YamlMediaProgressMemory({ basePath: dir });
    const state = (more) => new MediaProgress({ contentId: 'plex:1', playhead: 20, duration: 6000, now: 0, ...more });
    const kept = async () => (await memory.findProgress('plex:1', 'plex')).lastCompletedAt;
    await memory.saveProgress(state({ completedAt: '2026-10-01 20:00:00', lastCompletedAt: '2026-11-01 20:00:00' }), 'plex');
    expect(await kept()).toBe('2026-11-01 20:00:00');
    await memory.saveProgress(state(), 'plex');
    expect(await kept()).toBe('2026-11-01 20:00:00');
    await memory.saveProgress(state({ lastCompletedAt: null }), 'plex');
    expect(await kept()).toBeUndefined();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('YamlMediaProgressMemory.listSourceProgress', () => {
  let dir;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('a source kept in one file lists that file', async () => {
    dir = mkdtempSync(join(tmpdir(), 'progress-source-file-'));
    writeFileSync(join(dir, 'talk.yml'), "talk:conf/25:\n  playhead: 459\n  duration: 842\n");
    const list = await new YamlMediaProgressMemory({ basePath: dir }).listSourceProgress('talk');
    expect(list.map((p) => [p.contentId, p.playhead])).toEqual([['talk:conf/25', 459]]);
  });

  test('a source with library files lists those, not a file of the same name beside them', async () => {
    dir = mkdtempSync(join(tmpdir(), 'progress-source-dir-'));
    mkdirSync(join(dir, 'plex'));
    writeFileSync(join(dir, 'plex', '5_music.yml'), "plex:1:\n  playhead: 30\n  duration: 200\n");
    writeFileSync(join(dir, 'plex.yml'), "plex:9:\n  playhead: 99\n  duration: 200\n");
    const list = await new YamlMediaProgressMemory({ basePath: dir }).listSourceProgress('plex');
    expect(list.map((p) => p.contentId)).toEqual(['plex:1']);
  });

  test('a source with neither lists nothing', async () => {
    dir = mkdtempSync(join(tmpdir(), 'progress-source-none-'));
    expect(await new YamlMediaProgressMemory({ basePath: dir }).listSourceProgress('talk')).toEqual([]);
  });
});
