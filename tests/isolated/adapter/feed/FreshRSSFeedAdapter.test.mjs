// tests/isolated/adapter/feed/FreshRSSFeedAdapter.test.mjs
import { vi } from 'vitest';
import { FreshRSSFeedAdapter } from "../../../../__app_modules/media/feed/server/adapters/FreshRSSFeedAdapter.mjs";

describe('FreshRSSFeedAdapter', () => {
  let adapter;
  let mockFetch;
  let mockConfigService;

  const freshrssHost = 'https://rss.example.com';
  const apiKey = 'test-api-key-123';

  beforeEach(() => {
    mockFetch = vi.fn();
    mockConfigService = {
      getUserAuth: vi.fn().mockReturnValue({ key: apiKey }),
    };
    adapter = new FreshRSSFeedAdapter({
      freshrssHost,
      configService: mockConfigService,
      fetchFn: mockFetch,
    });
  });

  test('normalizes sanitized content and decoded leads for live streams and imports', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ items: [
      { summary: { content: '<p>One &amp; two</p><script>bad()</script>' } },
      { summary: { content: 'short' }, content: { content: '<p>' + 'a'.repeat(300) + '</p>' } },
      { content: 'Plain text', categories: ['user/-/state/com.google/read'] },
      { summary: 'String summary' },
    ] }) });
    const { items } = await adapter.getItems('feed/1', 'alice');
    expect(items[0]).toMatchObject({ content: '<p>One &amp; two</p>', preview: 'One & two' });
    expect(items.map(item => item.isRead)).toEqual([false, false, true, false]);
    expect(items.map(item => item.preview)).toEqual(['One & two', 'a'.repeat(200), 'Plain text', 'String summary']);
  });

  test('posts only unique, valid IDs with the calling user credential and a deadline', async () => {
    const first = 'tag:google.com,2005:reader/item/00000000000000aa';
    const second = 'tag:google.com,2005:reader/item/00000000000000bb';
    mockConfigService.getUserAuth.mockImplementation((_, user) => ({ key: user + '-key' }));
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ items: [
      { id: second, summary: { content: '<p>News</p><script>bad()</script>' } },
      { id: 'unrequested' },
    ] }) });
    const items = await adapter.getItemsByIds([first, second, second, first + '&i=x', 'https://example.org'], 'bob');
    expect(items).toMatchObject([{ id: second, content: '<p>News</p>', preview: 'News' }]);
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe(freshrssHost + '/api/greader.php/reader/api/0/stream/items/contents?output=json');
    expect(options).toMatchObject({ method: 'POST', headers: { Authorization: 'GoogleLogin auth=bob-key' } });
    expect(new URLSearchParams(options.body).getAll('i')).toEqual([first, second]);
    expect(options.signal).toBeInstanceOf(AbortSignal);
    await adapter.getItemsByIds([first], 'alice');
    expect(mockFetch.mock.calls[1][1].headers.Authorization).toBe('GoogleLogin auth=alice-key');
    await adapter.getItemsByIds(['nope'], 'alice');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  test('aborts a stalled batch and rejects oversized batches before dispatch', async () => {
    const base = 'tag:google.com,2005:reader/item/';
    const ids = Array.from({ length: 101 }, (_, n) => base + n.toString(16));
    await expect(adapter.getItemsByIds(ids, 'alice')).rejects.toThrow(RangeError);
    expect(mockFetch).not.toHaveBeenCalled();
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    try {
      mockFetch.mockImplementation((_, { signal }) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      }));
      const request = adapter.getItemsByIds(ids.slice(0, 2), 'alice');
      controller.abort(new DOMException('Timeout', 'TimeoutError'));
      await expect(request).rejects.toMatchObject({ name: 'TimeoutError' });
      expect(timeout.mock.calls[0][0]).toBeLessThanOrEqual(2000);
    } finally {
      timeout.mockRestore();
    }
  });

  describe('getCategories', () => {
    test('fetches tag list from GReader API', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          tags: [
            { id: 'user/-/label/Tech', type: 'folder' },
            { id: 'user/-/label/News', type: 'folder' },
          ],
        }),
      });

      const categories = await adapter.getCategories('user_1');
      expect(mockFetch).toHaveBeenCalledWith(
        `${freshrssHost}/api/greader.php/reader/api/0/tag/list?output=json`,
        expect.objectContaining({
          headers: expect.objectContaining({
            'Authorization': `GoogleLogin auth=${apiKey}`,
          }),
        })
      );
      expect(categories).toHaveLength(2);
      expect(categories[0].id).toBe('user/-/label/Tech');
    });
  });

  describe('getFeeds', () => {
    test('fetches subscription list', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          subscriptions: [
            { id: 'feed/1', title: 'Hacker News', categories: [{ id: 'user/-/label/Tech' }] },
          ],
        }),
      });

      const feeds = await adapter.getFeeds('user_1');
      expect(feeds).toHaveLength(1);
      expect(feeds[0].title).toBe('Hacker News');
    });
  });

  describe('getItems', () => {
    test('forwards the request signal and encodes continuation as a single opaque value', async () => {
      const signal = new AbortController().signal;
      const continuation = 'page+2/=?&n=9999';
      mockFetch.mockResolvedValue(new Response('{"items":[]}'));
      await adapter.getItems('feed/1', 'alice', { signal, continuation });
      const [url, options] = mockFetch.mock.calls[0];
      expect(options.signal).toBe(signal);
      expect(new URL(url).searchParams.get('c')).toBe(continuation);
      expect(new URL(url).searchParams.getAll('n')).toEqual(['50']);
    });

    test('fetches stream contents for a feed', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          items: [
            {
              id: 'tag:google.com,2005:reader/item/000000000000001F',
              title: 'Test Article',
              summary: { content: '<p>Article body</p>' },
              canonical: [{ href: 'https://example.com/article' }],
              published: 1708000000,
            },
          ],
        }),
      });

      const { items } = await adapter.getItems('feed/1', 'user_1');
      expect(items).toHaveLength(1);
      expect(items[0].title).toBe('Test Article');
      expect(items[0].link).toBe('https://example.com/article');
    });

    test('drops a link that is not http(s), keeping the item', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          items: [
            { id: 'a', title: 'Script', canonical: [{ href: 'javascript:alert(1)' }] },
            { id: 'b', title: 'Data', alternate: [{ href: 'data:text/html,<script>1</script>' }] },
            { id: 'c', title: 'Relative', canonical: [{ href: '/api/v1/admin/ws/restart' }] },
          ],
        }),
      });
      const { items } = await adapter.getItems('feed/1', 'user_1');
      expect(items.map((item) => [item.id, item.link])).toEqual([['a', ''], ['b', ''], ['c', '']]);
    });
  });

  describe('markRead', () => {
    test.each(['markRead', 'markUnread'])('%s accepts a plain OK response and propagates failures', async action => {
      mockFetch.mockResolvedValueOnce(new Response('OK\n')).mockResolvedValueOnce(new Response('Unavailable', { status: 503 }));
      await expect(adapter[action](['item-id-1'], 'alice')).resolves.toBeUndefined();
      await expect(adapter[action](['item-id-2'], 'alice')).rejects.toThrow('503');
    });

    test('sends edit-tag request', async () => {
      mockFetch.mockResolvedValue(new Response('OK'));

      await adapter.markRead(['item-id-1'], 'user_1');
      expect(mockFetch).toHaveBeenCalledWith(
        `${freshrssHost}/api/greader.php/reader/api/0/edit-tag`,
        expect.objectContaining({
          method: 'POST',
        })
      );
    });
  });

  describe('auth', () => {
    test('reads API key from user auth file', async () => {
      mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ tags: [] }) });
      await adapter.getCategories('user_1');
      expect(mockConfigService.getUserAuth).toHaveBeenCalledWith('freshrss', 'user_1');
    });

    test('throws when no API key configured', async () => {
      mockConfigService.getUserAuth.mockReturnValue(null);
      await expect(adapter.getCategories('user_1')).rejects.toThrow('FreshRSS API key not configured');
    });
  });
});
