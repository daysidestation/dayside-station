import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStationFetch, openStationSocket } from '../src/stationFetch.mjs';

const line = 'Authorization: Bearer synthetic-key\n';
const make = (read) => {
  const calls = [];
  const fetchImpl = async (...args) => { calls.push(args); return { ok: true }; };
  return { calls, call: createStationFetch({ keyFile: '/box.key', fetchImpl, read }) };
};

test('sends the key over HTTPS, and never through a redirect', async () => {
  const { calls, call } = make(() => line);
  await call('https://station.test/api/v1/fitness', { headers: { Accept: 'application/json' } });
  assert.deepEqual(calls, [['https://station.test/api/v1/fitness',
    { redirect: 'error', headers: { Accept: 'application/json', Authorization: 'Bearer synthetic-key' } }]]);
});

test('sends no key over plain HTTP', async () => {
  const { calls, call } = make(() => line);
  await call('http://station.test:3111/api/v1/fitness');
  assert.deepEqual(calls, [['http://station.test:3111/api/v1/fitness', {}]]);
});

test('calls as before with no key file, or one it cannot read', async () => {
  for (const read of [() => { throw new Error('ENOENT'); }, () => 'synthetic-key']) {
    const { calls, call } = make(read);
    await call('https://station.test/api/v1/fitness');
    assert.deepEqual(calls, [['https://station.test/api/v1/fitness', {}]]);
  }
});

test('uses a replaced key on the next call', async () => {
  let text = line;
  const { calls, call } = make(() => text);
  await call('https://station.test/a');
  text = 'Authorization: Bearer second';
  await call('https://station.test/a');
  assert.deepEqual(calls.map(([, options]) => options.headers.Authorization), ['Bearer synthetic-key', 'Bearer second']);
});

test('opens the live connection with the key, over WSS only', () => {
  class Socket { constructor(...args) { this.args = args; } }
  const open = (url, read = () => line) => openStationSocket(Socket, url, { keyFile: '/box.key', read }).args;
  assert.deepEqual(open('wss://station.test:443/ws'), ['wss://station.test:443/ws', { headers: { Authorization: 'Bearer synthetic-key' } }]);
  assert.deepEqual(open('ws://station.test:3111/ws'), ['ws://station.test:3111/ws']);
  assert.deepEqual(open('wss://station.test:443/ws', () => { throw new Error('ENOENT'); }), ['wss://station.test:443/ws']);
});
