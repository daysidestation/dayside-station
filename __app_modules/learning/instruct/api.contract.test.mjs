import express from 'express';
import request from 'supertest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { foundationGrants } from '#apps/auth/ActionCatalog.mjs';
import { watchRoutes } from '#composition/access/accessWarningMode.mjs';
import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createInstructRouter } from '#composition/instruct.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';

const scopedAuth = {
  catalog: createFoundationActionCatalog(),
  accessService: { authorize: async () => ({ effect: 'allow', policyRevision: 1 }) },
  routes: { isCurrent: () => true }, sessionStore: { resolve: () => true },
};

const path = '/api/v1/instruct/today';
it('registers GET and HEAD, enforces current administrator access and projects only School day fields', async () => {
  const listLearners = vi.fn(() => [{ id: 'sample', name: 'Sam', birthyear: 2015 }]);
  const execute = vi.fn(async ({ learnerId }) => ({ learnerId, studyDate: '1969-12-31', state: 'incomplete', sections: [{ subject: 'Math', state: 'obligated', private: true }] }));
  const { grant, revoke, as, valid, state } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 48,
    mount(app) {
      app.use('/api/v1/instruct', createInstructRouter({ scopedAuth, householdId: 'home', schoolLearnerDirectory: { listLearners },
        completion: { execute }, clock: () => 1 }));
    },
  });
  expect((await as(null).get(path)).status).toBe(401);
  grant('instruct.today.read', 'member');
  expect((await as('member').get(path + '?teacherId=admin')).status).toBe(403);
  expect((await as('admin').get(path)).status).toBe(403);
  grant('instruct.today.read', 'admin');
  expect((await as('admin').get(path + '?householdId=other')).status).toBe(403);
  expect(listLearners).not.toHaveBeenCalled();
  const response = await as('admin').get(path + '?teacherId=other');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toContain('no-store');
  expect(valid('get', path, response)).toEqual({ studyDay: '1969-12-31', appointments: null, roster: [{ id: 'sample', name: 'Sam', state: 'incomplete', completed: 0, total: 1, reviewCount: null, stuck: [], subjects: ['Math'] }] });
  expect(execute).toHaveBeenCalledWith({ learnerId: 'sample' });
  expect((await as('admin').head(path)).status).toBe(200);
  revoke('instruct.today.read', 'admin');
  expect((await as('admin').head(path)).status).toBe(403);
  state.current = false;
  expect((await as('admin').get(path)).status).not.toBe(200);
  expect(listLearners).toHaveBeenCalledTimes(2);
});

it('denies an API bypass under warn with a forged teacher profile and no roster or counts', async () => {
  const listLearners = vi.fn();
  const router = createInstructRouter({ householdId: 'home', schoolLearnerDirectory: { listLearners } });
  const skipped = vi.fn();
  const row = { operation: 'GET ' + path, surfaceId: 'http.instruct' };
  const stop = watchRoutes({ routes: new Map([[router.stack[0], [row]]]), warnings: { skipped }, judge: vi.fn() });
  try {
    const app = express();
    app.use('/api/v1/instruct', (req, res, next) => {
      req.householdId = 'home';
      req.user = { sub: 'teacher', roles: ['admin'] };
      next();
    }, router);
    const response = await request(app).get(path + '?teacherId=teacher').set('X-Teacher', 'teacher');
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: 'Access denied' });
    expect(listLearners).not.toHaveBeenCalled();
    expect(skipped).toHaveBeenCalledWith(row.operation, 403);
  } finally {
    stop();
  }
});

it('requires a separate People grant, validates the target and returns only that learner’s week and notes', async () => {
  const people = '/api/v1/instruct/people';
  const url = people + '?participantId=sample&studyDay=2026-12-28';
  const listLearners = vi.fn(() => [{ id: 'sample', name: 'Sam' }]);
  const learnerOversight = vi.fn(async learnerId => ({
    learnerId,
    feedback: [{ gradedAt: '2026-12-28T12:00Z', gradedBy: 'adult', note: 'Check spelling', secret: true }],
    attestations: [{ at: '2026-12-28T12:00Z', attestedBy: 'adult', reason: 'Finished on paper' }],
  }));
  const { grant, revoke, as, valid } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 48,
    mount(app) {
      app.use('/api/v1/instruct', createInstructRouter({ scopedAuth,
        householdId: 'home', schoolLearnerDirectory: { listLearners }, clock: () => 1,
        schoolReads: {
          getTeachers: { execute: async () => ({ teachers: [{ id: 'adult', name: 'Jordan' }] }) },
          learnerOversight,
          appointments: async () => [{ day: '2026-12-29', time: '14:00', title: 'Reading', participantName: 'Sam', instructorName: 'Jordan', private: true }],
        },
      }));
    },
  });
  grant('instruct.today.read', 'admin');
  grant('instruct.people.read', 'member');
  expect((await as('member').get(url + '&teacherId=adult')).status).toBe(403);
  expect((await as('admin').get(url)).status).toBe(403);
  expect(listLearners).not.toHaveBeenCalled();
  grant('instruct.people.read', 'admin');
  expect((await as('admin').get(url.replace('sample', 'other'))).status).toBe(404);
  expect((await as('admin').get(url.replace('12-28', '02-31'))).status).toBe(400);
  expect(learnerOversight).not.toHaveBeenCalled();
  const response = await as('admin').get(url);
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toContain('no-store');
  expect(valid('get', people, response)).toEqual({
    participantId: 'sample', studyDay: '2026-12-28', instructors: [{ id: 'adult', name: 'Jordan' }],
    week: ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']
      .map(day => ({ day, state: null })),
    appointments: [{ day: '2026-12-29', time: '14:00', title: 'Reading', participantName: 'Sam', instructorName: 'Jordan' }],
    feedback: [{ by: 'Jordan', day: '2026-12-28', text: 'Check spelling' }],
    interventions: [{ by: 'Jordan', day: '2026-12-28', text: 'Finished on paper' }],
  });
  expect((await as('admin').head(url)).status).toBe(200);
  revoke('instruct.people.read', 'admin');
  expect((await as('admin').head(url)).status).toBe(403);
});

it.each(['warn', 'off'])('checks live grants, stronger proof and session revocation before GET and HEAD in %s', async mode => {
  const membership = { householdId: 'home', accountId: 'adult', personId: 'sam', ageClass: 'adult', roles: ['admin'], active: true };
  const identity = { householdId: 'home', actor: { kind: 'account', id: 'adult' }, membership, session: { id: 'sid' },
    evidence: [{ kind: 'session', ref: 'sid', expiresAt: 100 }] };
  const catalog = createFoundationActionCatalog();
  let strong = false, current = true, denied;
  const runtime = {
    catalog, routes: { isCurrent: () => true }, sessionStore: { resolve: () => current },
    accessService: new AccessService({
      catalog, clock: () => 1, audit: () => true, memberships: { forAccount: () => membership },
      strongSignIn: async () => strong ? null : 'strong_sign_in_required',
      policies: { read: () => ({ householdId: 'home', revision: 1, grants: [
        ...foundationGrants(),
        ...(denied ? [{ id: 'restriction', action: denied, effect: 'deny', scope: 'household',
          grantee: { kind: 'account', id: 'adult' } }] : []),
      ] }) },
    }),
  };
  const listLearners = vi.fn(() => [{ id: 'sample', name: 'Sam' }]);
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.householdId = 'home';
    req.authIdentity = identity;
    next();
  });
  const deps = { schoolReads: { courses: async () => [] }, householdId: 'home', schoolLearnerDirectory: { listLearners }, clock: () => 1 };
  const router = createInstructRouter({ ...deps, scopedAuth: runtime });
  const stop = mode === 'warn' && watchRoutes({
    routes: new Map(router.stack.map(layer => [layer, ['GET', 'HEAD'].map(method => ({
      operation: method + ' /api/v1/instruct' + layer.route.path, surfaceId: 'http.instruct',
    }))])),
    warnings: { record: vi.fn(), skipped: vi.fn() }, judge: async () => ({ effect: 'allow' }),
  });
  app.use('/api/v1/instruct', router);
  app.use('/unwired', createInstructRouter(deps));
  try {
    strong = true;
    for (const action of ['instruct.library.read', 'instruct.courses.read', 'instruct.draft.write']) {
      denied = action;
      await request(app).post('/api/v1/instruct/library/draft').set('Sec-Fetch-Site', 'same-origin').send({}).expect(403);
    }
    for (const route of ['today', 'people', 'courses']) {
      const target = '/' + route + '?participantId=sample&studyDay=2026-12-28';
      const url = '/api/v1/instruct' + target;
      for (const method of ['get', 'head']) {
        listLearners.mockClear();
        strong = true;
        current = true;
        denied = null;
        await request(app)[method]('/unwired' + target).expect(403);
        strong = false;
        await request(app)[method](url).expect(403);
        strong = true;
        denied = 'admin.enter';
        await request(app)[method](url).expect(403);
        denied = 'instruct.enter';
        await request(app)[method](url).expect(403);
        denied = null;
        expect(listLearners).not.toHaveBeenCalled();
        await request(app)[method](url).expect(200);
        denied = 'instruct.' + route + '.read';
        await request(app)[method](url).expect(403);
        denied = null;
        current = false;
        await request(app)[method](url).expect(403);
        expect(listLearners).toHaveBeenCalledTimes(route === 'courses' && method === 'head' ? 0 : 1);
      }
    }
  } finally {
    if (stop) stop();
  }
});

it('requires distinct current grants and same-origin writes, pins School materials and projects independent cues', async ({ onTestFinished }) => {
  const { createTempDir, deleteDir } = await import('#system/utils/FileIO.mjs');
  const { tmpdir } = await import('node:os');
  const dir = await createTempDir(tmpdir() + '/instruct-library-');
  onTestFinished(() => deleteDir(dir));
  const base = '/api/v1/instruct/library';
  const materials = vi.fn(async () => [{ unitId: 'u1', revision: 'first', title: 'Drawing', answers: 'private' }]);
  const { grant, revoke, as, valid, state } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 48,
    mount(app) {
      app.use('/api/v1/instruct', createInstructRouter({
        scopedAuth, householdId: 'home', clock: () => 1,
        schoolReads: { materials }, schoolLearnerDirectory: {}, programPath: dir + '/library.json',
      }));
    },
  });
  const post = (action, body, account = 'admin') =>
    as(account).post(base + '/' + action).set('Sec-Fetch-Site', 'same-origin').send(body);
  await as('admin').get(base).expect(403);
  await as(null).head(base).expect(401);
  grant('instruct.library.read', 'member');
  await as('member').get(base).expect(403);
  grant('instruct.library.read', 'admin');
  await as('admin').head(base).expect(200);
  expect(materials).not.toHaveBeenCalled();
  const get = async () => valid('get', base, await as('admin').get(base).expect(200));
  const material = { owner: 'school', id: 'u1', revision: 'first' };
  expect(await get()).toEqual({ materials: [{ ...material, title: 'Drawing' }], programs: [] });
  const draft = { id: 'one', title: 'Sketching', activities: [
    { slotId: 'sketch', provider: 'school.lesson', config: { material, tempo: 80 },
      cues: [{ operation: 'prompt', waitFor: 'instructor', args: { text: 'Model the technique' } }] },
  ] };
  Object.assign(draft.activities[0], { selection: 'next', alternatives: [{ material, tempo: 120 }] });
  const input = { draft, expectedRevision: 0 };
  for (const name of ['draft', 'publish', 'adopt', 'retire']) {
    await post(name, input).expect(403);
    grant('instruct.' + name + '.write', 'member');
    await post(name, input, 'member').expect(403);
    grant('instruct.' + name + '.write', 'admin');
  }
  await as('admin').post(base + '/draft').set('Sec-Fetch-Site', 'cross-site').send(input).expect(403);
  await as('admin').post(base + '/draft').send(input).expect(403);
  await post('draft', { ...input, householdId: 'other' }).expect(403);
  await post('publish', { ...input, draft: { ...draft, token: 'private' } }).expect(400);
  expect((await get()).programs).toHaveLength(0);
  const accepted = async (name, body) => valid('post', base + '/' + name, await post(name, body).expect(200));
  expect(await accepted('draft', input)).toEqual({ id: 'one', revision: 1 });
  await post('publish', input).expect(409);
  const ref = { id: 'one', revision: 1 };
  expect(await accepted('publish', { draft, expectedRevision: 1 })).toEqual({ id: 'one', revision: 2, programRef: ref });
  const preview = await accepted('preview', { ref, mode: 'independent' });
  expect(preview.plans[0].activities[0].cues).toEqual([]);
  const term = { calendar: { kind: 'weekly', timezone: 'America/Los_Angeles', rollover: '03:00', meeting_day: 'sunday' },
    range: { from: '2026-10-25', count: 12 }, exceptions: [{ key: 'preview:2026-11-01:1', move: '2026-11-03' }] };
  await post('preview', { ref, term }, 'member').expect(403);
  await post('preview', { ref, term: { ...term, actor: 'admin' } }).expect(400);
  await post('preview', { draft, term }).expect(400);
  const withPick = planId => ({ ref, term: { ...term, exceptions: [{
    ...term.exceptions[0], cells: [{ planId, slotId: 'sketch', kind: 'once', input: 0 }],
  }] } });
  await post('preview', withPick(undefined)).expect(400);
  await post('preview', withPick('different')).expect(400);
  const picked = await accepted('preview', withPick('one'));
  expect(picked.term.occurrences[1].rows[0]).toEqual({ slotId: 'sketch', selection: 0, reason: 'once' });
  const result = await accepted('preview', { ref, term, mode: 'independent' });
  expect(result.term.occurrences).toHaveLength(12);
  expect(result.term.occurrences[1]).toMatchObject({
    effectiveDate: '2026-11-03', rows: [{ slotId: 'sketch', selection: 1, reason: 'next' }],
  });
  expect(result.plans[0].activities[0].alternatives).toEqual([{ material, tempo: 120 }]);
  expect(result.plans[0].activities[0].cues).toEqual([]);
  expect((await get()).programs[0].adoptedRevision).toBeNull();
  expect(await accepted('adopt', { ref, expectedRevision: 2 })).toEqual({ id: 'one', revision: 3 });
  draft.activities[0].config.tempo = 120;
  await accepted('publish', { draft, expectedRevision: 3 });
  const [row] = (await get()).programs;
  expect(row.versions.map(v => v.activities[0].config.tempo)).toEqual([80, 120]);
  expect(row.adoptedRevision).toBe(1);
  materials.mockResolvedValue([{ unitId: 'u1', revision: 'second', title: 'Drawing' }]);
  await post('preview', { ref }).expect(422);
  await post('adopt', { ref, expectedRevision: 4 }).expect(422);
  await post('publish', { draft, expectedRevision: 4 }).expect(422);
  await accepted('retire', { id: 'one', expectedRevision: 4 });
  expect((await get()).programs[0].retired).toBe(true);
  revoke('instruct.library.read', 'admin');
  await post('preview', { ref }).expect(403);
  await post('preview', { ref, term }).expect(403);
  state.current = false;
  await post('publish', input).expect(403);
});

it('gates the installed enrollment commands and projects one released assignment per verified learner', async ({ onTestFinished }) => {
  const { createTempDir, deleteDir } = await import('#system/utils/FileIO.mjs');
  const { tmpdir } = await import('node:os');
  const dir = await createTempDir(tmpdir() + '/instruct-runs-');
  onTestFinished(() => deleteDir(dir));
  const base = '/api/v1/instruct/enrollments';
  const work = '/api/v1/instruct/assignments';
  const listLearners = () => [{ id: 'sam', name: 'Sam', note: 'private' }, { id: 'alex', name: 'Alex' }];
  const { grant, as, valid, revoke } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 48,
    mount(app) {
      app.use('/api/v1/instruct', createInstructRouter({
        scopedAuth, householdId: 'home', clock: () => 1, schoolLearnerDirectory: { listLearners },
        programPath: dir + '/programs.json', runPath: dir + '/runs.json', sessionPath: dir + '/sessions.json',
      }));
    },
  });
  const requestPost = (url, body, actor = 'admin') =>
    as(actor).post(url).set('Sec-Fetch-Site', 'same-origin').send(body);
  const post = async (name, input) => valid('post', base + '/' + name, await requestPost(base + '/' + name, input).expect(200));
  for (const name of ['enroll', 'launch', 'release', 'adjust', 'edit']) {
    await requestPost(base + '/' + name, {}).expect(403);
    grant('instruct.' + name + '.write', 'member');
    await requestPost(base + '/' + name, {}, 'member').expect(403);
    grant('instruct.' + name + '.write', 'admin');
  }
  for (const [action, url] of [['enrollments', base], ['assignments', work + '?participantId=sam']]) {
    await as('admin').get(url).expect(403);
    grant('instruct.' + action + '.read', 'member');
    await as('member').get(url).expect(403);
    grant('instruct.' + action + '.read', 'admin');
    await as('admin').head(url).expect(200);
  }
  const assignments = async id => valid('get', work, await as('admin').get(work + '?participantId=' + id).expect(200)).assignments;
  const list = async () => valid('get', base, await as('admin').get(base).expect(200));
  await as('admin').get(work + '?participantId=other').expect(403);
  const ref = { id: 'drawing', revision: 1 };
  const draft = { id: ref.id, title: 'Drawing', activities: [
    { slotId: 'sketch', provider: 'instruct.prompt', config: { instructions: 'Draw a box' },
      cues: [{ operation: 'prompt', waitFor: 'instructor', args: { text: 'private' } }] },
    { slotId: 'color', provider: 'instruct.prompt', config: { instructions: 'Red' }, selection: 'pick' },
  ] };
  const input = { participantId: 'sam', ref, term: { calendar: {
    kind: 'explicit', timezone: 'UTC', rollover: '00:00', dates: ['1970-01-01', '1970-01-02'] }, range: {} } };
  grant('instruct.publish.write', 'admin');
  grant('instruct.adopt.write', 'admin');
  await requestPost('/api/v1/instruct/library/publish', { draft, expectedRevision: 0 }).expect(200);
  await requestPost(base + '/enroll', input).expect(409);
  await requestPost('/api/v1/instruct/library/adopt', { ref, expectedRevision: 1 }).expect(200);
  await as('admin').post(base + '/enroll').set('Sec-Fetch-Site', 'cross-site').send(input).expect(403);
  await requestPost(base + '/enroll', { ...input, actor: 'sam' }).expect(400);
  await requestPost(base + '/enroll', { ...input, participantId: 'other' }).expect(403);
  const { runId } = await post('enroll', input);
  await requestPost(base + '/enroll', input).expect(409);
  const result = await list();
  expect(JSON.stringify(result)).not.toContain('private');
  expect(result.runs[0].unallocated).toEqual([]);
  const [first, second] = result.runs[0].entries;
  expect(first.makeup).toBe(false);
  expect(first.state).toBe('ready');
  expect(second.reason).toBe('window');
  expect(await assignments('alex')).toEqual([]);
  expect(await assignments('sam')).toHaveLength(1);
  const target = { runId, key: first.key, expectedRevision: 1 };
  await post('launch', target);
  await post('launch', target);
  await post('adjust', { ...target, expectedRevision: 2, slotId: 'color', input: 0 });
  const live = '/api/v1/instruct/sessions';
  grant('instruct.sessions.read', 'admin');
  grant('instruct.sessions.write', 'admin');
  const selection = { mode: 'instructor-led', assignmentId: first.key, expectedRevision: 3 };
  await requestPost(live, { ...selection, expectedRevision: 2 }).expect(409);
  await requestPost(live, { ...selection, mode: 'independent' }).expect(403);
  await requestPost(live, selection).expect(200);
  await requestPost(live, selection).expect(409);
  expect((await as('admin').get(live).expect(200)).body.sessions).toMatchObject([
    { name: 'Sam', participantId: 'sam', assignmentId: first.key, state: 'ready', title: 'Drawing' },
  ]);
  const edit = { key: second.key, move: '1970-01-03' };
  await post('edit', { runId, key: second.key, expectedRevision: 3, scope: 'one', edit });
  await post('release', { runId, key: second.key, expectedRevision: 4 });
  const released = await assignments('sam');
  expect(JSON.stringify(released)).not.toContain('private');
  expect(released).toMatchObject([{ assignmentId: first.key, state: 'launched', rows: [{}, { selection: 0 }] },
    { assignmentId: second.key, effectiveDate: edit.move, state: 'ready' }]);
  // The editor sends slotId first. The API projects planId first. Reading
  // back the absence must preserve the choice across those representations.
  const alex = await post('enroll', { ...input, participantId: 'alex' });
  const [{ key }] = await assignments('alex');
  const cell = { slotId: 'color', planId: ref.id, kind: 'once', input: 0 };
  const change = { runId: alex.runId, key, scope: 'one' };
  await post('edit', { ...change, expectedRevision: 1, edit: { key, absent: true, cells: [cell] } });
  const saved = (await list()).runs.find(run => run.runId === alex.runId);
  const [absence] = saved.term.exceptions;
  expect(absence.cells).toEqual([cell]);
  const restore = { ...change, expectedRevision: saved.revision, edit: { ...absence, absent: false } };
  await requestPost(base + '/edit', { ...restore, edit: { ...restore.edit,
    cells: [{ ...cell, kind: 'carry' }] } }).expect(409);
  await post('edit', restore);
  expect(await assignments('alex')).toMatchObject([{ key, rows: [{}, { reason: 'once', selection: 0 }] }]);
  const reviews = '/api/v1/instruct/reviews';
  const resolve = reviews + '/resolve';
  await as('admin').get(reviews).expect(403);
  grant('instruct.reviews.read', 'member');
  grant('instruct.resolve.write', 'member');
  await as('member').get(reviews).expect(403);
  await as('member').head(reviews).expect(403);
  await requestPost(resolve, {}, 'member').expect(403);
  grant('instruct.reviews.read', 'admin');
  await as('admin').head(reviews).expect(200);
  const readReviews = async () => valid('get', reviews, await as('admin').get(reviews).expect(200)).items;
  const items = await readReviews();
  expect(items.map(item => item.activity)).toEqual(['Draw a box', 'Red']);
  expect(JSON.stringify(items)).not.toContain('private');
  const decision = { ...target, expectedRevision: 5, slotId: 'sketch', stepKey: items[0].stepKey, action: 'complete' };
  await requestPost(resolve, decision).expect(403);
  grant('instruct.resolve.write', 'admin');
  await as('admin').post(resolve).set('Sec-Fetch-Site', 'cross-site').send(decision).expect(403);
  await requestPost(resolve, { ...decision, status: 'passed', source: 'participant' }).expect(400);
  await requestPost(resolve, { ...decision, action: 'advance' }).expect(409);
  await requestPost(resolve, { ...decision, stepKey: 'other' }).expect(409);
  const confirm = async input => valid('post', resolve, await requestPost(resolve, input).expect(200));
  const result1 = await confirm(decision);
  expect(result1).toEqual({ runId, revision: 6, action: 'advance', reason: 'completion' });
  expect(await confirm(decision)).toEqual(result1);
  expect((await readReviews()).map(item => item.slotId)).toEqual(['color']);
  const color = { ...decision, slotId: 'color', stepKey: items[1].stepKey };
  await requestPost(resolve, color).expect(409);
  await confirm({ ...color, expectedRevision: 6 });
  expect(await readReviews()).toEqual([]);
  expect((await assignments('sam')).map(item => item.key)).toEqual([second.key]);
  revoke('instruct.reviews.read', 'admin');
  await as('admin').get(reviews).expect(403);
  revoke('instruct.assignments.read', 'admin');
  await as('admin').get(work + '?participantId=sam').expect(403);
});

it('consumes only server-confirmed native evidence through installed composition after restart', async ({ onTestFinished }) => {
  const { createInstruct } = await import('#composition/instruct.mjs');
  const { createTempDir, deleteDir } = await import('#system/utils/FileIO.mjs');
  const { tmpdir } = await import('node:os');
  const dir = await createTempDir(tmpdir() + '/instruct-review-');
  onTestFinished(() => deleteDir(dir));
  const ctx = { householdId: 'home', identity: { householdId: 'home', actor: { kind: 'account', id: 'adult' },
    membership: { householdId: 'home', accountId: 'adult', active: true, ageClass: 'adult', roles: ['admin'] },
    session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] } };
  const results = new Map();
  const provider = 'instruct.prompt';
  const install = () => {
    const { router, recordOutcome } = createInstruct({
      scopedAuth, householdId: 'home', clock: () => 1, programPath: dir + '/programs.json', runPath: dir + '/runs.json',
      schoolLearnerDirectory: { listLearners: () => [{ id: 'sam', name: 'Sam' }] },
      lookupOutcome: async ({ receiptId }) => results.get(receiptId),
    });
    const app = express();
    app.use(express.json());
    app.use('/api/v1/instruct', (req, res, next) => {
      req.authIdentity = ctx.identity;
      req.householdId = ctx.householdId;
      next();
    }, router);
    const post = async (path, input) => (await request(app).post('/api/v1/instruct/' + path)
      .set('Sec-Fetch-Site', 'same-origin').send(input).expect(200)).body;
    return { post, record: (receiptId, revision = 2) => recordOutcome(ctx, { provider, receiptId }, revision),
      schedule: async () => (await request(app).get('/api/v1/instruct/enrollments').expect(200)).body.runs,
      queue: async () => (await request(app).get('/api/v1/instruct/reviews').expect(200)).body.items };
  };
  const first = install();
  const draft = { id: 'music', title: 'Music', activities: [{ provider, slotId: 'piece', config: { instructions: 'Piece A' },
    alternatives: [{ instructions: 'Piece B' }], selection: 'next', progression: 'mastery' }] };
  const { programRef: ref } = await first.post('library/publish', { draft, expectedRevision: 0 });
  await first.post('library/adopt', { ref, expectedRevision: 1 });
  const { runId } = await first.post('enrollments/enroll', { ref, participantId: 'sam',
    term: { calendar: { kind: 'on-demand', timezone: 'UTC', rollover: '00:00' }, range: { count: 2 } } });
  const key = runId + ':step:1';
  await first.post('enrollments/launch', { runId, key, expectedRevision: 1 });
  const [{ stepKey, slotId }] = await first.queue();
  const attempt = { runId, key, slotId, stepKey, provider, activityRevision: 1, source: 'participant',
    participantId: 'sam', eligible: true, status: 'passed', measurements: { private: true } };
  for (const receiptId of ['later', 'earlier']) results.set(receiptId, { ...attempt, receiptId, attemptId: receiptId });
  const accepted = await first.record('later');
  expect(accepted).toMatchObject({ credit: true, action: 'advance', position: 1 });
  expect(accepted).not.toHaveProperty('measurements');
  expect(await first.record('earlier')).toMatchObject({ credit: false, position: 1 });
  const restart = install();
  expect(await restart.record('later')).toEqual(accepted);
  expect(await restart.queue()).toEqual([]);
  results.set('regrade', { ...attempt, receiptId: 'regrade', attemptId: 'later', status: 'failed', supersedes: 'later' });
  expect(await restart.record('regrade')).toMatchObject({ action: 'review', position: 1, revision: 5 });
  const items = await restart.queue();
  expect(items).toMatchObject([{ reason: 'regrade', actions: ['acknowledge'] }]);
  expect(items[0]).not.toHaveProperty('attemptId');
  await restart.post('reviews/resolve', { key, slotId, stepKey, runId, expectedRevision: 5, action: 'acknowledge' });
  expect(await install().queue()).toEqual([]);

  const dates = ['1969-12-30', '1969-12-31'];
  const { runId: weekly } = await restart.post('enrollments/enroll', { ref, participantId: 'sam',
    term: { calendar: { kind: 'explicit', timezone: 'UTC', rollover: '00:00', dates }, range: {} } });
  const [prior, repeat] = dates.map(date => weekly + ':' + date + ':1');
  await restart.post('enrollments/launch', { runId: weekly, key: prior, expectedRevision: 1 });
  await restart.post('enrollments/launch', { runId: weekly, key: repeat, expectedRevision: 2 });
  results.set('prior', { ...attempt, runId: weekly, key: prior, receiptId: 'prior', attemptId: 'prior' });
  await restart.record('prior');
  const repeatRow = async () => (await install().schedule()).find(row => row.runId === weekly).entries[1].rows[0];
  expect(await repeatRow()).toMatchObject({ stepKey, selection: 0, successor: 1 });
  await restart.post('enrollments/adjust', { runId: weekly, key: repeat, slotId, input: 1, expectedRevision: 4 });
  const { stepKey: successor } = await repeatRow();
  expect(successor).toBe('music:piece:1');
  results.set('repeat', { ...attempt, runId: weekly, key: repeat, receiptId: 'repeat', attemptId: 'repeat' });
  expect(await install().record('repeat', 3)).toMatchObject({ credit: false, position: 1 });
  expect(await install().queue()).toMatchObject([{ activity: 'Piece B', stepKey: successor }]);
  results.set('next', { ...attempt, runId: weekly, key: repeat, receiptId: 'next', attemptId: 'next', stepKey: successor });
  expect(await install().record('next', 5)).toMatchObject({ credit: true, position: 2 });
  expect(await install().queue()).toEqual([]);
  const before = (await install().schedule()).find(row => row.runId === weekly).entries;
  results.set('corrected', { ...results.get('next'), receiptId: 'corrected', supersedes: 'next', status: 'failed' });
  const corrected = await install().record('corrected', 5);
  expect(corrected).toMatchObject({ reason: 'regrade', position: 2, credit: false });
  expect(await install().record('corrected', 5)).toEqual(corrected);
  expect(await install().queue()).toMatchObject([{ key: repeat, effectiveDate: dates[1], actions: ['acknowledge'] }]);
  expect((await install().schedule()).find(row => row.runId === weekly).entries).toEqual(before);
});

it('gates lesson preparation, rejects forged participants and projects only unfinished lesson summaries', async ({ onTestFinished }) => {
  const { createTempDir, deleteDir } = await import('#system/utils/FileIO.mjs');
  const { tmpdir } = await import('node:os');
  const dir = await createTempDir(tmpdir() + '/instruct-session-');
  onTestFinished(() => deleteDir(dir));
  const base = '/api/v1/instruct/sessions';
  const { grant, as, valid, revoke } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 48,
    mount(app) {
      app.use('/api/v1/instruct', createInstructRouter({ scopedAuth, householdId: 'home',
        clock: () => 1, sessionPath: dir + '/sessions.json' }));
    },
  });
  const body = { instructions: 'Play a scale', mode: 'independent' };
  const post = (account, input) => as(account).post(base).set('Sec-Fetch-Site', 'same-origin').send(input);
  await as('admin').get(base).expect(403);
  await post('admin', body).expect(403);
  for (const action of ['instruct.sessions.read', 'instruct.sessions.write']) {
    grant(action, 'member');
    grant(action, 'admin');
  }
  await post('member', body).expect(403);
  await as('member').get(base).expect(403);
  await post('admin', { ...body, participantId: 'other' }).expect(400);
  await as('admin').post(base).send(body).expect(403);
  await as('admin').head(base).expect(200);
  const { sessionId } = valid('post', base, await post('admin', body).expect(200));
  const { sessions } = valid('get', base, await as('admin').get(base).expect(200));
  expect(sessions).toEqual([{ sessionId, state: 'ready', participantId: 'admin', name: 'You', title: 'Local lesson', mode: 'independent' }]);
  revoke('instruct.sessions.read', 'admin');
  await as('admin').head(base).expect(403);
});

it('registers separate score permissions and projects no Admin learner or storage details', async () => {
  const url = '/api/v1/instruct/scores';
  const id = 'files:docs/sheet-music/studies/sample.musicxml';
  const xml = '<score-partwise/>';
  const row = { id, title: 'Sample', learners: ['private'], filename: 'sample.musicxml' };
  const library = vi.fn(async () => [row]);
  const upload = vi.fn(async () => row);
  const read = vi.fn(async () => ({ xml, contentSha256: 'a'.repeat(64), internal: 'private' }));
  const { as, grant, valid } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 48,
    mount(app) {
      app.use('/api/v1/instruct', createInstructRouter({ scopedAuth, householdId: 'home', clock: () => 1,
        pianoScoreReader: { read }, sheetMusicAdminService: { scoreFiles: library, uploadFolders: () => ['studies'], upload } }));
    },
  });
  const post = (account, site = 'same-origin') => as(account).post(url).set('Sec-Fetch-Site', site)
    .field('folder', 'studies').attach('file', Buffer.from(xml), 'sample.musicxml');
  await as('admin').get(url).expect(403);
  await post('admin').expect(403);
  grant('instruct.scores.read', 'member');
  grant('instruct.scores.write', 'member');
  await as('member').get(url).expect(403);
  await post('member').expect(403);
  expect(library).not.toHaveBeenCalled();
  grant('instruct.scores.read', 'admin');
  await as('admin').head(url).expect(200);
  expect(valid('get', url, await as('admin').get(url).expect(200))).toEqual({ scores: [{ id, title: 'Sample' }], folders: ['studies'] });
  await as('admin').get(url).query({ id: 'files:docs/private.musicxml' }).expect(422);
  expect(read).not.toHaveBeenCalled();
  expect(valid('get', url, await as('admin').get(url).query({ id }).expect(200))).toEqual({ id, revision: 'a'.repeat(64), xml });
  await post('admin').expect(403);
  grant('instruct.scores.write', 'admin');
  await post('admin', 'cross-site').expect(403);
  expect(upload).not.toHaveBeenCalled();
  const response = await post('admin').expect(201);
  expect(valid('post', url, response)).toEqual({ id, title: 'Sample', filename: 'sample.musicxml' });
  expect(upload).toHaveBeenCalledOnce();
});

it.each(['instructor-led', 'participant'])('installs Piano through publish, enrollment, private direction, restart and native attempt review with %s launch', async launch => {
  const { createInstruct } = await import('#composition/instruct.mjs');
  const { createTempDir, deleteDir } = await import('#system/utils/FileIO.mjs');
  const { tmpdir } = await import('node:os');
  const dir = await createTempDir(tmpdir() + '/instruct-piano-');
  onTestFinished(() => deleteDir(dir));
  const ctx = { householdId: 'home', endpointId: 'first', identity: { householdId: 'home', actor: { kind: 'account', id: 'adult' },
    membership: { householdId: 'home', accountId: 'adult', active: true, ageClass: 'adult', roles: ['admin'] },
    session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] } };
  const bank = new Map();
  const pianoAttemptStore = {
    save: (user_id, row) => {
      bank.set(row.attempt_id, { ...row, user_id });
      return bank.get(row.attempt_id);
    },
    get: (user, id) => bank.get(id),
  };
  let participantOnly = false;
  const participantActions = ['admin.enter', 'instruct.enter', 'instruct.assignments.read', 'instruct.launch.write', 'instruct.sessions.write',
    'instruct.observe.read', 'instruct.direct.write'];
  const auth = { ...scopedAuth, accessService: { authorize: async (_, action) => ({
    effect: !participantOnly || participantActions.includes(action) ? 'allow' : 'deny', policyRevision: 1,
  }) } };
  let connect;
  const eventBus = { registerPrivateProtocol: (_, create) => { connect = create; } };
  const install = () => createInstruct({ scopedAuth: auth, eventBus, pianoAttemptStore, householdId: 'home', clock: () => 1,
    programPath: dir + '/programs.json', runPath: dir + '/runs.json', sessionPath: dir + '/sessions.json',
    schoolLearnerDirectory: { listLearners: () => [{ id: 'sam', name: 'Sam' }] } });
  const { router, sessions } = install();
  const app = express();
  app.use(express.json());
  app.use('/api/v1/instruct', (req, res, next) => {
    req.authIdentity = ctx.identity;
    req.householdId = 'home';
    next();
  }, router);
  const post = async (path, body) => (await request(app).post('/api/v1/instruct/' + path)
    .set('Sec-Fetch-Site', 'same-origin').send(body).expect(200)).body;
  const config = { material: { owner: 'piano', id: 'scale-C', revision: '1' } };
  const draft = { id: 'scale', title: 'Scale', activities: [{ provider: 'piano.exercise', slotId: 'warmup',
    progression: 'instructor', config }] };
  const { programRef: ref } = await post('library/publish', { draft, expectedRevision: 0 });
  await post('library/adopt', { ref, expectedRevision: 1 });
  const { runId } = await post('enrollments/enroll', { ref, participantId: 'sam',
    term: { calendar: { kind: 'on-demand', timezone: 'UTC', rollover: '00:00' }, range: { count: 1 } } });
  participantOnly = true;
  await request(app).get('/api/v1/instruct/sessions').expect(403);
  await request(app).get('/api/v1/instruct/enrollments').expect(403);
  const assignmentId = runId + ':step:1';
  const input = { assignmentId, expectedRevision: 1, mode: 'supervised', participant: true };
  ctx.identity.membership.storageKey = 'another';
  await request(app).post('/api/v1/instruct/sessions').set('Sec-Fetch-Site', 'same-origin').send(input).expect(403);
  participantOnly = launch === 'participant';
  ctx.identity.membership.storageKey = 'sam';
  const { sessionId } = await post('sessions', participantOnly ? input : { assignmentId, expectedRevision: 1, mode: 'instructor-led' });
  const deny = vi.fn();
  const streamed = [];
  const connection = () => connect({ identity: ctx.identity, endpointId: 'observer', current: () => true,
    send: frame => streamed.push(frame), deny });
  await connection().receive({ type: 'observe', sessionId, assignmentId: 'other:step:1' });
  expect(deny).toHaveBeenCalledOnce();
  expect(streamed).toHaveLength(0);
  const room = connection();
  await room.receive({ type: 'observe', sessionId, assignmentId });
  expect(streamed[0]).toMatchObject({ type: 'snapshot', sessionId, canDirect: true });
  room.close();
  if (participantOnly) ctx.assignmentId = assignmentId;
  const host = '/api/v1/instruct/assignments?host=';
  const projected = await request(app).get(host + 'piano').expect(200);
  expect(projected.body).toMatchObject({ participantId: 'sam', assignments: [{ assignmentId: runId + ':step:1', rows: [],
    continuation: { sessionId, provider: 'piano.exercise', state: 'ready', handoff: false } }] });
  expect(projected.body.assignments).toHaveLength(1);
  expect((await request(app).get(host + 'school').expect(200)).body.assignments).toEqual([]);
  await request(app).get(host + 'piano&participantId=sam').expect(403);
  await request(app).get(host + 'external').expect(403);
  const { generation } = await sessions.acquire(ctx, sessionId);
  const send = (sequence, action, input) => sessions.direct(ctx, { sequence, action, sessionId, generation, revision: sequence,
    id: 'cmd-' + sequence, ...(input && { input }) });
  const check = { type: 'check', notes: [60, 62, 64, 65, 67, 69, 71, 72].map(midi => ({ source: 'student', midi })) };
  await send(1, 'start');
  await send(2, 'activity', { type: 'demo' });
  expect((await send(3, 'activity', check)).status).toBe('conflict');
  expect(bank.size).toBe(0);
  await send(3, 'activity', { type: 'practice' });
  await send(4, 'activity', check);
  await send(4, 'activity', check);
  await send(5, 'repeat');
  await send(6, 'activity', check);
  expect(bank.size).toBe(2);
  participantOnly = false;
  sessions.disconnect(ctx.endpointId);
  const frames = [];
  await install().sessions.observe(ctx, sessionId, frame => frames.push(frame));
  expect(frames[0].activity).toMatchObject({ attempts: 2, stage: 'decision', result: { matched: 8, passed: true } });
  expect(JSON.stringify(frames)).not.toContain('midi');
  const reviews = await request(app).get('/api/v1/instruct/reviews').expect(200);
  expect(reviews.body.items[0].actions).toContain('advance');
});

it('scopes clip lookup, saves only exact revisions and hides private notes in every lesson preview', async ({ onTestFinished }) => {
  const { createTempDir, deleteDir, ensureDir, writeBinaryAtomic } = await import('#system/utils/FileIO.mjs');
  const { tmpdir } = await import('node:os');
  const { createCatalogSources } = await import('../../../__capabilities/content-catalog/server/composition/installation.mjs');
  const { RegistryContentCatalogGateway } = await import('../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs');
  const { ContentQueryService } = await import('../../../__capabilities/content-catalog/server/application/ContentQueryService.mjs');
  const dir = await createTempDir(tmpdir() + '/instruct-clips-');
  onTestFinished(() => deleteDir(dir));
  const mediaBasePath = dir + '/media';
  const path = mediaBasePath + '/video/clips/boats.webm';
  ensureDir(mediaBasePath + '/video/clips/hidden');
  writeBinaryAtomic(path, Buffer.from('sample'));
  writeBinaryAtomic(mediaBasePath + '/video/clips/hidden/boat.webm', Buffer.from('sample'));
  const { registry } = createCatalogSources({ dataPath: dir + '/data', mediaBasePath, mediaSearchExcludePaths: ['video/clips/hidden/'] });
  const contentCatalog = new RegistryContentCatalogGateway({ registry });
  const contentQueryService = new ContentQueryService({ contentCatalog, logger: {} });
  let deny;
  const auth = { ...scopedAuth, policies: { readForDecision: householdId => ({ householdId, revision: 1, grants: [] }) },
    accessService: { authorize: async (_, action) => ({ effect: action === deny ? 'deny' : 'allow', policyRevision: 1 }) } };
  const authorizePlayback = vi.fn(async ({ audience, operation, itemId }) =>
    ({ ok: deny !== 'playback', audience, ownerId: 'home', itemId, operation, expiresAt: 100 }));
  const base = '/api/v1/instruct/library';
  let inherited = [];
  const install = () => createInstructRouter({ scopedAuth: auth, householdId: 'home', clock: () => 1, authorizePlayback,
    ancestorLabels: () => inherited,
    fitness: { exerciseLibrary: {}, workoutRepository: {}, loadFitnessConfig: () => ({ content: {
      governed_labels: ['Locked'], no_capture_labels: ['Private'], study_ux_labels: ['Demo'],
    } }) },
    contentCatalog, contentQueryService, schoolReads: { materials: async () => [] }, schoolLearnerDirectory: {},
    programPath: dir + '/library.json' });
  const { grant, as, valid } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 48,
    mount(app) { app.use('/api/v1/instruct', install()); },
  });
  grant('instruct.library.read', 'admin');
  grant('instruct.publish.write', 'admin');
  const lookup = () => as('admin').get(base + '?clip=boat.webm');
  for (deny of ['content.read', 'proxy.read']) await lookup().expect(403);
  deny = null;
  await as('admin').get(base + '?clip=../boats').expect(400);
  const { clips } = valid('get', base, await lookup().expect(200));
  expect(clips).toEqual([{ id: 'files:video/clips/boats.webm', title: 'boats.webm', duration: null, revision: expect.any(String) }]);
  const { id, revision } = clips[0];
  const media = () => as('admin').get(base + '/clip').query({ id, revision });
  inherited = [{ tag: 'PRIVATE' }, 'demo'];
  expect(valid('get', base, await lookup().expect(200)).clips[0]).toMatchObject({ study: true, captureDisabled: true });
  inherited = ['locked'];
  await media().expect(404);
  inherited = [];
  await media().expect(200).expect('Content-Length', '6').expect('Cache-Control', 'private, no-store');
  expect(authorizePlayback.mock.lastCall[0]).toMatchObject({ audience: 'admin', operation: 'play' });
  await media().set('Range', 'bytes=1-3').expect(206).expect('Content-Range', 'bytes 1-3/6').expect('Cache-Control', 'private, no-store');
  expect(authorizePlayback.mock.lastCall[0].operation).toBe('range');
  await media().set('Range', 'bytes=9-').expect(416);
  authorizePlayback.mockImplementationOnce(async ({ audience, operation, itemId }) =>
    ({ ok: true, audience, ownerId: 'home', itemId, operation, expiresAt: 1 }));
  await media().expect(403);
  await as('admin').head(base + '/clip').query({ id, revision }).expect(200).expect('Content-Length', '6');
  await as('admin').get(base + '/clip').query({ id, revision: 'wrong' }).expect(404);
  await as('admin').get(base + '/clip').query({ id }).expect(400);
  for (deny of ['content.read', 'proxy.read', 'instruct.library.read', 'playback']) {
    await media().expect(403).expect('Cache-Control', 'private, no-store');
    await media().set('Range', 'bytes=1-3').expect(403);
    await as('admin').head(base + '/clip').query({ id, revision }).expect(403);
  }
  await lookup().expect(403);
  for (const mode of ['warn', 'off']) {
    const app = express();
    const router = install();
    const stop = mode === 'warn' && watchRoutes({
      routes: new Map(router.stack.map(layer => [layer, ['GET', 'HEAD'].map(method => ({
        operation: method + ' /api/v1/instruct' + layer.route.path, surfaceId: 'http.instruct',
      }))])),
      warnings: { record: vi.fn(), skipped: vi.fn() }, judge: async () => ({ effect: 'allow' }),
    });
    app.use('/api/v1/instruct', (req, _res, next) => {
      req.householdId = 'home';
      req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'admin' },
        membership: { householdId: 'home', accountId: 'admin', personId: 'admin', ageClass: 'adult', roles: ['admin'], active: true },
        session: { id: 'sid' }, evidence: [{ kind: 'session', ref: 'sid', expiresAt: 100 }] };
      next();
    }, router);
    try {
      const read = () => request(app).get(base + '/clip').query({ id, revision });
      deny = null;
      await read().expect(200).expect('Cache-Control', 'private, no-store');
      deny = 'playback';
      await read().expect(403);
      await read().set('Range', 'bytes=0-').expect(403);
      await request(app).get(base + '?clip=boat.webm').expect(403);
    } finally {
      if (stop) stop();
    }
  }
  deny = null;
  const clip = { operation: 'clip', display: 'overlay', privateNotes: 'Instructor only', waitFor: 'instructor',
    args: { resource: { id, revision }, start: 15, end: 32, speed: 1, loop: true, mix: 'muted' } };
  const draft = { id: 'art', title: 'Art', activities: [{ slotId: 'shape', provider: 'instruct.prompt', config: { instructions: 'Draw' }, cues: [clip] }] };
  const post = (action, body) => as('admin').post(base + '/' + action).set('Sec-Fetch-Site', 'same-origin').send(body);
  const malformed = structuredClone(draft);
  malformed.activities[0].cues = [null];
  await post('publish', { draft: malformed, expectedRevision: 0 }).expect(400);
  await post('publish', { draft, expectedRevision: 0 }).expect(200);
  const library = valid('get', base, await as('admin').get(base).expect(200));
  expect(library.programs[0].versions[0].activities[0].cues).toEqual([clip]);
  for (const mode of ['independent', 'supervised', 'instructor-led']) {
    const preview = valid('post', base + '/preview', await post('preview', { draft, mode }).expect(200));
    expect(JSON.stringify(preview)).not.toContain(clip.privateNotes);
  }
  authorizePlayback.mockImplementationOnce(async ({ audience, operation, itemId }) => {
    writeBinaryAtomic(path, Buffer.from('newest'));
    return { ok: true, audience, ownerId: 'home', itemId, operation, expiresAt: 100 };
  });
  await media().set('Range', 'bytes=1-3').expect(404);
  await media().expect(404);
  await post('publish', { draft, expectedRevision: 1 }).expect(422);
});

it('runs an installed Fitness workout once across takeover, expiry of consent and recovery of a native save', async ({ onTestFinished }) => {
  const { createInstruct } = await import('#composition/instruct.mjs');
  const { createTempDir, deleteDir, readTextFromPath } = await import('#system/utils/FileIO.mjs');
  const { tmpdir } = await import('node:os');
  const dir = await createTempDir(tmpdir() + '/instruct-fitness-');
  onTestFinished(() => deleteDir(dir));
  const { YamlSessionDatastore } = await import('../../wellness/fitness/server/adapters/persistence/YamlSessionDatastore.mjs');
  const { YamlWorkoutRepository } = await import('../../wellness/fitness/server/adapters/YamlWorkoutRepository.mjs');
  const configService = { getHouseholdPath: (path, id) => dir + '/' + id + '/' + path };
  const sessionStore = new YamlSessionDatastore({ configService, mediaRoot: dir + '/media' });
  const workoutRepository = new YamlWorkoutRepository({ configService, logger: {} });
  workoutRepository.save({ id: 'warmup', title: 'Warm up', author: 'private', groups: [
    { exercises: [{ slug: 'squat', sets: 3, reps: 8, restSeconds: 45 }] },
  ] }, 'home');
  let now = 1780000000000;
  let denied, locked = false;
  const user = (id, endpointId) => ({ householdId: 'home', endpointId, identity: { householdId: 'home',
    actor: { kind: 'account', id }, membership: { householdId: 'home', accountId: id, personId: id,
      active: true, ageClass: 'adult', roles: ['admin'] },
    session: { id: endpointId }, evidence: [{ kind: 'session', ref: endpointId, expiresAt: now + 1000000 }] } });
  const coach = user('coach', 'desk');
  const learner = user('sam', 'phone');
  const auth = { ...scopedAuth, accessService: { authorize: async (_, action) =>
    ({ effect: denied === action ? 'deny' : 'allow', policyRevision: 1 }) } };
  const saved = vi.spyOn(sessionStore, 'saveCoached');
  const install = () => createInstruct({ householdId: 'home', scopedAuth: auth, clock: () => now,
    programPath: dir + '/library.json', runPath: dir + '/runs.json', sessionPath: dir + '/sessions.json',
    schoolLearnerDirectory: { listLearners: () => [{ id: 'sam', name: 'Sam' }] },
    fitness: { sessionStore, workoutRepository, emergencyLock: { activeAt: () => locked },
      exerciseLibrary: { getExercise: () => ({ name: 'Squat' }) },
      loadFitnessConfig: () => ({ content: { music_playlists: [{ id: '11', name: 'Calm', token: 'hidden' }] } }) } });
  const first = install();
  const app = express();
  app.use(express.json());
  const base = '/api/v1/instruct/';
  app.use(base, (req, res, next) => { req.authIdentity = coach.identity; req.householdId = 'home'; next(); }, first.router);
  const post = (path, input) => request(app).post(base + path).set('Sec-Fetch-Site', 'same-origin').send(input);
  const library = () => request(app).get(base + 'library?provider=fitness.workout');
  denied = 'fitness.read';
  await library().expect(403);
  denied = null;
  const catalog = (await library().expect(200)).body;
  expect(JSON.stringify(catalog)).not.toMatch(/private|hidden/);
  const { owner, id, revision } = catalog.materials[0];
  const draft = { id: 'pe', title: 'Fitness', activities: [{ provider: 'fitness.workout', slotId: 'legs',
    config: { material: { owner, id, revision } }, progression: 'completion' }] };
  const publish = () => post('library/publish', { draft, expectedRevision: 0 });
  denied = 'fitness.shared.sessions.read';
  await publish().expect(403);
  denied = null;
  const { programRef: ref } = (await publish().expect(200)).body;
  await post('library/adopt', { ref, expectedRevision: 1 }).expect(200);
  const { runId } = (await post('enrollments/enroll', { ref, participantId: 'sam',
    term: { calendar: { kind: 'on-demand', timezone: 'UTC', rollover: '00:00' }, range: { count: 1 } } }).expect(200)).body;
  const open = () => post('sessions', { assignmentId: runId + ':step:1', expectedRevision: 1, mode: 'instructor-led' });
  denied = 'fitness.shared.strength.write';
  await open().expect(403);
  denied = null;
  const { sessionId } = (await open().expect(200)).body;
  const { sessions } = first;
  const frames = [], other = [], participant = [];
  await sessions.observe(coach, sessionId, x => frames.push(x));
  await sessions.observe(learner, sessionId, x => participant.push(x));
  await sessions.observe(user('bystander', 'tablet'), sessionId, x => other.push(x));
  const { generation } = await sessions.acquire(coach, sessionId);
  const send = (sequence, action, input) => sessions.direct(coach, { sequence, action, sessionId, generation,
    revision: sequence, id: 'tap-' + sequence, ...(input && { input }) });
  await send(1, 'start');
  expect(frames.at(-1).activity.contributionToken).toBeUndefined();
  expect(other.at(-1).activity.contributionToken).toBeUndefined();
  const share = (ctx, input) => sessions.contribute(ctx, { sessionId, slotId: 'legs', input,
    contributionToken: participant.at(-1).activity.contributionToken });
  const reading = { consent: true, pulse: 123 };
  expect(await share(coach, reading)).toEqual({ status: 'denied' });
  expect(await share(learner, { pulse: 123 })).toEqual({ status: 'denied' });
  expect(await share(learner, reading)).toEqual({ status: 'accepted' });
  expect(frames.at(-1).activity.reading).toEqual({ pulse: 123 });
  expect(other.at(-1).activity.reading).toBeUndefined();
  await share(learner, { consent: false });
  expect(frames.at(-1).activity.reading).toBeUndefined();
  await share(learner, reading);
  sessions.disconnect(learner.endpointId);
  const log = index => ({ type: 'log', index, reps: 8 });
  await send(2, 'activity', log(0));
  expect(frames.at(-1).activity.reading).toBeUndefined();
  now += 5000;
  await send(3, 'activity', { type: 'pause' });
  await send(4, 'activity', { type: 'playlist', id: '11' });
  const second = install().sessions;
  sessions.disconnect(coach.endpointId);
  const director = user('coach', 'new');
  const view = [];
  await second.observe(director, sessionId, x => view.push(x));
  const lease = await second.acquire(director, sessionId);
  expect(view.at(-1).activity).toMatchObject({ count: 1, paused: true, remainingMs: 40000, playlist: '11' });
  const act = (sequence, input) => second.direct(director, { sequence, action: 'activity', sessionId, generation: lease.generation,
    revision: 4 + sequence, id: 'new-' + sequence, input });
  await act(1, { type: 'resume' });
  await act(2, { type: 'skip' });
  await act(3, log(2));
  await act(4, { type: 'skip' });
  locked = true;
  expect(await act(5, log(4))).toEqual({ status: 'denied' });
  expect(saved).not.toHaveBeenCalled();
  locked = false;
  const save = sessionStore.saveCoached.bind(sessionStore);
  sessionStore.saveCoached = async (...args) => { await save(...args); throw new Error('lost response'); };
  await expect(act(5, log(4))).rejects.toThrow('lost response');
  second.disconnect(director.endpointId);
  const third = install().sessions;
  const recovered = await third.acquire(coach, sessionId);
  const row = await third.store.read(sessionId);
  expect(row.pending).toBeNull();
  expect(row.evidence).toHaveLength(1);
  const { receiptId } = row.evidence[0];
  const record = await sessionStore.findById(receiptId, 'home');
  expect(record.strength.runs[0]).toMatchObject({ participants: ['sam'], setsCompleted: 3, workSets: [
    { reps: 8 }, { reps: 8 }, { reps: 8 },
  ] });
  expect(JSON.stringify(record) + readTextFromPath(dir + '/sessions.json')).not.toContain('pulse');
  const finish = () => third.direct(coach, { sessionId, generation: recovered.generation, action: 'finish', revision: 10, sequence: 1, id: 'end' });
  expect((await finish()).status).toBe('accepted');
  expect(saved).toHaveBeenCalledOnce();
  expect(JSON.parse(readTextFromPath(dir + '/runs.json'))[0].decisions.filter(x => x.credit)).toHaveLength(1);
});

it('shows a completed School regrade once, keeps the original date and drops retracted changes', async ({ onTestFinished }) => {
  const { createTempDir, deleteDir } = await import('#system/utils/FileIO.mjs');
  const { tmpdir } = await import('node:os');
  const { YamlWorkSessionDatastore } = await import('../school/server/adapters/persistence/YamlWorkSessionDatastore.mjs');
  const { AdjustSessionGrade, RetractSessionGradeAdjustment } = await import('../school/server/application/usecases/AdjustSessionGrade.mjs');
  const dir = await createTempDir(tmpdir() + '/instruct-regrade-');
  onTestFinished(() => deleteDir(dir));
  const sessions = new YamlWorkSessionDatastore({ configService: { getHouseholdPath: suffix => dir + '/' + suffix } });
  const sessionId = 'ses_1';
  for (const event of [
    { type: 'created', learnerId: 'sam', unitId: 'math', studyDay: '2026-07-31' },
    { type: 'issued', artifactId: 'art_1' }, { type: 'submitted', transport: 'paper' },
    { type: 'graded', attemptIds: ['att_1'], percent: 100, passingPercent: 80, correctCount: 1, totalCount: 1 },
    { type: 'outcome_recorded', outcomeId: 'out_1', result: 'passed' },
  ]) await sessions.appendEvent(sessionId, { at: '2026-08-01T01:00:00.000Z', ...event });
  const before = await sessions.readEvents(sessionId);
  const writes = vi.spyOn(sessions, 'appendEvent');
  const deps = { sessions, teacherGate: { assert: vi.fn() }, logger: {}, clock: () => new Date('2026-12-28T12:00:00Z') };
  const { adjustmentId } = await new AdjustSessionGrade(deps).execute({ sessionId, reason: 'private', percent: 50, adjustedBy: 'teacher', apply: true });
  const base = '/api/v1/instruct/reviews';
  const { as, valid, grant } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 48,
    mount(app) {
      app.use('/api/v1/instruct', createInstructRouter({ scopedAuth, householdId: 'home', clock: () => 1,
        schoolLearnerDirectory: { listLearners: () => [{ id: 'sam', name: 'Sam' }] }, runPath: dir + '/runs.json',
        schoolReads: { gradeChanges: people => sessions.gradeChanges(people) } }));
    },
  });
  await as('member').get(base).expect(403);
  grant('instruct.reviews.read', 'admin');
  const read = async () => valid('get', base, await as('admin').get(base).expect(200));
  expect(await read()).toEqual({ items: [], corrections: [{ participantId: 'sam', name: 'Sam', unitId: 'math', sessionId, studyDay: '2026-07-31' }] });
  expect((await read()).corrections).toHaveLength(1);
  expect(writes).toHaveBeenCalledOnce();
  expect((await sessions.readEvents(sessionId)).slice(0, before.length)).toEqual(before);
  await new RetractSessionGradeAdjustment(deps).execute({ sessionId, adjustmentId, reason: 'private', retractedBy: 'teacher', apply: true });
  expect((await read()).corrections).toEqual([]);
});

it('protects caller resume and leaving, returning only the caller session', async () => {
  const line = {
    resume: vi.fn(id => id === 'c' ? { kind: 'ok', body: { callId: 'c', attemptId: 'a', deviceId: 'tv', topic: 't',
      phonePeerId: 'p', phoneCredential: 'new', peerRevision: 2, wasActive: true, tvCredential: 'private', stage: { number: 3 }, report: null,
      detail: { name: 'Jordan', person: 'adult', answer: 'ask' } } } : { kind: 'not_found' }),
    leaving: vi.fn(() => ({ kind: 'ok' })),
  };
  const { grant, as, valid } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 48,
    mount(app) {
      app.use('/api/v1/instruct', createInstructRouter({ scopedAuth, householdId: 'home', clock: () => 1, lessonCalls: { line: () => line } }));
    },
  });
  const path = '/api/v1/instruct/calls/';
  const post = (method, data, who = 'admin') => as(who).post(path + method).set('Sec-Fetch-Site', 'same-origin').send(data);
  const observe = (method, scenario, response) => observeOutcome(`instruct.calls.${method}.post`, scenario, response);
  for (const [who, scenario, status] of [[null, 'invalid-context', 401], ['admin', 'denied', 403]]) {
    observe('resume', scenario, await post('resume', { callId: 'c' }, who).expect(status));
    observe('leaving', scenario, await post('leaving', { callId: 'c', credential: 'new' }, who).expect(status));
  }
  expect(line.resume).not.toHaveBeenCalled();
  expect(line.leaving).not.toHaveBeenCalled();
  grant('instruct.calls.write', 'admin');
  await post('resume', { callId: 'foreign' }).expect(422);
  await post('resume', { callId: 'c', callerId: 'other' }).expect(400);
  await post('leaving', { callId: 'c' }).expect(400);
  const resumed = await post('resume', { callId: 'c' }).expect(200);
  observe('resume', 'positive', resumed);
  expect(valid('post', path + 'resume', resumed)).toEqual({ callId: 'c', attemptId: 'a', deviceId: 'tv', topic: 't',
    peerId: 'p', credential: 'new', peerRevision: 2, wasActive: true, stage: { number: 3 }, report: null, detail: { name: 'Jordan', person: 'adult' } });
  const leaving = await post('leaving', { callId: 'c', credential: 'new' }).expect(200);
  observe('leaving', 'positive', leaving);
  expect(valid('post', path + 'leaving', leaving)).toEqual({ leaving: true });
});
