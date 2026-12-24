// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { LIVE_TOPICS, liveTopic, liveTopicRefusal } from '#apps/auth/liveTopics.mjs';
import { SHARED_SCREEN_AREAS, sharedScreenGrants } from '#apps/auth/sharedScreen.mjs';
import { socketJudge } from '#composition/access/accessWarningMode.mjs';

const screen = (id, ...areas) => ({ screen: { id, areas } });
const member = (...roles) => ({ member: { roles } });

it('gives a paired screen its areas, itself and what every screen hears', () => {
  const gym = screen('gym', 'fitness');
  for (const topic of ['fitness', 'vibration', 'doorbell', 'shutdown.state', 'device-mix:gym', 'screen:gym', 'state-gates']) {
    expect(liveTopicRefusal(topic, gym), topic).toBeNull();
  }
  for (const topic of ['midi', 'gratitude', 'device-mix:den', 'screen:den', 'screen', 'device-mix:', '*', 'notification', 'approvals', 'location']) {
    expect(liveTopicRefusal(topic, gym), topic).toBe('not_open_to_this_screen');
  }
});

it('keeps parents\' topics from children and visitors, and sensor requests from everyone', () => {
  expect(liveTopicRefusal('approvals', member('parent'))).toBeNull();
  expect(liveTopicRefusal('approvals', member('member'))).toBe('not_permitted');
  expect(liveTopicRefusal('approvals')).toBe('sign_in_required');
  expect(liveTopicRefusal('fitness', member('member'))).toBeNull();
  expect(liveTopicRefusal('fitness')).toBe('sign_in_or_enrolled_device_required');
  expect(liveTopicRefusal('fitness.unlock.request', member('owner'))).toBe('needs_enrolled_device_or_service');
});

it('refuses a topic without a row, whatever its name', () => {
  for (const topic of ['made.up', 'constructor', '__proto__', 'toString:den', '', null, {}, 'fitness.other']) {
    expect(liveTopicRefusal(topic, member('owner')), String(topic)).toBe('no_permission_for_topic');
  }
});

it('names only areas that exist, and marks what must always arrive', () => {
  const words = new Set([...SHARED_SCREEN_AREAS, 'every', 'own', 'parent', 'server', 'connection']);
  for (const [name, { hears }] of Object.entries(LIVE_TOPICS)) expect(hears.every(word => words.has(word)) && hears.length > 0, name).toBe(true);
  expect(Object.keys(LIVE_TOPICS).filter(name => LIVE_TOPICS[name].safety).sort()).toEqual(['doorbell',
    'fitness.emergency.ceremony', 'fitness.emergency.locked', 'fitness.emergency.released', 'shutdown.state']);
});

it('has a row for every topic the code sends or listens to by name', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--', 'frontend/src', '__app_modules', '__capabilities', '__backend/src', 'shared'], { encoding: 'utf8', maxBuffer: 2 ** 26 })
    .split('\0').filter(file => /\.(mjs|js|jsx)$/.test(file) && !/(\.test\.|\/tests?\/|\/fixtures\/|\/cli\/|\/services\/|\/chromium\/)/.test(file));
  // `publish` stays inside the server, so only `broadcast` counts. A name in quotes, or the fixed start of a template such as `device-mix:${id}`.
  const used = /(?:\b[eE]ventBus\??\.|#?[bB]us\??\.)broadcast\??\.?\(\s*['"`]([a-z*][\w.*-]*)|(?:useWebSocketSubscription|wsService\.subscribe)\(\s*\[?\s*['"`]([a-z*][\w.*-]*)/g;
  const missing = new Set();
  let seen = 0;
  for (const file of files) {
    let source;
    try { source = readFileSync(file, 'utf8'); } catch { continue; }
    for (const [, sent, heard] of source.matchAll(used)) {
      seen += 1;
      if (!liveTopic(sent ?? heard)) missing.add(`${sent ?? heard} in ${file}`);
    }
  }
  expect(seen).toBeGreaterThan(20);
  expect([...missing].join("\n")).toBe("");
});

it('judges each connection as the screen or person that opened it', async () => {
  const record = vi.fn();
  const stations = { registry: { verifyStation: vi.fn(async key => key === 'good'
    ? { kind: 'device', id: 'gym', grants: sharedScreenGrants('gym', [{ id: 'fitness', act: false }]) } : null) } };
  const judge = socketJudge({ warnings: { record }, stations, signedIn: headers => headers.user ? { sub: headers.user } : null,
    runtime: { primary: 'home', identityFor: ({ user }) => user.sub === 'pat' ? { membership: { roles: ['member'] } } : null } });
  const refusals = async (id, headers, topics) => {
    record.mockClear();
    judge.connected(id, { headers });
    await judge.subscribed(id, topics);
    return record.mock.calls.map(([row]) => row).filter(row => row.effect === 'refuse').map(row => [row.route, row.reason, row.caller, row.device]);
  };
  expect(await refusals('a', { cookie: 'x=1; __Host-dayside_station=good' }, ['fitness', 'midi', 'device-mix:gym'])).toEqual([
    ['WS subscribe midi', 'not_open_to_this_screen', 'screen', 'gym']]);
  expect(await refusals('b', { user: 'pat' }, ['fitness', 'approvals'])).toEqual([
    ['WS subscribe approvals', 'not_permitted', 'member', null]]);
  expect(await refusals('c', { cookie: '__Host-dayside_station=revoked' }, ['fitness'])).toEqual([
    ['WS connect', 'sign_in_or_enrolled_device_required', 'nobody signed in', null],
    ['WS subscribe fitness', 'sign_in_or_enrolled_device_required', 'nobody signed in', null]]);
  record.mockClear();
  judge.closed('a');
  await judge.subscribed('a', ['midi']);
  expect(record.mock.calls).toEqual([[{ effect: 'unchecked' }]]);
  stations.registry.verifyStation.mockRejectedValueOnce(new Error('store down'));
  expect((await refusals('d', { cookie: '__Host-dayside_station=good' }, [])).length).toBe(1);
});
