// @vitest-environment node
import { createAuthorization } from '../../../../__capabilities/authorization/server/public.mjs';
import { createHealthDashboardRouter } from '../../../../__app_modules/wellness/health/server/api/routers/health-dashboard.mjs';
import { createLifelogRouter } from '../../../../__capabilities/lifelog/server/api/lifelog.mjs';
import { expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createFoundationActionCatalog, foundationGrants } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { resolveScope } from '#domains/access/services/HouseholdResolution.mjs';
import { sensitiveBrowserAccess } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { ScopedPersonData } from '#adapters/auth/ScopedPersonData.mjs';
import health from '../../../../__app_modules/wellness/health/server/api/routers/health.mjs';
import nutrition from '../../../../__app_modules/wellness/health/server/api/routers/nutrition.mjs';
import life from '../../../../__app_modules/personal/life/server/api/life.mjs';
import { JournalistApiService } from '../../../../__app_modules/personal/journalist/server/application/JournalistApiService.mjs';
import { ExportJournalMarkdown } from '../../../../__app_modules/personal/journalist/server/application/usecases/ExportJournalMarkdown.mjs';
import { YamlJournalEntryRepository } from '../../../../__app_modules/personal/journalist/server/adapters/persistence/YamlJournalEntryRepository.mjs';
import journalist from '../../../../__app_modules/personal/journalist/server/api/journalist.mjs';
import feed from '../../../../__app_modules/media/feed/server/api/feed.mjs';
import { createTriageRouter } from '../../../../__app_modules/personal/triage/server/api/triageRouter.mjs';

it('Partition personal applications', async () => {
  const catalog = createFoundationActionCatalog();
  const members = ['primary', 'secondary'].map(householdId => ({
    householdId, personId: householdId + 'id', accountId: householdId + 'account', storageKey: householdId + 'key',
    alias: 'alex', active: true, roles: ['member', 'guardian'], revision: 1,
  }));
  let member = members[0];
  const grants = foundationGrants();
  const child = { ...members[1], personId: 'child', storageKey: 'childkey', accountId: null };
  let guardian = false;
  const directory = {
    storageOwner: (home, key) => members.find(m => m.householdId === home && m.storageKey === key),
    forAccount: (home, id) => members.find(m => m.householdId === home && m.accountId === id),
    isGuardian: (home, actor, subject) => guardian && home === 'secondary' && actor === member.personId && subject === child.personId,
    member: (home, id) => members.find(m => m.householdId === home && m.personId === id),
  };
  const rows = new Map();
  const readStrict = vi.fn((path, key) => ({ messages: [{ content: key + ' entry', timestamp: '2026-12-12T00:00:00' }] }));
  const personData = new ScopedPersonData({ directory, userData: { readStrict }, ownsStorageKey: (h, k) => members.some(m => m.householdId === h && m.storageKey === k) });
  const accessService = new AccessService({ catalog, memberships: directory, clock: () => 1,
    policies: { read: () => ({ revision: 1, grants }) } });
  const app = express().use(express.json(), (req, res, next) => {
    const { householdId, accountId } = member;
    req.householdId = householdId;
    if (req.get('X-Dayside-Device')) return next();
    req.user = { sub: member.personId, sid: 'session' };
    req.authIdentity = { householdId, membership: member, session: { id: 'session' },
      actor: { kind: 'account', id: accountId }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 10 }] };
    next();
  }, sensitiveBrowserAccess({
    scopedAuth: { catalog, accessService, authorization: ports => createAuthorization({ catalog, accessService, ...ports }), directory, personData, resolveScope: input => resolveScope(input,
      id => members.find(m => m.personId === id)?.householdId), routes: { now: () => 1, enabledFor: () => true, isCurrent: () => true } },
    browserCutover: { surface: () => ({ enabledFor: () => false }) },
  }));
  const photo = vi.fn();
  const foreign = vi.fn(() => ({}));
  app.use('/health-dashboard', createHealthDashboardRouter({ dashboardService: { getForDate: foreign, getToday: foreign, deleteForDate: foreign } }));
  app.use('/lifelog', createLifelogRouter({ aggregator: { aggregate: foreign } }));
  const date = '2026-12-16';
  const metric = { date, nutrition: { calories: 123 }, steps: 456, workouts: [], getWorkoutSummary: () => ({}) };
  const metrics = () => ({ [date]: metric });
  app.use('/health', health({ logger: {},
    healthService: { execute: metrics, getHealthForDate: () => metric, getHealthForRange: metrics },
    dashboardService: { execute: () => ({ today: metric, history: { daily: [metric], weekly: [metric], monthly: [metric] } }) },
    longitudinalService: { aggregate: () => ({ daily: [{ steps: 456, protein: 42, calorieBalance: 23 }], weekly: [] }) },
    healthOperations: { dashboardContext: key => rows.get(key) ?? {} }, photoStore: { resolvePath: photo },
    savedMealsService: { create: (meal, key) => ({ ...meal, key }) } }));
  app.use('/nutrition', nutrition({ nutritionOperations: {
    logFood(key, date, entry) { rows.set(key, entry); return entry; },
    readLog: key => rows.get(key),
  } }));
  app.use('/life', life({ lifeApi: { isKnownUser: () => true, user: key => ({ key }) } }));
  app.use('/triage', createTriageRouter({ isKnownUser: () => true, session: { session: data => data } }));
  const resolveConversationId = key => key === 'secondarykey' ? 'telegram:b1_c2' : 'telegram:b1_c1';
  const submit = vi.fn(() => ({ kind: 'accepted' }));
  const text = { available: () => true, deviceAllowed: (device, key) => device === 'fleet:phone' && key === 'secondarykey',
    conversationFor: resolveConversationId, admission: () => ({ allowed: true }), submit };
  const journalEntryRepository = new YamlJournalEntryRepository({ dataService: {} });
  const exportJournal = new ExportJournalMarkdown({ journalEntryRepository, logger: {} });
  app.use('/journalist', journalist(new JournalistApiService({ exportJournal, resolveConversationId }),
    { logger: {}, quickInput: { text } }));
  app.use('/feed', feed({ feedReaderService: { getCategories: key => [key] }, headlineService: {}, feedAssemblyService: {},
    feedContentService: {}, feedPrincipalResolver: {}, feedReaderTimelineService: {}, feedScrollSessionService: {} }));
  const browser = request.agent(app);
  const log = '/nutrition/logs/2026-12-16';
  await browser.post(log).send({ meal: 'first' }).expect(200);
  const first = await browser.get(log).expect(200, { meal: 'first' });
  member = members[1];
  await browser.get(log).set('If-None-Match', first.headers.etag).expect(404);
  await browser.post(log).send({ meal: 'second' }).expect(200);
  await browser.get('/health/context').expect('Cache-Control', /no-store/).expect(200, { meal: 'second' });
  await browser.get('/life/user').expect(200, { key: member.storageKey });
  await browser.get('/feed/reader/categories').expect(200, [member.storageKey]);
  await browser.get('/triage/session').expect(200, { username: member.storageKey });
  for (const path of [log + '?hid=primary', '/life/log/primarykey/range', '/health-dashboard/primarykey', '/lifelog/aggregate/primarykey/2026-12-16', '/journalist/journal?chatId=foreign',
    '/feed/data/export?username=alex', '/triage/log?username=primarykey', '/health/context?personId=primaryid',
    '/health/nutrition/photos/photo?userId=primarykey']) await browser.get(path).expect(403);
  await browser.post(log).send({ username: 'primarykey' }).expect(403);
  await browser.post('/health/nutrition/meals').send({ name: 'lunch', items: [] })
    .expect(200, { meal: { name: 'lunch', items: [], key: member.storageKey } });
  const intake = path => browser.post(path).set('X-Dayside-Input-Id', 'i1').type('text').send('note');
  await intake('/journalist/text?user=secondarykey').set('X-Dayside-Device', 'fleet:phone').expect(200);
  await intake('/journalist/text?user=primarykey').set('X-Dayside-Device', 'fleet:phone').expect(403);
  await intake('/journalist/text?user=secondarykey').set('X-Dayside-Device', 'fleet:unknown').expect(403);
  await intake('/journalist/text?user=secondarykey').set('X-Dayside-Device', 'fleet:phone')
    .set('Authorization', 'Bearer invalid').expect(401);
  await intake('/journalist/text').set('Authorization', 'Bearer synthetic').expect(200);
  expect(submit.mock.calls.map(([{ username }]) => username)).toEqual(['secondarykey', 'secondarykey']);
  const journal = await browser.get('/journalist/journal?chatId=telegram:b1_c2');
  expect(journal.status).toBe(200);
  expect(journal.text).toContain('secondarykey entry');
  expect(readStrict.mock.calls).toEqual([['lifelog/journalist/messages', 'secondarykey']]);
  await browser.get('/journalist/journal').expect(200, journal.text);
  grants.push(...['nutrition.history', 'nutrition.write'].map(action => ({ id: action, action, effect: 'deny',
    scope: 'self', grantee: { kind: 'person', id: member.personId } })));
  await browser.get('/health/nutrition/photos/ph_1').expect(403);
  await browser.post('/health/nutrition/meals').send({ name: 'test', items: [] }).expect(403);
  await browser.get('/health/context').expect(200);
  members.push(child);
  guardian = true;
  await browser.get('/life/user?personId=child').expect(403);
  grants.push({ id: 'guardian.history', grantee: { kind: 'person', id: member.personId },
    resource: { type: 'person', id: 'child' }, scope: 'household', action: 'life.history', effect: 'allow' });
  await browser.get('/life/user?personId=child').expect(200, { key: 'childkey' });
  await browser.get('/health/context?personId=child').expect(403);
  await browser.post(log + '?personId=child').send({ meal: 'third' }).expect(403);
  const grantHistory = action => grants.push({ id: 'guardian.' + action, grantee: { kind: 'person', id: member.personId },
    resource: { type: 'person', id: 'child' }, scope: 'household', action, effect: 'allow' });
  grantHistory('health.history');
  const aggregate = path => browser.get('/health/' + path).query({ personId: 'child' }).expect(200);
  for (const path of ['daily', 'date/' + date, `range?start=${date}&end=${date}`, 'dashboard', 'longitudinal']) {
    const result = await aggregate(path);
    expect(result.text).toContain('"steps":456');
    expect.soft(result.text).not.toMatch(/"(nutrition|protein|calorieBalance)":/);
  }
  grantHistory('nutrition.history');
  expect((await aggregate('daily')).body.data[date].nutrition).toEqual(metric.nutrition);
  expect((await aggregate('date/' + date)).body.data.nutrition).toEqual(metric.nutrition);
  guardian = false;
  await browser.get('/life/user?personId=child').expect(403);
  expect(photo).not.toHaveBeenCalled();
  expect(foreign).not.toHaveBeenCalled();
  expect([...rows.entries()]).toEqual([['primarykey', { meal: 'first' }], ['secondarykey', { meal: 'second' }]]);
});
