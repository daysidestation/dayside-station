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
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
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

async function fixture(mode) {
  const root = await createTempDir(tmpdir() + '/instruct-designated-');
  const householdId = 'home', accountId = 'teacher', personId = 'person';
  const member = new Membership({ householdId, accountId, personId, storageKey: personId,
    ageClass: 'adult', roles: ['instruct-only'], active: true, revision: 1 });
  const state = { enabled: true, isolated: true, members: [member], grants: [] };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: state.members }) } });
  const policies = { read: () => ({ revision: 1, householdId, grants: state.grants }) };
  const catalog = createFoundationActionCatalog();
  const secret = 'synthetic';
  const session = { id: 's', credentialRevision: 1, expiresAt: Date.now() + 360000 };
  const sessionStore = { resolve: () => session };
  const tokenOptions = { signingConfig: () => ({ secret, issuer: 'fixture', algorithm: 'HS256' }), enabledFor: () => true,
    boundFor: req => req.householdBinding.mapped, memberships: directory, credentialRevision: () => 1 };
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
      installed = createInstruct({ scopedAuth: runtime, householdId, clock, eventBus, sessionPath, relationshipPath, runPath,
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
  const authorize = () => { state.grants = ['instruct.enter', 'instruct.assigned.read', 'instruct.activity.read', 'access.sessions.self'].map(allow); };
  const identity = { householdId, actor: { kind: 'account', id: accountId }, membership: member, session,
    evidence: [{ kind: 'session', ref: session.id, expiresAt: session.expiresAt }] };
  const policy = action => runtime.accessService.authorize({ ...identity, surface: 'browser' }, action, { type: 'app', id: 'finance', householdId });
  const apps = async () => (await browserAccess(identity, runtime, { householdId, now: clock(), access: installed.access })).apps;
  return { headers, app, authorize, policy, allow, access: installed.access, identity, change, apps, state, grant, eventBus,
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
  const connect = async protocol => {
    const ws = new WebSocket('ws://127.0.0.1:' + server.address().port + '/ws', protocol, { headers });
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
