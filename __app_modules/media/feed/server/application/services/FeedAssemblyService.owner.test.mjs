import { describe, expect, it } from 'vitest';
import { FeedAssemblyService } from './FeedAssemblyService.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const item = (id, title) => ({ id, source: 'journal', title, timestamp: '2026-03-23T00:00:00Z', meta: {} });

describe('FeedAssemblyService item lookup', () => {
  it('returns an item only to the person it was served to', async () => {
    const pools = { alpha: [item('journal:2026-03-23', 'alpha entry'), item('journal:2026-03-22', 'alpha only')], beta: [] };
    const service = new FeedAssemblyService({
      feedPoolManager: { reset() {}, markSeen() {}, hasMore: () => false, getPool: async user => pools[user] },
      logger,
    });
    const serve = user => service.getNextBatch(user, { sources: ['journal'] });

    await serve('alpha');
    expect(await service.getItemWithDetail('journal:2026-03-22', 'beta')).toBeNull();

    pools.beta = [item('journal:2026-03-23', 'beta entry')];
    await serve('beta');
    expect((await service.getItemWithDetail('journal:2026-03-23', 'alpha')).item.title).toBe('alpha entry');
    expect((await service.getItemWithDetail('journal:2026-03-23', 'beta')).item.title).toBe('beta entry');
  });
});
