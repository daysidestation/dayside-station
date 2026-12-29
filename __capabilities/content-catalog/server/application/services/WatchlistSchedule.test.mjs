import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ListManagementService } from './ListManagementService.mjs';
import { YamlListDatastore } from '../../adapters/persistence/YamlListDatastore.mjs';
import { ReadalongAdapter } from '../../adapters/providers/readalong/ReadalongAdapter.mjs';
import { ListAdapter } from '../../adapters/providers/list/ListAdapter.mjs';
import * as listConfigCodec from '../../domain/utils/listConfigCodec.mjs';

const source = `title: Test readings
metadata:
  namespace: test-study
  versions:
    nt: [nirv, nrsv]
items:
  # Keep this comment
  - {uid: a, title: Matthew 1, wait_until: '2026-12-28', skip_after: '2027-01-03', play: {contentId: 'scriptures:23146'}}
  - {uid: b, title: Matthew 2, wait_until: '2027-01-04', skip_after: '2027-01-10', play: {contentId: 'scriptures:23171'}}
  - {uid: c, title: Matthew 3, wait_until: '2027-01-11', skip_after: '2027-01-17', play: {contentId: 'scriptures:23194'}}
`;
function fixture({ onTestFinished }, yaml = source) {
  const root = mkdtempSync(path.join(tmpdir(), 'schedule-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  function write(rel, text = 'test') {
    const p = path.join(root, rel);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, text);
    return p;
  }
  const file = write('content/lists/watchlists/example.yml', yaml);
  write('readalong/scripture/manifest.yml', 'resolver: scripture\naudioDefaults: {nrsv: {nt: nrsv-laughlin}}');
  for (const id of [23146, 23171, 23194]) {
    for (const v of ['nirv', 'nrsv']) write('readalong/scripture/nt/' + v + '/' + id + '-chapter.yml');
    write('audio/scripture/nt/nrsv-laughlin/' + id + '-chapter.mp3');
  }
  const mediaProgressMemory = { listProgress: vi.fn(async () => []) };
  const readalongAdapter = new ReadalongAdapter({
    dataPath: root + '/readalong',
    mediaPath: root + '/audio',
    mediaProgressMemory,
  });
  const listStore = new YamlListDatastore({ dataDir: root, listConfigCodec });
  const now = () => new Date('2027-01-04T10:00:00Z');
  const svc = new ListManagementService({ listStore, readalongAdapter, now, logger: {} });
  const registry = {
    resolve: id => ({
      adapter: readalongAdapter,
      localId: id.replace(/^scriptures:/, 'scripture/').replace(/^readalong:/, ''),
    }),
  };
  const playback = new ListAdapter({ dataPath: root, registry, mediaProgressMemory, now });
  return { svc, file, playback, mediaProgressMemory, write };
}

describe('Watchlist schedules', () => {
  it('previews a dated draft without writing, preserves source, and rejects stale commits', async ctx => {
    const { svc, file, write } = fixture(ctx);
    write('audio/scripture/nt/nirv/23146-chapter.mp3');
    const original = await svc.watchlistDocument('example');
    expect(original.yaml).toBe(source);
    const draft = {
      revision: original.revision,
      yaml: source.replace('Test readings', 'Updated'),
      date: '2027-01-03',
    };
    expect((await svc.watchlistDocument('example', null, draft)).schedule.queue).toEqual(['a']);
    expect(readFileSync(file, 'utf8')).toBe(source);
    const saved = await svc.watchlistDocument('example', null, draft, true);
    expect(saved.revision).not.toBe(original.revision);
    expect(readFileSync(file, 'utf8')).toBe(draft.yaml);
    await expect(svc.watchlistDocument('example', null, draft, true)).rejects.toMatchObject({
      name: 'ConflictError',
    });
  });
  it('uses the same fallback selection for listening and playback while preserving text priority', async ctx => {
    const { svc, playback } = fixture(
      ctx,
      source.replace('  namespace:', '  translationStrategy: fallback\n  namespace:'),
    );
    expect((await svc.studyLists()).map(x => x.name)).toEqual(['example']);
    const schedule = await svc.studySchedule('example', null, { medium: 'listen' });
    expect(schedule.queue).toEqual(['b', 'a']);
    expect(schedule.items[1].version).toBe('nrsv');
    expect((await svc.studySchedule('example')).items[1].version).toBe('nirv');
    const list = await playback.getList('watchlist:example');
    expect(list.children.find(x => x.metadata.uid === 'b').id).toBe(schedule.items[1].contentId);
  });
  it('rotates partial readings after missed chapters, and reads one namespace once', async ctx => {
    const { svc, mediaProgressMemory } = fixture(ctx);
    mediaProgressMemory.listProgress.mockResolvedValue([
      { contentId: 'readalong:scripture/nt/nirv/23171', percent: 90 },
    ]);
    const s = await svc.studySchedule('example');
    expect(s.queue).toEqual(['a', 'b']);
    expect(s.items[1].version).toBe('nrsv');
    expect(mediaProgressMemory.listProgress).toHaveBeenCalledTimes(1);
    expect(mediaProgressMemory.listProgress).toHaveBeenCalledWith('test-study');
    expect((await svc.studySchedule('example', null, { medium: 'listen' })).queue).toEqual(['b']);
  });
  it('rejects new validation errors and path escapes without changing the original', async ctx => {
    const { svc, file } = fixture(ctx);
    const { revision } = await svc.watchlistDocument('example');
    for (const yaml of [
      source.replace('uid: b', 'uid: a'),
      source.replace('test-study', 'other'),
      source.replace('2027-01-03', '2027-02-30'),
      source.replace('nirv', 'unknown'),
      source + 'items: []\n',
      'invalid: [',
    ]) {
      await expect(svc.watchlistDocument('example', null, { revision, yaml }, true)).rejects.toMatchObject({
        name: 'ValidationError',
      });
    }
    await expect(svc.watchlistDocument('../menus/example')).rejects.toMatchObject({ name: 'ValidationError' });
    expect(readFileSync(file, 'utf8')).toBe(source);
  });
  it('keeps repeated occurrences distinct, and counts each chapter just once', async ctx => {
    const { svc, mediaProgressMemory } = fixture(
      ctx,
      source.replace('23146', '23171').replace('  namespace:', '  translationStrategy: fallback\n  namespace:'),
    );
    const current = await svc.studySchedule('example');
    expect(current.items).toHaveLength(3);
    expect(current.queue).toEqual(['b']);
    expect(current.progress).toEqual({ total: 1, complete: 0 });
    mediaProgressMemory.listProgress.mockResolvedValue([
      { contentId: 'readalong:scripture/nt/nrsv/23171', percent: 55, studyVerse: 3 },
    ]);
    const resume = await svc.studySchedule('example');
    expect(resume.items[0].version).toBe('nrsv');
    expect(resume.items[1].editions[1].verse).toBe(3);
    mediaProgressMemory.listProgress.mockResolvedValue([
      { contentId: 'readalong:scripture/nt/nrsv/23171', percent: 90 },
    ]);
    const done = await svc.studySchedule('example');
    expect(done.queue).toEqual([]);
    expect(done.progress).toEqual({ total: 1, complete: 1 });
    expect(done.items.slice(0, 2).every(x => x.complete)).toBe(true);
  });
  it('handles bare calendar dates, visibility rules, holds and gaps', async ctx => {
    const { svc } = fixture(
      ctx,
      source
        .replace(/'(\d{4}-\d{2}-\d{2})'/g, '$1')
        .replace('uid: a', 'uid: a, hold: true')
        .replace('uid: b', 'uid: b, active: false'),
    );
    expect(await svc.studyLists()).toHaveLength(1);
    const schedule = await svc.studySchedule('example');
    expect(schedule.items.map(x => x.status)).toEqual(['held', 'held', 'future']);
    expect(schedule.items[1].inheritedHold).toBe(true);
    expect(schedule.queue).toEqual([]);
    expect(schedule.progress.total).toBe(0);
  });
  it('leaves legacy problems editable, and never publishes mixed lists to Study', async ctx => {
    const legacy = source.replace('uid: b', 'uid: a').replace('scriptures:23194', 'plex:12');
    const { svc } = fixture(ctx, legacy);
    expect(await svc.studyLists()).toEqual([]);
    const doc = await svc.watchlistDocument('example');
    expect(doc.schedule.eligible).toBe(false);
    const saved = await svc.watchlistDocument(
      'example',
      null,
      { yaml: legacy.replace('Test readings', 'Edited'), revision: doc.revision },
      true,
    );
    expect(saved.previousYaml).toBe(legacy);
    await expect(svc.studySchedule('example')).rejects.toMatchObject({ name: 'NotFoundError' });
    await expect(
      svc.watchlistDocument(
        'example',
        null,
        { revision: saved.revision, yaml: legacy.replace('uid: c', 'uid: a') },
        true,
      ),
    ).rejects.toThrow('Duplicate UID');
  });
  it('rechecks the revision after resolving editions, before writing the draft', async ctx => {
    const { svc, mediaProgressMemory, file } = fixture(ctx);
    const { revision } = await svc.watchlistDocument('example');
    const external = source.replace('Test readings', 'Another edit');
    mediaProgressMemory.listProgress.mockImplementationOnce(async () => {
      writeFileSync(file, external);
      return [];
    });
    await expect(svc.watchlistDocument('example', null, { yaml: source, revision }, true)).rejects.toMatchObject({
      name: 'ConflictError',
    });
    expect(readFileSync(file, 'utf8')).toBe(external);
  });
});

it('keeps opted-out schedules in Admin only', async ctx => {
  const { svc } = fixture(ctx, source.replace('metadata:', 'metadata:\n  study: false'));
  expect(await svc.studyLists()).toEqual([]);
  await expect(svc.studySchedule('example')).rejects.toThrow();
  expect((await svc.watchlistDocument('example')).schedule.eligible).toBe(true);
});
