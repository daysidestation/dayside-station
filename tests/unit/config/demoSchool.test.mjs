import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import request from 'supertest';
import { parse, stringify } from 'yaml';
import { parseScanCode } from '../../../__backend/src/2_domains/scan/ScanCode.mjs';
import { VirtualLaserPrinterAdapter } from '../../../__backend/src/1_adapters/hardware/laser-printer/VirtualLaserPrinterAdapter.mjs';
import { YamlBookRepository } from '../../../__capabilities/book-catalog/server/adapters/persistence/YamlBookRepository.mjs';
import { YamlAcademicPeriodStore } from '../../../__app_modules/learning/school/server/adapters/persistence/YamlAcademicPeriodStore.mjs';
import { YamlMilestoneStore } from '../../../__app_modules/learning/school/server/adapters/persistence/YamlMilestoneStore.mjs';
import { YamlSchoolDatastore } from '../../../__app_modules/learning/school/server/adapters/persistence/YamlSchoolDatastore.mjs';
import { YamlTeacherNotes } from '../../../__app_modules/learning/school/server/adapters/persistence/YamlTeacherNotes.mjs';
import { SchoolService } from '../../../__app_modules/learning/school/server/application/SchoolService.mjs';
import { GetTeachers } from '../../../__app_modules/learning/school/server/application/usecases/GetTeachers.mjs';
import { GetTeacherToday } from '../../../__app_modules/learning/school/server/application/usecases/GetTeacherToday.mjs';
import { checkCourseBanks } from '../../../__app_modules/learning/school/cli/courseBanks.mjs';
import { createSchoolLearnerDirectory } from '../../../__app_modules/learning/school/server/composition/learner-directory.mjs';
import { createSchoolLifecycle } from '../../../__app_modules/learning/school/server/composition/schoolLifecycle.mjs';
import { isSchoolConfigured } from '../../../__app_modules/learning/school/server/composition/schoolConfigured.mjs';
import { createSchoolRouter } from '../../../__app_modules/learning/school/server/api/school.mjs';
import { createSchoolApiServices } from '../../../__app_modules/learning/school/server/composition/schoolApi.mjs';
import { createSchoolCatalog } from '../../../__app_modules/learning/school/server/composition/schoolCatalog.mjs';
import { createSchoolSurfaces } from '../../../__app_modules/learning/school/server/composition/schoolSurfaces.mjs';
import { createLearning } from '../../../__capabilities/learning/server/composition.mjs';
import { validateLesson } from '../../../__capabilities/learning/portable/lesson.mjs';
import { readContent } from '../../../tools/config/demo/content.mjs';
import { seedSchool } from '../../../tools/config/demo/school.mjs';
import { COURSES } from '../../../tools/config/demo/school-courses.mjs';
import { historyDates } from '../../../tools/config/demo/script.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TODAY = '2026-12-22';
const ZONE = 'America/New_York';
const noLogs = { info() {}, warn() {}, error() {}, debug() {}, child: () => noLogs };
const folders = [];

function render() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-school-'));
  folders.push(work);
  const dataDir = path.join(work, 'data');
  const values = path.join(work, 'demo.values');
  fs.writeFileSync(values, ['HOUSEHOLD_NAME=The Oyl House', `TIMEZONE=${ZONE}`, 'PUBLIC_HOST=dayside.example.com', 'LAN_HOST=192.0.2.20:3111', ''].join('\n'));
  const rendered = spawnSync('bash', [path.join(ROOT, 'tools/config/render-examples.sh'), path.join(ROOT, '__docs/configuration/demo/data'), dataDir, values], { encoding: 'utf8' });
  expect(rendered.stderr).toBe('');
  const profiles = parse(fs.readFileSync(path.join(dataDir, 'household/household.yml'), 'utf8')).users
    .map(id => parse(fs.readFileSync(path.join(dataDir, 'users', id, 'profile.yml'), 'utf8')));
  return { work, dataDir, mediaDir: path.join(work, 'media'), profiles, users: profiles.map(profile => ({ id: profile.username, name: profile.display_name })) };
}

const seed = (home, options = {}) => seedSchool({ dataDir: home.dataDir, mediaDir: home.mediaDir, today: TODAY, seed: 'demo', timeZone: ZONE, users: home.users, ...options });

function snapshot(folder) {
  return Object.fromEntries(fs.readdirSync(folder, { recursive: true }).sort()
    .filter(name => fs.statSync(path.join(folder, name)).isFile())
    .map(name => [name, fs.readFileSync(path.join(folder, name), 'base64')]));
}

/** The production School composition over the seeded files, at a chosen instant. */
async function openSchool(home, now = `${TODAY}T17:00:00.000Z`, { warm = true } = {}) {
  const clock = () => new Date(typeof now === 'function' ? now() : now);
  const household = relative => path.join(home.dataDir, 'household', relative);
  const config = parse(fs.readFileSync(household('school/school.yml'), 'utf8'));
  const profile = id => home.profiles.find(entry => entry.username === id) ?? null;
  const configService = {
    getDataDir: () => home.dataDir, getMediaDir: () => home.mediaDir, getHouseholdPath: household,
    getUserDir: id => path.join(home.dataDir, 'users', id), getUserProfile: profile, getTimezone: () => ZONE,
    getHouseholdAppConfig: (_household, app) => (app === 'school' ? config : null),
  };
  const roster = home.profiles.map(entry => ({ id: entry.username, name: entry.display_name, birthyear: entry.birthyear }));
  const userService = { getHouseholdRoster: () => roster, getProfile: profile };
  const datastore = new YamlSchoolDatastore({ configService });
  const schoolService = new SchoolService({ datastore, userService, logger: noLogs, now: () => clock().getTime() });
  if (warm) await schoolService.warmBanks({ force: true });
  const learnerDirectory = createSchoolLearnerDirectory({ userService, configService, householdId: null, logger: noLogs });
  const lifecycle = await createSchoolLifecycle({
    configService, householdId: null, schoolService, attemptDatastore: datastore, userService,
    eventBus: { broadcast() {}, subscribe: () => () => {} }, learnerDirectory,
    academicPeriods: new YamlAcademicPeriodStore({ configService, logger: noLogs }),
    bookGrants: { issue: () => 'test' }, resolveBook: { execute: async () => null },
    bookRepository: new YamlBookRepository({ configService, logger: noLogs }),
    clock, rng: () => 0.42, logger: noLogs,
  });
  expect(lifecycle.wired, lifecycle.reason).toBe(true);
  await lifecycle.stores.tokens.prune(); // School reads its codes while it starts; wait for that.
  const app = express();
  app.use(express.json());
  app.use('/lifecycle', lifecycle.router);
  const teacherDay = new GetTeacherToday({
    learnerDirectory, datastore, sessions: lifecycle.stores.sessions, reviewQueue: lifecycle.stores.reviewQueue,
    curriculum: lifecycle.stores.curriculum, bookLog: lifecycle.stores.bookLog, timezone: ZONE,
    planProjection: lifecycle.planProjection, getLearnerDayCompletion: lifecycle.getLearnerDayCompletion, clock, logger: noLogs,
  });
  return { config, configService, roster, datastore, schoolService, lifecycle, teacherDay, clock, api: request(app) };
}

/** School in a browser: the keypad, the quiz and the answers, over the real routes. */
function visit(school) {
  const { settleScreenQuiz } = school.lifecycle.useCases;
  const app = express();
  app.use(express.json());
  app.use('/self-service', school.lifecycle.selfServiceRouter);
  app.use(createSchoolRouter(createSchoolApiServices({ schoolService: school.schoolService, settleScreenQuiz, logger: noLogs })));
  const api = request(app);
  const post = async (url, body) => (await api.post(url).send(body)).body;
  return {
    type: code => post('/self-service/resolve', { code }),
    press: (code, action) => post('/self-service/act', { code, action }),
    /** Answer the quiz a card opened, giving a wrong answer to the named questions. */
    async takeQuiz({ effect }, wrong = [], fresh = false) {
      const opened = await post('/sessions', { userId: effect.learnerId, bankId: effect.bankId, mode: 'quiz', workSessionId: effect.sessionId, fresh });
      let last;
      for (const item of school.schoolService.getBank(effect.bankId).items) {
        const given = wrong.includes(item.id) ? item.choices.find(choice => choice !== item.answer) : item.answer;
        last = await post(`/sessions/${opened.sessionId}/answer`, { itemId: item.id, given });
      }
      return last;
    },
  };
}
const codesOf = role => readContent('school/codes').find(({ learner }) => learner === role).codes;

const { teachers, learners, preschoolers } = readContent('school/people');
const { learner1, learner2, preschooler1, teacher1, teacher2 } = Object.fromEntries([...teachers, ...learners, ...preschoolers].map(({ id, person }) => [id, person]));

describe('demo School', () => {
  let home;
  let counts;
  let school;

  beforeAll(async () => {
    home = render();
    counts = await seed(home);
    school = await openSchool(home);
  }, 120_000);
  afterAll(() => folders.forEach(folder => fs.rmSync(folder, { recursive: true, force: true })));

  it('routes every issued subject token to School', () => {
    const tokens = path.join(home.dataDir, 'household/school/runtime/tokens');
    const records = fs.readdirSync(tokens).filter(file => file.endsWith('.yml'))
      .map(file => ({ file, record: parse(fs.readFileSync(path.join(tokens, file), 'utf8')) }))
      .filter(({ record }) => record.tokenClass === 'subject_next');
    expect(records.length).toBeGreaterThan(0);
    for (const { file, record } of records) {
      const scan = parseScanCode(record.token);
      expect(scan.namespace).toBe('school');
      expect(scan.raw === record.token).toBe(true);
      expect(file === scan.body + '.yml').toBe(true);
      expect(school.config.learners).toContain(record.subject.learnerId);
      expect(home.users.some(user => user.id === record.subject.learnerId)).toBe(true);
    }
  });

  it('names two adult teachers and the learners', async () => {
    expect(isSchoolConfigured(school.config)).toBe(true);
    const result = await new GetTeachers({ teachers: () => school.config.teachers, roster: () => school.roster, clock: school.clock, logger: noLogs }).execute();
    expect(result.configured).toBe(true);
    expect(result.teachers.map(teacher => teacher.id)).toEqual([teacher1, teacher2]);
    expect(school.config.learners).toEqual([learner1, learner2, preschooler1]);
  });

  it('publishes four courses whose every question passes the course checks', async () => {
    const units = await school.lifecycle.stores.curriculum.listUnits();
    for (const course of COURSES) {
      expect(units.filter(unit => unit.courseId === course.id)).toHaveLength(course.lessons.length);
      const report = checkCourseBanks(path.join(home.dataDir, 'content/school', course.subject, course.id), { subject: course.subject, course: course.id });
      expect(report.errors).toEqual([]);
      expect(school.schoolService.getBank(course.lessons[0].bankId)?.items?.length).toBe(5);

    }
  });

  it('shows a term of finished days for every learner', async () => {
    for (const learnerId of [learner1, learner2, preschooler1]) {
      await school.lifecycle.termVerdicts.rebuild(learnerId);
      const { body, status } = await school.api.get(`/lifecycle/learners/${learnerId}/term`);
      expect(status).toBe(200);
      expect([body.from, body.to >= '2027-01-20']).toEqual(['2026-11-30', true]);
      const states = body.days.map(day => day.state);
      expect(states.filter(state => state === 'met').length).toBeGreaterThanOrEqual(14);
      expect(states.filter(state => state === 'unknown')).toEqual([]);
      expect(new Set(states).size).toBeGreaterThan(1);
    }
  });

  it('fills the teacher day', async () => {
    const day = await school.teacherDay.execute({ studyDay: TODAY, version: 'v2' });
    const learners = Object.fromEntries(day.learners.map(row => [row.learner?.id ?? row.learnerId ?? row.id, row]));
    expect(Object.keys(learners)).toEqual(expect.arrayContaining([learner1, learner2, preschooler1]));
    expect(learners[learner2].sessions.length).toBeGreaterThan(0);
  });

  it('opens the returned worksheet as a PDF', async () => {
    const [recent] = (await school.lifecycle.stores.sessions.listForLearner(learner1)).filter(row => !row.terminal);
    const rendered = await school.lifecycle.renderIssuedArtifact.execute({ artifactId: `${recent.sessionId}-sheet` });
    expect(Buffer.from(rendered.bytes).subarray(0, 4).toString()).toBe('%PDF');
    if (process.env.DEMO_PDF) fs.writeFileSync(process.env.DEMO_PDF, rendered.bytes);
  });

  it('has the latest worksheets in the simulated printer, and adds none while a server runs', async () => {
    const laser = () => new VirtualLaserPrinterAdapter({ captureDir: path.join(home.dataDir, 'household/school/artifacts/captures/laser'), logger: noLogs });
    const jobs = laser().listJobs();
    expect(jobs.length).toBeGreaterThan(1);
    expect(jobs.map(job => job.at)).toEqual(jobs.map(job => job.at).sort());
    expect((await laser().readJob(jobs[0].jobId)).pdf.subarray(0, 5).toString()).toBe('%PDF-');
    await seed(home, { serverRunning: true });
    await seed(home);
    expect(laser().listJobs()).toEqual(jobs);
  });

  it('keeps answers, a reading shelf, notes and goals', async () => {
    expect(school.datastore.readAttemptDay(learner1, '2026-12-15').length).toBe(5);
    const viaUseCase = await school.lifecycle.useCases.getBookShelf.execute({ learnerId: learner1 });
    expect(viaUseCase.items.map(item => item.status)).toEqual(expect.arrayContaining(['reading', 'finished']));
    expect(viaUseCase.items.every(item => item.title)).toBe(true);
    const options = { configService: school.configService, logger: noLogs };
    expect(new YamlTeacherNotes(options).list({ learnerId: learner1 }).length).toBeGreaterThan(1);
    expect(new YamlMilestoneStore(options).list()).toHaveLength(2);
    expect(counts.sessions).toBeGreaterThan(30);
  });

  it('gives each learner codes that open their work', async () => {
    const other = render();
    await seed(other);
    const open = await openSchool(other);
    const visitor = visit(open);
    const offered = {};
    for (const role of ['learner1', 'learner2']) {
      for (const [subject, code] of Object.entries(codesOf(role))) {
        const card = await visitor.type(code);
        expect(card, code).toMatchObject({ ok: true, subject });
        offered[code] = card.actions.map(action => action.kind).filter(kind => kind !== 'exit');
      }
    }
    // One returned quiz prints again and one opens on the screen, the waiting one waits, and today's science is done.
    expect(offered).toEqual({
      100001: ['print'], 100002: ['retry'], 100003: ['screen'], 100004: ['retry'], 100005: ['program'],
      200001: [], 200002: [], 200004: ['screen'], 200005: ['program'],
    });
  });

  // Four whole weeks: every script day, weekends, a month end and a year end.
  it.each([
    ...historyDates('2027-01-17').map(day => [day, `${day}T17:00:00.000Z`]),
    // Just after midnight on a Friday and a Saturday, and just before it on a Friday.
    ['2027-01-08', '2027-01-08T05:10:00.000Z'], ['2027-01-09', '2027-01-09T05:10:00.000Z'], ['2027-01-08', '2027-01-09T04:50:00.000Z'],
  ])('has a returned quiz that is retried and passed on the screen on %s at %s', async (today, now) => {
    const other = render();
    await seed(other, { today, now: new Date(now) });
    const open = await openSchool(other, now);
    const visitor = visit(open);
    const code = codesOf('learner1').language;
    const card = await visitor.type(code);
    expect(card).toMatchObject({ ok: true, learner: learner1, actions: [{ kind: 'retry', label: 'Answer on the screen' }, { kind: 'exit' }] });

    // The printed one waits beside it.
    const { math, science } = codesOf('learner1');
    const worksheets = [await visitor.type(math), await visitor.type(science)].flatMap(({ actions }) => actions.filter(({ kind }) => kind === 'retry'));
    expect(worksheets.map(({ label }) => label)).toEqual(['Print a fresh sheet']);

    const opened = await visitor.press(code, 'retry');
    expect(opened).toMatchObject({ outcome: 'mount', effect: { kind: 'bank', learnerId: learner1 } });
    expect((await visitor.takeQuiz(opened)).lesson).toMatchObject({ sessionId: opened.sessionId, percent: 100, passed: true });
    await vi.waitFor(async () => {
      const rows = (await open.lifecycle.stores.sessions.listForLearner(learner1)).filter(({ unitId }) => unitId === opened.effect.unitId);
      expect(rows).toHaveLength(2);
      const second = rows.find(({ sessionId }) => sessionId === opened.sessionId);
      const first = rows.find(({ sessionId }) => sessionId === second.remediationOf);
      expect([first.gradedPercent, second.gradedPercent, second.outcome.result]).toEqual([60, 100, 'passed']);
    }, { timeout: 10_000 });
    const day = await open.teacherDay.execute({ version: 'v2' });
    expect(day.learners.find(row => row.learnerId === learner1).sessions.map(({ sessionId }) => sessionId)).toContain(opened.sessionId);
    expect((await visitor.type(code)).sentence).toBe('You already did this today.');
  }, 60_000);

  it('shows the codes in the notes and on the agenda, every day', async () => {
    const other = render();
    await seed(other);
    for (const [today, now] of [[TODAY, `${TODAY}T17:00:00.000Z`], ['2026-12-26', '2026-12-26T17:00:00.000Z']]) {
      await seed(other, { today, now: new Date(now), serverRunning: true });
      const open = await openSchool(other, now);
      for (const [role, person] of [['learner1', learner1], ['learner2', learner2]]) {
        const [note, ...more] = new YamlTeacherNotes({ configService: open.configService, logger: noLogs }).list({ learnerId: person }).filter(row => row.note.includes('Your School codes'));
        expect(more).toEqual([]);
        expect(note.note.length).toBeLessThanOrEqual(240);
        for (const code of Object.values(codesOf(role))) expect(note.note).toContain(code);
        const printed = await open.lifecycle.useCases.previewAgenda.execute({ learnerId: person });
        expect(JSON.stringify(printed)).toContain(codesOf(role).language);
      }
    }
  }, 60_000);

  it('lets a visitor type a code, answer on the screen and see the result, day after day', async () => {
    const other = render();
    await seed(other);
    const code = codesOf('learner2').language;
    const first = await openSchool(other);
    const visitor = visit(first);
    const lesson = (await visitor.type(code)).title;
    const opened = await visitor.press(code, 'screen');
    expect(opened.outcome).toBe('mount');

    // Two wrong: not passed. Trying again right away is the lesson's second try.
    expect((await visitor.takeQuiz(opened, ['q1', 'q2'])).lesson).toMatchObject({ percent: 60, passingPercent: 80, passed: false });
    const again = await visitor.takeQuiz(opened, [], true);
    expect(again.lesson).toMatchObject({ percent: 100, passed: true });
    expect(again.lesson.sessionId).not.toBe(opened.effect.sessionId);
    await vi.waitFor(async () => expect((await visitor.type(code)).sentence).toBe('You already did this today.'), { timeout: 10_000 });
    // The result is written after the card changes.
    await vi.waitFor(async () => {
      const events = await first.lifecycle.stores.sessions.readEvents(again.lesson.sessionId);
      expect(events.find(event => event.type === 'outcome_recorded')).toMatchObject({ result: 'passed' });
    }, { timeout: 10_000 });

    // The refresh keeps the work and the used code, and tomorrow the code opens the next lesson.
    const tokens = path.join(other.dataDir, 'household/school/runtime/tokens');
    const used = snapshot(tokens);
    const tomorrow = '2026-12-23';
    await seed(other, { serverRunning: true });
    await seed(other, { today: tomorrow, now: new Date(`${tomorrow}T17:00:00.000Z`), serverRunning: true });
    expect(snapshot(tokens)).toEqual(used);
    const next = await openSchool(other, `${tomorrow}T17:00:00.000Z`);
    const card = await visit(next).type(code);
    expect(card.actions[0].kind).toBe('screen');
    expect(card.title).not.toBe(lesson);
  }, 60_000);

  it('has prepared lessons in every state, and a parent and a student can take them on', async () => {
    const other = render();
    await seed(other);
    const open = () => createLearning({
      rootDir: path.join(other.dataDir, 'content/learning/default'), providers: {}, log() {}, reportFailure() {},
      people: () => other.profiles.map(({ username, display_name: name }) => ({ active: true, person: { id: username, kind: 'member' }, display: { name } })),
    }).lessons;
    const lessons = open();
    const rows = await lessons.list();
    expect(Object.fromEntries(rows.map(row => [row.id, [row.student, row.status, row.due]]))).toEqual({
      'tying-a-bowline': [undefined, undefined, undefined], 'how-an-arrow-flies': ['robin', 'preparing', '2026-12-26'],
      'how-to-whistle': ['mickey', 'waiting', '2026-12-23'], 'spinach-in-a-pot': ['olive', 'preparing', '2026-12-28'],
    });
    expect((await lessons.workflow.mine({ id: 'olive' })).map(row => row.id)).toEqual(['spinach-in-a-pot']);
    for (const { id } of rows) expect(validateLesson(await lessons.getDraft(id)), id).toEqual([]);

    await lessons.workflow.submit('spinach-in-a-pot', { id: 'olive' }, 1);
    await lessons.publish('how-to-whistle', 2, { id: 'olive', roles: ['owner'] }, true);
    await seed(other, { today: '2026-12-23', now: new Date('2026-12-23T17:00:00.000Z'), serverRunning: true });
    const later = Object.fromEntries((await open().list()).map(row => [row.id, row]));
    expect(later['spinach-in-a-pot']).toMatchObject({ status: 'waiting', due: '2026-12-28' });
    expect(later['how-to-whistle'].status).toBe('approved');
    expect(later['how-an-arrow-flies'].due).toBe('2026-12-27');
  });

  it('tells a browser what School can show in it', async () => {
    const schoolCatalog = createSchoolCatalog({ configService: school.configService, logger: noLogs });
    expect(schoolCatalog.wired, schoolCatalog.reason).toBe(true);
    const { registry } = await createSchoolSurfaces({ schoolCatalog, dataDir: home.dataDir, logger: noLogs });
    const app = express().use(createSchoolRouter(createSchoolApiServices({ schoolService: school.schoolService, surfaceRegistry: registry, logger: noLogs })));
    const { status, body } = await request(app).get('/surfaces/profile?screen=browser');
    expect([status, body.surfaceId]).toEqual([200, 'screen-browser']);
  });

  it('writes nothing on a dry run', async () => {
    const other = render();
    const before = snapshot(other.work);
    expect(await seed(other, { dryRun: true })).toMatchObject({ courses: 4, learners: 3, returned: 2, waitingForReview: 1 });
    expect(snapshot(other.work)).toEqual(before);
  });

  it('reads the lessons right from the first request after a start, and again when a course is added', async () => {
    const other = render();
    await seed(other);
    // Two courses arrive after the server has listed the question banks.
    const shelf = path.join(other.dataDir, 'content/school');
    const parked = path.join(other.work, 'parked');
    fs.renameSync(shelf, parked);
    fs.mkdirSync(shelf);
    let now = Date.parse(`${TODAY}T17:00:00.000Z`);
    const early = await openSchool(other, () => now, { warm: false });
    const preview = open => open.lifecycle.agendaResource.previewData({ learnerId: learner2, learnerName: 'x', studyDay: TODAY, economy: false });
    const term = async (open) => {
      await open.lifecycle.termVerdicts.read(learner2);
      await new Promise((resolve) => { setTimeout(resolve, 1500); });
      return (await open.lifecycle.termVerdicts.read(learner2)).days;
    };
    await preview(early);
    expect((await term(early)).every(day => day.state === 'unknown')).toBe(true);
    fs.rmdirSync(shelf);
    fs.renameSync(parked, shelf);
    now += 60_000;
    await early.schoolService.warmBanks({ force: true });
    const cold = await openSchool(other, `${TODAY}T17:00:00.000Z`, { warm: false });
    expect(JSON.stringify(await preview(early))).toBe(JSON.stringify(await preview(cold)));
    expect(JSON.stringify(await preview(cold))).toContain('kitchen-garden-botany-01');
    expect((await term(early)).filter(day => day.state === 'met').length).toBeGreaterThan(12);
  }, 120_000);

  it('shows two believable past weeks for both learners', async () => {
    for (const learnerId of [learner1, learner2]) {
      await school.lifecycle.termVerdicts.read(learnerId);
      await new Promise((resolve) => { setTimeout(resolve, 1500); });
      const { days } = await school.lifecycle.termVerdicts.read(learnerId);
      const past = days.filter(day => day.studyDay >= '2026-12-08' && day.studyDay < TODAY);
      expect(past.every(day => day.state !== 'unknown')).toBe(true);
      expect(past.filter(day => day.state === 'met').length).toBeGreaterThanOrEqual(9);
    }
  }, 120_000);

  it('follows the clock through one day', async () => {
    const other = render();
    const at = async (hour) => {
      const now = `${TODAY}T${hour}:00:00.000-05:00`;
      await seed(other, { now: new Date(now) });
      const open = await openSchool(other, new Date(now).toISOString());
      const day = await open.teacherDay.execute({ studyDay: TODAY, version: 'v2' });
      const of = id => day.learners.find(row => row.learnerId === id);
      const agenda = async id => (await open.lifecycle.useCases.previewAgenda.execute({ learnerId: id })).sections.find(section => section.subject === 'english');
      return {
        sessions: of(learner2).sessions.length, firstReads: of(learner1).readingActivity.hasActivity, state: of(learner2).dayCompletion.state,
        stories: (await agenda(preschooler1)).progressLabel, storiesDone: (await agenda(preschooler1)).servedToday,
        waiting: (await open.api.get('/lifecycle/review')).body.items.length,
        returned: (await open.lifecycle.stores.sessions.listForLearner(learner1)).filter(row => !row.terminal).length,
      };
    };
    expect(await at('07')).toMatchObject({ sessions: 0, firstReads: false, state: 'incomplete', stories: '0 of 2 stories', waiting: 1, returned: 2 });
    expect(await at('13')).toMatchObject({ sessions: 1, firstReads: false, state: 'incomplete', stories: '1 of 2 stories', waiting: 1, returned: 2 });
    expect(await at('21')).toMatchObject({ sessions: 1, firstReads: true, state: 'complete', storiesDone: true, waiting: 1, returned: 2 });

    // Three visits come to the same thing as one in the evening.
    const evening = snapshot(other.dataDir);
    const single = render();
    await seed(single);
    expect(evening).toEqual(snapshot(single.dataDir));

    // Again with nothing new: not one file is touched.
    const times = () => Object.keys(evening).map(name => fs.statSync(path.join(other.dataDir, name)).mtimeMs);
    const before = times();
    expect(await seed(other)).toMatchObject({ written: 0, posters: 0 });
    expect(times()).toEqual(before);
  }, 120_000);

  it('never dates anything later than now', async () => {
    const other = render();
    await seed(other, { now: new Date(`${TODAY}T09:50:00.000-05:00`) });
    const now = `${TODAY}T14:50:00.000Z`;
    for (const folder of ['household/school/records', 'household/school/runtime', 'household/school/artifacts', `users/${learner2}/apps/school`]) {
      for (const text of Object.values(snapshot(path.join(other.dataDir, folder)))) {
        const written = Buffer.from(text, 'base64').toString().replace(/^accessCodeExpiresAt: .*$/m, ''); // The one date that lies ahead.
        for (const [stamp] of written.matchAll(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g)) expect(stamp <= now, stamp).toBe(true);
      }
    }
  });

  it('fills in the days between and keeps everything a visitor did', async () => {
    // A visitor settles the waiting answer, opens the retry, and changes some files.
    const [item] = (await school.api.get('/lifecycle/review')).body.items;
    expect(item.learnerId).toBe(learner2);
    const settled = await school.api.post(`/lifecycle/sessions/${item.sessionId}/review/${item.itemId}`).send({ verdict: 'correct', gradedBy: teacher1 });
    expect(settled.status).toBe(200);
    expect((await school.lifecycle.stores.sessions.listForLearner(learner2)).find(row => row.sessionId === item.sessionId).terminal).toBe(true);
    const [returned] = (await school.lifecycle.stores.sessions.listForLearner(learner1)).filter(row => !row.terminal);
    const agenda = await school.lifecycle.useCases.previewAgenda.execute({ learnerId: learner1 });
    const due = agenda.sections.find(section => section.next?.sessionId === returned.sessionId);
    expect(due.obligation.state).toBe('obligated');
    expect(due.next.remediation).toMatchObject({ held: false, depth: 0 });
    await school.lifecycle.useCases.openRemediation.execute({ sessionId: returned.sessionId });
    const file = relative => path.join(home.dataDir, relative);
    const read = relative => parse(fs.readFileSync(file(relative), 'utf8'));
    const edit = (relative, change) => fs.writeFileSync(file(relative), stringify(change(read(relative))));
    const notes = 'household/school/records/teacher-notes.yml';
    const shelf = `household/school/records/books/${learner1}.yml`;
    const attempts = `users/${learner1}/apps/school/attempts/2026-12-17.yml`;
    const [removed, changed] = read(notes).entries;
    edit(notes, ({ entries }) => ({ entries: [...entries.slice(1).map(entry => (entry.id === changed.id ? { ...entry, note: 'Changed' } : entry)), { ...changed, id: 'mine' }] }));
    edit(attempts, rows => [...rows, { ...rows[0], id: 'mine' }]);
    edit(shelf, value => ({ ...value, readings: value.readings.map(reading => (reading.status === 'reading'
      ? { ...reading, entries: [...reading.entries, { ...reading.entries.at(-1), id: 'mine', page: reading.entries.at(-1).page + 5 }] } : reading)) }));
    edit('household/school/school.yml', settings => ({ ...settings, teachers: [teacher2] }));
    const sessions = 'household/school/records/sessions/2026-12';
    const kept = [returned.sessionId, item.sessionId].map(id => [`${sessions}/${id}.yml`, fs.readFileSync(file(`${sessions}/${id}.yml`), 'utf8')]);

    await seed(home);
    await seed(home, { today: '2026-12-24' });
    for (const [name, text] of kept) expect(fs.readFileSync(file(name), 'utf8')).toBe(text);
    const after = read(notes).entries;
    expect(after.some(entry => entry.id === removed.id)).toBe(false);
    expect(after.find(entry => entry.id === changed.id).note).toBe('Changed');
    expect(after.filter(entry => entry.id === 'mine')).toHaveLength(1);
    expect(read(attempts).filter(row => row.id === 'mine')).toHaveLength(1);
    expect(read('household/school/school.yml').teachers).toEqual([teacher2]);
    const pages = read(shelf).readings.find(reading => reading.entries.some(entry => entry.id === 'mine')).entries;
    expect(pages.map(entry => entry.on)).toEqual(expect.arrayContaining(['2026-12-23', '2026-12-24']));
    expect(pages.map(entry => entry.page)).toEqual(pages.map(entry => entry.page).sort((a, b) => a - b));

    const later = await openSchool(home, '2026-12-25T02:00:00.000Z');
    const rows = await later.lifecycle.stores.sessions.listForLearner(learner1);
    expect(new Set(rows.map(row => row.sessionId)).size).toBe(rows.length);
    expect(rows.map(row => row.day)).toContain('2026-12-23');
    expect(rows.some(row => row.state === 'outcome_recorded' && row.sessionId.startsWith('demo-') && row.sessionId !== returned.sessionId)).toBe(true);
    expect((await later.api.get('/lifecycle/review')).body.items).toHaveLength(1);
  }, 120_000);

  it('still has both current stories and no leftovers a month on', async () => {
    const other = render();
    await seed(other);
    for (const today of ['2027-01-22', '2027-01-23', '2027-01-25']) await seed(other, { today });
    const single = render();
    await seed(single, { today: '2027-01-25' });
    const sessions = one => Object.keys(snapshot(path.join(one.dataDir, 'household/school/records/sessions')));
    expect(sessions(other)).toEqual(sessions(single));
    const later = await openSchool(other, '2027-01-26T02:00:00.000Z');
    expect((await later.api.get('/lifecycle/review')).body.items).toHaveLength(1);
    expect((await later.lifecycle.stores.sessions.listForLearner(learner1)).filter(row => !row.terminal)).toHaveLength(2);
    const { body } = await later.api.get(`/lifecycle/learners/${learner1}/term`);
    expect(body.today).toBe('2027-01-25');
  }, 120_000);
});
