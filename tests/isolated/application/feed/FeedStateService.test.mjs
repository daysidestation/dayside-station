import { describe, expect, test, vi } from 'vitest';
import { FeedStateService } from "../../../../__app_modules/media/feed/server/application/services/FeedStateService.mjs";

function createStore() {
  let data = { version: 1, items: {}, aliases: {} };
  return {
    load: () => data,
    getMany: (_username, keys) => new Map(keys.map(key => [key, data.items[key] || null])),
    update: async (_username, updater) => { data = await updater(data); return data; },
  };
}

function createHistory() {
  const docs = new Map();
  return {
    record: (_username, items) => { for (const item of items) docs.set(item.id, item); },
    setSaved: vi.fn(),
    findById: (_username, id) => docs.get(id) || null,
    search: (_username, { states }) => ({
      items: [...docs.values()],
      total: docs.size,
      nextOffset: null,
      states,
    }),
    summarize: (_username, states) => ({
      unread: [...docs.values()].filter(doc => !(states.get(doc.stateKey)?.isRead ?? doc.isRead)).length,
      readerUnread: [...docs.values()].filter(doc => doc.origins?.includes('reader') && !(states.get(doc.stateKey)?.isRead ?? doc.isRead)).length,
      saved: [...states.values()].filter(state => state.isSaved).length,
      archived: [...states.values()].filter(state => state.isArchived).length,
    }),
    exportDocuments: () => [...docs.values()],
  };
}

let nextId = 0;
function createService(options) {
  return new FeedStateService({
    clock: { now: () => Date.now() },
    createId: () => `annotation-${++nextId}`,
    scheduler: {
      after: (delayMs, task) => {
        const timer = setTimeout(task, delayMs);
        return () => clearTimeout(timer);
      },
    },
    ...options,
  });
}

describe('FeedStateService', () => {
  test('enriches, persists, and returns state consistently', async () => {
    const history = createHistory();
    const service = createService({ store: createStore(), historyStore: history });
    const [item] = service.enrich('alice', [{ id: 'one', title: 'One', link: 'https://example.com/one' }], 'reader');
    await service.mutate('alice', [item.id], 'save');
    expect(history.setSaved).toHaveBeenCalledWith('alice', [expect.objectContaining({ id: 'one' })], true);
    const [again] = service.enrich('alice', [{ id: 'one', title: 'One', link: 'https://example.com/one' }], 'reader');
    expect(again.state.isSaved).toBe(true);
  });

  test('keeps local state and reports pending when FreshRSS sync fails', async () => {
    const adapter = { sourceType: 'freshrss', markRead: vi.fn().mockRejectedValue(new Error('offline')) };
    const service = createService({ store: createStore(), historyStore: createHistory(), sourceAdapters: [adapter], logger: { warn: vi.fn() } });
    const [item] = service.enrich('alice', [{ id: 'tag:google.com,2005:reader/item/abc', source: 'freshrss', title: 'One', link: 'https://example.com/one' }], 'reader');
    const [result] = await service.mutate('alice', [item.id], 'read');
    expect(result.state).toMatchObject({ isRead: true, syncStatus: 'pending' });
    expect(adapter.markRead).toHaveBeenCalledWith(['tag:google.com,2005:reader/item/abc'], 'alice');
  });

  test.each(['save', 'archive'])('preserves source read state on first %s and keeps flags independent', async first => {
    const service = createService({ store: createStore(), historyStore: createHistory() });
    service.enrich('alice', [{ id: 'story', isRead: true }], 'reader');
    const [result] = await service.mutate('alice', ['story'], first);
    expect(result.state.isRead).toBe(true);
    await service.mutate('alice', ['story'], first === 'save' ? 'archive' : 'save');
    expect(service.find('alice', 'story').state).toMatchObject({ isRead: true, isSaved: true, isArchived: true });
  });

  test('derives archive status on live items and history with source preferences, saves and manual overrides', async () => {
    const day = 86400000;
    let now = Date.now();
    const history = createHistory();
    const service = createService({ clock: { now: () => now }, store: createStore(), historyStore: history });
    const story = { id: 'one', feedId: 'feed/1', published: new Date(now - 3 * day), content: 'Article', preview: 'Lead' };
    const [live] = service.enrich('alice', [story], 'reader');
    expect(live).toMatchObject({ content: 'Article', preview: 'Lead', state: { isArchived: false } });
    expect(JSON.stringify(history.findById('alice', 'one'))).not.toMatch(/Article|Lead/);
    now++;
    expect(service.find('alice', 'one').state.isArchived).toBe(true);
    now += 2 * day;
    expect(service.enrich('alice', [story], 'reader')[0].state.isArchived).toBe(true);
    await service.updateSourcePreference('alice', 'reader:feed/1', 'more');
    expect(service.getWorkspace('alice').sourcePreferences).toEqual({ 'reader:feed/1': 'more' });
    expect(service.find('alice', 'one').state.isArchived).toBe(false);
    now += 2 * day;
    expect(service.search('alice', {}).items[0].state.isArchived).toBe(true);
    await service.mutate('alice', ['one'], 'save');
    expect(service.find('alice', 'one').state.isArchived).toBe(false);
    await service.mutate('alice', ['one'], 'unsave');
    expect(service.find('alice', 'one').state.isArchived).toBe(true);
    await service.mutate('alice', ['one'], 'unarchive');
    await service.mutate('alice', ['one'], 'read');
    expect(service.find('alice', 'one').state.isArchived).toBe(false);
    await service.mutate('alice', ['one'], 'archive');
    expect(service.find('alice', 'one').state.isArchived).toBe(true);
    expect(service.enrich('alice', [{ ...story, id: 'two' }], 'scroll')[0].state.isArchived).toBe(false);
    expect(service.enrich('alice', [{ ...story, id: 'three', published: 'invalid' }], 'reader')[0].state.isArchived).toBe(false);
  });

  test('stores metadata only and refreshes completed imports once per day without overlap', async () => {
    let now = Date.now();
    const history = createHistory();
    const adapter = { sourceType: 'freshrss', getHistoryPage: vi.fn().mockResolvedValue({
      items: [{ id: 'rss', preview: 'Lead', content: '<p>Long story</p>' }],
    }) };
    const service = createService({ clock: { now: () => now }, store: createStore(), historyStore: history, sourceAdapters: [adapter] });
    const first = service.ensureHistoryBackfill('alice');
    await first.promise;
    expect(JSON.stringify(history.findById('alice', 'rss'))).not.toContain('Lead');
    expect(history.findById('alice', 'rss')).not.toHaveProperty('content');
    now += 86400000 - 1;
    expect(service.ensureHistoryBackfill('alice')).toBe(first);
    now++;
    const next = service.ensureHistoryBackfill('alice');
    expect(next.status).toBe('running');
    expect(service.ensureHistoryBackfill('alice')).toBe(next);
    await next.promise;
    expect(adapter.getHistoryPage).toHaveBeenCalledTimes(2);
  });

  test('backfills FreshRSS history in the background', async () => {
    const adapter = {
      sourceType: 'freshrss',
      getHistoryPage: vi.fn().mockResolvedValue({
        items: [{ id: 'old-news', title: 'Indexed article', published: new Date().toISOString() }],
        continuation: null,
      }),
    };
    const history = createHistory();
    const service = createService({ store: createStore(), historyStore: history, sourceAdapters: [adapter] });
    const progress = service.ensureHistoryBackfill('alice');
    await progress.promise;
    expect(service.historyBackfillStatus('alice')).toMatchObject({ status: 'complete', indexed: 1 });
    expect(service.search('alice', { query: 'indexed' }).items).toHaveLength(1);
  });

  test('surfaces legacy dismissals as archived during lazy migration', () => {
    const service = createService({
      store: createStore(),
      historyStore: createHistory(),
      legacyDismissedStore: { load: () => new Set(['legacy-id']) },
    });
    const [item] = service.enrich('alice', [{ id: 'legacy-id', title: 'Old card' }], 'scroll');
    expect(item.state.isArchived).toBe(true);
  });

  test('persists failed source synchronization and clears it after retry', async () => {
    const adapter = { sourceType: 'freshrss', markRead: vi.fn().mockRejectedValueOnce(new Error('offline')) };
    const service = createService({ store: createStore(), historyStore: createHistory(), sourceAdapters: [adapter], logger: { warn() {}, info() {} } });
    const [item] = service.enrich('alice', [{ id: 'tag:google.com,2005:reader/item/retry', source: 'freshrss', title: 'Retry', link: 'https://example.com/retry' }], 'reader');
    await service.mutate('alice', [item.id], 'read');
    expect(service.summary('alice').pendingSync).toBe(1);
    adapter.markRead.mockResolvedValueOnce(undefined);
    await service.retryPending('alice', { force: true });
    expect(service.summary('alice').pendingSync).toBe(0);
    expect(adapter.markRead).toHaveBeenLastCalledWith(['tag:google.com,2005:reader/item/retry'], 'alice');
  });

  test('persists normalized reading preferences and per-mode checkpoints', async () => {
    const service = createService({ store: createStore(), historyStore: createHistory() });
    await service.updatePreferences('alice', { theme: 'sepia', typeface: 'serif', fontScale: 99, measure: 57, unknown: 'ignored' });
    const checkpoint = await service.recordCheckpoint('alice', 'reader', { itemId: 'article-9', scrollOffset: 123.6 });

    expect(service.getWorkspace('alice')).toEqual({
      preferences: { theme: 'sepia', density: 'comfortable', typeface: 'serif', fontScale: 1.5, lineHeight: 1.65, measure: 57, sessionBudget: 0 },
      preferencesStored: true,
      sourcePreferences: {},
      checkpoints: { reader: checkpoint },
    });
    await expect(service.recordCheckpoint('alice', 'invalid', {})).rejects.toThrow('Unsupported feed checkpoint mode');
  });

  test('creates, edits, lists, and deletes annotations without changing item identity', async () => {
    const history = createHistory();
    const service = createService({ store: createStore(), historyStore: history });
    const [item] = service.enrich('alice', [{ id: 'annotated', title: 'Article', link: 'https://example.com/a' }], 'reader');
    const locator = JSON.stringify({ type: 'TextQuoteSelector', exact: 'Key sentence', prefix: 'A ', suffix: ' here.' });
    const created = await service.createAnnotation('alice', { itemId: item.id, quote: 'Key sentence', note: 'Remember this', color: 'green', locator });
    const updated = await service.updateAnnotation('alice', created.id, { itemId: 'different', stateKey: 'different', note: 'Revised' });

    expect(updated).toMatchObject({ id: created.id, itemId: item.id, stateKey: item.stateKey, quote: 'Key sentence', note: 'Revised', color: 'green', locator });
    expect(service.listAnnotations('alice', item.id)).toHaveLength(1);
    expect(await service.deleteAnnotation('alice', created.id)).toBe(true);
    expect(service.listAnnotations('alice', item.id)).toEqual([]);
  });

  test('preserves a client annotation id for ordered offline replay', async () => {
    const history = createHistory();
    const service = createService({ store: createStore(), historyStore: history });
    const [item] = service.enrich('alice', [{ id: 'offline-note', title: 'Article' }], 'reader');
    const created = await service.createAnnotation('alice', { id: 'client-note-1', itemId: item.id, note: 'Queued note' });

    expect(created.id).toBe('client-note-1');
    await expect(service.createAnnotation('alice', { id: 'client-note-1', itemId: item.id, note: 'Duplicate' })).rejects.toThrow('Annotation already exists');
  });

  test('persists reversible per-source ranking preferences', async () => {
    const service = createService({ store: createStore(), historyStore: createHistory() });
    expect(await service.updateSourcePreference('alice', 'reddit', 'less')).toEqual({ reddit: 'less' });
    expect(await service.updateSourcePreference('alice', 'headlines', 'mute')).toEqual({ reddit: 'less', headlines: 'mute' });
    expect(service.getSourcePreferences('alice')).toEqual({ reddit: 'less', headlines: 'mute' });
    expect(await service.updateSourcePreference('alice', 'reddit', 'normal')).toEqual({ headlines: 'mute' });
    await expect(service.updateSourcePreference('alice', 'reddit', 'invalid')).rejects.toThrow('Unsupported source preference');
  });

  test('round-trips portable state, checkpoints, annotations, and history safely', async () => {
    const source = createService({ store: createStore(), historyStore: createHistory() });
    const [item] = source.enrich('alice', [{ id: 'portable', title: 'Portable article', link: 'https://example.com/portable', summary: 'Useful summary' }], 'reader');
    await source.mutate('alice', [item.id], 'save');
    await source.recordCheckpoint('alice', 'reader', { itemId: item.id, scrollOffset: 80 });
    await source.createAnnotation('alice', { itemId: item.id, note: 'Takeaway' });
    await source.updatePreferences('alice', { theme: 'light' });

    const payload = source.exportData('alice');
    const target = createService({ store: createStore(), historyStore: createHistory() });
    const imported = await target.importData('bob', payload);

    expect(imported).toEqual({ states: 1, annotations: 1, items: 1 });
    expect(target.getWorkspace('bob')).toMatchObject({ preferences: { theme: 'light' }, checkpoints: { reader: { itemId: item.id, scrollOffset: 80 } } });
    expect(target.search('bob', { query: 'portable' }).items[0]).toMatchObject({ title: 'Portable article', state: { isSaved: true } });
    expect(target.listAnnotations('bob', item.id)[0]).toMatchObject({ note: 'Takeaway' });
  });

  test('an imported row with a collection that is not a list is skipped, and the rest is kept (AUD04)', async () => {
    const store = createStore();
    const service = createService({ store, historyStore: createHistory() });
    const row = { id: 'good', stateKey: 'key-good', title: 'Good', origins: ['reader'] };
    const imported = await service.importData('alice', {
      format: 'dayside.feed-export/v1',
      states: [{ stateKey: 'key-good', state: { isRead: true } }],
      items: [
        { id: 'a', stateKey: 'key-a', title: 'A', origins: 'reader' },
        { id: 'b', stateKey: 'key-b', title: 'B', tags: 'news' },
        { id: 'c', stateKey: 'key-c', title: 'C', sourceInfo: 'x' },
        row,
      ],
    });
    expect(imported).toEqual({ states: 1, annotations: 0, items: 1 });
    // The supplied key wins over one worked out from the address.
    expect(service.find('alice', 'good')).toMatchObject({ stateKey: 'key-good', state: { isRead: true } });
  });

  test('an import whose history cannot be kept changes no state, and can be run again (AUD04)', async () => {
    const store = createStore();
    const history = createHistory();
    const record = history.record;
    history.record = () => { throw new Error('disk full'); };
    const service = createService({ store, historyStore: history });
    const payload = { format: 'dayside.feed-export/v1', states: [{ stateKey: 'k', state: { isSaved: true } }], items: [{ id: 'a', stateKey: 'k', title: 'A' }] };
    await expect(service.importData('alice', payload)).rejects.toThrow('disk full');
    expect(store.load().items).toEqual({});
    history.record = record;
    expect(await service.importData('alice', payload)).toEqual({ states: 1, annotations: 0, items: 1 });
    expect(history.setSaved).toHaveBeenCalledWith('alice', [expect.objectContaining({ id: 'a' })], true);
  });

  test('history is filled from whichever source offers it, under that source\'s name (SD06.5)', async () => {
    const adapter = { sourceType: 'otherreader', getHistoryPage: vi.fn().mockResolvedValue({ items: [{ id: 'old', title: 'Old', isRead: true }] }) };
    const history = createHistory();
    const service = createService({ store: createStore(), historyStore: history, sourceAdapters: [{ sourceType: 'plain' }, adapter] });
    await service.ensureHistoryBackfill('alice').promise;
    expect(history.findById('alice', 'old')).toMatchObject({ source: 'otherreader', isRead: true });
  });
});
