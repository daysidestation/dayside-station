/**
 * A saved query of which something could not be read, as a queue: the answer says so, and one that
 * has nothing for that reason is no empty one.
 */
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { currentContentAccess, runWithContentAccess } from '#system/runtime/contentAccess.mjs';
import { ContentSourceRegistry } from '../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { RegistryContentCatalogGateway } from '../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs';
import { ContentAccessService } from '../../../__capabilities/content-catalog/server/application/ContentAccessService.mjs';
import { ContentIdResolver } from '../../../__capabilities/content-catalog/server/application/ContentIdResolver.mjs';
import { nameInLog } from '../../../__capabilities/content-catalog/server/queue-policy.mjs';
import { createQueueRouter } from '../../../__capabilities/playback/server/api/queue.mjs';
import { QueuePresentationService } from '../../../__capabilities/playback/server/application/QueuePresentationService.mjs';
import { QueueService } from '../../../__capabilities/playback/server/application/services/QueueService.mjs';
import { queryAdapter } from '../../_lib/savedQueries.mjs';

const entry = (n) => ({ type: 'plex', contentId: `plex:${n}` });
const QUERIES = {
  some: { title: 'Some', items: [entry(1), entry(2), entry(3)] },
  none: { title: 'None', items: [entry(2), entry(3)] },
  empty: { title: 'Empty', items: [entry(4)] },
  whole: { title: 'Whole', items: [entry(1)] },
};
const down = () => { throw Object.assign(new Error('connect refused by 10.9.8.7'), { code: 'ECONNREFUSED' }); };

function station({ access = null } = {}) {
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register({
    source: 'plex', prefixes: [{ prefix: 'plex' }], reportsListFailure: true, reportsMissing: true,
    getItem: async (id) => ({ id: `plex:${String(id).replace('plex:', '')}`, title: 'A title', metadata: { type: 'show' } }),
    getList: async () => [],
    resolvePlayables: async (id) => (/[23]$/.test(id) ? down() : /4$/.test(id) ? [] : [{ id: 'plex:11', source: 'plex', title: 'Part', mediaType: 'video', mediaUrl: '/v/11', duration: 10, metadata: {} }]),
  }, { category: 'media', provider: 'plex' });
  registry.register(queryAdapter({ savedQueryService: { getQuery: (name) => QUERIES[name] ?? null }, registry: { get: (name) => registry.get(name), resolve: (id) => registry.resolve(id) } }), { category: 'list', provider: 'query' });
  const contentCatalog = new RegistryContentCatalogGateway({ registry, logger: {} });
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const contentAccessService = new ContentAccessService({
    contentIdResolver: new ContentIdResolver(contentCatalog, {}), contentCatalog, logger,
    queueService: new QueueService({ mediaProgressMemory: { listSourceProgress: async () => [], listProgress: async () => [] } }),
  });
  const app = express();
  app.use((_req, _res, next) => runWithContentAccess(access, next));
  app.use('/queue', createQueueRouter({ contentExpression: { fromQuery: (query) => ({ options: { ...query } }) }, contentAccessService, nameInLog, queuePresentationService: new QueuePresentationService(), logger }));
  return { logger, get: async (name) => { const { status, body } = await request(app).get(`/queue/query:${name}`); return { status, body }; } };
}

it('says how much could not be read, by kind, with no id and no name', async () => {
  const { get, logger } = station();
  const { status, body } = await get('some');
  expect(status).toBe(200);
  expect(body.items.map(({ id }) => id)).toEqual(['plex:11']);
  expect(body.incomplete).toEqual({ failed: 2 });
  expect(logger.info).toHaveBeenCalledWith('queue.resolve', expect.objectContaining({ count: 1, incomplete: { failed: 2 } }));
});

it('one of which nothing could be read is not an empty one', async () => {
  const { get, logger } = station();
  expect(await get('none')).toEqual({ status: 503, body: { error: 'Source could not be reached', code: 'source_unreachable', source: 'query', incomplete: { failed: 2 } } });
  expect(logger.warn).toHaveBeenCalledWith('queue.source.unreachable', { compoundId: 'query:none', source: 'query', incomplete: { failed: 2 } });
});

it('one that is empty is empty, and one that is whole says nothing of it', async () => {
  const { get } = station();
  expect(await get('empty')).toMatchObject({ status: 200, body: { count: 0, items: [] } });
  expect((await get('empty')).body).not.toHaveProperty('incomplete');
  expect((await get('whole')).body).not.toHaveProperty('incomplete');
});

it('a limited caller is told that something is lacking, not how much: some of that may be hidden from it', async () => {
  const { get } = station({ access: { labels: [], decide: () => ({ effect: 'allow' }) } });
  expect((await get('some')).body.incomplete).toEqual({ failed: 1 });
  expect((await get('none')).status).toBe(503);
  // All that was read is hidden: nothing says that it is there, and it is still no empty one.
  const hidden = station({ access: { labels: [], decide: ({ applies }) => ({ effect: applies ? 'deny' : 'allow' }) } });
  expect((await hidden.get('whole')).body).not.toHaveProperty('incomplete');
});
