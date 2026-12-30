// An ordered work (a book) comes back from the queue in its own order with
// `startIndex`; the prewarm prepares the part the screen will start at.
import { describe, expect, it, vi } from 'vitest';
import { TranscodePrewarmService } from './TranscodePrewarmService.mjs';

function build(queue, resolveQueue = vi.fn(async () => queue), more = {}) {
  const contentCatalog = {
    resolvePlayables: vi.fn(async () => [...queue]),
    preparePlayback: vi.fn(async () => ({ kind: 'ready', url: '/proxy/plex/decided.mpd' })),
  };
  const service = new TranscodePrewarmService({
    contentIdResolver: { resolve: () => ({ source: 'plex', localId: '727787' }) },
    contentCatalog,
    queueService: { resolveQueue },
    httpClient: { get: vi.fn(async () => ({})) },
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn() },
    clock: { now: () => 1_000_000 },
    createToken: () => 'token1',
    scheduler: { after: () => () => {} },
    ...more,
  });
  return { service, contentCatalog };
}

describe('TranscodePrewarmService — ordered work start', () => {
  it('prepares the item at startIndex, from its resume position', async () => {
    const parts = [1, 2, 3].map((n) => ({ id: `plex:${n}`, source: 'plex', resumePosition: n === 2 ? 600 : 0 }));
    const { service, contentCatalog } = build(Object.assign(parts, { startIndex: 1 }));
    const result = await service.prewarm('plex:727787', { deviceId: 'office-tv' });
    expect(result).toMatchObject({ status: 'ok', contentId: 'plex:2', queueContentIds: ['plex:1', 'plex:2', 'plex:3'] });
    expect(contentCatalog.preparePlayback).toHaveBeenCalledWith(expect.anything(), parts[1], { startOffset: 600 });
  });

  it('without startIndex prepares the first item, as before', async () => {
    const parts = [1, 2].map((n) => ({ id: `plex:${n}`, source: 'plex' }));
    const { service } = build(parts);
    const result = await service.prewarm('plex:727787', { deviceId: 'office-tv' });
    expect(result).toMatchObject({ status: 'ok', contentId: 'plex:1' });
  });

  it('passes the load\'s start item to the queue and prepares the item it starts at', async () => {
    const episodes = [1, 2, 3].map((n) => ({ id: `plex:${n}`, source: 'plex', resumePosition: n === 2 ? 120 : 0 }));
    const resolveQueue = vi.fn(async () => Object.assign([...episodes], { startIndex: 1 }));
    const { service, contentCatalog } = build(episodes, resolveQueue);
    const result = await service.prewarm('plex:59493', { deviceId: 'livingroom-tv', start: 'plex:2' });
    expect(resolveQueue).toHaveBeenCalledWith(expect.anything(), 'plex', { shuffle: false, start: 'plex:2' });
    expect(result).toMatchObject({ status: 'ok', contentId: 'plex:2' });
    expect(contentCatalog.preparePlayback).toHaveBeenCalledWith(expect.anything(), episodes[1], { startOffset: 120 });
  });
});

it('names what the first title of a query opens into, which is what the screen reports', async () => {
  const titles = ['plex:10', 'plex:20'].map((id) => ({ id, source: 'plex', unopened: true }));
  const openTitles = { needed: (items) => items.some(({ unopened }) => unopened), first: vi.fn(async ([of]) => ({ item: { id: `${of.id}1` }, of })) };
  const { service } = build(titles, undefined, { openTitles });
  expect(await service.queueContentIds('query:shelf')).toEqual(['plex:101', 'plex:10', 'plex:20']);
  openTitles.first.mockResolvedValue({ item: null, unread: false });
  expect(await service.queueContentIds('query:shelf')).toEqual(['plex:10', 'plex:20']);
});
