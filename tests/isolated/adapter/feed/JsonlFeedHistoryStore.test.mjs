import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { JsonlFeedHistoryStore } from "../../../../__app_modules/media/feed/server/adapters/persistence/JsonlFeedHistoryStore.mjs";

describe('JsonlFeedHistoryStore', () => {
  let root;
  let values;
  let dataService;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-history-'));
    values = new Map();
    dataService = {
      user: {
        read: (key, username) => values.get(`${username}:${key}`) || null,
        // DataService envelope: a missing document is { found: false }, a present one carries its value.
        readStrictEntry: (key, username) => (values.has(`${username}:${key}`)
          ? { found: true, value: structuredClone(values.get(`${username}:${key}`)) }
          : { found: false, value: null }),
        write: (key, value, username) => { values.set(`${username}:${key}`, structuredClone(value)); return true; },
        writeAtomic: (key, value, username) => { values.set(`${username}:${key}`, structuredClone(value)); return true; },
        resolveDir: (key, username) => path.join(root, username, key),
      },
    };
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  test('keeps aged stories in Archived and out of Unread and summary counts', () => {
    const store = new JsonlFeedHistoryStore({ dataService });
    const nowMs = Date.now();
    const prefs = { 'reader:feed/1': 'more' };
    store.record('alice', ['feed/1', 'feed/2'].map(feedId => ({
      id: feedId, feedId, stateKey: feedId, title: 'Story', origins: ['reader'],
      publishedAt: new Date(nowMs - 5 * 86400000).toISOString(),
    })));
    const search = state => store.search('alice', { mode: 'reader', state, nowMs, sourcePreferences: prefs });
    expect(search('unread').items.map(item => item.id)).toEqual(['feed/1']);
    expect(search('archived').items.map(item => item.id)).toEqual(['feed/2']);
    expect(store.summarize('alice', new Map(), nowMs, prefs)).toMatchObject({ readerUnread: 1, unread: 1, archived: 1 });
  });

  test('keeps a previous lead when a sparse refresh updates the story', () => {
    const store = new JsonlFeedHistoryStore({ dataService });
    const story = { id: 'article', stateKey: 'story', title: 'New story', origins: ['reader'] };
    store.record('alice', [{ ...story, preview: 'Lead', summary: 'Lead' }]);
    store.record('alice', [{ ...story, preview: '', summary: ' ', title: 'Update' }]);
    expect(store.findByStateKey('alice', story.stateKey)).toEqual(store.findById('alice', story.id));
    expect(store.findByStateKey('bob', story.stateKey)).toBeNull();
    expect(store.findById('alice', story.id)).toMatchObject({ title: 'Update', preview: 'Lead', summary: 'Lead' });
  });

  test('indexes, filters, and paginates normalized history', () => {
    const store = new JsonlFeedHistoryStore({ dataService, logger: { warn() {} } });
    store.record('alice', Array.from({ length: 40 }, (_, index) => ({
      id: `item-${index}`,
      stateKey: `state-${index}`,
      title: `Coastal storm report ${index}`,
      summary: 'Weather coverage',
      publishedAt: new Date(Date.now() - index * 60_000).toISOString(),
      origins: [index % 2 ? 'reader' : 'headlines'],
      source: 'wire',
      sourceInfo: { type: 'wire', id: 'wire', label: 'Wire Service' },
    })));
    const page = store.search('alice', { query: 'coast', mode: 'reader', source: 'service', limit: 10 });
    expect(page.items).toHaveLength(10);
    expect(page.total).toBe(20);
    expect(page.nextOffset).toBe(10);
  });

  test('physically prunes expired shards while retaining saved snapshots', () => {
    const historyDir = dataService.user.resolveDir('feed/history', 'alice');
    fs.mkdirSync(historyDir, { recursive: true });
    const expiredPath = path.join(historyDir, '2000-01.jsonl');
    fs.writeFileSync(expiredPath, `${JSON.stringify({ id: 'expired', stateKey: 'expired', title: 'Expired' })}\n`);
    const saved = { id: 'saved-old', stateKey: 'saved-old', title: 'Saved forever', origins: ['reader'], publishedAt: '2000-01-01T00:00:00.000Z' };
    const store = new JsonlFeedHistoryStore({ dataService, logger: { warn() {} } });
    store.setSaved('alice', [saved], true);
    const result = store.search('alice', { state: 'saved', states: new Map([['saved-old', { isSaved: true }]]) });
    expect(result.items.map(item => item.id)).toContain('saved-old');
    expect(fs.existsSync(expiredPath)).toBe(false);
  });

  test('reports Reader unread separately from cross-mode unread', () => {
    const store = new JsonlFeedHistoryStore({ dataService, logger: { warn() {} } });
    store.record('alice', [
      { id: 'reader-one', stateKey: 'reader-one', title: 'Reader', origins: ['reader'] },
      { id: 'scroll-one', stateKey: 'scroll-one', title: 'Scroll', origins: ['scroll'] },
    ]);
    expect(store.summarize('alice')).toMatchObject({ unread: 2, readerUnread: 1 });
  });
});
