/** A student finds a quiz that was sent back, tries it again, and the teacher sees the same try. */
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from 'vitest';
import express from 'express';
import { parse, stringify } from 'yaml';
import fs from 'node:fs';
import path from 'node:path';
import { TODAY, ZONE, at, browserApi, copyOf, openHousehold, quiet, seedHouseholdAt } from '../../../_lib/demoStories.mjs';
import { routerFixture } from '../../../_lib/api-contract/routerFixture.mjs';
import { readContent } from '../../../../tools/config/demo/content.mjs';
import { earnedSoFar } from '../../../../tools/config/demo/household/earned.mjs';
import { storyOf } from '../../../../tools/config/demo/moments.mjs';
import { YamlBookRepository } from '../../../../__capabilities/book-catalog/server/adapters/persistence/YamlBookRepository.mjs';
import { YamlAcademicPeriodStore } from '../../../../__app_modules/learning/school/server/adapters/persistence/YamlAcademicPeriodStore.mjs';
import { YamlSchoolDatastore } from '../../../../__app_modules/learning/school/server/adapters/persistence/YamlSchoolDatastore.mjs';
import { SchoolService } from '../../../../__app_modules/learning/school/server/application/SchoolService.mjs';
import { AdjustSessionGrade } from '../../../../__app_modules/learning/school/server/application/usecases/AdjustSessionGrade.mjs';
import { GetTeacherSession } from '../../../../__app_modules/learning/school/server/application/usecases/GetTeacherSession.mjs';
import { GetTeacherToday } from '../../../../__app_modules/learning/school/server/application/usecases/GetTeacherToday.mjs';
import { RecordCardScanOutcome } from '../../../../__app_modules/learning/school/server/application/documents/RecordCardScanOutcome.mjs';
import * as schoolErrors from '../../../../__app_modules/learning/school/server/domain/errors.mjs';
import { createSchoolLearnerDirectory } from '../../../../__app_modules/learning/school/server/composition/learner-directory.mjs';
import { createSchoolLifecycle } from '../../../../__app_modules/learning/school/server/composition/schoolLifecycle.mjs';
import { createSchoolApiServices } from '../../../../__app_modules/learning/school/server/composition/schoolApi.mjs';
import { createSchoolPrintScanConsumer } from '../../../../__app_modules/learning/school/server/composition/schoolPrintScanConsumer.mjs';
import { createSchoolRouter } from '../../../../__app_modules/learning/school/server/api/school.mjs';
import { createTeacherAuthorization } from '../../../../__app_modules/learning/school/server/teacher-runtime.mjs';

const { teachers: [{ person: TEACHER }, { person: SECOND_TEACHER }], learners: [{ person: STUDENT }, { person: OTHER }] } = readContent('school/people');
const codeOf = (role, subject) => readContent('school/codes').find(({ learner }) => learner === role).codes[subject];

/** Messages between the card reader, School and its screens. */
function messages() {
  const listeners = [];
  const sent = [];
  return {
    sent,
    subscribe(topic, listener) { listeners.push([topic, listener]); return () => {}; },
    broadcast(topic, message) { sent.push({ topic, ...message }); for (const [name, listener] of listeners) if (name === topic) listener(message); },
  };
}

/** What the card reader sends for one answer card. */
function readCard(marks) {
  return { source: 'omr-relay', event: 'sheet', id: 'virtual-omr', ts: new Date().toISOString(), columns: marks.length, markedColumns: marks.filter(Boolean).length, marks };
}

/** School over one household: the keypad, the quiz and the teacher's console. Printers and the card reader are pretend. */
async function openSchool({ configService, userService, householdId }) {
  const clock = () => new Date();
  const bus = messages();
  const datastore = new YamlSchoolDatastore({ configService });
  const schoolService = new SchoolService({ datastore, userService, logger: quiet, now: () => Date.now() });
  await schoolService.warmBanks({ force: true });
  const learnerDirectory = createSchoolLearnerDirectory({ userService, configService, householdId, logger: quiet });
  const lifecycle = await createSchoolLifecycle({
    configService, householdId, schoolService, attemptDatastore: datastore, userService, learnerDirectory,
    eventBus: bus,
    academicPeriods: new YamlAcademicPeriodStore({ configService, logger: quiet }),
    bookGrants: { issue: () => 'test' }, resolveBook: { execute: async () => null },
    bookRepository: new YamlBookRepository({ configService, logger: quiet }),
    clock, rng: () => 0.42, logger: quiet,
  });
  expect(lifecycle.wired, lifecycle.reason).toBe(true);
  await lifecycle.stores.tokens.prune();
  const { stores, useCases } = lifecycle;
  const { gate: teacherGate } = createTeacherAuthorization({ configService, userService, householdId, logger: quiet });
  createSchoolPrintScanConsumer({
    eventBus: bus, resolveCardScan: useCases.resolveCardScan, closeSessionOutcome: useCases.closeSessionOutcome,
    recordCardScanOutcome: new RecordCardScanOutcome({ datastore, sessions: stores.sessions, reviewQueue: stores.reviewQueue, openRemediation: useCases.openRemediation, logger: quiet }),
    printDocuments: stores.printDocuments, curriculum: stores.curriculum, logger: quiet,
  });
  const mount = (app) => app.use(express.json()).use('/api/v1/school/lifecycle', lifecycle.router)
    .use('/api/v1/school/self-service', lifecycle.selfServiceRouter)
    .use('/api/v1/school', createSchoolRouter(createSchoolApiServices({
      schoolErrors, schoolService, settleScreenQuiz: useCases.settleScreenQuiz, logger: quiet, teacherGate, learnerDirectory,
      getTeacherSession: new GetTeacherSession({
        sessions: stores.sessions, curriculum: stores.curriculum, issuedArtifacts: stores.issuedArtifacts, reviewQueue: stores.reviewQueue,
        worksheetInstances: stores.worksheetInstances, receiptReprints: false,
      }),
      adjustSessionGrade: new AdjustSessionGrade({
        sessions: stores.sessions, teacherGate, assignments: stores.assignments, worksheetInstances: stores.worksheetInstances,
        reviewQueue: stores.reviewQueue, curriculum: stores.curriculum, logger: quiet,
      }),
      getTeacherToday: new GetTeacherToday({
        learnerDirectory, datastore, sessions: stores.sessions, reviewQueue: stores.reviewQueue, curriculum: stores.curriculum, bookLog: stores.bookLog,
        timezone: ZONE, planProjection: lifecycle.planProjection, getLearnerDayCompletion: lifecycle.getLearnerDayCompletion, clock, logger: quiet,
      }),
    })));
  const call = browserApi(mount(express()));
  return {
    lifecycle, mount, bus, schoolService,
    post: (url, body) => call(`api/v1/school/${url}`, { method: 'POST', body }), get: (url) => call(`api/v1/school/${url}`),
  };
}

/** A person at the school screen, using only what is on it. */
function student(school) {
  const { bus, get, post, lifecycle, schoolService } = school;
  const press = (code, action) => post('self-service/act', { code, action });
  return {
    press,
    card: (code) => post('self-service/resolve', { code }),
    results: (person) => get(`users/${person}/results`),
    /** Fill in the printed worksheet and feed its answer card. The reader's answer is what the screen shows next. */
    async handIn(sessionId, filled) {
      const { id } = await lifecycle.stores.worksheetInstances.findBySession(sessionId);
      await lifecycle.virtualConsole.lookUpSheets();
      const from = bus.sent.length;
      bus.broadcast('omr', readCard(lifecycle.virtualConsole.fillIn(id, filled)));
      const heard = () => bus.sent.slice(from).find(({ event }) => event?.startsWith('scan-'));
      await vi.waitFor(() => expect(heard()).toBeTruthy(), { timeout: 20_000 });
      return heard();
    },
    /** Answer a quiz on the screen, getting the named questions wrong. */
    async takeQuiz({ learnerId, bankId, sessionId }, wrong = []) {
      const quiz = await post('sessions', { userId: learnerId, bankId, mode: 'quiz', workSessionId: sessionId, fresh: true });
      let last;
      for (const item of schoolService.getBank(bankId).items) {
        const given = wrong.includes(item.id) ? item.choices.find((choice) => choice !== item.answer) : item.answer;
        last = await post(`sessions/${quiz.sessionId}/answer`, { itemId: item.id, given });
      }
      return last;
    },
  };
}

export function schoolStory(story) {
  let house;
  let school;
  let desk;
  let retry;
  const SCIENCE = codeOf('learner1', 'science');
  const workOf = (person, lesson) => school.get(`lifecycle/learners/${person}/sessions`).then(({ sessions }) => sessions.filter(({ unitId }) => !lesson || unitId === lesson));
  const kinds = (card) => card.actions.map(({ kind }) => kind);
  beforeAll(async () => {
    vi.useFakeTimers({ now: at('17:10'), toFake: ['Date'] });
    house = await copyOf(story.home);
    school = await openSchool(house);
    desk = student(school);
  }, 60_000);
  afterAll(() => vi.useRealTimers());

  it('prints the missed questions again, and one marked card settles them for the student and the teacher', async () => {
    const card = await desk.card(SCIENCE);
    expect(card).toMatchObject({ learner: STUDENT, title: 'Stems', actions: [{ kind: 'retry', label: 'Print a fresh sheet' }, { kind: 'exit' }] });
    const [returned] = (await workOf(STUDENT, card.context.taxonomy.lesson.id));
    expect(returned).toMatchObject({ gradedPercent: 60, outcome: { result: 'needs_remediation' } });
    const before = await desk.results(STUDENT);
    const others = await workOf(OTHER);

    retry = (await desk.press(SCIENCE, 'retry')).sessionId;
    // Asking again reprints the same try.
    expect(kinds(await desk.card(SCIENCE))).toEqual(['print', 'exit']);
    expect((await desk.press(SCIENCE, 'print')).sessionId).toBe(retry);
    expect(await desk.handIn(retry)).toMatchObject({ event: 'scan-graded', learnerId: STUDENT, sessionId: retry, correctCount: 2, totalCount: 2, percent: 100, result: 'passed' });

    const seen = async () => {
      const work = await workOf(STUDENT, card.context.taxonomy.lesson.id);
      const { state, scores, assessment } = await school.get(`teacher/sessions/${retry}`);
      const [today] = (await school.get('teacher/day')).learners.filter(({ learnerId }) => learnerId === STUDENT);
      const results = await desk.results(STUDENT);
      return { work, state, scores, assessment, results, today: today.sessions.filter(({ sessionId }) => sessionId === retry) };
    };
    const after = await seen();
    // Two tries, the second one a retry of the first.
    expect(after.work.map(({ sessionId, gradedPercent, remediationOf }) => [sessionId, gradedPercent, remediationOf])).toEqual(expect.arrayContaining([
      [returned.sessionId, 60, null], [retry, 100, returned.sessionId],
    ]));
    expect(after.work).toHaveLength(2);
    // The student's answers are the ones the teacher sees marked, on the same two questions.
    const tried = after.results.filter((row) => !before.some(({ bankId }) => bankId === row.bankId));
    expect(tried).toMatchObject([{ quiz: { attempts: 2, correct: 2 }, items: { q4: { quizAttempts: 1, quizCorrect: 1 }, q5: { quizAttempts: 1, quizCorrect: 1 } } }]);
    expect(after.results).toHaveLength(before.length + 1);
    expect(after.state.attemptIds).toHaveLength(2);
    expect(after.scores.effective).toEqual({ percent: 100, correctCount: 2, totalCount: 2, missedItemIds: [] });
    expect(after.assessment.items.map(({ itemId, verdict }) => [itemId, verdict]).sort()).toEqual([['q4', 'correct'], ['q5', 'correct']]);
    expect(after.today).toMatchObject([{ effectiveScore: { percent: 100 }, outcome: { result: 'passed' }, remediation: { ofSessionId: returned.sessionId } }]);

    // The same card fed twice changes nothing.
    await desk.handIn(retry);
    expect(await seen()).toEqual(after);
    expect(await workOf(OTHER)).toEqual(others);
  }, 60_000);

  it('has a returned quiz that is tried again on the screen, for the student and the teacher', async () => {
    const code = codeOf('learner1', 'language');
    const card = await desk.card(code);
    expect(card).toMatchObject({ learner: STUDENT, actions: [{ kind: 'retry', label: 'Answer on the screen' }, { kind: 'exit' }] });
    const lesson = card.context.taxonomy.lesson.id;
    const [returned] = await workOf(STUDENT, lesson);
    expect(returned).toMatchObject({ gradedPercent: 60, outcome: { result: 'needs_remediation' } });

    const again = await desk.press(code, 'retry');
    expect((await desk.takeQuiz(again.effect, ['q1'])).lesson).toMatchObject({ sessionId: again.sessionId, percent: 80, passed: true });
    await vi.waitFor(async () => expect((await desk.card(code)).sentence).toBe('You already did this today.'), { timeout: 20_000 });
    expect((await workOf(STUDENT, lesson)).map(({ sessionId, gradedPercent, remediationOf }) => [sessionId, gradedPercent, remediationOf]).sort()).toEqual([
      [returned.sessionId, 60, null], [again.sessionId, 80, returned.sessionId],
    ].sort());
    const { state, scores } = await school.get(`teacher/sessions/${again.sessionId}`);
    expect(state.remediationOf).toBe(returned.sessionId);
    expect(scores.effective).toMatchObject({ percent: 80, correctCount: 4, totalCount: 5, missedItemIds: ['q1'] });
    const row = (await school.get('teacher/day')).learners.find(({ learnerId }) => learnerId === STUDENT);
    expect(row.sessions.filter(({ sessionId }) => sessionId === again.sessionId)).toMatchObject([{ effectiveScore: { percent: 80 }, outcome: { result: 'passed' }, remediation: { ofSessionId: returned.sessionId } }]);
  }, 60_000);

  it('returns a quiz answered on the screen, and takes the retry from the same code', async () => {
    const code = codeOf('learner1', 'arts');
    const opened = await desk.press(code, 'screen');
    expect(opened.outcome).toBe('mount');
    expect((await desk.takeQuiz(opened.effect, ['q1', 'q2'])).lesson).toMatchObject({ percent: 60, passed: false });
    await vi.waitFor(async () => expect(kinds(await desk.card(code))).toEqual(['retry', 'exit']), { timeout: 20_000 });

    // Another student opening that quiz with the student's own work only practises.
    const { effect } = opened;
    expect((await desk.takeQuiz({ ...effect, learnerId: OTHER })).lesson).toBeUndefined();
    expect((await workOf(OTHER)).filter(({ unitId, day }) => unitId === effect.unitId && day === '2026-12-22')).toEqual([]);

    const again = await desk.press(code, 'retry');
    expect(again.sessionId).not.toBe(opened.sessionId);
    expect((await desk.takeQuiz(again.effect)).lesson).toMatchObject({ sessionId: again.sessionId, percent: 100, passed: true });
    const { state, scores } = await school.get(`teacher/sessions/${again.sessionId}`);
    expect(state.remediationOf).toBe(opened.sessionId);
    expect(scores.effective).toMatchObject({ percent: 100, correctCount: 5 });
  }, 60_000);

  it('keeps the try from another student and from anyone who may not teach', async () => {
    // Another student's codes open that student's work only.
    for (const code of Object.values(readContent('school/codes').find(({ learner }) => learner === 'learner2').codes)) {
      expect((await desk.card(code)).learner).toBe(OTHER);
    }
    // Signed in, a student reads their own results; the try itself opens for a teacher.
    const base = '/api/v1/school';
    const owned = [`GET ${base}/users/:userId/results`, `GET ${base}/teacher/sessions/:sessionId`, `POST ${base}/teacher/sessions/:sessionId/grade-adjustments`];
    const signedIn = await routerFixture({
      owner: '__app_modules/learning/school', partial: true, count: owned.length, owned: (row) => owned.includes(row.operation), mount: school.mount,
      people: { [STUDENT]: ['member'], [OTHER]: ['member'], [SECOND_TEACHER]: ['member'], [TEACHER]: ['owner', 'admin'] },
    });
    for (const person of [STUDENT, OTHER]) signedIn.grant('school.participant.read', person);
    signedIn.grant('school.teacher.read', TEACHER);
    const status = async (person, url) => (await signedIn.as(person).get(`${base}/${url}`)).status;
    const tried = [`users/${STUDENT}/results`, `teacher/sessions/${retry}`];
    expect(await Promise.all(tried.map((url) => status(STUDENT, url)))).toEqual([200, 403]);
    expect(await Promise.all(tried.map((url) => status(OTHER, url)))).toEqual([403, 403]);
    expect(await status(SECOND_TEACHER, tried[1])).toBe(403);
    expect(await status(TEACHER, tried[1])).toBe(200);
    expect(await Promise.all(tried.map((url) => status(null, url)))).toEqual([401, 401]);

    // Changing a mark takes a listed teacher, whichever screen asks.
    const before = await school.get(`teacher/sessions/${retry}`);
    const mark = (adjustedBy, on = school) => on.post(`teacher/sessions/${retry}/grade-adjustments`, {
      adjustmentId: 'story', percent: 50, correctCount: 1, totalCount: 2, missedItemIds: ['q4'], itemVerdicts: [{ itemId: 'q4', correct: false }, { itemId: 'q5', correct: true }], reason: 'Checked by hand', adjustedBy, baseSeq: before.revision, apply: true,
    });
    for (const person of [STUDENT, OTHER, null]) await expect(mark(person)).rejects.toMatchObject({ status: 403 });
    const settings = path.join(house.dataDir, 'household/school/school.yml');
    const text = fs.readFileSync(settings, 'utf8');
    fs.writeFileSync(settings, stringify({ ...parse(text), teachers: [TEACHER] }));
    await expect(mark(SECOND_TEACHER, await openSchool(await openHousehold(house)))).rejects.toMatchObject({ status: 403 });
    fs.writeFileSync(settings, text);
    expect(await school.get(`teacher/sessions/${retry}`)).toEqual(before);
    await mark(TEACHER);
    expect((await school.get(`teacher/sessions/${retry}`)).scores.effective.percent).toBe(50);
  }, 60_000);

  it('withholds the retry when its course, its lesson or its questions are gone', async () => {
    const course = 'content/school/science/kitchen-garden-botany';
    const without = async (change) => {
      const bare = await copyOf(story.home);
      change((relative) => path.join(bare.dataDir, relative));
      return student(await openSchool(await openHousehold(bare)));
    };
    const refused = async (visitor) => {
      expect(await visitor.press(SCIENCE, 'retry')).toMatchObject({ outcome: 'refused', sessionId: null });
      return visitor.card(SCIENCE);
    };
    expect(await refused(await without((file) => fs.renameSync(file(course), file('set-aside'))))).toMatchObject({
      sentence: 'Tell a grown-up.', presentation: { status: 'unavailable' }, actions: [{ kind: 'exit' }],
    });
    // With only the lesson gone, the course carries on from another one.
    const other = await refused(await without((file) => fs.renameSync(file(`${course}/04-stems.yml`), file('set-aside.yml'))));
    expect([other.title, kinds(other)]).toEqual(['Parts of a plant', ['print', 'exit']]);

    // A lesson with no questions left is not offered either.
    const noQuestions = await refused(await without((file) => {
      const lesson = file(`${course}/04-stems.yml`);
      fs.writeFileSync(lesson, stringify({ ...parse(fs.readFileSync(lesson, 'utf8')), items: [] }));
    }));
    expect(noQuestions.title).toBe('Parts of a plant');
  }, 60_000);

  it.each([['a school day', TODAY], ['a Sunday', '2026-12-27']])('from the moment with a worksheet to do, on %s: Mickey prints it, its card is read as it was filled in, and he is paid once', async (_day, today) => {
    vi.setSystemTime(at('17:10', today));
    const home = seedHouseholdAt(at('17:00', today), { more: ['--areas', 'school,household', '--start', 'worksheet'] });
    onTestFinished(() => home.dispose());
    const moment = storyOf({ start: 'worksheet' }, { dataDir: home.dataDir, today });
    expect(moment).toMatchObject({ ready: true, hint: `The code is ${codeOf('learner2', 'science')}.` });
    const school = await openSchool(await openHousehold(home));
    const desk = student(school);
    const code = codeOf('learner2', 'science');
    const { title } = await desk.card(code);
    const { sessionId } = await desk.press(code, 'print');
    const paper = school.lifecycle.virtualConsole;
    await paper.lookUpSheets();
    expect(paper.printedSheets()[0].title).toBe(`${title}, for Mickey Mouse`);
    expect(paper.listCaptures().find(({ kind }) => kind === 'laser').title).toBe(`${title}, for Mickey Mouse`);

    expect(await desk.handIn(sessionId, { blank: true })).toMatchObject({ learnerId: OTHER });
    const marked = await desk.handIn(sessionId, { wrong: 1 });
    expect(marked).toMatchObject({ event: 'scan-graded', learnerId: OTHER, sessionId, correctCount: marked.totalCount - 1, result: 'passed' });

    const owed = await earnedSoFar({ dataDir: home.dataDir, timeZone: ZONE, since: '2026-12-21', now: at('17:12', today), people: [OTHER], lessonsAt: '17:00' });
    // A payment names the week's total for its rule, one silver for each day.
    const { payment } = owed.filter((each) => each.payment.ref.includes('science-daily')).at(-1);
    expect([payment.currency, payment.amount, payment.meta.days.at(-1)]).toEqual(['silver', payment.meta.days.length, today]);
  }, 180_000);
}
