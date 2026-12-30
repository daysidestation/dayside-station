import { expect, it } from 'vitest';
import { lifeFixture, date, lifeOwner } from '../../../tests/_lib/api-contract/lifeFixture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { foundationGrants } from '#apps/auth/ActionCatalog.mjs';
import { GOAL_SOURCES } from './portable/goalSources.mjs';

const base = '/api/v1/life';
const plan = base + '/plan';
const log = base + '/log';
const now = base + '/now';

// Each case compiles the contract and exercises a sequence of HTTP requests.
// On a busy host the whole sequence can exceed the single-test default.
const journeyOptions = { timeout: 120_000 };

it('projects only the authorized Life subject and persists plan, ceremony and drift commands', journeyOptions, async ({ onTestFinished }) => {
  const f = await lifeFixture(onTestFinished);
  expect(f.compiled.operations.filter(op => op.owner === lifeOwner)).toHaveLength(66);
  const read = (path, template = path, status = 200) => f.invoke('GET', path, template, undefined, status);
  const write = (method, path, payload, template = path, status = 200) => f.invoke(method, path, template, payload, status);
  expect((await read(base + '/user')).body).toEqual({ username: 'reader', displayName: 'Reader fixture' });
  expect((await read(base + '/users')).body.users).toEqual([{ username: 'reader', displayName: 'Reader fixture' }]);
  expect((await read(plan)).body).toEqual({});
  expect((await read(now)).body).toEqual({});
  expect((await read(now + '/drift')).body).toEqual({});
  expect((await read(plan + '/retro')).body).toBeNull();
  await read(plan + '/ceremony/unit_intention', plan + '/ceremony/{type}', 404);
  await read(base + '/schedule/json', base + '/schedule/{format}', 404);
  const before = f.snapshot();
  const reads = f.reads.length;
  await f.send('POST', plan, undefined, false).expect(401);
  await f.send('POST', plan + '?personId=person-c').expect(403);
  await f.send('GET', plan).set('test-home', 'foreign').expect(403);
  await f.send('POST', plan).set('test-home', 'foreign').expect(403);
  await f.send('POST', plan + '/purpose', { statement: 'Denied', username: 'other' }).expect(403);
  await f.send('GET', log + '/other/' + date).expect(403);
  await f.send('GET', log + '/dependent/' + date + '?personId=child').expect(403);
  expect(f.reads).toHaveLength(reads);
  expect(f.snapshot()).toEqual(before);
  await write('POST', plan, undefined, plan, 201);
  await write('POST', plan, undefined, plan, 409);
  const tracking = { source: 'manual', focus: 'pending', days: [0, 2, 6] };
  expect(f.compiled.openApi.components.schemas.LifeGoalTracking.properties.source.enum.slice().sort())
    .toEqual(Object.keys(GOAL_SOURCES).sort());
  const trackingSchema = f.compiled.openApi.paths[plan + '/{section}'].patch.requestBody.content['application/json'].schema;
  for (const input of [{ date, done: 'true' }, { tracking: { ...tracking, checkIns: [date] } }, { tracking, date, done: true }]) {
    expect(validateApiPayload(trackingSchema, { goalId: 'fixture-goal', ...input }, f.compiled.openApi)).not.toEqual([]);
  }
  await write('POST', plan + '/goals', { name: 'Invalid', tracking: { ...tracking, checkIns: [date] } }, plan + '/goals', 400);
  const goal = (await write('POST', plan + '/goals', { name: 'Fixture goal', why: 'Practice', milestone: 'First lesson', tracking }, plan + '/goals', 201)).body;
  expect(goal.tracking).toEqual({ ...tracking, checkIns: [] });
  const patchGoal = (payload, status = 200) =>
    write('PATCH', plan + '/goalTracking?username=reader', { goalId: goal.id, ...payload }, plan + '/{section}', status);
  await patchGoal({ goalId: 'missing', tracking }, 404);
  await patchGoal({ date, done: 'true' }, 400);
  await patchGoal({ date, done: true });
  await patchGoal({ date, done: true });
  expect(f.plans.load('reader').goals[0].tracking.checkIns).toEqual([date]);
  await patchGoal({ tracking: { ...tracking, source: 'school', sourceId: 'math' } });
  expect(f.plans.load('reader').goals[0].tracking).toEqual({ ...tracking, source: 'school', sourceId: 'math', checkIns: [date] });
  const exercise = { source: 'exercise', target: 30, focus: 'always', days: [1, 3] };
  await patchGoal({ tracking: exercise });
  await patchGoal({ date, done: false }, 400);
  const saved = { ...exercise, checkIns: [date] };
  expect((await read(plan + '/goals')).body.goals[0].tracking).toEqual(saved);
  expect((await read(plan + '/goals/' + goal.id, plan + '/goals/{goalId}')).body.tracking).toEqual(saved);
  const value = (await write('POST', plan + '/values', { name: 'Learning', description: 'Fixture value' }, plan + '/values', 201)).body;
  const second = (await write('POST', plan + '/values', { name: 'Health' }, plan + '/values', 201)).body;
  await write('POST', plan + '/values/reorder', { valueId: second.id, neighborId: value.id, direction: 'up' });
  await write('POST', plan + '/values/reorder', { valueId: 'missing', neighborId: value.id, direction: 'up' }, plan + '/values/reorder', 409);
  await write('POST', plan + '/values/reorder', { valueId: second.id, neighborId: value.id, direction: 'left' }, plan + '/values/reorder', 400);
  await write('POST', plan + '/purpose', { statement: 'Fixture purpose' }, plan + '/purpose', 201);
  const belief = (await write('POST', plan + '/beliefs', { if_hypothesis: 'Practice', then_outcome: 'Improve' }, plan + '/beliefs', 201)).body;
  const evidence = await write('POST', plan + '/beliefs/' + belief.id + '/evidence', { type: 'confirmation', note: 'Fixture observation', date }, plan + '/beliefs/{id}/evidence');
  expect(evidence.body.confidence).toBeCloseTo(0.55);
  await write('POST', plan + '/goals/' + goal.id + '/transition', { state: 'considered', reason: 'Reviewed' }, plan + '/goals/{goalId}/transition');
  await write('POST', plan + '/goals/' + goal.id + '/transition', { state: 'achieved' }, plan + '/goals/{goalId}/transition', 400);
  await write('PATCH', plan + '/cadence', { cycle: { duration: '7 days', alias: 'week' } });
  await write('PATCH', plan + '/purpose', { notes: 'Updated' }, plan + '/{section}');
  await write('PATCH', plan + '/unknown', { notes: 'Invalid' }, plan + '/{section}', 400);
  await write('PATCH', plan + '/ceremonies/unit_intention', { enabled: true }, plan + '/ceremonies/{type}');
  await write('POST', plan + '/ceremony/unit_intention/complete', { intention: 'Practice' }, plan + '/ceremony/{type}/complete');
  await write('POST', plan + '/feedback', { type: 'observation', text: 'Fixture observation', related_goals: [goal.id] });
  const refreshed = await write('POST', now + '/drift/refresh', undefined);
  expect(f.metrics.getHistory('reader')).toHaveLength(1);
  expect(refreshed.body).toEqual(f.metrics.getLatest('reader'));
  expect(f.plans.load('reader').purpose.statement).toBe('Fixture purpose');
  expect((await read(plan)).body.goals[0].tracking).toEqual(saved);
  expect(f.plans.load('reader').values.map(v => v.id)).toEqual([second.id, value.id]);
  expect(f.ceremonyStore.getRecords('reader')).toHaveLength(1);
  const cases = [
    [base + '/health'], [base + '/user'], [base + '/users'],
    [log + '/reader/' + date, log + '/{username}/{date}'], [log + '/person-a/' + date + '/location', log + '/{username}/{date}/location'],
    [log + '/reader/range?start=' + date + '&end=' + date, log + '/{username}/range'],
    [log + '/reader/scope/month?at=2026-01', log + '/{username}/scope/{scope}'],
    [log + '/reader/category/health?start=' + date + '&end=' + date, log + '/{username}/category/{category}'],
    [log + '/sources'], [now], [now + '/drift'], [now + '/drift/history'], [plan],
    [plan + '/beliefs'], [plan + '/cadence'], [plan + '/ceremony/unit_intention', plan + '/ceremony/{type}'],
    [plan + '/feedback'], [plan + '/goals?state=considered', plan + '/goals'], [plan + '/goals/' + goal.id, plan + '/goals/{goalId}'],
    [plan + '/retro'], [base + '/schedule/json', base + '/schedule/{format}'],
  ];
  const stored = f.snapshot();
  for (const [path, template = path] of cases) {
    await read(path, template);
    await f.invoke('HEAD', path, template);
  }
  const day = (await read(log + '/reader/' + date, log + '/{username}/{date}')).body;
  const range = (await read(log + '/reader/range?start=' + date + '&end=' + date, log + '/{username}/range')).body;
  const calendar = day.sources.calendar;
  expect(calendar[1]).toMatchObject({ time: null, endTime: null, duration: null, allday: true, description: null, location: null });
  expect(calendar[0]).toMatchObject({ description: null, location: null });
  expect(range.days[date].sources.calendar).toEqual(calendar);
  const filtered = (await read(log + '/reader/category/calendar?start=' + date + '&end=' + date, log + '/{username}/category/{category}')).body;
  expect(filtered.days[date].sources).toEqual({ calendar });
  expect(day.sources.shopping.receipts[0].orderId).toBeNull();
  expect(day.sources.strava[0].device).toBeNull();
  expect(day.sources.checkins[0]).toMatchObject({ category: null, address: null, city: null, state: null, shout: null });
  expect(day.sources.reddit[0].body).toBeNull();
  expect(day.sources.todoist.completed[0].projectId).toBeNull();
  expect(day.sources.clickup.completed[0].projectId).toBeNull();
  for (const mode of ['dashboard', 'briefing', 'full']) await read(now + '?mode=' + mode, now);
  for (const type of ['unit_capture', 'cycle_retro', 'phase_review', 'season_alignment', 'era_vision']) {
    await read(plan + '/ceremony/' + type, plan + '/ceremony/{type}');
  }
  for (const format of ['ical', 'rss', 'xml']) {
    await read(base + '/schedule/' + format, base + '/schedule/{format}');
    await f.invoke('HEAD', base + '/schedule/' + format, base + '/schedule/{format}');
  }
  const location = await read(log + '/reader/' + date + '/location', log + '/{username}/{date}/location');
  expect(location.headers['cache-control']).toContain('no-store');
  expect(location.body.waypoints.map(w => w.placeName)).toEqual(['reader location', 'Saved place']);
  expect(location.body.waypoints[0].durationSeconds).toBe(3600);
  f.state.locationMode = 'unavailable';
  const fallback = await read(log + '/reader/' + date + '/location', log + '/{username}/{date}/location');
  expect(fallback.body.mapUnavailable).toBe(true);
  expect(fallback.body.waypoints).toEqual([{ id: 'saved', placeName: 'Saved place', arrivalAt: date + 'T02:00:00.000Z',
    departureAt: date + 'T03:00:00.000Z', latitude: 1, longitude: 2, durationSeconds: 3600, time: '2:00 AM' }]);
  f.state.locationMode = 'ok';
  await read(log + '/reader/2026-02-30', log + '/{username}/{date}', 400);
  await read(log + '/reader/invalid/location', log + '/{username}/{date}/location', 400);
  await read(log + '/reader/scope/invalid', log + '/{username}/scope/{scope}', 400);
  await read(log + '/reader/range', log + '/{username}/range', 400);
  await read(base + '/schedule/invalid', base + '/schedule/{format}', 400);
  await read(plan + '/goals/missing', plan + '/goals/{goalId}', 404);
  const missingLocationIdentity = await f.send('GET', log + '/reader/' + date + '/location').set('test-no-user', '1').expect(401);
  f.validate('GET', log + '/{username}/{date}/location', missingLocationIdentity);
  expect(f.snapshot()).toEqual(stored);
  const beforeDenied = f.reads.length;
  await f.send('GET', plan + '?personId=child').expect(403);
  await f.send('HEAD', plan + '?personId=child').expect(403);
  expect(f.reads).toHaveLength(beforeDenied);
  f.allowGuardianHistory();
  const delegated = await read(plan + '?personId=child', plan);
  expect(delegated.body.purpose.statement).toBe('Dependent fixture purpose');
  const delegatedLocation = await read(log + '/child/' + date + '/location?personId=child', log + '/{username}/{date}/location');
  expect(delegatedLocation.body.waypoints[0].placeName).toBe('dependent location');
  const boundary = f.reads.length;
  await f.send('GET', log + '/other/' + date + '?personId=child').expect(403);
  await f.send('POST', plan + '/purpose?personId=child', { statement: 'Denied guardian write' }).expect(403);
  await f.send('PATCH', plan + '/goalTracking?personId=child', { goalId: goal.id, tracking }).expect(403);
  f.member.roles = ['member'];
  await f.send('GET', plan + '?personId=child').expect(403);
  f.state.live = false;
  await write('POST', plan + '/feedback', { text: 'Denied' }, plan + '/feedback', 401);
  await read(plan, plan, 401);
  f.state.live = true;
  f.state.policyAvailable = false;
  await read(plan, plan, 503);
  await write('POST', plan + '/feedback', { text: 'Denied' }, plan + '/feedback', 503);
  f.state.policyAvailable = true;
  const writeGrantIndex = f.grants.findIndex(grant => grant.action === 'life.write');
  const [writeGrant] = f.grants.splice(writeGrantIndex, 1);
  await write('POST', plan + '/feedback', { text: 'Denied' }, plan + '/feedback', 403);
  f.grants.push(writeGrant);
  expect(f.reads).toHaveLength(boundary);
  expect(f.snapshot()).toEqual(stored);
  f.lifePlanOperations.authoring = null;
  await write('POST', plan + '/purpose', { statement: 'Unavailable' }, plan + '/purpose', 501);
  f.lifePlanOperations.feedback = null;
  await read(plan + '/feedback', plan + '/feedback', 501);
  await write('POST', plan + '/feedback', { text: 'Unavailable' }, plan + '/feedback', 501);
  expect(f.snapshot()).toEqual(stored);
  const schema = f.compiled.openApi.paths[plan + '/ceremonies/{type}'].patch.requestBody.content['application/json'].schema;
  expect(validateApiPayload(schema, { enabled: 'true' }, f.compiled.openApi)).not.toEqual([]);
});

it('keeps a Life review with the person it belongs to, from draft to follow-up', journeyOptions, async ({ onTestFinished }) => {
  const f = await lifeFixture(onTestFinished);
  const reviews = base + '/reviews';
  const post = (step, payload, status = 200) => f.invoke('POST', reviews + step, reviews + step, payload, status);
  const list = async () => (await f.invoke('GET', reviews)).body.reviews;
  const period = { start: '2025-12-01', end: '2025-12-31', zone: 'UTC' };
  const before = f.snapshot();
  await f.send('POST', reviews, { question: 'Denied', period }, false).expect(401);
  await f.send('POST', reviews + '?personId=child', { question: 'Denied', period }).expect(403);
  await f.send('GET', reviews).set('test-home', 'foreign').expect(403);
  f.allowGuardianHistory();
  await f.invoke('GET', reviews + '?personId=child', reviews, undefined, 403);
  f.allowGuardianHistory('life.reviews.read');
  await f.invoke('GET', reviews + '?personId=child', reviews, undefined, 404);
  expect(f.snapshot()).toEqual(before);
  expect(await list()).toEqual([]);
  await post('', { question: 'What mattered?' }, 400);
  let { review } = (await post('', { question: 'What mattered?', period }, 201)).body;
  const step = async (name, extra = {}, status = 200) => {
    const { body } = await post(name, { id: review.id, revision: review.revision, ...extra }, status);
    if (body.review) review = body.review;
    return body;
  };
  expect(review).not.toHaveProperty('ownerKey');
  for (const name of ['/load', '/save', '/moments', '/seal', '/followup']) {
    await post(name, { id: 'f'.repeat(32), revision: 1 }, 404);
  }
  await step('/moments', {}, 409);
  await step('/save', { revision: 'one' }, 400);
  await step('/save', { memory: ['A walk in the snow'] });
  expect((await step('/moments')).ranking).toBe('fallback');
  expect(f.reads.filter(([kind]) => kind === 'review')).toEqual([['review', 'reader']]);
  expect((await post('/load', { id: review.id })).body.review).toEqual(review);
  await step('/followup', { saw: 'Denied' }, 409);
  const decision = { kind: 'keep', text: 'Walk more', goalId: 'walk-daily' };
  await step('/save', { decisions: [decision], letter: { text: 'Keep walking.' } });
  await step('/seal');
  await step('/save', { letter: { text: 'Too late' } }, 409);
  expect((await list())[0]).toMatchObject({ id: review.id, status: 'sealed' });
  expect((await f.invoke('GET', reviews + '/due')).body).toEqual({ due: false });
  f.state.reviewAt = Date.parse('2026-03-01T12:00:00.000Z');
  expect((await f.invoke('GET', reviews + '/due')).body).toEqual({ due: true });
  await step('/followup', { saw: 'The walks helped.', affectedDay: 'Yes', worthIt: 'yes', specific: true, repeat: false });
  const reopened = (await post('/load', { id: review.id })).body.review;
  expect(reopened.decisions).toMatchObject([decision]);
  expect(reopened.followUp).toMatchObject({ specific: true, repeat: false });
  for (const path of [reviews, reviews + '/due']) await f.invoke('HEAD', path);
  const [grant] = f.grants.splice(f.grants.findIndex(row => row.action === 'life.reviews.write'), 1);
  const stored = f.snapshot();
  await post('', { question: 'Denied', period }, 403);
  f.grants.push(grant);
  f.state.live = false;
  await f.invoke('GET', reviews, reviews, undefined, 401);
  expect(f.snapshot()).toEqual(stored);
});

it('separates private review reads, including POST load, from changes and general Life access', journeyOptions, async ({ onTestFinished }) => {
  const f = await lifeFixture(onTestFinished);
  expect(foundationGrants().some(grant => grant.action.startsWith('life.reviews.'))).toBe(false);
  const reviews = base + '/reviews';
  const post = (step, payload, status = 200) => f.invoke('POST', reviews + step, reviews + step, payload, status);
  const period = { start: '2025-01-01', end: '2026-01-01', zone: 'UTC' };
  const input = { question: 'A private question', period };
  const { review } = (await post('', input, 201)).body;
  const stored = f.snapshot();
  const { id, revision } = review;
  const [read] = f.grants.splice(f.grants.findIndex(row => row.action === 'life.reviews.read'), 1);
  for (const path of [reviews, reviews + '/due']) {
    await f.invoke('GET', path, path, undefined, 403);
    await f.invoke('HEAD', path, path, undefined, 403);
  }
  expect((await post('/load', { id }, 403)).text).not.toContain(input.question);
  const [write] = f.grants.splice(f.grants.findIndex(row => row.action === 'life.reviews.write'), 1);
  await post('', input, 403);
  await post('/load', { id }, 403);
  await f.invoke('GET', plan);
  f.grants.splice(0, f.grants.length, read);
  expect((await post('/load', { id })).body.review).toEqual(review);
  expect((await f.invoke('GET', reviews)).body.reviews[0].id).toBe(id);
  for (const path of ['', '/save', '/moments', '/seal', '/followup']) {
    await post(path, path ? { id, revision, question: 'Refused' } : input, 403);
  }
  await f.invoke('GET', plan, plan, undefined, 403);
  expect(f.snapshot()).toEqual(stored);
  f.grants.push(write);
  expect((await post('/save', { id, revision, question: 'Updated' })).body.review.question).toBe('Updated');
});
