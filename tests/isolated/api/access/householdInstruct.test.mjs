import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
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
  const access = createHouseholdInstruct({ policy });
  const dir = mkdtempSync(path.join(tmpdir(), 'household-instruct-'));
  const file = name => path.join(dir, name);
  const { router } = createInstruct({
    scopedAuth: access, eventBus: null, householdId: 'home', timezone: 'UTC',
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
  return { state, access, client: request(app), as, send };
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

it('keeps live lessons, consent and revocation closed to an administrator', async () => {
  const { access, client, as, send } = fixture();
  const cookie = as();
  await send('/instruct/sessions', { instructions: 'Play', mode: 'in-person' }, cookie).expect(403);
  await client.get('/instruct/sessions').set('Cookie', cookie).expect(403);
  await client.get('/instruct/relationships?participantId=sam').set('Cookie', cookie).expect(403);
  await send('/instruct/relationships/revoke', { grantId: 'any' }, cookie).expect(403);
  await send('/instruct/enrollments/launch', { runId: 'r', key: 'r:0', expectedRevision: 1 }, cookie).expect(403);
  const ctx = { householdId: 'home', surface: 'browser', actor: { kind: 'account', id: 'adult' },
    evidence: [{ kind: 'session', ref: 'sid', expiresAt: Date.now() + 60_000 }] };
  const ids = access.catalog.rolePermissions().map(row => row.id).filter(id => id.startsWith('instruct.'));
  expect(ids).toEqual(expect.arrayContaining(['instruct.sessions.write', 'instruct.launch.write', 'instruct.consent.write']));
  for (const id of [...ids, 'instruct.observe.read', 'instruct.direct.write']) {
    const app = id === 'instruct.enter';
    const { effect } = await access.accessService.authorize(ctx, id, { type: app ? 'app' : 'router', id: 'instruct', householdId: 'home' });
    expect([id, effect]).toEqual([id, parentPermissions.includes(id) ? 'allow' : 'deny']);
  }
});

it('gives the identity to Instruct only', async () => {
  const { client, as } = fixture();
  for (const url of ['/school/roster', '/admin/x', '/finance/x', '/instructor']) {
    expect((await client.get(url).set('Cookie', as())).body).toEqual({ identity: null });
  }
});
