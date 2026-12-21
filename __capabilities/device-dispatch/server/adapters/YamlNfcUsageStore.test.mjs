import { it, expect } from 'vitest';
import { YamlNfcUsageStore } from './YamlNfcUsageStore.mjs';

import { build } from '../../../../tests/isolated/composition/phoneNfcFixtures.mjs';

it('failedEventsDoNotPromote', async () => {
  const { disk: data } = build();
  const disk = { loadFile: path => data[path], saveFile: (path, value) => { data[path] = value; } };
  const store = new YamlNfcUsageStore(disk);
  const write = (atMs, outcome, uid = '04aa') => store.recordUse({ uid, eventId: String(atMs), reader: 'room', kind: 'content', atMs, outcome });
  const usageFor = uid => store.usageFor(uid);
  await Promise.all([write(2000,'dispatched'), write(3000,'failed'), write(1000,'previewed'), write(2000,'dispatched','04:aa')]);
  expect(usageFor('04:aa').events.map(e => e.outcome)).toEqual(['failed','dispatched','previewed'])
  expect(usageFor('04aa').lastUsedAtMs).toBe(2000)
  for (let i = 0; i < 25; i++) await write(4000+i, 'failed');
  const reopened = new YamlNfcUsageStore(disk);
  expect(reopened.usageFor('04aa').events).toHaveLength(20)
  expect(reopened.usageFor('04aa').lastUsedAtMs).toBe(2000);
  const beforeRetry = reopened.usageFor('04aa');
  await reopened.recordUse({ uid: '04:aa', eventId: '2000', reader: 'room', kind: 'content', outcome: 'dispatched', atMs: 602000 });
  expect(reopened.usageFor('04aa')).toEqual(beforeRetry);
  await reopened.recordUse({ uid: '04:aa', eventId: '2000', reader: 'room', kind: 'content', outcome: 'dispatched', atMs: 602001 });
  expect(reopened.usageFor('04aa').lastUsedAtMs).toBe(602001);
  await write(5,'failed','04bb');
  expect(usageFor('04bb').lastUsedAtMs).toBeNull()
});
