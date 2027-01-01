import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import express from 'express';
import request from 'supertest';
import { WebSocket } from 'ws';
import { expect, it, vi, onTestFinished } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { Membership } from '#domains/access/value-objects/Membership.mjs';
import { Grant } from '#domains/access/value-objects/Grant.mjs';
import { createFoundationActionCatalog, foundationGrants } from '#apps/auth/ActionCatalog.mjs';
import { createTempDir, deleteDir, writeFileAtomic } from '#system/utils/FileIO.mjs';
import { WebSocketEventBus } from '#adapters/eventbus/WebSocketEventBus.mjs';
import { createScopedSocketAccess } from '#composition/access/scopedSocketAccess.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { browserAccess } from '#composition/access/browserSurfaceInventory.mjs';
import { createInstruct, designatedInstallation } from '#composition/instruct.mjs';
import { watchRoutes } from '#composition/access/accessWarningMode.mjs';
import { createScopedSessionRouter } from '#api/v1/routers/scopedSessions.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { restrictedInstructionSession } from '#api/middleware/restrictedInstructionSession.mjs';
import { SESSION_COOKIE, tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { createAccountSessions } from '../../../../__capabilities/iam/server/public.mjs';
import { signToken, verifyToken } from '#system/auth/jwt.mjs';
import { createRun, freeze, schedule } from '../../../../__app_modules/learning/instruct/server/domain/Occurrence.mjs';

async function fixture(mode, fitness) {
  const root = await createTempDir(tmpdir() + '/instruct-designated-');
  const householdId = 'home', accountId = 'teacher', personId = 'person';
  const member = new Membership({ householdId, accountId, personId, storageKey: personId,
    ageClass: 'adult', roles: ['instruct-only'], active: true, revision: 1 });
  const state = { enabled: true, isolated: true, members: [member], grants: [] };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: state.members }) } });
  const policies = { read: () => ({ revision: 1, householdId, grants: state.grants }) };
  const catalog = createFoundationActionCatalog();
  if (fitness) {
    const [owner] = loadContractManifests(['__app_modules/wellness/fitness']);
    for (const action of owner.permissions.filter(row => ['fitness.read', 'fitness.shared.sessions.read'].includes(row.id))) {
      if (!catalog.action(action.id)) catalog.registerAction(action);
    }
  }
  const secret = 'synthetic';
  const session = { id: 's', credentialRevision: 1, expiresAt: Date.now() + 360000 };
  const accounts = new Map([[accountId, session]]);
  const sessionStore = { resolve: ({ householdId: home, accountId: actor, sid }) => {
    const active = accounts.get(actor);
    return home === householdId && active?.id === sid ? active : null;
  } };
  const tokenOptions = { signingConfig: () => ({ secret, issuer: 'fixture', algorithm: 'HS256' }), enabledFor: () => true,
    boundFor: req => req.householdBinding.mapped, memberships: directory, credentialRevision: id => state.stale === id ? 2 : 1 };
  tokenOptions.accountSessions = createAccountSessions({ sessionStore, memberships: directory,
    credentialRevision: tokenOptions.credentialRevision, verifyRequest: ({ token, householdId }) => {
      const claims = verifyToken(token, secret, { issuer: 'fixture', algorithms: ['HS256'] });
      return claims?.hid === householdId ? claims : null;
    } });
  tokenOptions.resolveScope = ({ origin, actorId }) => ({ origin, actorId });
  const token = signToken({ sub: personId, hid: householdId, aid: accountId, sid: session.id }, secret, { issuer: 'fixture', expiresIn: 300 });
  const headers = { host: 'home.test', cookie: SESSION_COOKIE + '=' + token, origin: 'https://home.test' };
  const clock = Date.now;
  const runtime = { catalog, directory, policies, sessionStore, tokenOptions,
    routes: { isCurrent: () => true, enabledFor: () => true, now: clock },
    accessService: new AccessService({ catalog, memberships: directory, policies, clock, audit: () => true }) };
  const live = { enforced: () => state.isolated };
  const socketAccess = createScopedSocketAccess({ scopedAuth: runtime, live, domainConfig: { domain_mapping: { 'home.test': householdId } } });
  const eventBus = new WebSocketEventBus({ socketAccess, logger: {} });
  const relationshipPath = root + '/relationships.json';
  const runPath = root + '/runs.json';
  const sessionPath = root + '/sessions.json';
  const grant = { id: 'g', householdId, accountId, personId, participantId: 'a', discipline: 'instruct', resourceId: 'run-a',
    startsAt: 0, expiresAt: session.expiresAt, condition: 'standing', effect: 'allow', actions: ['identify', 'enrollment', 'progress', 'activity'] };
  const change = grants => writeFileAtomic(relationshipPath, JSON.stringify({ revision: 2, grants }));
  const program = { id: 'lesson', revision: 1, title: 'Drawing', activities: [
    { slotId: 'draw', provider: 'instruct.prompt', config: { instructions: 'Private text' } },
  ] };
  const term = { calendar: { kind: 'on-demand', timezone: 'UTC', rollover: '00:00' }, range: { count: 1 } };
  const runs = ['a', 'b'].map(participantId => {
    const run = createRun({ runId: 'run-' + participantId, participantId, program, term, now: clock() });
    return { ...freeze(run, schedule(run, clock())[0].key, 'parent', clock()), revision: 2 };
  });
  writeFileAtomic(runPath, JSON.stringify(runs));
  writeFileAtomic(sessionPath, JSON.stringify(runs.map(run => ({
    householdId, sessionId: 'session-' + run.participantId, participantId: run.participantId,
    ownerId: 'parent', assignmentId: Object.keys(run.frozen)[0], launchRevision: 2, state: 'ready', plan: program,
    revision: 1, cursor: { activity: 0, cue: 0 }, mode: 'instructor-led', runs: [{ slotId: 'draw' }],
    attempts: [], evidence: [], decisions: [], pending: null,
  }))));
  const legacy = vi.fn((_req, res) => res.json({ private: true }));
  const listLearners = vi.fn(() => [{ id: 'a', name: 'Alex', grade: 'private' }, { id: 'b', name: 'Other' }]);
  const resolve = tokenResolver({ sessionStore, scopedSessions: tokenOptions });
  let installed;
  const { result: app } = await captureExpressAssembly({
    Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: householdId, enforce: mode === 'enforce' }),
    assemble() {
      const app = express();
      app.use(express.json());
      installed = createInstruct({ scopedAuth: runtime, householdId, clock, eventBus, fitness, sessionPath, relationshipPath, runPath,
        designatedEnabled: () => state.enabled && state.isolated, schoolLearnerDirectory: { listLearners } });
      app.use('/api/v1', (req, res, next) => {
        req.householdId = householdId;
        req.householdBinding = { mapped: true };
        resolve(req, res, next);
      }, restrictedInstructionSession);
      app.use('/api/v1', permissionGate({ roles: {}, appRoutes: mode === 'enforce' ? { instruct: ['instruct/*'] } : {},
        requireAdmission: mode === 'enforce', inheritedAdmission: (req, res, next) => runtime.inheritedAdmission(req, res, next) }));
      app.use('/api/v1/auth', createScopedSessionRouter({ sessionStore, scopedAuth: {
        ...runtime.routes, signingConfig: tokenOptions.signingConfig, sessionPolicy: () => ({ offlineGraceMs: null }),
        async appsFor(identity) {
          const { apps, stepUpApps, revision } = await browserAccess(identity, runtime, {
            householdId, now: clock(), access: runtime.routes.instructionAccess,
          });
          return { apps, stepUpApps, policyRevision: revision };
        },
      } }));
      app.use('/api/v1/instruct', installed.router);
      app.get(['/api/v1/school/teacher', '/api/v1/admin/access/catalog', '/api/v1/piano/test', '/api/v1/fitness/test'], legacy);
      return app;
    },
  });
  const stop = mode === 'warn' && watchRoutes({
    routes: new Map(installed.router.stack.map(layer => [layer, [{ operation: 'GET /api/v1/instruct' + layer.route.path, surfaceId: 'http.instruct' }]])),
    warnings: { record: vi.fn(), skipped: vi.fn() }, judge: async () => ({ effect: 'allow' }),
  });
  onTestFinished(async () => { if (stop) stop(); await deleteDir(root); });
  const allow = action => new Grant({ id: action, grantee: { kind: 'account', id: accountId }, action,
    effect: 'allow', scope: action === 'access.sessions.self' ? 'self' : 'household' });
  const authorize = () => { state.grants = [...foundationGrants(), ...['instruct.enter', 'instruct.assigned.read', 'instruct.activity.read', 'access.sessions.self'].map(allow)]; };
  const identity = { householdId, actor: { kind: 'account', id: accountId }, membership: member, session,
    evidence: [{ kind: 'session', ref: session.id, expiresAt: session.expiresAt }] };
  const policy = action => runtime.accessService.authorize({ ...identity, surface: 'browser' }, action, { type: 'app', id: 'finance', householdId });
  const apps = async () => (await browserAccess(identity, runtime, { householdId, now: clock(), access: installed.access })).apps;
  const adult = (id, roles = ['admin'], storageKey = id) => {
    state.members.push(new Membership({ householdId, accountId: id, personId: id, storageKey,
      ageClass: 'adult', roles, active: true, revision: 1 }));
    const sid = 'session-' + id;
    accounts.set(id, { ...session, id: sid });
    const cookie = SESSION_COOKIE + '=' + signToken({ sub: id, hid: householdId, aid: id, sid }, secret,
      { issuer: 'fixture', expiresIn: 300 });
    return { ...headers, cookie };
  };
  return { headers, adult, app, authorize, runPath, term, policy, allow, access: installed.access, identity, change, apps, state, grant, eventBus,
    sessions: installed.sessions, legacy, listLearners };
}

it.each(['off', 'warn', 'enforce'])('isolates assigned learners, counts and legacy endpoints in %s', async mode => {
  const { headers, app, authorize, policy, allow, change, apps, state, grant, legacy, listLearners } = await fixture(mode);
  const url = '/api/v1/instruct/assigned';
  const get = (path = url) => request(app).get(path).set(headers).set('X-Teacher', 'admin');
  expect(await apps()).toEqual([]);
  await get().expect(403);
  authorize();
  expect(await apps()).toEqual([]);
  await get().expect(403);
  change([grant]);
  state.grants.push(allow('finance.enter'));
  expect((await policy('finance.enter')).effect).toBe('deny');
  state.enabled = false;
  await get().expect(403);
  state.enabled = true;
  expect(await apps()).toEqual(['instruct']);
  expect((await get('/api/v1/auth/me').expect(200)).body.apps).toEqual(['instruct']);
  for (const path of ['school/teacher', 'admin/access/catalog', 'piano/test', 'fitness/test',
    'instruct/today', 'instruct/courses', 'instruct/people?participantId=b', 'instruct/reviews',
    'auth/sessions', 'auth/sessions?scope=household', 'instruct/enrollments', 'instruct/assignments?participantId=a', 'instruct/library', 'instruct/sessions']) {
    await get('/api/v1/' + path).expect(403);
  }
  await request(app).post('/api/v1/instruct/sessions').set(headers).send({ participant: true }).expect(403);
  expect(legacy).not.toHaveBeenCalled();
  expect(listLearners).not.toHaveBeenCalled();
  const permitted = await get().expect(200);
  const [manifest] = loadContractManifests(['__app_modules/learning/instruct']);
  const operation = manifest.operations.find(row => row.operationId === 'instruct.assigned.get');
  const schema = operation.http.responses['200'].content['application/json'].schema;
  expect(validateApiPayload(schema, permitted.body, {})).toEqual([]);
  expect(permitted.body).toEqual({ courses: [{ participantId: 'a', name: 'Alex', runId: 'run-a', discipline: 'instruct',
    title: 'Drawing', progress: { completed: 0, total: 1 }, sessionId: 'session-a' }] });
  await request(app).head(url).set(headers).expect(200);
  for (const filter of ['participantId=b', 'runId=run-b', 'participantId=b&runId=run-a', 'participantId=unknown']) {
    const denied = await get(url + '?' + filter).expect(403);
    expect(denied.body.courses).toBeUndefined();
  }
  for (const field of ['teacher=admin', 'profile=a', 'householdId=other', 'operation=/admin']) {
    expect([400, 403]).toContain((await get(url + '?' + field)).status);
  }
  change([{ ...grant, actions: ['identify', 'enrollment', 'schedule'] }]);
  const course = (await get().expect(200)).body.courses[0];
  expect(course.entries).toHaveLength(1);
  expect(course.progress).toBeUndefined();
  expect(course.sessionId).toBeUndefined();
  state.grants = state.grants.filter(row => row.action !== 'instruct.assigned.read');
  expect((await get('/api/v1/auth/me').expect(200)).body.apps).toEqual([]);
  await get().expect(403);
  authorize();
  state.members = [...state.members, { ...state.members[0], personId: 'duplicate' }];
  await get().expect(403);
  expect(await apps()).toEqual([]);
});

async function lessonSockets({ headers, eventBus }) {
  const server = createServer();
  await eventBus.start(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const sockets = [];
  const connect = async (protocol, credentials = headers) => {
    const ws = new WebSocket('ws://127.0.0.1:' + server.address().port + '/ws', protocol, { headers: credentials });
    sockets.push(ws);
    await once(ws, 'open');
    return ws;
  };
  onTestFinished(async () => {
    sockets.forEach(ws => ws.terminate());
    await eventBus.stop();
    server.close();
  });
  return connect;
}

it('retires live observers and denies reconnect to a completed assigned session', async () => {
  const setup = await fixture('off');
  const { authorize, change, grant, sessions } = setup;
  const connect = await lessonSockets(setup);
  authorize();
  change([{ ...grant, actions: ['identify', 'enrollment', 'activity'] }]);
  const sessionId = 'session-a';
  const observe = JSON.stringify({ type: 'observe', sessionId });
  const protocol = 'instruct.activity.v1';
  const nextEvent = ws => new Promise(resolve => {
    ws.once('message', raw => resolve(JSON.parse(raw)));
    ws.once('close', resolve);
  });
  const ws = await connect(protocol);
  const first = nextEvent(ws);
  ws.send(observe);
  expect(await first).toMatchObject({ type: 'snapshot', state: 'ready' });

  const ready = await sessions.store.read(sessionId);
  const completed = { ...ready, state: 'completed', revision: 3,
    decisions: ['start', 'finish'].map((action, index) => ({
      action, id: action, revision: index + 2, actorId: ready.ownerId, fingerprint: action,
    })) };
  await sessions.store.save(completed, ready);
  const terminal = nextEvent(ws);
  await sessions.publish(completed);
  const reconnect = await connect(protocol);
  const replay = nextEvent(reconnect);
  reconnect.send(observe);
  expect(await Promise.all([terminal, replay])).toEqual([1008, 1008]);
});

it('rejects general sockets even when open and rechecks assigned status between frames', async () => {
  const setup = await fixture('off');
  const { authorize, change, state, grant } = setup;
  const connect = await lessonSockets(setup);
  authorize();
  change([grant]);
  const protocol = 'instruct.activity.v1';
  for (const isolated of [false, true]) {
    state.isolated = isolated;
    await expect(connect([])).rejects.toThrow(/403/);
    await expect(connect('instruct.v1')).rejects.toThrow(/403/);
    if (!isolated) await expect(connect(protocol)).rejects.toThrow(/403/);
  }
  const sessionId = 'session-a';
  for (const message of [{ type: 'observe', sessionId: 'session-b' }, { type: 'observe', sessionId, topic: '*' }, { type: 'acquire', sessionId }]) {
    const ws = await connect(protocol);
    const close = once(ws, 'close');
    ws.send(JSON.stringify(message));
    expect((await close)[0]).toBe(1008);
  }
  const ws = await connect(protocol);
  const frames = [];
  ws.on('message', raw => frames.push(JSON.parse(raw)));
  ws.send(JSON.stringify({ type: 'observe', sessionId }));
  await once(ws, 'message');
  expect(frames).toEqual([{ type: 'snapshot', sessionId, state: 'ready', revision: 1, activity: 1, total: 1 }]);
  change([]);
  const close = once(ws, 'close');
  ws.send(JSON.stringify({ type: 'refresh', sessionId }));
  expect((await close)[0]).toBe(1008);
  expect(frames).toHaveLength(1);
  await expect(connect(protocol)).rejects.toThrow(/403/);
});

it('requires explicit installation opt-in, isolated HTTP, verified release and enforced live delivery', () => {
  const setup = { configured: true, rollout: { required: true, available: () => true },
    liveEnforced: () => true, scopedAuth: { inheritedAdmission: () => {} } };
  const enabled = designatedInstallation(setup);
  expect(enabled()).toBe(true);
  for (const patch of [{ configured: undefined }, { configured: 'true' }, { scopedAuth: null },
    { rollout: { required: false, available: () => true } }, { rollout: { required: true, available: () => false } }]) {
    expect(designatedInstallation({ ...setup, ...patch })()).toBe(false);
  }
  setup.scopedAuth.inheritedAdmission = null;
  expect(enabled()).toBe(false);
  expect(designatedInstallation({ ...setup, scopedAuth: { inheritedAdmission: () => {} }, liveEnforced: () => false })()).toBe(false);
});

it('permits a real IAM grade decision only on the authorized learner, discipline and run', async () => {
  const { identity, access, app, headers, authorize, allow, change, grant, state } = await fixture('enforce');
  authorize();
  const target = { householdId: 'home', participantId: 'a', discipline: 'piano', resourceId: 'run-a' };
  const assess = async patch => (await access.resolveInstructionAccess(identity, 'grade', { ...target, ...patch })).effect;
  const eligibility = (participantId, runId) => request(app).get('/api/v1/instruct/assessment')
    .set(headers).query({ participantId, runId });
  const grade = { ...grant, actions: ['grade'], discipline: 'piano' };
  change([grade, { ...grant, id: 'other', participantId: 'b', discipline: 'fitness', actions: ['grade'] }]);
  expect(await assess()).toBe('deny');
  state.grants.push(allow('instruct.assessment.read'));
  expect(await assess()).toBe('allow');
  for (const patch of [{ participantId: 'b' }, { discipline: 'fitness' }, { resourceId: 'run-b' }]) {
    expect(await assess(patch)).toBe('deny');
  }
  // The API derives the actual discipline from the stored run, even if IAM
  // allows the same run ID when paired with another provider.
  await eligibility('a', 'run-a').expect(403);
  change([{ ...grant, actions: ['grade'] }]);
  expect((await eligibility('a', 'run-a').expect(200)).body).toEqual({ canGrade: true });
  await request(app).head('/api/v1/instruct/assessment?participantId=a&runId=run-a').set(headers).expect(200);
  await eligibility('b', 'run-b').expect(403);
  await request(app).head('/api/v1/instruct/assessment?participantId=b&runId=run-b').set(headers).expect(403);
  await request(app).post('/api/v1/instruct/reviews/resolve').set(headers).send({ runId: 'run-a' }).expect(403);
  state.grants.push(new Grant({ ...allow('instruct.assessment.read'), id: 'deny', effect: 'deny', mandatory: true }));
  await eligibility('a', 'run-a').expect(403);
  expect(await assess({ discipline: 'instruct' })).toBe('deny');
});

const protocol = 'instruct.activity.v1';
const sessionId = 'session-a';
const endpoint = '/api/v1/instruct/relationships';
function projected(operationId, { body }) {
  const [manifest] = loadContractManifests(['__app_modules/learning/instruct']);
  const operation = manifest.operations.find(row => row.operationId === operationId);
  const schema = operation.http.responses['200'].content['application/json'].schema;
  expect(validateApiPayload(schema, body, {})).toEqual([]);
}
const send = (socket, frame) => socket.send(JSON.stringify(frame));
async function ask(socket, frame) {
  const message = once(socket, 'message');
  send(socket, frame);
  return JSON.parse((await message)[0]);
}
const guide = { type: 'guide', action: 'start', id: 'one', sessionId, revision: 1 };

it.each(['off', 'warn', 'enforce'])('revokes idle courses and a live assigned observer before the next frame in %s', async mode => {
  const setup = await fixture(mode);
  const { app, adult, headers, sessions, grant, change, authorize } = setup;
  const admin = adult('parent');
  const connect = await lessonSockets(setup);
  authorize();
  change([grant]);
  const url = endpoint + '?participantId=a';
  await request(app).get(url).set(headers).expect(403);
  await request(app).head(url).set(headers).expect(403);
  const post = (auth, body = { grantId: 'g' }) => request(app).post(endpoint + '/revoke').set(auth).send(body);
  await post(headers).expect(403);
  await post(admin, { grantId: 'g', householdId: 'other' }).expect(mode === 'enforce' ? 403 : 400);
  await request(app).head(url).set(admin).expect(200);
  const list = await request(app).get(url).set(admin).expect(200);
  projected('instruct.relationships.get', list);
  expect(list.body.relationships).toMatchObject([{ id: 'g', active: true, canAccept: false, canRevoke: true }]);
  expect(list.body.relationships[0].accountId).toBeUndefined();
  expect(list.body.relationships[0].effective).toEqual(grant.actions);
  setup.state.grants = setup.state.grants.filter(item => item.action !== 'instruct.activity.read');
  const limited = await request(app).get(url).set(admin).expect(200);
  expect(limited.body.relationships[0].effective).toEqual(['identify', 'enrollment', 'progress']);
  authorize();
  const idle = await connect(protocol);
  send(idle, { type: 'watch' });
  const observer = await connect(protocol);
  const frames = [];
  observer.on('message', frame => frames.push(JSON.parse(frame)));
  const first = await ask(observer, { type: 'observe', sessionId });
  expect(first).toEqual({ type: 'snapshot', sessionId, activity: 1, total: 1, revision: 1, state: 'ready' });
  const closed = Promise.all([idle, observer].map(ws => once(ws, 'close').then(([code]) => code)));
  setup.state.grants.push(new Grant({ id: 'limit', grantee: { kind: 'account', id: 'parent' },
    action: 'grants.change', effect: 'deny', mandatory: true, scope: 'household' }));
  await post(admin).expect(403);
  authorize();
  const receipt = await post(admin).expect(200);
  projected('instruct.revoke.post', receipt);
  expect((await post(admin).expect(200)).body).toEqual(receipt.body);
  expect(receipt.body).toEqual({ grantId: grant.id, revokedAt: expect.any(Number) });
  await sessions.publish(await sessions.store.read(sessionId));
  expect(await closed).toEqual([1008, 1008]);
  expect(frames).toEqual([first]);
  expect(sessions.observers.size).toBe(0);
  await request(app).get('/api/v1/instruct/assigned').set(headers).expect(403);
  await expect(connect(protocol)).rejects.toThrow(/403/);
});

it.each(['accepted-session', 'participant-initiated', 'per-action'])('binds %s direction to a present participant and one guest', async condition => {
  const setup = await fixture('enforce');
  const { app, adult, headers, sessions, state, grant, allow, change, authorize } = setup;
  const participant = adult('a');
  const parent = adult('parent');
  const connect = await lessonSockets(setup);
  authorize();
  state.grants.push(allow('instruct.guidance.write'));
  change([grant, { ...grant, id: 'dir', condition, actions: ['identify', 'enrollment', 'activity', 'direct'] }]);
  const local = await connect('instruct.v1', participant);
  const { token } = await ask(local, { type: 'attend', sessionId, grantId: 'dir' });
  expect(token).toBeTruthy();
  const input = { grantId: 'dir', sessionId, decision: condition === 'participant-initiated' ? 'initiate' : 'accept', token };
  const post = (auth, body = input) => request(app).post(endpoint + '/consent').set(auth).send(body);
  await post(headers).expect(403);
  await post(parent).expect(403);
  await post(participant, { ...input, token: 'wrong' }).expect(403);
  await post(participant, { ...input, sessionId: 'session-b' }).expect(403);
  const before = await connect(protocol);
  expect(await ask(before, { type: 'observe', sessionId })).not.toHaveProperty('guidance');
  const refusal = once(before, 'close');
  send(before, guide);
  expect((await refusal)[0]).toBe(1008);
  expect((await sessions.store.read(sessionId)).state).toBe('ready');
  projected('instruct.consent.post', await post(participant).expect(200));
  const guest = await connect(protocol);
  const frames = [];
  guest.on('message', raw => frames.push(JSON.parse(raw)));
  expect(await ask(guest, { type: 'observe', sessionId })).toMatchObject({ guidance: true });
  send(guest, guide);
  await vi.waitFor(() => expect(frames).toContainEqual({ type: 'guide', status: 'accepted' }));
  const active = frames.find(frame => frame.state === 'active');
  expect(active).toBeDefined();
  expect(JSON.stringify(frames)).not.toMatch(/Private|instructions|generation|attempts|contribution/);
  expect(active.guidance).toBe(condition === 'per-action' ? undefined : true);
  const closed = once(guest, 'close');
  if (condition === 'accepted-session') await post(parent, { ...input, decision: 'stop' }).expect(200);
  else local.close();
  expect((await closed)[0]).toBe(1008);
  expect(sessions.leases.size).toBe(0);
  const replay = await connect(protocol);
  expect(await ask(replay, { type: 'observe', sessionId })).not.toHaveProperty('guidance');
});

it('retires guidance during a pending write and never commits the withdrawn transport', async () => {
  const setup = await fixture('off');
  const { app, adult, sessions, state, grant, allow, change, authorize } = setup;
  const participant = adult('a');
  const parent = adult('guardian');
  const connect = await lessonSockets(setup);
  authorize();
  state.grants.push(allow('instruct.guidance.write'));
  change([{ ...grant, actions: [...grant.actions, 'direct'] }]);
  const local = await connect('instruct.v1', participant);
  const { token } = await ask(local, { type: 'attend', sessionId, grantId: 'g' });
  const input = { grantId: 'g', sessionId, decision: 'accept', token };
  await request(app).post(endpoint + '/consent').set(participant).send(input).expect(200);
  await request(app).post(endpoint + '/consent').set(participant).send(input).expect(403);
  const guest = await connect(protocol);
  expect(await ask(guest, { type: 'observe', sessionId })).toMatchObject({ guidance: true });
  const original = sessions.store.save.bind(sessions.store);
  let resume;
  const hold = new Promise(resolve => { resume = resolve; });
  const arrived = new Promise(resolve => {
    sessions.store.save = async (next, ...rest) => {
      if (next.state === 'active') { resolve(); await hold; }
      return original(next, ...rest);
    };
  });
  const frames = [];
  guest.on('message', raw => frames.push(JSON.parse(raw)));
  const closed = once(guest, 'close');
  send(guest, guide);
  await arrived;
  expect(sessions.leases.size).toBe(1);
  await request(app).post(endpoint + '/revoke').set(parent).send({ grantId: 'g' }).expect(200);
  expect(sessions.leases.size).toBe(0);
  resume();
  expect((await closed)[0]).toBe(1008);
  await vi.waitFor(() => expect(sessions.lanes.size).toBe(0));
  expect(await sessions.store.read(sessionId)).toMatchObject({ state: 'ready', decisions: [], pending: null });
  expect(frames).toEqual([]);
});

it('notifies the authenticated participant before a conditional observation and clears on exit', async () => {
  const setup = await fixture('off');
  const { app, headers, adult, change, grant, authorize } = setup;
  const participant = adult('a');
  const connect = await lessonSockets(setup);
  authorize();
  change([{ ...grant, actions: ['identify', 'enrollment'] }, { ...grant, id: 'notice', condition: 'notify' }]);
  const assigned = async () => (await request(app).get('/api/v1/instruct/assigned').set(headers).expect(200)).body.courses[0];
  expect(await assigned()).not.toHaveProperty('sessionId');
  const local = await connect('instruct.v1', participant);
  expect(await ask(local, { type: 'attend', sessionId, grantId: 'notice' })).toMatchObject({ notices: [grant.personId] });
  expect((await assigned()).sessionId).toBe(sessionId);
  const guest = await connect(protocol);
  expect(await ask(guest, { type: 'observe', sessionId })).not.toHaveProperty('guidance');
  const closed = once(guest, 'close');
  local.close();
  expect((await closed)[0]).toBe(1008);
  expect(await assigned()).not.toHaveProperty('sessionId');
});

it('expires a scheduled idle audience without a next frame or client refresh', async () => {
  const setup = await fixture('off');
  const { change, grant, authorize } = setup;
  const connect = await lessonSockets(setup);
  authorize();
  change([{ ...grant, condition: 'scheduled', window: { startsAt: 0, expiresAt: Date.now() + 700 } }]);
  const idle = await connect(protocol);
  const closed = once(idle, 'close');
  send(idle, { type: 'watch' });
  expect((await closed)[0]).toBe(1008);
  await expect(connect(protocol)).rejects.toThrow(/403/);
});

it('separates notified observation, direction approval and live director presence across reconnect', async () => {
  const setup = await fixture('enforce');
  const { app, adult, headers, state, grant, allow, change, authorize } = setup;
  const participant = adult('a');
  const guardian = adult('parent');
  const connect = await lessonSockets(setup);
  authorize();
  state.grants.push(allow('instruct.guidance.write'), allow('instruct.assessment.read'));
  const grantId = 'notice';
  change([{ ...grant, actions: ['identify', 'enrollment'] }, { ...grant, id: grantId, condition: 'notify',
    actions: [...grant.actions, 'schedule', 'grade', 'direct'] }]);
  const list = async () => {
    const response = await request(app).get(endpoint + '?participantId=a').set(guardian).expect(200);
    projected('instruct.relationships.get', response);
    return response.body.relationships[1];
  };
  const local = await connect('instruct.v1', participant);
  const { token } = await ask(local, { type: 'attend', sessionId, grantId });
  const input = { grantId, sessionId, token, decision: 'accept' };
  const guest = await connect(protocol);
  expect(await ask(guest, { type: 'observe', sessionId })).not.toHaveProperty('guidance');
  expect(await list()).toMatchObject({ effective: ['activity'], approved: true, canStop: true,
    observationApproved: true, directionApproved: false, directorPresent: false });
  const presence = [];
  local.on('message', raw => {
    const frame = JSON.parse(raw);
    if (frame.type === 'presence') presence.push(frame.directorPresent);
  });
  await request(app).post(endpoint + '/consent').set(participant).send(input).expect(200);
  expect(await list()).toMatchObject({ effective: ['activity', 'direct'], directionApproved: true, directorPresent: true });
  const course = (await request(app).get('/api/v1/instruct/assigned').set(headers).expect(200)).body.courses[0];
  expect(course).not.toHaveProperty('progress');
  expect(course).not.toHaveProperty('entries');
  await request(app).get('/api/v1/instruct/assessment?participantId=a&runId=run-a').set(headers).expect(403);
  guest.close();
  await vi.waitFor(() => expect(presence).toEqual([true, false]));
  expect(await list()).toMatchObject({ directionApproved: true, directorPresent: false });
  const idle = await connect(protocol);
  send(idle, { type: 'watch' });
  expect((await list()).directorPresent).toBe(false);
  const back = await connect(protocol);
  expect(await ask(back, { type: 'observe', sessionId })).toMatchObject({ guidance: true });
  await vi.waitFor(() => expect(presence).toEqual([true, false, true]));
  expect((await list()).directorPresent).toBe(true);
  const closed = once(back, 'close');
  await request(app).post(endpoint + '/consent').set(guardian).send({ ...input, decision: 'stop' }).expect(200);
  expect((await closed)[0]).toBe(1008);
  expect(await list()).toMatchObject({ approved: false, directorPresent: false, effective: [] });
});

it('explicitly refuses per-action observation without granting a repeatable feed', async () => {
  const setup = await fixture('off');
  const { app, adult, headers, grant, change, authorize } = setup;
  const participant = adult('a');
  const connect = await lessonSockets(setup);
  authorize();
  change([{ ...grant, actions: ['identify', 'enrollment'] }, { ...grant, id: 'one', condition: 'per-action' }]);
  const list = await request(app).get(endpoint + '?participantId=a').set(participant).expect(200);
  expect(list.body.relationships[1]).toMatchObject({ canAccept: false, effective: [], unsupportedObservation: true });
  const local = await connect('instruct.v1', participant);
  const closed = once(local, 'close');
  send(local, { type: 'attend', sessionId, grantId: 'one' });
  expect((await closed)[0]).toBe(1008);
  await request(app).post(endpoint + '/consent').set(participant)
    .send({ grantId: 'one', sessionId, token: 'fake', decision: 'accept' }).expect(403);
  expect((await request(app).get('/api/v1/instruct/assigned').set(headers).expect(200)).body.courses[0])
    .not.toHaveProperty('sessionId');
});

const nativeProtocol = 'instruct.participant.v1';
const own = { type: 'assignments', host: 'school' };
async function nativeFixture(mode = 'enforce', fitness) {
  const setup = await fixture(mode, fitness);
  const { state, grant, change, allow, authorize, adult } = setup;
  const participant = adult('learner', ['member'], 'a');
  const parent = adult('parent');
  const connect = await lessonSockets(setup);
  authorize();
  const direction = { ...grant, id: 'dir', condition: 'accepted-session', actions: ['identify', 'enrollment', 'activity', 'direct'] };
  change([grant, direction]);
  state.grants.push(allow('instruct.guidance.write'));
  for (const action of ['access.sessions.self', 'instruct.participant.read', 'instruct.participant.write']) {
    state.grants.push(new Grant({ ...allow(action), id: 'local.' + action, grantee: { kind: 'account', id: 'learner' } }));
  }
  return { ...setup, direction, participant, parent, connect, local: () => connect(nativeProtocol, participant) };
}

it.each(['off', 'warn', 'enforce'])('binds native consent to the signed non-admin participant and revokes active guidance in %s', async mode => {
  const { app, participant, parent, local, connect, sessions, headers } = await nativeFixture(mode);
  for (const path of ['relationships?participantId=a', 'people?participantId=a', 'sessions', 'courses',
    'assigned', 'assignments?participantId=a', 'assignments?host=school', 'enrollments']) {
    await request(app).get('/api/v1/instruct/' + path).set(participant).expect(403);
  }
  await request(app).post(endpoint + '/consent').set(participant).send({ grantId: 'dir', sessionId, decision: 'stop' }).expect(403);
  await request(app).post('/api/v1/instruct/sessions').set(participant).send({ participant: true,
    mode: 'supervised', assignmentId: 'run-a:step:1', expectedRevision: 2 }).expect(403);
  await expect(connect(nativeProtocol, headers)).rejects.toThrow(/403/);
  await expect(connect(protocol, participant)).rejects.toThrow(/403/);
  const ws = await local();
  const initial = await ask(ws, own);
  expect(initial.assignments).toHaveLength(1);
  const [item] = initial.assignments;
  expect(item).toMatchObject({ title: 'Drawing', instructions: 'Private text', state: 'ready',
    guidance: [{ instructor: 'person', instructorId: 'person', approved: false, directorPresent: false }] });
  expect(JSON.stringify(initial)).not.toMatch(/run-b|grade|grantId|session-b|ownerId|privateNotes|revision|lease/);
  const { token } = item.guidance[0];
  expect(token).toBeTruthy();
  const approved = await ask(ws, { type: 'accept', token });
  expect(approved.assignments[0].guidance[0].approved).toBe(true);
  const guest = await connect(protocol);
  const connected = once(ws, 'message');
  expect(await ask(guest, { type: 'observe', sessionId })).toMatchObject({ guidance: true });
  expect(JSON.parse((await connected)[0]).assignments[0].guidance[0].directorPresent).toBe(true);
  const frames = [];
  guest.on('message', raw => frames.push(JSON.parse(raw)));
  send(guest, guide);
  await vi.waitFor(() => expect(frames).toContainEqual({ type: 'guide', status: 'accepted' }));
  expect((await sessions.store.read(sessionId)).state).toBe('active');
  const closed = once(guest, 'close');
  await request(app).post(endpoint + '/revoke').set(parent).send({ grantId: 'dir' }).expect(200);
  expect((await closed)[0]).toBe(1008);
  expect(sessions.leases.size).toBe(0);
  expect((await ask(ws, own)).assignments[0].guidance).toEqual([]);
  const fresh = await connect(protocol);
  expect(await ask(fresh, { type: 'observe', sessionId })).not.toHaveProperty('guidance');
});

it('refuses another endpoint, profile, household, assignment, generic actions and stale credentials', async () => {
  const { state, local, connect, participant, change, grant, direction } = await nativeFixture();
  const ws = await local();
  const { token } = (await ask(ws, own)).assignments[0].guidance[0];
  for (const message of [{ type: 'accept', token }, { ...own, participantId: 'b' }, { ...own, profile: 'a' },
    { ...own, householdId: 'other' }, { type: 'observe', sessionId }, { type: 'subscribe', topic: '*' },
    { type: 'accept', token, sessionId: 'session-b' }, { type: 'direct', action: 'start' }]) {
    const bad = await local();
    const closed = once(bad, 'close');
    send(bad, message);
    expect((await closed)[0]).toBe(1008);
  }
  const generic = await connect('instruct.v1', participant);
  const refused = once(generic, 'close');
  send(generic, { type: 'observe', sessionId });
  expect((await refused)[0]).toBe(1008);
  change([grant, { ...direction, resourceId: 'run-b' }]);
  expect((await ask(ws, own)).assignments[0].guidance).toEqual([]);
  state.stale = 'learner';
  const closed = once(ws, 'close');
  send(ws, { type: 'accept', token });
  expect((await closed)[0]).toBe(1008);
  await expect(local()).rejects.toThrow(/403/);
});

it('requires explicit account permissions, active unique membership and an isolated installation', async () => {
  const { state, local } = await nativeFixture();
  state.enabled = false;
  await expect(local()).rejects.toThrow(/403/);
  state.enabled = true;
  state.isolated = false;
  await expect(local()).rejects.toThrow(/403/);
  state.isolated = true;
  const member = state.members.find(item => item.accountId === 'learner');
  state.members.push({ ...member, accountId: 'different', personId: 'other' });
  await expect(local()).rejects.toThrow(/403/);
  state.members.pop();
  const write = state.grants.pop();
  const ws = await local();
  expect((await ask(ws, own)).assignments[0].guidance).toEqual([]);
  state.grants.push(write);
  state.grants = state.grants.filter(item => item.action !== 'instruct.participant.read');
  await expect(local()).rejects.toThrow(/403/);
});

it('supports native decline, acceptance, immediate stop across tabs and rejection of an old token', async () => {
  const { local, connect, sessions } = await nativeFixture();
  const first = await local();
  const second = await local();
  const read = async (ws, message = own) => (await ask(ws, message)).assignments[0].guidance[0];
  const offer = await read(first);
  const next = await read(first, { type: 'decline', token: offer.token });
  expect(next.approved).toBe(false);
  expect(next.token).not.toBe(offer.token);
  const approved = await read(first, { type: 'accept', token: next.token });
  expect(approved.approved).toBe(true);
  const guest = await connect(protocol);
  expect(await ask(guest, { type: 'observe', sessionId })).toMatchObject({ guidance: true });
  const other = await read(second);
  expect(other).toMatchObject({ approved: true, directorPresent: true });
  const closed = once(guest, 'close');
  expect(await ask(second, { type: 'stop', token: other.token })).toMatchObject({ type: 'withdrawal', decision: 'stop' });
  expect((await closed)[0]).toBe(1008);
  expect(sessions.oversight.approvals.size).toBe(0);
  const denied = once(second, 'close');
  send(second, { type: 'accept', token: other.token });
  expect((await denied)[0]).toBe(1008);
});

it.each(['stale', 'permission', 'disconnect'])('retires active native approval after %s and never replays a guide', async reason => {
  const { state, local, connect, sessions } = await nativeFixture();
  const ws = await local();
  const { token } = (await ask(ws, own)).assignments[0].guidance[0];
  await ask(ws, { type: 'accept', token });
  const guest = await connect(protocol);
  expect(await ask(guest, { type: 'observe', sessionId })).toMatchObject({ guidance: true });
  const closed = once(guest, 'close');
  if (reason === 'disconnect') ws.close();
  else {
    if (reason === 'stale') state.stale = 'learner';
    else state.grants = state.grants.filter(row => row.action !== 'instruct.participant.write');
    send(guest, guide);
  }
  expect((await closed)[0]).toBe(1008);
  expect((await sessions.store.read(sessionId)).state).toBe('ready');
  expect(sessions.leases.size).toBe(0);
});

async function nativeApproval(ws) {
  const { token } = (await ask(ws, own)).assignments[0].guidance[0];
  return (await ask(ws, { type: 'accept', token })).assignments[0].guidance.find(row => row.approved);
}

it('stops during a suspended refresh without waiting for the provider projection', async () => {
  const { local, connect, sessions, listLearners } = await nativeFixture();
  const ws = await local();
  const approved = await nativeApproval(ws);
  const guest = await connect(protocol);
  const presence = once(ws, 'message');
  expect(await ask(guest, { type: 'observe', sessionId })).toMatchObject({ guidance: true });
  await presence;
  let resume;
  const held = new Promise(resolve => { resume = resolve; });
  const arrived = new Promise(resolve => listLearners.mockImplementationOnce(async () => {
    resolve();
    await held;
    return [{ id: 'a' }];
  }));
  send(ws, own);
  await arrived;
  const frames = [];
  ws.on('message', raw => frames.push(JSON.parse(raw)));
  try {
    send(ws, { type: 'stop', token: approved.token });
    await vi.waitFor(() => expect(guest.readyState).toBe(WebSocket.CLOSED));
    expect(sessions.oversight.approvals.size).toBe(0);
    expect(frames).toEqual([{ type: 'withdrawal', decision: 'stop', token: approved.token }]);
    const fresh = await connect(protocol);
    expect(await ask(fresh, { type: 'observe', sessionId })).not.toHaveProperty('guidance');
  } finally { resume(); }
  await vi.waitFor(() => expect(frames[1]?.assignments[0].guidance[0].approved).toBe(false));
});

it('reports a delayed stop as stale after another tab withdraws and reaccepts', async () => {
  const { local, connect } = await nativeFixture();
  const active = await local();
  const delayed = await local();
  const approved = await nativeApproval(active);
  const old = (await ask(delayed, own)).assignments[0].guidance[0];
  const events = [];
  active.on('message', raw => events.push(JSON.parse(raw)));
  send(active, { type: 'stop', token: approved.token });
  await vi.waitFor(() => expect(events.find(item => item.type === 'assignments')?.assignments[0].guidance[0].approved).toBe(false));
  const next = events.find(item => item.type === 'assignments').assignments[0].guidance[0];
  send(active, { type: 'accept', token: next.token });
  await vi.waitFor(() => expect(events.at(-1).assignments[0].guidance[0].approved).toBe(true));
  const updates = [];
  delayed.on('message', raw => updates.push(JSON.parse(raw)));
  send(delayed, { type: 'stop', token: old.token });
  await vi.waitFor(() => expect(updates[0]).toMatchObject({ type: 'withdrawal', decision: 'stale' }));
  await vi.waitFor(() => expect(updates[1]?.assignments[0].guidance[0].approved).toBe(true));
  expect(updates[1].assignments[0].guidance[0].token).not.toBe(old.token);
  const guest = await connect(protocol);
  expect(await ask(guest, { type: 'observe', sessionId })).toMatchObject({ guidance: true });
});

it('requires fresh acceptance after stopping overlapping grants for one director', async () => {
  const { change, grant, direction, local, connect, sessions } = await nativeFixture();
  change([grant, direction, { ...direction, id: 'duplicate' }]);
  const second = await local();
  const [, duplicate] = (await ask(second, own)).assignments[0].guidance;
  const ws = await local();
  const first = await nativeApproval(ws);
  const refused = once(second, 'close');
  send(second, { type: 'accept', token: duplicate.token });
  expect((await refused)[0]).toBe(1008);
  const offers = (await ask(ws, own)).assignments[0].guidance;
  expect(offers).toEqual([first]);
  expect(sessions.oversight.approvals.size).toBe(1);
  const guest = await connect(protocol);
  const presence = once(ws, 'message');
  expect(await ask(guest, { type: 'observe', sessionId })).toMatchObject({ guidance: true });
  await presence;
  const closed = once(guest, 'close');
  send(ws, { type: 'stop', token: first.token });
  expect((await closed)[0]).toBe(1008);
  const fresh = await connect(protocol);
  expect(await ask(fresh, { type: 'observe', sessionId })).not.toHaveProperty('guidance');
});

it('shows own released Fitness metadata with fitness.read alone and respects safety and owner checks', async () => {
  let locked = false;
  const workout = { id: 'legs', title: 'Private workout', groups: [
    { exercises: [{ slug: 'squat', sets: 3, reps: 8, restSeconds: 45 }] },
  ] };
  const { sessions, state, term, runPath, local } = await nativeFixture('enforce', {
    workoutRepository: { list: () => [workout], get: () => workout }, emergencyLock: { activeAt: () => locked },
    exerciseLibrary: { getExercise: () => ({ name: 'Squat' }) }, loadFitnessConfig: () => ({}),
  });
  const provider = sessions.activities.get('fitness.workout');
  const [{ owner, id, revision }] = await provider.library();
  const program = { id: 'pe', revision: 1, title: 'Practice', activities: [{ slotId: 'legs', provider: 'fitness.workout',
    config: { material: { owner, id, revision } } }] };
  writeFileAtomic(runPath, JSON.stringify(['a', 'b'].map(participantId => createRun({
    runId: 'pe-' + participantId, participantId, program, term, now: Date.now(),
  }))));
  const ws = await local();
  const read = async () => (await ask(ws, { type: 'assignments', host: 'fitness' })).assignments;
  expect(await read()).toEqual([]);
  state.grants.push(new Grant({ id: 'fitness-member', action: 'fitness.read', effect: 'allow', scope: 'household',
    grantee: { kind: 'account', id: 'learner' } }));
  const rows = await read();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ assignmentId: 'pe-a:step:1', title: 'Practice', guidance: [] });
  expect(JSON.stringify(rows)).not.toMatch(/pe-b|Private|squat|material|reps|sessions/);
  const membership = state.members.find(row => row.accountId === 'learner');
  const identity = { actor: { kind: 'account', id: 'learner' }, membership, householdId: 'home',
    session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: Date.now() + 10000 }] };
  expect(await provider.permitted(identity, false, null, 'a')).toBe(false);
  expect(await provider.permitsAssignment(identity, 'b')).toBe(false);
  locked = true;
  expect(await read()).toEqual([]);
  locked = false;
  state.grants.pop();
  expect(await read()).toEqual([]);
});

it.each([false, true])('rejects a delayed Stop for a consumed per-action grant with replacement %s', async replace => {
  const { change, grant, direction, local, connect, sessions } = await nativeFixture();
  change([grant, { ...direction, id: 'once', condition: 'per-action' }, direction]);
  const active = await local();
  const delayed = await local();
  const first = await nativeApproval(active);
  expect(first.condition).toBe('per-action');
  const [old] = (await ask(delayed, own)).assignments[0].guidance;
  expect(old).toMatchObject({ condition: 'per-action', approved: true });
  const guest = await connect(protocol);
  const updates = [], frames = [];
  active.on('message', data => updates.push(JSON.parse(data)));
  guest.on('message', data => frames.push(JSON.parse(data)));
  send(guest, { type: 'observe', sessionId });
  await vi.waitFor(() => expect(frames.at(-1)).toMatchObject({ guidance: true }));
  send(guest, guide);
  await vi.waitFor(() => expect(frames).toContainEqual({ type: 'guide', status: 'accepted' }));
  const choices = () => updates.at(-1)?.assignments[0].guidance;
  await vi.waitFor(() => expect(choices()?.length).toBe(2));
  if (replace) {
    const next = choices().find(item => item.condition === 'accepted-session');
    send(active, { type: 'accept', token: next.token });
    await vi.waitFor(() => expect(choices()).toMatchObject([
      { condition: 'accepted-session', approved: true, directorPresent: true },
    ]));
  }
  const notices = [];
  delayed.on('message', raw => notices.push(JSON.parse(raw)));
  send(delayed, { type: 'stop', token: old.token });
  await vi.waitFor(() => expect(notices[0]).toMatchObject({ type: 'withdrawal', decision: 'stale' }));
  await vi.waitFor(() => expect(notices[1]?.assignments[0].guidance.some(item => item.approved)).toBe(replace));
  expect(guest.readyState).toBe(WebSocket.OPEN);
  if (replace) {
    expect(sessions.oversight.approvals.size).toBe(1);
    send(guest, { ...guide, action: 'hold', id: 'hold-next', revision: 2 });
    await vi.waitFor(() => expect(frames.filter(item => item.type === 'guide' && item.status === 'accepted')).toHaveLength(2));
    expect((await sessions.store.read(sessionId)).state).toBe('paused');
  }
});

const callProtocol = 'instruct.media.v1';
async function callFixture(mode) {
  const setup = await nativeFixture(mode);
  const { connect, state, grant, change, allow, participant, local } = setup;
  const media = { ...grant, id: 'conversation', actions: ['identify', 'enrollment', 'activity', 'invite', 'call', 'listen', 'watch', 'present'] };
  change([grant, media]);
  const authorize = () => {
    for (const action of ['instruct.media.read', 'instruct.media.write']) {
      state.grants.push(allow(action), new Grant({ ...allow(action), id: 'local.' + action, grantee: { kind: 'account', id: 'learner' } }));
    }
  };
  const observe = async () => ask(await connect(protocol), { type: 'observe', sessionId });
  const learner = async () => (await ask(await local(), own)).assignments[0];
  const join = async (credentials, token) => {
    const socket = await connect(callProtocol, credentials);
    expect(await ask(socket, { type: 'join', token, overlay: true })).toEqual({
      type: 'ready', role: credentials === participant ? 'participant' : 'instructor',
    });
    return socket;
  };
  const pair = async () => {
    const tutor = await join(setup.headers, (await observe()).media);
    const member = await join(participant, (await learner()).media);
    const incoming = once(member, 'message');
    const { callId } = await ask(tutor, { type: 'invite' });
    expect(JSON.parse((await incoming)[0])).toEqual({ type: 'incoming', callId, name: 'person' });
    return { tutor, member, callId };
  };
  return { ...setup, media, authorize, observe, learner, pair, join };
}

it.each(['off', 'warn', 'enforce'])('requires two signed endpoints, explicit media grants and acceptance in %s', async mode => {
  const { connect, app, parent, participant, observe, authorize, pair, sessions } = await callFixture(mode);
  await expect(connect(callProtocol)).rejects.toThrow(/403/);
  await expect(connect(callProtocol, participant)).rejects.toThrow(/403/);
  // A member who is not a guest: offering a second protocol must not skip the check.
  await expect(connect([callProtocol, 'other'], participant)).rejects.toThrow(/403/);
  expect((await observe()).media).toBeUndefined();
  authorize();
  const { tutor, member, callId } = await pair();
  const before = await sessions.store.read(sessionId);
  const accepted = once(tutor, 'message');
  expect(await ask(member, { type: 'accept', callId })).toMatchObject({ type: 'accepted', callId });
  expect(JSON.parse((await accepted)[0])).toMatchObject({ type: 'accepted', callId });
  const oversight = await request(app).get(endpoint + '?participantId=a').set(parent).expect(200);
  projected('instruct.relationships.get', oversight);
  expect(oversight.body.relationships.find(item => item.id === 'conversation').calling).toBe(true);
  const offer = { type: 'offer', callId, sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' };
  const received = once(member, 'message');
  send(tutor, offer);
  expect(JSON.parse((await received)[0])).toEqual(offer);
  const closed = [once(member, 'close'), once(tutor, 'close')];
  await request(app).post(endpoint + '/revoke').set(parent).send({ grantId: 'conversation' }).expect(200);
  for (const event of closed) expect((await event)[0]).toBe(1008);
  expect(await sessions.store.read(sessionId)).toEqual(before);
});

it('refuses pre-consent signaling, spoofed endpoints and media without complete scope', async () => {
  const { change, grant, media, connect, authorize, pair, learner, observe } = await callFixture('warn');
  authorize();
  change([grant, { ...media, actions: media.actions.filter(action => action !== 'call') }]);
  expect((await observe()).media).toBeUndefined();
  change([grant, media]);
  const socket = await connect(callProtocol);
  const ended = once(socket, 'close');
  send(socket, { type: 'join', token: (await learner()).media, overlay: true });
  expect((await ended)[0]).toBe(1008);
  const { tutor, member, callId } = await pair();
  const frames = [];
  member.on('message', data => frames.push(JSON.parse(data)));
  const rejected = once(tutor, 'close');
  send(tutor, { type: 'offer', callId, sdp: 'private' });
  expect((await rejected)[0]).toBe(1008);
  expect(JSON.stringify(frames)).not.toContain('private');
});

it('keeps declined calls silent, rejects stale consent and cannot route messages to a topic', async () => {
  const { authorize, pair, sessions } = await callFixture('off');
  authorize();
  const { tutor, member, callId } = await pair();
  const declined = once(tutor, 'message');
  expect(await ask(member, { type: 'decline', callId })).toMatchObject({ type: 'ended', reason: 'decline' });
  expect(JSON.parse((await declined)[0])).toMatchObject({ type: 'ended', reason: 'decline' });
  const stale = once(member, 'close');
  send(member, { type: 'accept', callId });
  expect((await stale)[0]).toBe(1008);
  const rejected = once(tutor, 'close');
  send(tutor, { type: 'invite', topic: 'other' });
  expect((await rejected)[0]).toBe(1008);
  expect((await sessions.store.read(sessionId)).state).toBe('ready');
});

it.each(['expiry', 'participant', 'isolation'])('ends both call paths on %s before relaying another frame', async reason => {
  const { state, change, authorize, pair, grant, media } = await callFixture('warn');
  authorize();
  const { tutor, member, callId } = await pair();
  const accepted = once(tutor, 'message');
  await ask(member, { type: 'accept', callId });
  await accepted;
  const frames = [];
  member.on('message', data => frames.push(JSON.parse(data)));
  const closed = [once(member, 'close'), once(tutor, 'close')];
  if (reason === 'expiry') change([grant, { ...media, expiresAt: Date.now() - 1 }]);
  if (reason === 'participant') state.grants = state.grants.filter(item => item.id !== 'local.instruct.media.write');
  if (reason === 'isolation') state.isolated = false;
  send(tutor, { type: 'offer', callId, sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' });
  if (reason === 'isolation') send(member, { type: 'ping' });
  for (const event of closed) expect((await event)[0]).toBe(1008);
  expect(frames).toEqual([]);
});

it('negotiates two-way voice alone when watch and present are denied, and refuses injected video', async () => {
  const { authorize, pair, change, grant, media, observe } = await callFixture('warn');
  authorize();
  change([grant, { ...media, actions: ['invite', 'call', 'listen'] },
    { ...media, id: 'no-video', effect: 'deny', actions: ['watch', 'present'] }]);
  expect((await observe()).media).toBeTruthy();
  const { tutor, member, callId } = await pair();
  const accepted = once(tutor, 'message');
  expect(await ask(member, { type: 'accept', callId })).toMatchObject({ directions: ['sendrecv'] });
  expect(JSON.parse((await accepted)[0])).toMatchObject({ directions: ['sendrecv'] });
  const audio = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n';
  for (const [type, from, to] of [['offer', tutor, member], ['answer', member, tutor]]) {
    const received = once(to, 'message');
    send(from, { type, callId, sdp: audio });
    expect(JSON.parse((await received)[0])).toEqual({ type, callId, sdp: audio });
  }
  const heard = once(tutor, 'message');
  send(member, { type: 'tracks', callId, voice: true, camera: false, screen: false });
  expect(JSON.parse((await heard)[0]).voice).toBe(true);
  const closed = once(tutor, 'close');
  send(tutor, { type: 'tracks', callId, voice: true, camera: true, screen: false });
  expect((await closed)[0]).toBe(1008);
});

it('selects and stops the call on the second open assignment of one run', async () => {
  const { authorize, connect, sessions, app, runPath, local, join, headers, participant, parent } = await callFixture('enforce');
  authorize();
  const old = await sessions.store.read(sessionId);
  const now = Date.now();
  const term = { calendar: { kind: 'weekly', timezone: 'UTC', rollover: '00:00', meeting_day: 'sunday' },
    range: { count: 2, from: '2024-02-04' } };
  let run = createRun({ runId: 'run-a', participantId: 'a', program: old.plan, term, now });
  const keys = schedule(run, now).map(item => item.key);
  for (const key of keys) run = { ...freeze(run, key, 'parent', now), revision: run.revision + 1 };
  writeFileAtomic(runPath, JSON.stringify([run]));
  const second = 'session-next';
  await sessions.store.save({ ...old, assignmentId: keys[0] }, old);
  await sessions.store.save({ ...old, assignmentId: keys[1], sessionId: second, launchRevision: 3 });
  const view = await ask(await connect(protocol), { type: 'observe', sessionId: second });
  const native = (await ask(await local(), own)).assignments.find(item => item.assignmentId === keys[1]);
  const tutor = await join(headers, view.media);
  const member = await join(participant, native.media);
  const incoming = once(member, 'message');
  const { callId } = await ask(tutor, { type: 'invite' });
  await incoming;
  await ask(member, { type: 'accept', callId });
  const oversight = await request(app).get(endpoint + '?participantId=a').set(parent).expect(200);
  const row = oversight.body.relationships.find(item => item.id === 'conversation');
  expect(row).toMatchObject({ sessionId: second, calling: true, canStop: true });
  const closed = [once(member, 'close'), once(tutor, 'close')];
  await request(app).post(endpoint + '/consent').set(parent)
    .send({ grantId: row.id, sessionId: row.sessionId, decision: 'stop' }).expect(200);
  for (const event of closed) expect((await event)[0]).toBe(1008);
  expect((await sessions.store.read(sessionId)).state).toBe('ready');
});

it.each(['sendrecv upgrade', 'video upgrade', 'revoked present'])('rejects %s before delivering an unauthorized direction', async changeType => {
  const { authorize, pair, change, grant, media } = await callFixture('enforce');
  authorize();
  const place = { ...media, actions: ['invite', 'call'] };
  const present = { ...media, actions: ['present'], id: 'show' };
  const visual = changeType !== 'video upgrade';
  change([grant, place, ...(visual ? [present] : [])]);
  const { member, tutor, callId } = await pair();
  const accepted = once(tutor, 'message');
  const response = await ask(member, { type: 'accept', callId });
  expect(response.directions).toEqual(visual ? ['recvonly', 'recvonly', 'recvonly'] : ['recvonly']);
  expect(JSON.parse((await accepted)[0]).directions).toEqual(visual ? ['sendonly', 'sendonly', 'sendonly'] : ['sendonly']);
  const frames = [];
  member.on('message', data => frames.push(JSON.parse(data)));
  const closed = [once(member, 'close'), once(tutor, 'close')];
  const video = 'm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=sendonly\r\n';
  if (changeType === 'revoked present') change([grant, place]);
  const voice = changeType === 'sendrecv upgrade' ? 'sendrecv' : 'sendonly';
  send(tutor, { type: 'offer', callId, sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=' + voice + '\r\n' + video + video });
  for (const event of closed) expect((await event)[0]).toBe(1008);
  expect(frames).toEqual([]);
});

it('connects a designated lesson on explicit drop-in and disconnects both peers on revocation', async () => {
  const { authorize, change, grant, media, join, headers, observe, participant, learner, app, parent } = await callFixture('enforce');
  authorize();
  change([grant, media, { ...grant, id: 'drop', actions: ['dropIn'] }]);
  const tutor = await join(headers, (await observe()).media);
  const member = await join(participant, (await learner()).media);
  const received = [];
  member.on('message', raw => received.push(JSON.parse(raw)));
  const { callId } = await ask(tutor, { type: 'invite' });
  await vi.waitFor(() => expect(received.map(frame => frame.type)).toEqual(['incoming', 'accepted']));
  expect(received[0]).toMatchObject({ callId, name: 'person' });
  const oversight = await request(app).get(endpoint + '?participantId=a').set(parent).expect(200);
  expect(oversight.body.relationships.find(row => row.id === 'drop')).toMatchObject({ effective: ['dropIn'], calling: true });
  const closed = [once(member, 'close'), once(tutor, 'close')];
  await request(app).post(endpoint + '/revoke').set(parent).send({ grantId: 'drop' }).expect(200);
  for (const event of closed) expect((await event)[0]).toBe(1008);
});
