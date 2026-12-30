// A query of titles to look at, played. A caller that sends `opens=titles` opens each with /play
// when its turn comes, so it gets the whole shelf at once. Any other gets those that there was
// time to open, only what has a media address, and `incomplete`: how many there was no time for,
// and how many could not be read.
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { NodePromiseDeadline } from '#adapters/scheduling/NodePromiseDeadline.mjs';
import { OpenTitles } from '../../../content-catalog/server/application/queries/OpenTitles.mjs';
import { ContentAccessService } from '../../../content-catalog/server/application/ContentAccessService.mjs';
import { unopened } from '../../../content-catalog/server/domain/queries/unopened.mjs';
import { MediaProgress } from '../../../content-catalog/server/domain/entities/MediaProgress.mjs';
import { nameInLog } from '../../../content-catalog/server/queue-policy.mjs';
import { PlayableItem } from '../../../content-catalog/server/items.mjs';
import { QueueService } from '../application/services/QueueService.mjs';
import { QueuePresentationService } from '../application/QueuePresentationService.mjs';
import { createQueueRouter } from './queue.mjs';

const title = (n, facts = {}) => unopened({ id: `shows:${n}`, title: `Series ${n}`, type: 'show', art: { url: `/${n}.jpg` }, facts });
const part = (n, more = {}) => new PlayableItem({
  id: `shows:${n}-1`, localId: `${n}-1`, source: 'shows', title: `Part of ${n}`, mediaType: 'video', mediaUrl: `/stream/${n}-1`, duration: 100, resumable: true, metadata: {}, ...more,
});
const shelf = (items) => Object.assign(items, { inOrder: true });

/** `opens`: by title id, what plays of it; else its first part. */
function station(items, { opens = {}, withinMs, parts = [], mediaDescriber } = {}) {
  const next = vi.fn(async (id) => (id in opens ? opens[id] : part(id.split(':')[1])));
  const openTitles = new OpenTitles({ next, deadline: new NodePromiseDeadline(), logger: {} });
  if (withinMs) { const open = openTitles.open.bind(openTitles); openTitles.open = (list, how) => open(list, { ...how, withinMs }); }
  const progress = [{ contentId: 'shows:1-1', playhead: 40, percent: 40, duration: 100, lastPlayed: '2026-12-01 20:00:00' }, { contentId: 'shows:5-1', playhead: 100, percent: 100, duration: 100 }].map((row) => new MediaProgress(row));
  const contentAccessService = new ContentAccessService({
    contentIdResolver: { resolve: (id) => { const at = id.indexOf(':'); return { source: id.slice(0, at), localId: id.slice(at + 1) }; } },
    contentCatalog: { getItem: async () => null, resolvePlayables: async (_resolved, id) => {
      const [found] = parts.filter((item) => item.id === id);
      return found ? [found] : id.startsWith('query:') ? items : [];
    } },
    queueService: new QueueService({ mediaProgressMemory: { listSourceProgress: async () => progress, listProgress: async () => [] }, random: () => 0, libraryKinds: () => ({ Heard: 'books' }) }),
    openTitles,
  });
  const logger = { info: vi.fn(), warn: vi.fn() };
  const app = express();
  app.use('/api/v1/queue', createQueueRouter({
    contentExpression: { fromQuery: (query) => ({ options: { ...query } }) },
    contentAccessService, nameInLog, queuePresentationService: new QueuePresentationService(), logger, mediaDescriber,
  }));
  return { app, next, logger, openTitles, get: async (query = '', name = 'shelf') => (await request(app).get(`/api/v1/queue/query:${name}${query}`).expect(200)).body };
}
const ids = ({ items }) => items.map(({ contentId }) => contentId);
const never = () => new Promise(() => {});

describe('a caller that opens titles on their turn', () => {
  it('gets the whole shelf in its order, with only the first opened, at its place', async () => {
    const { get, next } = station(shelf([title(1), title(2), title(3)]));
    const body = await get('?opens=titles');
    expect(ids(body)).toEqual(['shows:1-1', 'shows:2', 'shows:3']);
    expect(body.items[0]).toMatchObject({ mediaUrl: '/stream/1-1', resumePosition: 40 });
    expect(body.items[1]).toMatchObject({ unopened: true, title: 'Series 2', thumbnail: '/2.jpg' });
    expect(body.items[1].mediaUrl).toBeUndefined();
    expect(body.count).toBe(3);
    expect(body).not.toHaveProperty('incomplete');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('begins at a title: that one is opened, and what stands before it is kept', async () => {
    const { get, next } = station(shelf([title(1), title(2), title(3)]));
    const body = await get('?opens=titles&start=shows:2');
    expect(ids(body)).toEqual(['shows:1', 'shows:2-1', 'shows:3']);
    expect(body.startIndex).toBe(1);
    expect(next.mock.calls.map(([id]) => id)).toEqual(['shows:2']);
  });

  it('is told of an opened one which title it was, and of a film nothing', async () => {
    const film = part(3, { id: 'shows:3', localId: '3' });
    const { items } = await station(shelf([title(1), title(2)])).get();
    expect(items.map(({ openedFrom }) => openedFrom)).toEqual(['shows:1', 'shows:2']);
    const body = await station(shelf([title(3), title(1)]), { opens: { 'shows:3': film } }).get('?opens=titles');
    expect(ids(body)).toEqual(['shows:3', 'shows:1']);
    expect(body.items[0]).not.toHaveProperty('openedFrom');
    expect(body.items[1]).not.toHaveProperty('openedFrom');
  });

  it.each(['?opens=titles&', '?'])('begins at a part of a title, that part and not the one that is next (%s)', async (query) => {
    const later = part(2, { id: 'shows:2-7', localId: '2-7', mediaUrl: '/stream/2-7', metadata: { type: 'episode', grandparentId: '2', parentId: '2-s1' } });
    const { get, logger } = station(shelf([title(1), title(2), title(3)]), { parts: [later] });
    const body = await get(`${query}start=shows:2-7`);
    expect(ids(body)[1]).toBe('shows:2-7');
    expect(body.startIndex).toBe(1);
    expect(body.items[1]).toMatchObject({ openedFrom: 'shows:2', mediaUrl: '/stream/2-7' });
    expect(logger.info.mock.calls.map(([event]) => event)).toEqual(['queue.resolve']);
  });

  it('a start that is a part of none of its titles is not known', async () => {
    const stranger = part(9, { metadata: { type: 'episode', grandparentId: '9' } });
    const { get, logger } = station(shelf([title(1), title(2)]), { parts: [stranger] });
    expect(ids(await get('?opens=titles&start=shows:9-1'))).toEqual(['shows:1-1', 'shows:2']);
    expect(logger.info.mock.calls.map(([event]) => event)).toEqual(['queue.start.unknown', 'queue.resolve']);
  });

  it('keeps a first title that there was no time to open, for /play to open; nothing was left out', async () => {
    const body = await station(shelf([title(1), title(2)]), { opens: { 'shows:1': never() }, withinMs: 40 }).get('?opens=titles');
    expect(ids(body)).toEqual(['shows:1', 'shows:2']);
    expect(body).not.toHaveProperty('incomplete');
  });

  it('is told nothing is there when the first plays nothing and the rest neither', async () => {
    expect(ids(await station(shelf([title(1), title(2)]), { opens: { 'shows:1': null, 'shows:2': null } }).get('?opens=titles'))).toEqual([]);
  });
});

describe('any other caller', () => {
  it('gets them opened, in their order, whatever was seen of them, each at its place', async () => {
    const body = await station(shelf([title(1), title(2)])).get();
    expect(ids(body)).toEqual(['shows:1-1', 'shows:2-1']);
    expect(body.items.map(({ resumePosition }) => resumePosition ?? null)).toEqual([40, null]);
    expect(body).not.toHaveProperty('incomplete');
  });

  it('gets only what has a media address', async () => {
    const body = await station(shelf([title(1), title(2)]), { opens: { 'shows:2': part(2, { mediaUrl: null }) } }).get();
    expect(ids(body)).toEqual(['shows:1-1']);
  });

  it('is waited for as long as the browser waits', async () => {
    const { get, openTitles } = station(shelf([title(1)]));
    const open = vi.spyOn(openTitles, 'open');
    await get();
    expect(open.mock.calls[0][1]).toMatchObject({ withinMs: 9000, since: expect.any(Number) });
  });

  it('is told how many there was no time for, and so is the log', async () => {
    const { get, logger } = station(shelf([title(1), title(2), title(3)]), { opens: { 'shows:2': never() }, withinMs: 60 });
    const body = await get();
    expect(ids(body)).toEqual(['shows:1-1', 'shows:3-1']);
    expect(body.incomplete).toEqual({ late: 1 });
    expect(logger.info).toHaveBeenCalledWith('queue.resolve', expect.objectContaining({ count: 2, incomplete: { late: 1 } }));
  });

  it('is told how many could not be read, and a shelf of which none could is no empty one', async () => {
    const down = () => Promise.reject(new Error('down'));
    const body = await station(shelf([title(1), title(2)]), { opens: { 'shows:2': down() } }).get();
    expect(ids(body)).toEqual(['shows:1-1']);
    expect(body.incomplete).toEqual({ failed: 1 });
    const { app } = station(shelf([title(1)]), { opens: { 'shows:1': down() } });
    expect((await request(app).get('/api/v1/queue/query:shelf').expect(503)).body).toMatchObject({ code: 'source_unreachable', incomplete: { failed: 1 } });
    // One that opens them itself has all of it.
    expect(ids(await station(shelf([title(1)]), { opens: { 'shows:1': down() } }).get('?opens=titles'))).toEqual(['shows:1']);
  });

  it('with a limit no more are opened than that, from where it begins', async () => {
    const { get, next } = station(shelf([1, 2, 3, 4].map((n) => title(n))), { opens: { 'shows:3': null } });
    expect(ids(await get('?limit=2'))).toEqual(['shows:1-1', 'shows:2-1']);
    expect(next).toHaveBeenCalledTimes(2);
    expect(ids(await get('?limit=1&start=shows:3'))).toEqual(['shows:4-1']);
  });

  it('begins at a title by what that opens into', async () => {
    const body = await station(shelf([title(1), title(2), title(3)]), { opens: { 'shows:1': null } }).get('?start=shows:2');
    expect(ids(body)).toEqual(['shows:2-1', 'shows:3-1']);
    expect(body.startIndex).toBe(0);
  });

  it('that wants sound gets the sound of them, whatever it can open', async () => {
    const heard = part(1, { mediaType: 'audio' });
    const { get } = station(shelf([title(1), title(2), title(3)]), { opens: { 'shows:1': heard, 'shows:3': part(3, { mediaType: 'audio' }) } });
    expect(ids(await get('?profile=audio-only&opens=titles'))).toEqual(['shows:1-1', 'shows:3-1']);
  });
});

it('what plays as it is keeps its place among titles, also when it was seen', async () => {
  const seenAndTitle = () => shelf([part(5), title(2)]);
  expect(ids(await station(seenAndTitle()).get('?opens=titles'))).toEqual(['shows:5-1', 'shows:2']);
  expect(ids(await station(seenAndTitle()).get())).toEqual(['shows:5-1', 'shows:2-1']);
});

it('a shelf of books is no one book: shuffled when that is asked, in its order when not', async () => {
  const books = () => shelf([1, 2, 3].map((n) => title(n, { librarySectionTitle: 'Heard' })));
  expect((await station(books()).get('?opens=titles'))).not.toHaveProperty('startIndex');
  expect(ids(await station(books()).get('?opens=titles&shuffle=1')).join()).not.toBe('shows:1-1,shows:2,shows:3');
});

it('a query that plays today is the same for both', async () => {
  const card = { id: 'titlecard:q:0', title: 'Hello', source: 'query', mediaUrl: null, titlecard: {}, metadata: {} };
  const items = () => Object.assign([card, part(2)], { preserveOrder: true });
  const { get, next } = station(items());
  const body = await get();
  expect(ids(body)).toEqual(['titlecard:q:0', 'shows:2-1']);
  expect(await get('?opens=titles')).toEqual(body);
  expect(next).not.toHaveBeenCalled();
});

it("the log does not name a person's own query, only the household's", async () => {
  const { get, logger } = station(shelf([title(1)]));
  await get('?start=shows:9', '~mine-1');
  expect(logger.info.mock.calls.map(([event]) => event)).toEqual(['queue.start.unknown', 'queue.resolve']);
  expect(JSON.stringify(logger.info.mock.calls)).not.toContain('~mine');
  await get('');
  expect(JSON.stringify(logger.info.mock.calls)).toContain('shelf');
  const other = station(shelf([title(1)]));
  await other.get('?start=query:~mine-2');
  expect(other.logger.info.mock.calls[0]).toEqual(['queue.start.unknown', { compoundId: 'query:shelf', start: 'query:own' }]);
});

it('a failed description is logged by its code, never by its words', async () => {
  const fail = () => { throw Object.assign(new Error('Cannot read The Secret Title'), { code: 'bad_terms' }); };
  const { get, logger } = station(shelf([title(1)]), { mediaDescriber: { attach: fail, describe: fail, containerKindOf: () => null } });
  await get('', '~mine-1');
  const failed = logger.warn.mock.calls.filter(([event]) => event === 'queue.media_describe_failed');
  expect(failed.map(([, said]) => said)).toEqual([{ contentId: 'shows:1-1', error: 'bad_terms' }, { contentId: 'query:own', error: 'bad_terms' }]);
});

describe('a station of a person', () => {
  it('is not named when its sequence is applied, lacks a clip or fails', async () => {
    const queueOf = async (sequenceStore, items) => {
      const logger = { info: vi.fn(), warn: vi.fn() };
      const service = new ContentAccessService({
        contentIdResolver: { resolve: (id) => ({ source: id.split(':')[0], localId: id.split(':')[1] }) },
        contentCatalog: { getItem: async () => null, resolvePlayables: async (_at, id) => (id.startsWith('query:') ? items : []) },
        queueService: { resolveQueue: async (list) => list }, sequenceStore, random: () => 0, logger,
      });
      await service.queue({ compoundId: 'query:~mine-1', profile: 'audio-only' }).catch(() => {});
      return [...logger.info.mock.calls, ...logger.warn.mock.calls];
    };
    const songs = [part(1), part(2)];
    const said = [
      ...await queueOf({ lookup: () => ({ head: ['clips:gone'], every: 1, pool: ['clips:gone'] }) }, songs),
      ...await queueOf({ lookup: () => ({ get head() { throw new Error('broken'); } }) }, songs),
    ];
    expect(said.map(([event]) => event)).toEqual(['station.sequence.applied', 'station.ident.unresolved', 'station.sequence.failed']);
    expect(JSON.stringify(said)).not.toContain('~mine');
    expect(JSON.stringify(said)).toContain('query:own');
  });
});
