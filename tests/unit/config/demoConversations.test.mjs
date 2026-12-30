import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { TODAY, renderDemoHousehold, snapshotTree } from '../../_lib/demoHousehold.mjs';
import { YamlConversationDatastore } from '../../../__backend/src/1_adapters/persistence/yaml/YamlConversationDatastore.mjs';
import { noLogger, openData } from '../../../tools/config/demo/personal-files.mjs';
import { seedConversations } from '../../../tools/config/demo/conversations.mjs';

const timeZone = 'America/Los_Angeles';
const id = 'demo-supper-2026-12-22';
const none = { threads: 0, messages: 0 };
let home, store, fetchSpy;
beforeEach(() => {
  home = renderDemoHousehold({ timeZone });
  store = new YamlConversationDatastore({ dataService: openData(home.dataDir, 'olive'), logger: noLogger });
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected delivery'));
});
afterEach(() => {
  vi.restoreAllMocks();
  home.dispose();
});

function run(time, options = {}) {
  return seedConversations({
    dataDir: home.dataDir, users: home.users, today: TODAY, timeZone,
    now: new Date(TODAY + 'T' + time + ':00-08:00'), ...options,
  });
}

it('keeps a private conversation without sending', async () => {
  await run('17:59');
  expect(await store.findById(id)).toBeNull();
  expect(await run('18:16')).toEqual({ threads: 1, messages: 2 });
  const thread = await store.findById(id);
  expect(thread.participants).toEqual(['olive', 'popeye']);
  expect(thread.metadata.synthetic).toBe(true);
  expect(thread.messages.map(m => m.senderId)).toEqual(['olive', 'popeye']);
  expect(thread.messages.map(m => m.content)).toEqual(['Can you set the table?', 'I’ll bring the plates.']);
  expect(thread.messages.map(m => m.timestamp)).toEqual(['2026-12-23T02:00:00.000Z', '2026-12-23T02:15:00.000Z']);
  expect(await run('18:16')).toEqual(none);
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('finishes an interrupted window once and leaves later turns intact on rollback', async () => {
  await run('17:59');
  const progress = path.join(home.dataDir, 'household/apps/demo/household-progress.yml');
  const before = fs.readFileSync(progress);
  expect(await run('18:00')).toEqual({ threads: 1, messages: 1 });
  fs.writeFileSync(progress, before);
  expect(await run('18:14')).toEqual(none);
  expect(await run('18:15')).toEqual({ threads: 0, messages: 1 });
  expect(await run('18:00')).toEqual(none);
  const messages = (await store.findById(id)).messages;
  expect(messages).toHaveLength(2);
  expect(new Set(messages.map(m => m.id)).size).toBe(2);
});

it('leaves a deleted question thread absent', async () => {
  await run('18:00');
  await store.delete(id);
  expect(await run('18:15')).toEqual(none);
  expect(await store.findById(id)).toBeNull();
});

it('leaves a visitor edit unanswered', async () => {
  await run('18:00');
  const thread = await store.findById(id);
  thread.messages[0].content = 'We ate early.';
  await store.save(thread);
  expect(await run('18:15')).toEqual(none);
  expect((await store.findById(id)).messages.map(m => m.content)).toEqual(['We ate early.']);
});

it('preserves unknown YAML fields byte for byte instead of appending a reply', async () => {
  await run('18:00');
  const file = path.join(home.dataDir, 'household/messaging/conversations', id + '.yml');
  fs.appendFileSync(file, '\nvisitorNote: Keep this question open\n');
  const before = fs.readFileSync(file);
  expect(await run('18:15')).toEqual(none);
  expect(fs.readFileSync(file)).toEqual(before);
  expect((await store.findById(id)).messages).toHaveLength(1);
});

it('leaves a matching id with no synthetic ownership alone', async () => {
  await run('18:00');
  const thread = await store.findById(id);
  thread.metadata = {};
  await store.save(thread);
  expect(await run('18:15')).toEqual(none);
  expect((await store.findById(id)).messages).toHaveLength(1);
});

it('skips an absent parent', async () => {
  expect(await run('18:16', { users: home.users.filter(u => u.id !== 'olive') })).toEqual(none);
  expect(await store.findById(id)).toBeNull();
});

it('previews a full rotation without writing progress or messages', async () => {
  const before = snapshotTree(home.dataDir);
  const counts = await run('18:16', { dryRun: true });
  expect(snapshotTree(home.dataDir)).toEqual(before);
  expect(await run('18:16')).toEqual(counts);
  const threads = await store.getConversationsForHousehold('default');
  expect(new Set(threads.map(t => t.messages[0].content)).size).toBe(28);
});
