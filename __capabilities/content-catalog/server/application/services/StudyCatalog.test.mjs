import { describe, expect, it, vi } from 'vitest';
import { StudyCatalog } from './StudyCatalog.mjs';

const member = { householdId: 'home', owner: 'learner', canAccess: id => !id.includes('private') };
const now = () => new Date('2027-01-05T01:00:00Z');
const lesson = (uid, props) => ({ uid, input: 'demo:' + uid, ...props });
const container = { itemType: 'container' };
const video = { mediaType: 'video', mediaUrl: '/stream', duration: 312 };
const audio = { ...video, mediaType: 'audio' };
const course = (items, metadata = {}) => ({ sections: [{ items }], metadata });

function setup(docs, items = {}, children = {}, records = {}) {
  const lists = {
    listByType: vi.fn(() => ({ lists: Object.entries(docs).map(([name, { metadata }]) => ({ name, metadata })) })),
    studyLists: async () => [{ name: 'family' }],
    getList: (_, name) => ({ name, title: name.toUpperCase(), ...docs[name] }),
  };
  const contentCatalog = {
    resolve: id => ({ source: id.split(':')[0], localId: id.split(':')[1] }),
    getItem: vi.fn(async ({ localId }) => {
      if (localId === 'down') throw Error('Unavailable');
      return { id: 'demo:' + localId, title: localId, ...items[localId] };
    }),
    capabilities: item => item.mediaUrl ? ['playable'] : [],
    getList: vi.fn(async ({ localId }) => children[localId].map(id => ({ id: 'demo:' + id }))),
    progressNamespace: async () => 'library',
  };
  const memory = { findProgress: vi.fn(async (id, namespace) => records[namespace + '/' + id]) };
  const catalog = new StudyCatalog({ lists, contentCatalog, memory, now, timeZone: 'America/Los_Angeles' });
  return { catalog, lists, contentCatalog, memory };
}

describe('StudyCatalog', () => {
  it('checks membership, visibility, opt-outs and scripture qualification before returning titles', async () => {
    const { catalog, lists } = setup({
      family: course([]), private: course([]), hidden: course([], { study: false }),
      off: course([], { presentation: 'standard' }), invalid: course([], { presentation: 'scripture' }),
      scheduled: course([lesson('due', { waitUntil: '2027-01-04' })]),
    });
    expect(await catalog.index('foreign', member)).toEqual([]);
    expect(lists.listByType).not.toHaveBeenCalled();
    expect(await catalog.index('home', member)).toEqual([
      { name: 'family', title: 'FAMILY', kind: 'scripture', paced: true },
      { name: 'scheduled', title: 'SCHEDULED', kind: 'media', paced: true },
    ]);
    expect(await catalog.page('family', 'home', member)).toBeNull();
    expect(await catalog.page('private', 'home', member)).toBeNull();
  });

  it('survives a cycle and an unavailable sibling and never resolves forbidden or URL inputs', async () => {
    const { catalog, contentCatalog } = setup({
      mixed: course([{ input: 'watchlist:mixed' }, lesson('down'), lesson('private'),
        { input: 'https://example.org' }, lesson('audio'), lesson('legacy', { action: 'List' })]),
    }, { audio, video }, { legacy: ['video'] }, { 'library/demo:audio': { playhead: 78, percent: 25 } });
    const page = await catalog.page('mixed', 'home', member);
    expect(page.items.filter(x => x.available).map(x => x.actions)).toEqual([['listen'], ['watch']]);
    expect(page.next).toMatchObject({ uid: 'audio', seconds: 78, duration: 312, percent: 25 });
    expect(JSON.stringify(page)).not.toMatch(/private|https|stream/);
    expect(contentCatalog.getItem.mock.calls.map(([ref]) => ref.localId)).not.toContain('private');
  });

  it('keeps calendar restrictions independent of media', async () => {
    const { catalog } = setup({ dated: course([
      lesson('held', { hold: true }), lesson('future', { waitUntil: '2027-01-05' }),
      lesson('past', { skipAfter: '2027-01-03' }), lesson('due', { waitUntil: '2027-01-04' }),
      lesson('hidden', { active: false }), lesson('weekend', { show_when: { days: 'weekend' } }),
    ]) }, { held: video, future: video, past: video, due: video });
    const page = await catalog.page('dated', 'home', member);
    expect(page.today).toBe('2027-01-04');
    expect(page.next).toMatchObject({ uid: 'due', actions: ['watch'] });
    expect(page.items.map(x => x.uid)).toEqual(['held', 'future', 'past', 'due']);
  });

  it('honors namespaces, repeated containers, completion, reading capabilities and open totals', async () => {
    const { catalog, memory } = setup({
      pool: course([lesson('first'), lesson('nested'), lesson('nested', { uid: 'again' })],
        { namespace: 'group', pool: 'demo:source' }),
    }, { first: video, nested: container, audio: { ...audio, content: { data: [{ text: 'Hello' }] } } },
    { nested: ['nested', 'audio'] }, { 'group/demo:audio': { playhead: 78 }, 'group/demo:first': { percent: 95 } });
    const page = await catalog.page('pool', 'home', member);
    expect(page.total).toBeNull();
    expect(page.items[0].complete).toBe(true);
    expect(new Set(page.items.map(x => x.uid)).size).toBe(3);
    expect(page.next).toMatchObject({ actions: ['read', 'listen'], seconds: 78 });
    expect(memory.findProgress).toHaveBeenCalledWith('demo:audio', 'group');
  });

  it('uses queue children in provider order and reads progress once, without re-fetching playable leaves', async () => {
    const { catalog, contentCatalog, memory } = setup({
      talks: course([lesson('queue', { action: 'Queue' })]),
    });
    contentCatalog.getList.mockResolvedValue({ children: [
      { ...video, id: 'demo:second', title: 'Second' },
      { ...audio, id: 'demo:first', title: 'First' },
    ] });
    memory.listProgress = vi.fn(async () => [{ contentId: 'demo:first', playhead: 78 }]);
    const result = await catalog.page('talks', 'home', member);
    expect(result.items.map(x => x.title)).toEqual(['Second', 'First']);
    expect(result.next.title).toBe('First');
    expect(contentCatalog.getItem).not.toHaveBeenCalled();
    expect(memory.listProgress).toHaveBeenCalledTimes(1);
  });

  it('limits sparse traversal and resumes inside a container without losing the next lesson', async () => {
    const ids = [...Array(160).fill('down'), 'audio'];
    const { catalog, contentCatalog } = setup({ course: course([lesson('series')]) },
      { series: container, audio }, { series: ids });
    const first = await catalog.page('course', 'home', member);
    expect(first.items).toEqual([]);
    expect(contentCatalog.getItem.mock.calls.length).toBeLessThanOrEqual(128);
    const second = await catalog.page('course', 'home', member, { cursor: first.cursor });
    expect(second.next.title).toBe('audio');
    expect(second.cursor).toBeNull();
  });

  it('passes the viewer to providers and drops disabled or denied rows before traversal', async () => {
    const viewer = { actor: 'learner' };
    const { catalog, contentCatalog } = setup({ mixed: course([lesson('queue', { action: 'Queue' })]) },
      { story: video, inactive: { ...audio, disabled: true } });
    contentCatalog.getList.mockResolvedValue({ children: [
      { id: 'demo:hidden', disabled: true }, { id: 'demo:private' },
      { id: 'demo:inactive' }, { id: 'demo:story' },
    ] });
    const page = await catalog.page('mixed', 'home', { ...member, viewer });
    expect(page.items.map(item => item.title)).toEqual(['story']);
    expect(contentCatalog.getList).toHaveBeenCalledWith(expect.anything(), null, { viewer });
    expect(contentCatalog.getItem.mock.calls.map(([ref]) => ref.localId)).toEqual(['inactive', 'story']);
    expect(contentCatalog.getItem).toHaveBeenCalledWith(expect.anything(), null, { viewer });
  });

  it('keeps a text-only readalong readable without offering a nonexistent stream', async () => {
    const { catalog } = setup({ texts: course([lesson('story')]) }, {
      story: { ...audio, content: { data: [{ text: 'Read this.' }] },
        metadata: { contentFormat: 'readalong', playbackAvailable: false } },
    });
    const page = await catalog.page('texts', 'home', member);
    expect(page.next).toMatchObject({ actions: ['read'], available: true });
  });

  it('resumes beyond a completed page and rejects stale and cross-source continuations', async () => {
    const rows = Array.from({ length: 52 }, (_, i) => lesson('v' + i, { watched: i < 50 }));
    const { catalog } = setup({ series: course(rows), other: course(rows) },
      Object.fromEntries(rows.map(({ uid }) => [uid, video])));
    const first = await catalog.page('series', 'home', member);
    expect(first.items).toHaveLength(50);
    expect(first.next.uid).toBe('v50');
    const options = { cursor: first.cursor };
    expect(await catalog.page('series', 'home', member, options)).toMatchObject({
      total: 52, completed: 50, cursor: null, items: [{ uid: 'v50' }, { uid: 'v51' }],
    });
    await expect(catalog.page('other', 'home', member, options)).rejects.toMatchObject({ status: 400 });
    rows.reverse();
    await expect(catalog.page('series', 'home', member, options)).rejects.toMatchObject({ status: 400 });
  });

  it('a lesson for some days goes by the day at home, not by the one in UTC', async () => {
    // `now` is Monday evening at home and already Tuesday in UTC.
    const { catalog } = setup({ days: course([lesson('tuesday', { days: 'Tuesday' }), lesson('monday', { days: 'Monday' })]) }, { monday: video, tuesday: video });
    expect((await catalog.page('days', 'home', member)).next).toMatchObject({ uid: 'monday' });
  });
});
