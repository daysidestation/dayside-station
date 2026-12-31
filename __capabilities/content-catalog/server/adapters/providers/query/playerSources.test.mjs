import { describe, it, expect, vi } from 'vitest';
import { createPlayerSources } from './playerSources.mjs';
import { PlayedFacts } from './PlayedFacts.mjs';

const moment = { now: new Date('2026-12-30T20:00:00Z'), timeZone: 'America/Los_Angeles' };
const read = async (_source, fn) => ({ value: await fn() });
const item = (id, more = {}) => ({ id, title: `Shot ${id}`, mediaType: 'video', thumbnail: `/${id}.jpg`, metadata: { type: 'video' }, ...more });

describe('the sources of what plays', () => {
  it('a title carries its item for the player, and a piece says of what and which part', async () => {
    const piece = item('photos:1#seg0', { segment: { start: 0, end: 5, index: 0, total: 2 }, clipSource: { contentId: 'photos:1' } });
    const kinds = { resolve: vi.fn(async () => [item('photos:2'), piece]) };
    const entry = { id: 'q:0', kind: 'immich', line: { source: 'immich' } };
    const found = await createPlayerSources({ kinds, factsOf: () => ({ labels: ['x'] }) }).immich.find(entry, moment, { read, limit: 1 });
    expect(found.nodes[0]).toMatchObject({ id: 'photos:2', title: 'Shot photos:2', type: 'video', art: { url: '/photos:2.jpg' }, facts: { labels: ['x'] } });
    expect(found.nodes[0].part).toBeUndefined();
    expect(found.nodes[1]).toMatchObject({ id: 'photos:1#seg0', of: 'photos:1', part: { start: 0, end: 5 } });
    expect(found.nodes[1].play).toBe(piece);
    expect(kinds.resolve.mock.calls[0]).toEqual([entry.line, expect.objectContaining({ now: moment.now, limit: 1 })]);
    // Addresses and places to go on from are of this moment: never kept.
    expect(found.until).toEqual(moment.now);
  });

  it('names each part that could not be read, and keeps the rest', async () => {
    const kinds = { resolve: async (_line, { fail }) => { fail('photos', null); return [item('photos:2')]; } };
    const found = await createPlayerSources({ kinds }).immich.find({ kind: 'immich', line: {} }, moment, { read });
    expect(found.nodes).toHaveLength(1);
    expect(found.failed).toEqual([{ type: 'immich', id: null, source: 'photos', reason: 'unreachable' }]);
    const late = await createPlayerSources({ kinds }).immich.find({ kind: 'immich', line: {} }, moment, { read: async () => ({ reason: 'timeout' }) });
    expect(late).toMatchObject({ nodes: [], failed: [{ type: 'immich', reason: 'timeout' }] });
  });

  it('a title card is a card with its role, known by its place in the file', async () => {
    const slide = { id: 'titlecard:q:0', titlecard: { template: 'centered', text: { title: 'Hello' } } };
    const kinds = { titleCard: vi.fn(() => slide) };
    const line = { type: 'titlecard' };
    const { nodes } = await createPlayerSources({ kinds }).titlecard.find({ id: 'q:0', kind: 'titlecard', role: 'opening', line }, moment, { read });
    expect(nodes).toEqual([{ id: 'titlecard:q:0', role: 'opening', content: slide.titlecard, play: slide }]);
    expect(kinds.titleCard).toHaveBeenCalledWith(line, 'q:0');
  });

  it('two kinds keep their own order', () => {
    const sources = createPlayerSources({ kinds: {} });
    expect(Object.keys(sources).filter((kind) => sources[kind].ordered)).toEqual(['reviewed-rotation', 'surround-segments']);
  });

  it('fresh videos go by what was watched, and say so', () => {
    const sources = createPlayerSources({ kinds: {} });
    expect(Object.keys(sources).filter((kind) => sources[kind].dependsOn)).toEqual(['freshvideo']);
    expect(sources.freshvideo.dependsOn).toEqual(['played']);
  });
});

describe('what was played, for queries', () => {
  const catalog = {
    resolveSource: (source) => (source === 'gone' ? null : { source }),
    progressNamespace: async ({ source }) => `${source}/9`,
  };
  const states = { 'films:1': { percent: 95, lastPlayed: '2026-12-01 10:00:00', playCount: 2 }, 'films:2': { percent: 10, playCount: 1 }, 'films:3': { percent: 5, skipped: true } };
  const memory = { findProgress: vi.fn(async (id) => states[id] ?? null) };
  const ask = (subject, by = 'household') => ({ fact: 'played', subject, by });
  const readAll = async (asks) => (await new PlayedFacts({ contentCatalog: catalog, mediaProgressMemory: memory }).read(asks)).map(([, fact]) => fact);

  it('of the household: done, when and how often; never played is known', async () => {
    expect(await readAll([ask('films:1'), ask('films:2'), ask('films:3'), ask('films:4')])).toEqual([
      { known: true, done: true, at: '2026-12-01 10:00:00', count: 2 }, { known: true, done: false, count: 1 },
      { known: true, done: true, count: 0 }, { known: true, done: false, count: 0 },
    ]);
    expect(memory.findProgress).toHaveBeenCalledWith('films:1', 'films/9');
  });

  it('a memory that cannot be read has failed; that is more than not known', async () => {
    const broken = new PlayedFacts({ contentCatalog: catalog, mediaProgressMemory: { findProgress: async () => { throw new Error('down'); } } });
    expect((await broken.read([ask('films:1')]))[0][1]).toEqual({ known: false, failed: true });
  });

  it('of one person, or of a title no source has: not known', async () => {
    expect(await readAll([ask('films:1', 'person'), ask('gone:1')])).toEqual([{ known: false }, { known: false }]);
  });
});
