import { describe, it, expect, afterEach } from 'vitest';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTempDir, deleteDir, writeFile } from '#system/utils/FileIO.mjs';
import { RuntimeLaunchRepository } from './RuntimeLaunchRepository.mjs';
import { Launch } from '../../domain/launch/Launch.mjs';

let dir;
afterEach(() => { if (dir) deleteDir(dir); dir = null; });

const launchOf = (id, scopeKey = 'scope-a', attempt = 1) => Launch.reserve({
  id, scopeKey, occurrenceKey: 'occ', resumeKey: 'item', attempt, request: { token: 't', digest: 'd' }, payloadDigest: 'p',
  snapshot: { launch_id: id }, executionKey: 'k', now: new Date('2030-01-06T18:00:00Z'),
});

describe('RuntimeLaunchRepository', () => {
  it('a missing store reads as no launch', async () => {
    dir = await createTempDir(path.join(tmpdir(), 'launch-repo-'));
    const repository = new RuntimeLaunchRepository({ root: path.join(dir, 'never-made') });
    expect(await repository.all()).toEqual([]);
    expect(await repository.inScope('scope-a')).toEqual([]);
    expect(await repository.get('la_1')).toBeNull();
    expect(await repository.remove('la_1')).toBe(false);
  });

  it('keeps one record per launch and finds them by scope, resume key, occurrence and id', async () => {
    dir = await createTempDir(path.join(tmpdir(), 'launch-repo-'));
    const repository = new RuntimeLaunchRepository({ root: path.join(dir, 'launches') });
    await repository.save(launchOf('la_2', 'scope-a', 2));
    await repository.save(launchOf('la_1', 'scope-a', 1));
    await repository.save(launchOf('la_3', 'scope-b', 1));
    expect((await repository.inScope('scope-a')).map((l) => l.id)).toEqual(['la_1', 'la_2']);
    expect((await repository.withResumeKey('item')).length).toBe(3);
    expect((await repository.withOccurrence('occ')).length).toBe(3);
    expect((await repository.get('la_3')).scopeKey).toBe('scope-b');
    expect(await repository.remove('la_3')).toBe(true);
    expect(await repository.get('la_3')).toBeNull();
  });

  it('skips and logs a record it cannot read, and never takes it for a launch', async () => {
    dir = await createTempDir(path.join(tmpdir(), 'launch-repo-'));
    const lines = [];
    const repository = new RuntimeLaunchRepository({ root: dir, logger: { warn: (event, data) => lines.push([event, data]) } });
    writeFile(path.join(dir, 'la_bad.json'), '{not json');
    await repository.save(launchOf('la_1'));
    expect((await repository.all()).map((l) => l.id)).toEqual(['la_1']);
    expect(lines).toEqual([['participant.launch.record_unreadable', { file: 'la_bad.json', code: null }]]);
  });

  it('refuses a relative root', () => {
    expect(() => new RuntimeLaunchRepository({ root: 'launches' })).toThrow();
  });
});
