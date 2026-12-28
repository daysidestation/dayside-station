import { describe, expect, it, vi } from 'vitest';
import { FeedReaderService } from "./FeedReaderService.mjs";

describe('FeedReaderService', () => {
  it('recovers only missing leads by stored identity, preserving order, state and misses', async () => {
    const [a, b, c] = ['aa', 'bb', 'cc'].map(id => 'tag:google.com,2005:reader/item/' + id);
    const getItemsByIds = vi.fn().mockResolvedValue([
      { id: b, preview: 'Second', content: '<p>Long</p>' }, { id: a, preview: 'First' },
    ]);
    const service = new FeedReaderService({ readerGateway: { getItemsByIds, readerItemId: id => [a, b, c].find(key => id === key || id === 'freshrss:' + key) }, logger: {} });
    const page = [{ id: a, isRead: true }, { id: 'freshrss:' + b }, { id: 'other', sourceRefs: [c] }, { id: c, preview: 'Existing' }];
    expect(await service.recoverPreviews(page, 'alice')).toEqual([
      { ...page[0], preview: 'First' }, { ...page[1], preview: 'Second' }, page[2], page[3],
    ]);
    expect(getItemsByIds).toHaveBeenCalledTimes(1);
    expect(getItemsByIds).toHaveBeenCalledWith([a, b, c], 'alice');
    getItemsByIds.mockRejectedValue(new DOMException('Timeout', 'TimeoutError'));
    expect(await service.recoverPreviews(page, 'bob')).toEqual(page);
    expect(getItemsByIds).toHaveBeenLastCalledWith([a, b, c], 'bob');
  });

  it('routes durable dismissals by source and reports partial failures exactly', async () => {
    const reddit = { sourceType: 'reddit', supportsMarkRead: true, markRead: vi.fn().mockResolvedValue() };
    const broken = { sourceType: 'broken', supportsMarkRead: true, markRead: vi.fn().mockRejectedValue(new Error('down')) };
    const store = { add: vi.fn() };
    const service = new FeedReaderService({ readerGateway: {}, sourceAdapters: [reddit, broken], dismissedItemsStore: store, logger: { warn: vi.fn() } });
    const result = await service.dismiss(['reddit:1', 'broken:2', 'plain'], 'alice');
    expect(reddit.markRead).toHaveBeenCalledWith(['reddit:1'], 'alice');
    expect(store.add).toHaveBeenCalledWith(['plain']);
    expect(result).toEqual({ dismissed: 2, failed: ['broken:2'] });
  });

  it('keeps adapters with inherited no-op markRead out of dismissal routing', async () => {
    const source = { sourceType: 'noop', supportsMarkRead: false, markRead: vi.fn() };
    const store = { add: vi.fn() };
    const service = new FeedReaderService({ readerGateway: {}, sourceAdapters: [source], dismissedItemsStore: store });
    await expect(service.dismiss(['noop:1'], 'alice')).resolves.toEqual({ dismissed: 1, failed: [] });
    expect(source.markRead).not.toHaveBeenCalled();
    expect(store.add).toHaveBeenCalledWith(['noop:1']);
  });
});
