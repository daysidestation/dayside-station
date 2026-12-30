// The log of a play does not name a person's own query, only the household's.
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { nameInLog } from '../../../content-catalog/server/queue-policy.mjs';
import { PlaybackReadService } from '../application/services/PlaybackReadService.mjs';
import { createPlayRouter } from './play.mjs';

const makeLogger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn() });
const linesOf = (logger) => Object.values(logger).flatMap((fn) => fn.mock.calls);

it.each([
  ['play.source.unknown', { kind: 'unknown_source' }],
  ['play.item.not_found', { kind: 'item_not_found', source: 'query', localId: '~mine-1', adapterSource: 'query' }],
])('%s', async (event, answer) => {
  const logger = makeLogger();
  const app = express().use('/play', createPlayRouter({ playbackReadService: { resolve: async () => answer }, logger, nameInLog }));
  for (const path of ['/play/query/~mine-1', '/play/query:~mine-1']) await request(app).get(path).expect(404);
  const lines = linesOf(logger);
  expect(lines.map(([name]) => name)).toEqual([event, event]);
  expect(JSON.stringify(lines)).not.toContain('~mine');
  expect(lines[0][1]).toMatchObject({ compoundId: 'query:own' });
});

it('an ordered work that is not shuffled', async () => {
  const logger = makeLogger();
  const part = { id: 'books:1', title: 'One', mediaUrl: '/1' };
  const service = new PlaybackReadService({
    contentIdResolver: { resolve: (id) => ({ source: id.slice(0, id.indexOf(':')), localId: id.slice(id.indexOf(':') + 1) }) },
    contentCatalog: { getItem: async () => ({ itemType: 'container', title: 'Mine' }), resolvePlayables: async () => [part], progressNamespace: async () => 'x', describeItem: () => ({}), qualityOptions: async () => [] },
    playResponseService: { getWatchState: async () => null, toPlayResponse: (item) => ({ id: item.id }) },
    isOrderedWork: () => true, pickOrderedStart: async () => ({ item: part, restarted: false }), logger, nameInLog,
  });
  await service.resolve({ compoundId: 'query:~mine-1', shuffle: true });
  const lines = linesOf(logger);
  expect(lines.map(([name]) => name)).toEqual(expect.arrayContaining(['play.shuffle.ignored_ordered_work', 'play.ordered_work.start']));
  expect(JSON.stringify(lines)).not.toContain('~mine');
});
