import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { FreshRSSFeedAdapter } from '../../../__app_modules/media/feed/server/adapters/FreshRSSFeedAdapter.mjs';
import { createFeedServer } from '../../../tools/config/demo-feed-server.mjs';

const ALL = 'user/-/state/com.google/reading-list';
let dir; let server; let reader;
const start = async () => {
  server = createFeedServer({ stateFile: path.join(dir, 'state', 'read.json'), timeZone: 'America/New_York', now: () => Date.parse('2026-12-22T22:00:00Z') });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  reader = new FreshRSSFeedAdapter({
    freshrssHost: `http://127.0.0.1:${server.address().port}`,
    configService: { getUserAuth: (_, username) => (username === 'nobody' ? { key: 'wrong' } : { key: `demo-${username}` }) },
  });
};
const stop = () => new Promise((done) => { server.closeAllConnections(); server.close(done); });
beforeEach(async () => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-')); await start(); });
afterEach(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });

it("gives the app's own reader the papers and their stories, newest first, none from the future", async () => {
  const feeds = await reader.getFeeds('olive');
  expect(feeds.map((feed) => feed.title)).toContain('The Village Lantern');
  const { items, continuation } = await reader.getItems(ALL, 'olive', { count: 200 });
  expect(items.length).toBeGreaterThan(10);
  expect(continuation).toBeNull();
  const times = items.map((item) => item.published.getTime());
  expect(times).toEqual([...times].sort((a, b) => b - a));
  expect(times[0]).toBeLessThanOrEqual(Date.parse('2026-12-22T22:00:00Z'));
  expect(items[0]).toMatchObject({ content: expect.stringContaining('<p>'), link: expect.stringMatching(/^https:\/\/.*\.example\//) });
  const one = await reader.getItems(feeds[0].id, 'olive', { count: 200 });
  expect(new Set(one.items.map((item) => item.feedId))).toEqual(new Set([feeds[0].id]));
});

it('hands out pages that follow on', async () => {
  const all = (await reader.getItems(ALL, 'olive', { count: 200 })).items;
  const first = await reader.getItems(ALL, 'olive', { count: 5 });
  const second = await reader.getItems(ALL, 'olive', { count: 200, continuation: first.continuation });
  expect(first.items).toHaveLength(5);
  expect([...first.items, ...second.items].map((item) => item.id)).toEqual(all.map((item) => item.id));
});

it('acknowledges a tag edit with an unquoted plain text OK', async () => {
  const [story] = (await reader.getItems(ALL, 'olive')).items;
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/greader.php/reader/api/0/edit-tag`, {
    method: 'POST',
    headers: { Authorization: 'GoogleLogin auth=demo-olive' },
    body: new URLSearchParams({ i: story.id, a: 'user/-/state/com.google/read' }),
  });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('OK');
  expect(response.headers.get('content-type')).toBe('text/plain');
});

it('remembers what one reader read, also after a restart', async () => {
  const [story] = (await reader.getItems(ALL, 'olive')).items;
  await reader.markRead([story.id, 'made-up'], 'olive');
  await stop(); await start();
  const ids = async (who) => (await reader.getItems(ALL, who, { excludeRead: true })).items.map((item) => item.id);
  expect(await ids('olive')).not.toContain(story.id);
  expect(await ids('popeye')).toContain(story.id);
  await reader.markUnread([story.id], 'olive');
  expect(await ids('olive')).toContain(story.id);
});

it('acknowledges an edit in plain text, as FreshRSS does', async () => {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/greader.php/reader/api/0/edit-tag`, {
    method: 'POST', headers: { Authorization: 'GoogleLogin auth=demo-olive' }, body: new URLSearchParams({ i: 'made-up', a: 'user/-/state/com.google/read' }),
  });
  expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
  expect(await response.text()).toBe('OK');
});

it('refuses anybody without a demo key', async () => {
  await expect(reader.getFeeds('nobody')).rejects.toThrow('401');
});
