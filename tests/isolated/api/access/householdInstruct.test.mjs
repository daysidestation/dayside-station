import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { expect, it, onTestFinished, vi } from 'vitest';
import { WebSocketEventBus } from '#adapters/eventbus/WebSocketEventBus.mjs';
import { createHouseholdInstruct, parentPermissions } from '#composition/access/householdInstruct.mjs';
import { createLiveBrowserPolicy } from '#composition/access/liveBrowserPolicy.mjs';
import { createInstruct } from '#composition/instruct.mjs';
import { liveBrowserAccess } from '#api/middleware/liveBrowserAccess.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { signToken } from '#system/auth/jwt.mjs';

const owner = { household_id: 'home', birthyear: 1980, roles: ['sysadmin'], type: 'owner' };
const jwtConfig = { issuer: 'dayside-station', algorithm: 'HS256' };

function fixture() {
  const state = {
    enabled: true, sessions: [{ id: 'sid', username: 'adult' }], audit: [],
    users: { adult: owner, helper: { ...owner, type: 'adult', roles: ['admin'] }, parent: { ...owner, type: 'adult', roles: ['parent'] },
      teen: { ...owner, birthyear: new Date().getUTCFullYear() - 14, roles: ['admin'] } },
  };
  const sessionStore = { list: () => state.sessions, isActive: id => state.sessions.some(row => row.id === id), touch() {} };
  const policy = createLiveBrowserPolicy({
    sessionStore, configService: { getAllHouseholdIds: () => ['home'] },
    dataService: {
      system: { readStrictEntry: () => ({ found: true, value: { enabled: state.enabled } }), writeAtomic: (_, record) => Boolean(state.audit.push(record)) },
      household: { readStrictEntry: () => ({ found: true, value: { household_id: 'home', head: 'adult', users: Object.keys(state.users) } }) },
      user: { readStrictEntry: (_, id) => ({ found: true, value: state.users[id] }) },
    },
  });
  const access = createHouseholdInstruct({ policy, householdId: 'home', tokenOptions: { jwtSecret: 'fixture', jwtConfig, sessionStore } });
  const protocols = [];
  const dir = mkdtempSync(path.join(tmpdir(), 'household-instruct-'));
  const file = name => path.join(dir, name);
  const { router } = createInstruct({
    scopedAuth: access, eventBus: null, authorizePlayback: access.authorizePlayback, displayName: id => ({ adult: 'Jordan' })[id],
    household: { registerPrivateProtocol: (...args) => protocols.push(args) }, householdId: 'home', timezone: 'UTC',
    sessionPath: file('sessions.json'), programPath: file('library.json'), runPath: file('runs.json'), relationshipPath: file('relationships.json'),
    schoolLearnerDirectory: { listLearners: () => [{ id: 'sam', name: 'Sam' }] },
    completion: { execute: async () => ({ state: 'complete', required: [], completed: [] }) },
    schoolReads: { courses: async () => [], materials: async () => [], reviewBacklog: async () => null, stuck: async () => [] },
  });
  const app = express();
  app.use(express.json(), (req, res, next) => { req.householdId = 'home'; req.roles = ['sysadmin', 'admin']; next(); });
  app.use(tokenResolver({ jwtSecret: 'fixture', jwtConfig, sessionStore }));
  app.use(liveBrowserAccess({ policy, instruct: true }));
  app.get('/auth/context', (req, res) => res.json(req.browserAccess ?? {}));
  app.use('/instruct', router);
  app.use((req, res) => res.json({ identity: req.authIdentity ?? null }));
  const as = (sub = 'adult', hid = 'home') => {
    state.sessions[0].username = sub;
    return 'dayside_session=' + signToken({ sub, hid, sid: 'sid', roles: ['sysadmin', 'admin'] }, 'fixture', { ...jwtConfig, expiresIn: '1h' });
  };
  const send = (url, body, cookie) => request(app).post(url).set('Cookie', cookie).set('Sec-Fetch-Site', 'same-origin').send(body);
  return { state, access, client: request(app), as, send, connectWith: bus => protocols.forEach(([name, connect, options]) =>
    bus.registerPrivateProtocol(name, connect, { ...options, access: access.connections[name] })) };
}

const reads = ['/instruct/today', '/instruct/courses', '/instruct/library', '/instruct/enrollments', '/instruct/reviews'];

it('opens the parent side to the head of the household and to another adult administrator', async () => {
  const { client, as } = fixture();
  for (const person of ['adult', 'helper']) {
    const cookie = as(person);
    for (const url of reads) await client.get(url).set('Cookie', cookie).expect(200);
    const { body } = await client.get('/auth/context').set('Cookie', cookie);
    expect(body.apps).toContain('instruct');
  }
});

it('refuses everyone else, whatever roles the network or the token claims', async () => {
  const { client, as } = fixture();
  for (const url of reads) await client.get(url).expect(401);
  for (const person of ['parent', 'teen']) {
    const cookie = as(person);
    for (const url of reads) await client.get(url).set('Cookie', cookie).expect(403);
    expect((await client.get('/auth/context').set('Cookie', cookie)).body.apps).not.toContain('instruct');
  }
  await client.get('/INSTRUCT/today').set('Cookie', as('adult', 'other')).expect(401);
});

it('stops at the next request after the session, the role or the policy goes', async () => {
  const { state, client, as } = fixture();
  const cookie = as();
  await client.get('/instruct/today').set('Cookie', cookie).expect(200);
  state.enabled = false;
  await client.get('/instruct/today').set('Cookie', cookie).expect(403);
  expect((await client.get('/auth/context').set('Cookie', cookie)).body).toEqual({});
  state.enabled = true;
  state.users.adult = { ...owner, type: 'adult', roles: ['member'] };
  await client.get('/instruct/today').set('Cookie', cookie).expect(403);
  state.users.adult = owner;
  state.sessions.length = 0;
  await client.get('/instruct/today').set('Cookie', cookie).expect(401);
});

it('notices a role or a session lost while an operation runs', async () => {
  const { state, access } = fixture();
  const identity = { householdId: 'home', actor: { kind: 'account', id: 'adult' }, session: { id: 'sid' },
    membership: { householdId: 'home', accountId: 'adult', roles: ['owner'] } };
  expect(access.routes.isCurrent(identity)).toBe(true);
  state.users.adult = { ...owner, type: 'adult', roles: ['admin'] };
  expect(access.routes.isCurrent(identity)).toBe(false);
  state.users.adult = owner;
  state.sessions[0].username = 'helper';
  expect(access.routes.isCurrent(identity)).toBe(false);
  expect(access.sessionStore.resolve({ sid: 'sid', accountId: 'adult' })).toBe(false);
});

it('saves a lesson for an administrator and records the change, not each page view', async () => {
  const { state, client, as, send } = fixture();
  const cookie = as();
  await client.get('/instruct/library').set('Cookie', cookie).expect(200);
  const views = state.audit.filter(row => row.action.startsWith('instruct.'));
  expect(views).toEqual([]);
  const draft = { id: 'lesson', title: 'Scales', activities: [{ slotId: 'one', section: 'Practice', provider: 'instruct.prompt',
    config: { instructions: 'Play a scale' } }] };
  const saved = await send('/instruct/library/draft', { draft, expectedRevision: 0 }, cookie);
  expect(saved.body, JSON.stringify(saved.body)).toEqual({ id: 'lesson', revision: 1 });
  expect(state.audit).toContainEqual(expect.objectContaining({ action: 'instruct.draft.write', effect: 'allow', effectiveActor: 'adult' }));
  await client.post('/instruct/library/draft').set('Cookie', cookie).set('Sec-Fetch-Site', 'cross-site')
    .send({ draft, expectedRevision: 1 }).expect(403);
});

it('opens lessons to an administrator and keeps consent and revocation closed', async () => {
  const { access, client, as, send } = fixture();
  const cookie = as();
  await client.get('/instruct/sessions').set('Cookie', cookie).expect(200);
  await client.get('/instruct/sessions').set('Cookie', as('parent')).expect(403);
  as();
  await client.get('/instruct/relationships?participantId=sam').set('Cookie', cookie).expect(403);
  await send('/instruct/relationships/revoke', { grantId: 'any' }, cookie).expect(403);
  const ctx = { householdId: 'home', surface: 'browser', actor: { kind: 'account', id: 'adult' },
    evidence: [{ kind: 'session', ref: 'sid', expiresAt: Date.now() + 60_000 }] };
  const ids = access.catalog.rolePermissions().map(row => row.id).filter(id => id.startsWith('instruct.'));
  expect(ids).toEqual(expect.arrayContaining(['instruct.sessions.write', 'instruct.launch.write', 'instruct.consent.write']));
  for (const id of ids) {
    const app = id === 'instruct.enter';
    const { effect } = await access.accessService.authorize(ctx, id, { type: app ? 'app' : 'router', id: 'instruct', householdId: 'home' });
    expect([id, effect]).toEqual([id, parentPermissions.includes(id) ? 'allow' : 'deny']);
  }
});

// Sam's planned lesson, opened by the administrator.
async function plannedLesson(send, cookie) {
  const post = async (url, body) => {
    const reply = await send('/instruct/' + url, body, cookie);
    expect(reply.status, url + ' ' + JSON.stringify(reply.body)).toBe(200);
    return reply.body;
  };
  const draft = { id: 'scales', title: 'Scales', activities: [{ slotId: 'one', section: 'Practice', provider: 'instruct.prompt',
    config: { instructions: 'Play a scale' } }] };
  await post('library/draft', { draft, expectedRevision: 0 });
  await post('library/publish', { draft, expectedRevision: 1 });
  const ref = { id: 'scales', revision: 1 };
  await post('library/adopt', { ref, expectedRevision: 2 });
  const { runId } = await post('enrollments/enroll', { ref, participantId: 'sam',
    term: { calendar: { kind: 'on-demand', timezone: 'UTC', rollover: '00:00' }, range: { count: 1 } } });
  const key = runId + ':step:1';
  const launched = await post('enrollments/launch', { runId, key, expectedRevision: 1 });
  return post('sessions', { mode: 'instructor-led', assignmentId: key, expectedRevision: launched.revision });
}

async function liveRoom() {
  const { state, access, as, send, connectWith } = fixture();
  const server = createServer();
  const bus = new WebSocketEventBus({ logger: {} });
  await bus.start(server);
  connectWith(bus);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address(), sockets = [];
  onTestFinished(async () => { sockets.forEach(ws => ws.terminate()); await bus.stop(); server.close(); });
  const open = async (cookie, { protocol = 'instruct.v1', origin = 'http://127.0.0.1:' + port, headers = {} } = {}) => {
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws', protocol, { headers: { cookie, ...headers, ...(origin && { origin }) } });
    sockets.push(ws);
    const frames = [];
    let code;
    ws.on('message', raw => frames.push(JSON.parse(raw)));
    ws.on('close', value => { code = value; });
    await Promise.race([once(ws, 'open'), once(ws, 'error').then(([error]) => { throw error; })]);
    return { frames, code: () => code, send: message => ws.send(JSON.stringify(message)),
      last: type => frames.filter(frame => frame.type === type).at(-1) };
  };
  return { state, access, as, send, open };
}

it('lets an administrator direct a lesson over the live connection, and closes it when the role goes', async () => {
  const { state, as, send, open } = await liveRoom();
  const cookie = as();
  const { sessionId } = (await send('/instruct/sessions', { instructions: 'Clap the rhythm', mode: 'instructor-led' }, cookie).expect(200)).body;
  const room = await open(cookie);
  room.send({ type: 'observe', sessionId });
  await vi.waitFor(() => expect(room.last('snapshot')).toMatchObject({ title: 'Local lesson', canDirect: true, state: 'ready' }));
  room.send({ type: 'acquire', sessionId });
  await vi.waitFor(() => expect(room.last('acquire')).toMatchObject({ status: 'accepted' }));
  const { generation } = room.last('acquire');
  const direct = (action, sequence) => room.send({ type: 'direct', sessionId, action, generation, sequence, id: 'tap-' + sequence, revision: room.last('snapshot').revision });
  direct('start', 1);
  await vi.waitFor(() => expect(room.last('snapshot').state).toBe('active'));
  for (let i = 0; i < 5; i++) room.send({ type: 'renew', sessionId, generation });
  await vi.waitFor(() => expect(room.frames.filter(frame => frame.type === 'renew')).toHaveLength(5));
  // One record says who directed. A tap or a renewal does not write another.
  expect(state.audit.filter(row => row.action === 'instruct.direct.write' && row.effect === 'allow')).toHaveLength(1);
  state.users.adult = { ...owner, type: 'adult', roles: ['member'] };
  direct('hold', 2);
  await vi.waitFor(() => expect(room.code()).toBe(1008));
});

it('admits nobody else to the lesson connection, and gives other instructors none', async () => {
  const { state, as, open } = await liveRoom();
  const cookie = as();
  await expect(open('')).rejects.toThrow('403');
  await expect(open(as('parent'))).rejects.toThrow('403');
  await expect(open(as('teen'))).rejects.toThrow('403');
  as();
  await expect(open(cookie, { origin: null })).rejects.toThrow('403');
  await expect(open(cookie, { origin: 'https://elsewhere.test' })).rejects.toThrow('403');
  // An unregistered name joins the ordinary public connection, which knows nothing of lessons.
  const other = await open(cookie, { protocol: 'instruct.activity.v1' });
  other.send({ type: 'observe', sessionId: 'any' });
  await new Promise(done => setTimeout(done, 100));
  expect(other.last('snapshot')).toBeUndefined();
  state.enabled = false;
  await expect(open(cookie)).rejects.toThrow('403');
});

it('runs a planned lesson for a learner who never signs in, from the schedule to the live step', async () => {
  const { state, access, as, send, open } = await liveRoom();
  const cookie = as();
  const { sessionId } = await plannedLesson(send, cookie);
  const room = await open(cookie);
  room.send({ type: 'observe', sessionId });
  await vi.waitFor(() => expect(room.last('snapshot')).toMatchObject({ name: 'Sam', participantId: 'sam', canDirect: true, instructions: 'Play a scale' }));
  room.send({ type: 'acquire', sessionId });
  await vi.waitFor(() => expect(room.last('acquire')).toMatchObject({ status: 'accepted' }));
  room.send({ type: 'direct', sessionId, action: 'start', generation: room.last('acquire').generation, sequence: 1, id: 'tap', revision: room.last('snapshot').revision });
  await vi.waitFor(() => expect(room.last('snapshot').state).toBe('active'));
  // A workout step asks Fitness's own permissions of the same sign-in.
  const ctx = { householdId: 'home', surface: 'browser', actor: { kind: 'account', id: 'adult' },
    evidence: [{ kind: 'session', ref: 'sid', expiresAt: Date.now() + 60_000 }] };
  const workout = async () => (await access.accessService.authorize(ctx, 'fitness.shared.strength.write', { type: 'router', id: 'fitness', householdId: 'home' })).effect;
  expect(await workout()).toBe('allow');
  state.users.adult = { ...owner, type: 'adult', roles: ['parent'] };
  expect(await workout()).toBe('deny');
});

it('shows a lesson on the screen where its learner is picked, and calls that screen with nobody signed in there', async () => {
  const { as, send, open } = await liveRoom();
  const cookie = as();
  const { sessionId } = await plannedLesson(send, cookie);
  const mine = (screen, participantId, host = 'school') => screen.send({ type: 'assignments', host, participantId });
  const tablet = await open('', { protocol: 'instruct.participant.v1' });
  mine(tablet, 'sam');
  await vi.waitFor(() => expect(tablet.last('assignments')?.assignments).toHaveLength(1));
  const [assignment] = tablet.last('assignments').assignments;
  expect(assignment).toMatchObject({ title: 'Scales', instructions: 'Play a scale', guidance: [] });

  // The profile holds for the life of the connection, and an unknown one gets nothing.
  mine(tablet, 'robin');
  await vi.waitFor(() => expect(tablet.code()).toBe(1008));
  const unknown = await open('', { protocol: 'instruct.participant.v1' });
  mine(unknown, 'robin');
  await vi.waitFor(() => expect(unknown.code()).toBe(1008));
  // A visitor from outside the house has no screen here, whatever profile they would pick.
  for (const protocol of ['instruct.participant.v1', 'instruct.media.v1']) {
    await expect(open('', { protocol, headers: { 'cf-connecting-ip': '203.0.113.9' } })).rejects.toThrow('403');
  }

  const again = await open('', { protocol: 'instruct.participant.v1' });
  mine(again, 'sam');
  await vi.waitFor(() => expect(again.last('assignments')?.assignments[0]?.media).toBeTruthy());
  const room = await open(cookie);
  room.send({ type: 'observe', sessionId });
  await vi.waitFor(() => expect(room.last('snapshot')?.media).toBeTruthy());
  // The instructor's ticket is no use to a screen that is not signed in.
  const thief = await open('', { protocol: 'instruct.media.v1' });
  thief.send({ type: 'join', token: room.last('snapshot').media, overlay: true });
  await vi.waitFor(() => expect(thief.code()).toBe(1008));
  const learner = await open('', { protocol: 'instruct.media.v1' });
  learner.send({ type: 'join', token: again.last('assignments').assignments[0].media, overlay: true });
  await vi.waitFor(() => expect(learner.last('ready')).toMatchObject({ role: 'participant' }));
  const teacher = await open(cookie, { protocol: 'instruct.media.v1' });
  teacher.send({ type: 'join', token: room.last('snapshot').media, overlay: true });
  await vi.waitFor(() => expect(teacher.last('ready')).toMatchObject({ role: 'instructor' }));
  teacher.send({ type: 'invite' });
  await vi.waitFor(() => expect(learner.last('incoming')).toMatchObject({ name: 'Jordan' }));
  learner.send({ type: 'accept', callId: learner.last('incoming').callId });
  await vi.waitFor(() => expect(teacher.last('accepted')).toMatchObject({ directions: ['sendrecv', 'sendrecv', 'sendrecv'] }));
  learner.send({ type: 'leave', callId: learner.last('incoming').callId });
  await vi.waitFor(() => expect(teacher.last('ended')).toMatchObject({ reason: 'leave' }));
});

it('lets the administrator find and play clips, and nobody else', async () => {
  const { access } = fixture();
  const ask = (id, action, type, resource) => access.accessService.authorize({ householdId: 'home', surface: 'browser', actor: { kind: 'account', id },
    evidence: [{ kind: 'session', ref: 'sid', expiresAt: Date.now() + 60_000 }] }, action, { type, id: resource, householdId: 'home' });
  for (const target of [['content.read', 'router', 'content'], ['proxy.read', 'router', 'proxy'], ['device.write', 'device', 'tv']]) {
    expect((await ask('adult', ...target)).effect).toBe('allow');
    expect((await ask('parent', ...target)).effect).toBe('deny');
  }
});
