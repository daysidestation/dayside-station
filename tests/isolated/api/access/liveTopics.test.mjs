// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { LIVE_SENDS, LIVE_SOURCES, LIVE_TOPICS, liveSendRefusal, liveTopic, liveTopicRefusal } from '#apps/auth/liveTopics.mjs';
import { SHARED_SCREEN_AREAS, sharedScreenArea, sharedScreenGrants, sharedScreenMatches } from '#apps/auth/sharedScreen.mjs';
import { BACKGROUND_SERVICES } from '#apps/auth/backgroundService.mjs';
import { readService } from '#api/middleware/serviceAccess.mjs';
import { socketJudge } from '#composition/access/accessWarningMode.mjs';
import * as backgroundServicePolicy from '#apps/auth/backgroundService.mjs';

const screen = (id, ...areas) => ({ screen: { id, areas } });
const member = (...roles) => ({ member: { roles } });

it('lets each paired screen hear only about its own screens and never send them', () => {
  const tv = screen('tv', 'media');
  expect(liveTopicRefusal('device-screens:tv', tv)).toBeNull();
  expect(liveTopicRefusal('device-screens:monitor', tv)).toBe('not_open_to_this_screen');
  expect(liveTopicRefusal('device-screens:tv')).toBe('sign_in_or_enrolled_device_required');
  expect(liveSendRefusal({ topic: 'device-screens:tv' }, tv)).toBe('no_permission_for_topic');
});

it('lets a TV follow a live chess game, and only follow it', () => {
  const tv = screen('tv', 'media');
  expect(liveTopicRefusal('chess-live', tv)).toBeNull();
  expect(liveTopicRefusal('chess-live', screen('gym', 'fitness'))).toBe('not_open_to_this_screen');
  expect(liveSendRefusal({ topic: 'chess-live' }, tv)).toBe('no_permission_for_topic');
  // It reads the games as well: hearing alone would not tell a quiet game from one the station has lost.
  const opens = (method, path) => sharedScreenMatches({ method, path: '/piano-games/chess/live' + path, screenId: 'tv',
    grants: sharedScreenGrants('tv', [{ id: 'media', act: true }]) }).length > 0;
  expect(opens('GET', '')).toBe(true);
  expect(['join', 'move', 'presence', 'resign', 'leave', 'end'].filter(action => opens('POST', '/live-1/' + action))).toEqual([]);
  // A piano that may not read them is short of its own area, not of the TV's.
  expect(sharedScreenArea('GET /api/v1/piano-games/chess/live')).toBe('piano');
});

it('opens the game invitations to the paired piano and office screens like the live chess routes beside them', () => {
  const opens = (areas, method, path) => sharedScreenMatches({ method, path: '/piano-games/together' + path, screenId: 'tablet',
    grants: sharedScreenGrants('tablet', areas) }).length > 0;
  const piano = [{ id: 'piano', act: true }];
  const viewOnly = [{ id: 'piano', act: false }];
  const tv = [{ id: 'media', act: true }];
  // The piano reads its lobby and its queue, and asks, answers, cancels and reports.
  for (const [method, path] of [['GET', '/lobby'], ['GET', '/screens/office-tv']]) {
    expect(opens(piano, method, path), method + path).toBe(true);
    expect(opens(viewOnly, method, path), 'view ' + method + path).toBe(true);
  }
  for (const path of ['/invitations', '/invitations/inv-1/cancel', '/invitations/inv-1/answer', '/invitations/inv-1/report']) {
    expect(opens(piano, 'POST', path), path).toBe(true);
    expect(opens(viewOnly, 'POST', path), 'view ' + path).toBe(false);
  }
  // A TV that only shows media reads its own queue, as it reads the live games, and changes nothing.
  expect(opens(tv, 'GET', '/screens/office-tv')).toBe(true);
  expect(opens(tv, 'GET', '/lobby')).toBe(false);
  expect(['/invitations', '/invitations/inv-1/answer'].filter(path => opens(tv, 'POST', path))).toEqual([]);
  // A screen of another area opens none of it.
  expect(sharedScreenMatches({ method: 'GET', path: '/piano-games/together/screens/x', screenId: 'gym',
    grants: sharedScreenGrants('gym', [{ id: 'fitness', act: true }]) })).toEqual([]);
  // A piano that may not read them is short of its own area, not of the TV's.
  expect(sharedScreenArea('GET /api/v1/piano-games/together/screens/:screenId')).toBe('piano');
  expect(sharedScreenArea('GET /api/v1/piano-games/together/lobby')).toBe('piano');
  expect(sharedScreenArea('POST /api/v1/piano-games/together/invitations/:id/answer')).toBe('piano');
});

it('lets the device operator send piano notes for `dscli device notes`, and nothing else live', () => {
  const service = { sends: BACKGROUND_SERVICES['device-operator'].live.sends };
  expect(liveSendRefusal({ source: 'piano', topic: 'midi', type: 'note' }, { service })).toBeNull();
  expect(liveSendRefusal({ topic: 'fitness', source: 'fitness' }, { service })).toBe('not_on_the_service_list');
  // The grant pairs the source with the topic: a piano source on any other topic is refused.
  for (const topic of ['kiosk.launch', 'chess-live', 'game-together', 'piano.speaker', 'school', 'fitness', 'midi:x', undefined]) {
    expect(liveSendRefusal({ source: 'piano', topic, type: 'note' }, { service }), String(topic)).toBe('not_on_the_service_list');
  }
  expect(liveSendRefusal({ source: 'fitness', topic: 'midi' }, { service })).toBe('not_on_the_service_list');
});

it('lets a paired piano screen hear and send nothing on game invitations, and refuses an unpaired client', () => {
  const piano = screen('kiosk', 'piano');
  expect(liveTopicRefusal('game-together', piano)).toBeNull();
  expect(liveTopicRefusal('game-together', screen('office-tv', 'media'))).toBeNull();
  expect(liveSendRefusal({ topic: 'game-together' }, piano)).toBe('no_permission_for_topic');
  expect(liveTopicRefusal('game-together', screen('gym', 'fitness'))).toBe('not_open_to_this_screen');
  expect(liveTopicRefusal('game-together')).toBe('sign_in_or_enrolled_device_required');
});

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

it('has a row for every relay, by the name its firmware sends', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--', '__app_modules', '__platforms/esp32'], { encoding: 'utf8', maxBuffer: 1e8 })
    .split('\0').filter(file => /\/esp32\/.*\.(h|cpp|ino)$/.test(file) && !/\/tests?\//.test(file));
  const names = new Set(files.flatMap(file => [...readFileSync(file, 'utf8').matchAll(/(?:\["source"\]\s*=|RELAY_SOURCE\s*=?)\s*"([\w-]+)"/g)].map(([, name]) => name)));
  expect(names.size).toBeGreaterThan(4);
  expect([...names].filter(name => !LIVE_SOURCES[name])).toEqual([]);
});

it('lets a screen send only about itself, and act only where it may', () => {
  const gym = { screen: { id: 'gym', areas: ['fitness', 'media'], acts: ['fitness'] } };
  const yes = [{ topic: 'device-state', deviceId: 'gym' }, { topic: 'homeline:gym' }, { topic: 'logging' }, { topic: 'bt.scan.request' },
    { type: 'screen.presence', deviceId: 'gym' }, { topic: 'command-handler-presence:gym', deviceId: 'gym' }];
  for (const message of yes) expect(liveSendRefusal(message, gym), JSON.stringify(message)).toBeNull();
  const no = [{ topic: 'device-state', deviceId: 'den' }, { topic: 'device-state' }, { topic: 'homeline:den' }, { topic: 'homeline:den', deviceId: 'gym' },
    { topic: 'media:command' }, { topic: 'kiosk.launch', deviceId: 'gym' }];
  for (const message of no) expect(liveSendRefusal(message, gym), JSON.stringify(message)).toBe('not_open_to_this_screen');
  expect(liveSendRefusal({ topic: 'homeline-call:c1' }, gym)).toBe('unchecked');
});

it('takes a sensor reading only from a sensor program, whoever else asks', () => {
  for (const message of [{ source: 'fitness', topic: 'logging' }, { source: 'omr-relay', type: 'sheet' }, { topic: 'biometric.scan' }]) {
    for (const caller of [{}, member('owner'), { screen: { id: 'gym', areas: ['fitness'], acts: ['fitness'] } }]) {
      expect(liveSendRefusal(message, caller)).toBe('needs_enrolled_device_or_service');
    }
  }
  expect(liveSendRefusal({ topic: 'kiosk.launch' }, member('member'))).toBe('not_permitted');
  expect(liveSendRefusal({ topic: 'kiosk.launch' }, member('parent'))).toBeNull();
  for (const message of [null, {}, { topic: 'constructor' }, { topic: 5 }]) expect(liveSendRefusal(message, member('owner'))).toBe('no_permission_for_topic');
  const words = new Set([...SHARED_SCREEN_AREAS, 'every', 'own', 'parent', 'service', 'connection']);
  for (const by of [...Object.values(LIVE_SENDS), ...Object.values(LIVE_SOURCES)]) expect(by.every(word => words.has(word))).toBe(true);
});

it('a sensor program sends and hears what its list names, and nothing else', async () => {
  const service = BACKGROUND_SERVICES['garage-sensors'].live;
  for (const { live } of Object.values(BACKGROUND_SERVICES)) {
    for (const name of live.hears) expect(LIVE_TOPICS[name], name).toBeTruthy();
    for (const name of live.sends) expect(LIVE_SENDS[name] ?? LIVE_SOURCES[name.split('@')[0]], name).toBeTruthy();
  }
  for (const message of [{ topic: 'fitness', source: 'fitness' }, { topic: 'biometric.scan' }, { topic: 'logging' }]) expect(liveSendRefusal(message, { service })).toBeNull();
  for (const message of [{ source: 'omr-relay' }, { topic: 'media:command' }, { topic: 'kiosk.launch' }]) expect(liveSendRefusal(message, { service })).toBe('not_on_the_service_list');
  expect(liveSendRefusal({ topic: 'made.up' }, { service })).toBe('no_permission_for_topic');
  expect(liveTopicRefusal('fitness.unlock.request', { service })).toBeNull();
  for (const topic of ['fitness', 'approvals', '*', 'doorbell']) expect(liveTopicRefusal(topic, { service }), topic).toBe('not_on_the_service_list');

  // Every request the garage program asks for, read from its own code.
  const code = readFileSync('__app_modules/wellness/fitness/services/fitness-controller/src/server.mjs', 'utf8');
  const asked = /for \(const topic of \[([^\]]+)\]\)/.exec(code)[1].match(/[\w.]+/g);
  expect([...service.hears].sort()).toEqual(asked.sort());
  for (const [, name] of code.matchAll(/sendBus\('([\w.]+)'/g)) expect(service.sends, name).toContain(name);

  const record = vi.fn();
  const judge = socketJudge({ warnings: { record }, signedIn: () => null, runtime: { primary: 'home' },
    serviceFor: async ({ headers }) => headers.authorization === 'Bearer good' ? { id: 'garage-sensors', calls: [] } : null });
  await judge.connected('g', { headers: { authorization: 'Bearer good' } });
  await judge.sent('g', { topic: 'fitness', source: 'fitness' });
  await judge.sent('g', { topic: 'media:command' });
  expect(record.mock.calls.map(([row]) => [row.effect, row.route, row.device, row.reason])).toEqual([['allow', undefined, undefined, undefined],
    ['allow', undefined, undefined, undefined], ['refuse', 'WS send other', 'garage-sensors', 'not_on_the_service_list']]);
  record.mockClear();
  await judge.connected('x', { headers: { authorization: 'Bearer revoked' } });
  expect(record.mock.calls[0][0]).toMatchObject({ effect: 'refuse', caller: 'nobody signed in' });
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
  await judge.sent('a', { topic: 'device-state', deviceId: 'den', snapshot: 'secret' });
  await judge.sent('a', { topic: 'bad name <x>' });
  expect(record.mock.calls.map(([row]) => [row.route, row.reason])).toEqual([
    ['WS send device-state', 'not_open_to_this_screen'], ['WS send other', 'no_permission_for_topic']]);
  expect(JSON.stringify(record.mock.calls)).not.toContain('secret');
  record.mockClear();
  await judge.subscribed('a', ['homeline-call:private-call']);
  await judge.sent('a', { topic: 'homeline-call:private-call', body: 'secret' });
  expect(record.mock.calls).toEqual(Array(2).fill([{ effect: 'unchecked', reason: 'connection_check' }]));
  record.mockClear();
  judge.closed('a');
  await judge.subscribed('a', ['midi', 'homeline-call:private-call']);
  await judge.sent('a', { topic: 'client-ack', body: 'secret' });
  expect(record.mock.calls).toEqual(Array(3).fill([{ effect: 'unchecked', reason: 'missed_start' }]));
  stations.registry.verifyStation.mockRejectedValueOnce(new Error('store down'));
  expect((await refusals('d', { cookie: '__Host-dayside_station=good' }, [])).length).toBe(1);
});

it('knows a service by its real key on a live connection, and reports a check that breaks', async () => {
  const record = vi.fn();
  const logger = { error: vi.fn() };
  const registry = { verify: vi.fn(async ({ credential }) => credential === 'dlsc1~good' ? { kind: 'service', id: 'garage-sensors', credentialId: 'c', version: 1 } : null) };
  const judge = socketJudge({ warnings: { record }, signedIn: () => null, runtime: { primary: 'home' }, logger,
    serviceFor: req => readService({ backgroundService: backgroundServicePolicy, registry, householdId: 'home', facts: () => ({ switches: [] }) }, req) });
  // The headers as a WebSocket upgrade carries them: plain, with none of Express's helpers.
  await judge.connected('g', { headers: { authorization: 'Bearer dlsc1~good' } });
  await judge.sent('g', { topic: 'fitness', source: 'fitness' });
  expect(record.mock.calls.map(([row]) => row.effect)).toEqual(['allow', 'allow']);
  await judge.connected('x', { headers: { authorization: 'Bearer dlsc1~other' } });
  expect(record.mock.lastCall[0]).toMatchObject({ effect: 'refuse', caller: 'nobody signed in' });
  expect(logger.error).not.toHaveBeenCalled();

  registry.verify.mockRejectedValue(new Error('store_unreadable'));
  await judge.connected('y', { headers: { authorization: 'Bearer dlsc1~good' } });
  expect(logger.error).toHaveBeenCalledWith('iam.warning.judge_failed', { route: 'WS connect', error: 'store_unreadable' });
});
