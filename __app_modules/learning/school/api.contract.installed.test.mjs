import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
// The School routes that only a configured installation mounts: lifecycle,
// self-service, the device console, books, reading, debrief, gratitude and
// the calculator relay. Every route is really mounted and really called.
import { expect, it } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createReadingRouter } from './server/api/reading.mjs';
import { createSchoolBookScansRouter } from './server/api/schoolBookScans.mjs';
import { createSchoolBooksRouter } from './server/api/schoolBooks.mjs';
import { createSchoolCalcRouter } from './server/api/schoolCalc.mjs';
import { createSchoolDebriefRouter } from './server/api/schoolDebrief.mjs';
import { createSchoolGratitudeRouter } from './server/api/schoolGratitude.mjs';
import { createSchoolLifecycleRouter } from './server/api/schoolLifecycle.mjs';
import { createSchoolSelfServiceRouter } from './server/api/school.selfservice.mjs';
import { createSchoolVirtualDevicesRouter } from './server/api/schoolVirtualDevices.mjs';

const owner = '__app_modules/learning/school', base = '/api/v1/school';
const logger = { debug() {}, info() {}, warn() {}, error() {} };

/** Stands in for any service: every method exists, records its call and answers `{}`. */
function services(calls, name) {
  return new Proxy(async () => { calls.push(name); return {}; }, {
    get: (target, key) => key === 'then' || typeof key === 'symbol' ? target[key] : services(calls, `${name}.${key}`),
  });
}

async function installed() {
  const calls = [], any = name => services(calls, name);
  const gate = [];
  const teacherGate = { assert: ({ action }) => { gate.push(action); } };
  const noGrant = { verify: () => ({ ok: false }) };
  const lifecycle = Object.fromEntries(['practiceAssessments', 'resolveScanAction', 'lifecycleAgendaResource', 'lifecycleReadService',
    'lifecycleSyllabusService', 'getLearnerDayCompletion', 'getLearnerTerm', 'rebuildLearnerTerm', 'getPianoLessonGate', 'issueDirectLaunch',
    'issueSubjectCode', 'issueDocument', 'issueComposedWorksheet', 'dispatchMedia', 'recordMediaCompletion', 'submitPaperWork', 'gradeSubmission',
    'closeSessionOutcome', 'openRemediation', 'replaceRemediation', 'resolveReviewItem', 'reviewHeldCardScan', 'setAssignments', 'enrollLearner',
    'unenrollLearner', 'markSessionAbandoned', 'sweepAnswerSheets', 'recoverMisattributedWorksheet', 'replaceLostAnswerSheet',
    'createLostAnswerSheetTicket'].map(name => [name, any(name)]));
  const at = path => row => row.operation.includes(` ${base}/${path}`);
  const areas = ['lifecycle', 'self-service', 'devices', 'books', 'book-scans', 'reading', 'debrief', 'gratitude', 'calc'];
  const mount = app => {
    const use = (path, router) => app.use(`${base}/${path}`, router);
    const agenda = { previewAvailability: () => 'ready', issueAvailability: () => 'ready', issue: any('agenda.issue'), preview: any('agenda.preview'),
      render: async () => Buffer.from('png') };
    use('lifecycle', createSchoolLifecycleRouter({ ...lifecycle, lifecycleAgendaResource: agenda, logger }));
    use('self-service', createSchoolSelfServiceRouter(Object.fromEntries(['resolveAccessCode', 'runSelfServiceAction', 'acknowledgeSelfServiceMount',
      'mountReceiptIssuer', 'recordLessonCompanionProgress', 'readPrinterHealth', 'curriculum', 'issueSubjectNext',
      'resolveCompanionLearner'].map(name => [name, any(name)]))));
    use('devices', createSchoolVirtualDevicesRouter({ consoleOperations: any('devices'), logger }));
    use('books', createSchoolBooksRouter({ grants: noGrant, getBookShelf: any('books'), openBookShelfItem: any('books'),
      recordBookProgress: any('books'), onBookLogChanged: any('books'), logger }));
    use('book-scans', createSchoolBookScansRouter({ bookScans: any('bookScans'), openAtPanel: any('bookScans') }));
    use('reading', createReadingRouter({ readingService: any('reading') }));
    use('debrief', createSchoolDebriefRouter({ service: any('debrief'), grants: noGrant, teacherGate, audioStore: any('debrief'), logger }));
    use('gratitude', createSchoolGratitudeRouter({ service: any('gratitude'), grants: noGrant, teacherGate, audioStore: any('gratitude'), logger }));
    use('calc', createSchoolCalcRouter({ operations: any('calc'),
      authenticateIngress: (_req, res) => res.status(401).json({ error: 'relay token required' }) }));
  };
  const fixture = await routerFixture({ owner, partial: true, count: 188, mount, owned: row => areas.some(area => at(area)(row)) });
  const routes = fixture.compiled.operations.map(({ operationId, variant, operation, action }) => {
    const [method, path] = operation.split(' ');
    return { id: operationId + (variant ? '~' + variant : ''), method: method.toLowerCase(), path: path.replace(/:(\w+)/g, (_all, name) => /day/i.test(name) ? '2026-01-05' : 'sample'), operation, action: action ?? 'open' };
  });
  calls.length = 0; // Building a router may ask a service what it can do.
  return { ...fixture, calls, gate, routes };
}
const status = async (as, { method, path }) => (await as[method](path).send(method === 'get' || method === 'head' ? undefined : {})).status;

it('lets nobody in without a session or a grant, except the relay, which shows its own token', async () => {
  const { as, routes, calls } = await installed();
  for (const route of routes) {
    const relay = route.path.startsWith(`${base}/calc/`);
    expect(observeOutcome(route.id, 'invalid-context', await status(as(null), route)), route.operation).toBe(401);
    expect(observeOutcome(route.id, 'denied', await status(as('member'), route)), route.operation).toBe(relay ? 401 : 403);
  }
  expect(calls).toEqual([]);
}, 60_000);

it('gives a learner screen the panel routes, and never the grown-up console', async () => {
  const { as, routes, grant, calls } = await installed();
  grant('school.read'); grant('school.write'); grant('school.teacher.read'); grant('school.teacher.write');
  const staff = routes.filter(({ action }) => action.startsWith('school.teacher.'));
  for (const route of staff) expect(await status(as('member'), route), route.operation).toBe(403);
  expect(calls).toEqual([]);
  expect(staff.every(({ path }) => /\/(lifecycle|devices|debrief\/teacher|gratitude\/teacher)(\/|$)/.test(path))).toBe(true);
  const open = routes.filter(({ action }) => ['school.read', 'school.write'].includes(action)).map(({ operation }) => operation)
    .filter(operation => operation.includes('/lifecycle') && !operation.startsWith('HEAD'));
  expect(open.sort()).toEqual(['GET completion', 'GET piano-lesson-gate', 'GET term', 'GET agenda', 'GET agenda/preview']
    .map(row => row.replace(' ', ` ${base}/lifecycle/learners/:learnerId/`))
    .concat([`GET ${base}/lifecycle/practice-assessments`, `POST ${base}/lifecycle/practice-assessments/:unitId/print`,
      `POST ${base}/lifecycle/practice-assessments/:unitId/review`, `POST ${base}/lifecycle/scan`]).sort());
  await as('member').post(`${base}/lifecycle/scan`).send({ code: 'sample' });
  expect(calls).toContain('resolveScanAction.execute');
}, 60_000);

it('opens the console to a grown-up with the permission, one half at a time', async () => {
  const { as, routes, grant, revoke, gate } = await installed();
  const [reads, writes] = ['read', 'write'].map(kind => routes.filter(({ action }) => action === `school.teacher.${kind}`));
  expect(reads.length && writes.length).toBeTruthy();
  grant('school.teacher.read', 'admin');
  for (const route of reads) expect([401, 403], route.operation).not.toContain(await status(as('admin'), route));
  for (const route of writes) expect(await status(as('admin'), route), route.operation).toBe(403);
  // The School teacher check still runs behind the permission.
  expect(new Set(gate)).toEqual(new Set(['school.debrief.read', 'school.gratitude.read']));
  revoke('school.teacher.read', 'admin');
  for (const route of reads) expect(await status(as('admin'), route), route.operation).toBe(403);
}, 60_000);

it('keeps debrief, gratitude and books behind their launch as well as the permission', async () => {
  const { as, routes, grant, calls } = await installed();
  grant('school.read'); grant('school.write');
  const launched = routes.filter(({ path, action }) => /\/(debrief|gratitude|books)\//.test(path) && !action.startsWith('school.teacher.'));
  expect(launched.length).toBeGreaterThan(10);
  for (const route of launched) expect([400, 403], route.operation).toContain(await status(as('member'), route));
  expect(calls).toEqual([]);
}, 60_000);

it('says a debrief cannot be clarified while the AI is out, to a learner who may ask', async () => {
  const service = { clarify: async () => { throw Object.assign(new Error('The AI is still unavailable.'), { name: 'DebriefError', status: 503 }); } };
  const { as, grant } = await routerFixture({ owner, partial: true, count: 17, owned: row => row.operation.includes(` ${base}/debrief`),
    mount: app => app.use(base + '/debrief', createSchoolDebriefRouter({ service, grants: { verify: () => ({ ok: true }) },
      teacherGate: { assert() {} }, audioStore: null, logger })) });
  grant('school.write');
  observeOutcome('school.debrief.learnerId.day.day.clarify.post', 'unavailable',
    await as('member').post(base + '/debrief/reader/day/2026-01-05/clarify').send({ text: 'What was the second one?' }).expect(503));
}, 60_000);
