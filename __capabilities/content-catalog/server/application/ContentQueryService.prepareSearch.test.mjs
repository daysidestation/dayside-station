import { describe, it, expect, vi } from 'vitest';
import { ContentQueryService } from './ContentQueryService.mjs';

function build(prepare) {
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };
  const wait = vi.fn(async () => {});
  const service = new ContentQueryService({
    contentCatalog: { search: async () => [], searchPreparableSources: () => ['abs'], prepareSearch: prepare },
    logger,
    wait,
  });
  const failures = () => logger.warn.mock.calls.filter(([event]) => event === 'content-query.search-index.failed');
  return { service, logger, wait, failures };
}

describe('ContentQueryService.prepareSearch retry', () => {
  it.each([
    [new Error('socket hang up')],
    [new Error('read ECONNRESET')],
    [Object.assign(new Error('request failed'), { code: 'ETIMEDOUT' })],
    [new Error('timeout of 10000ms exceeded')],
  ])('retries once after 30 s when the build fails with %s, without warning', async (error) => {
    const prepare = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce({ entries: 4 });
    const t = build(prepare);

    await expect(t.service.prepareSearch()).resolves.toEqual([expect.objectContaining({ source: 'abs', ok: true })]);
    expect(t.wait).toHaveBeenCalledWith(30_000);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(t.logger.warn).not.toHaveBeenCalled();
  });

  it('warns once, naming both attempts, when the retry fails too', async () => {
    const prepare = vi.fn().mockRejectedValue(new Error('socket hang up'));
    const t = build(prepare);

    await expect(t.service.prepareSearch()).resolves.toEqual([expect.objectContaining({ source: 'abs', ok: false })]);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(t.failures()).toEqual([['content-query.search-index.failed',
      expect.objectContaining({ source: 'abs', attempts: 2, error: 'socket hang up' })]]);
  });

  it('does not retry a failure that is not a transport error', async () => {
    const prepare = vi.fn().mockRejectedValue(new Error('index is corrupt'));
    const t = build(prepare);

    await t.service.prepareSearch();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(t.wait).not.toHaveBeenCalled();
    expect(t.failures()[0][1]).toMatchObject({ attempts: 1 });
  });
});
