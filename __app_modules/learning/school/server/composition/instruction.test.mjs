import { it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { tmpdir } from 'node:os';
import { createTempDir, deleteDir, ensureDir, writeFileAtomic, readTextFromPath } from '#system/utils/FileIO.mjs';
import { fingerprint } from '#system/utils/canonicalJson.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createInstruct } from '#composition/instruct.mjs';
import { createLearning } from '../../../../../__capabilities/learning/server/composition.mjs';
import { lessonAssignment } from '../application/LessonAssignment.mjs';
import { roomEvidence } from '../application/RoomEvidence.mjs';
import { YamlLearningEvidenceRepository } from '../adapters/progress/YamlLearningEvidenceRepository.mjs';

async function fixture(onTestFinished, extra = {}) {
  const root = await createTempDir(tmpdir() + '/live-school-');
  onTestFinished(() => deleteDir(root));
  const learning = createLearning({ rootDir: root + '/lessons' });
  const lesson = { id: 'earth', objective: 'Earth', beats: [
    { id: 'c1', use: 'text@1', with: { text: 'Look around' } },
    { id: 'c2', use: 'choice@1', response: 'each', with: { prompt: 'Which freezes?', options: ['Water', 'Fire'] },
      answerKey: 0, graded: true },
  ] };
  await learning.lessons.saveDraft(lesson, 0);
  await learning.lessons.publish(lesson.id, 1, { id: 'teacher', roles: ['parent'] });
  const evidence = new YamlLearningEvidenceRepository({ configService: {
    getUserDir: id => root + '/' + id, getUserProfile: id => ({ id }),
  } });
  let mapping;
  const exchange = lessonAssignment({ learning, assignment: ({ courseId }) => courseId === 'earth',
    store: { read: () => mapping, write: (_, value) => { mapping = value; } }, evidence: roomEvidence(evidence) });
  await exchange.adopt({ learnerId: 'sam', courseId: 'earth', lessonId: 'earth' },
    { revision: 1, rules: [{ beatId: 'c2', skill: 'water' }] });
  const ctx = { endpointId: 'phone', householdId: 'home', identity: { householdId: 'home',
    actor: { kind: 'account', id: 'adult' }, membership: { householdId: 'home', accountId: 'adult', active: true,
      ageClass: 'adult', roles: ['admin'], personId: 'teacher' },
    session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] } };
  let blocked;
  const frame = vi.fn();
  function install() {
    const { router, sessions } = createInstruct({
      scopedAuth: { catalog: createFoundationActionCatalog(), routes: { isCurrent: () => true }, sessionStore: { resolve: () => true },
        accessService: { authorize: async (_, action) => ({ effect: blocked === action ? 'deny' : 'allow', policyRevision: 1 }) } },
      clock: () => 1, householdId: 'home', learning, schoolLearningEvidence: evidence, schoolReads: { exchange, materials: () => [] },
      schoolLearnerDirectory: { listLearners: () => [{ id: 'sam', name: 'Sam' }] },
      programPath: root + '/program.json', runPath: root + '/runs.json', sessionPath: root + '/sessions.json', ...extra,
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
    const get = async path => (await request(app).get('/api/v1/instruct/' + path).expect(200)).body;
    const connect = async sessionId => {
      await sessions.observe(ctx, sessionId, frame);
      const { generation } = await sessions.acquire(ctx, sessionId);
      let sequence = 0;
      const command = (action, input) => ({ sessionId, action, generation, sequence: ++sequence,
        id: 'cmd-' + generation + '-' + sequence, revision: frame.mock.lastCall[0].revision, ...(input && { input }) });
      const direct = event => sessions.direct(ctx, event);
      const send = async (action, input) => {
        expect((await direct(command(action, input))).status).toBe('accepted');
        return frame.mock.lastCall[0].activity;
      };
      return { sessionId, command, direct, send, act: input => send('activity', input) };
    };
    const launch = async id => {
      const entry = (await get('library')).materials.find(row => row.id === id);
      expect(entry).toBeTruthy();
      const material = { owner: 'school', id, revision: entry.revision };
      const draft = { id: 'nature', title: 'Nature', activities: [{ provider: 'school.lesson', slotId: 'earth', config: { material } }] };
      const { programRef: ref } = await post('library/publish', { draft, expectedRevision: 0 });
      await post('library/adopt', { ref, expectedRevision: 1 });
      const { runId } = await post('enrollments/enroll', { ref, participantId: 'sam',
        term: { calendar: { kind: 'on-demand', timezone: 'UTC', rollover: '00:00' }, range: { count: 1 } } });
      const { sessionId } = await post('sessions', { mode: 'instructor-led', assignmentId: runId + ':step:1', expectedRevision: 1 });
      return connect(sessionId);
    };
    return { sessions, launch, connect, get };
  }
  return { ...install(), install, root, evidence, frame, block: action => { blocked = action; },
    stored: () => readTextFromPath(root + '/sessions.json') };
}

it('runs a pinned School lesson and retries the same close command with exactly one native outcome', async ({ onTestFinished }) => {
  const { launch, evidence, get, stored, sessions, install } = await fixture(onTestFinished);
  const write = vi.spyOn(evidence, 'appendEvidence');
  const { send, act, sessionId } = await launch('lesson:earth');
  expect(await send('start')).toMatchObject({ beat: { id: 'c1' } });
  expect(await act({ type: 'next' })).toMatchObject({ beat: { id: 'c2' } });
  const pending = await act({ type: 'open' });
  expect(pending.poll).toMatchObject({ count: 0, status: 'open' });
  expect(JSON.stringify(pending)).not.toMatch(/answerKey|bindings|roster/);
  await act({ type: 'vote', choice: 0 });
  expect(write).not.toHaveBeenCalled();
  sessions.disconnect('phone');
  const resumed = await install().connect(sessionId);
  const close = resumed.command('activity', { type: 'close' });
  expect((await Promise.all([resumed.direct(close), resumed.direct(close)])).map(row => row.status)).toEqual(['accepted', 'accepted']);
  expect(write).toHaveBeenCalledOnce();
  expect(evidence.listEvidence({ learnerIds: ['sam'] })).toMatchObject([{ learnerId: 'sam', measures: { correct: 1 } }]);
  expect((await resumed.direct({ ...close, input: { type: 'reveal' } })).status).toBe('conflict');
  expect((await resumed.act({ type: 'reveal' })).poll.answerKey).toBe(0);
  await resumed.send('finish');
  expect((await get('reviews')).items).toEqual([]);
  expect(JSON.parse(stored())[0].evidence).toHaveLength(1);
  expect(stored()).not.toMatch(/Water|choice|answerKey|Which freezes/);
});

it('refuses injected evidence, respondent substitution and revoked direction before any School write', async ({ onTestFinished }) => {
  const { launch, evidence, block } = await fixture(onTestFinished);
  const { send, act, command, direct } = await launch('lesson:earth');
  await send('start');
  await act({ type: 'next' });
  await act({ type: 'open' });
  const vote = command('activity', { type: 'vote', choice: 0 });
  for (const extra of [{ participantId: 'other' }, { receiptId: 'forged' }, { correct: true }, { url: '/private' }]) {
    expect((await direct({ ...vote, input: { ...vote.input, ...extra } })).status).not.toBe('accepted');
  }
  block('instruct.direct.write');
  expect((await direct(vote)).status).toBe('denied');
  expect(evidence.listEvidence({ learnerIds: ['sam'] })).toEqual([]);
});

it('resumes the pending card after a self-rating without grading the quiz', async ({ onTestFinished }) => {
  const { FlashcardStudyService } = await import('../application/FlashcardStudyService.mjs');
  const face = text => ({ blocks: [{ type: 'text', text }] });
  const deck = { id: 'land', title: 'Land', revision: '1', cards: ['c1', 'c2'].map(cardId =>
    ({ cardId, front: face(cardId), back: face('answer') })) };
  let state = { schema: 'school.flashcard-progress/v1', cards: {}, sessions: {} };
  const flashcardStudy = new FlashcardStudyService({
    progressStore: { update: (_, fn) => (state = fn(structuredClone(state))), read: () => structuredClone(state) },
    decks: { listFlashcardDecks: () => [deck], getFlashcardDeck: () => deck },
    scheduler: { initial: () => ({}), rate: () => ({ progress: { reviews: 1 }, reviewLog: {} }), preview: () => [] },
    policyResolver: { resolveLaunch: async () => ({ studyPolicy: {} }), resolveCard: () => ({}) },
    now: () => 1, id: () => 'native-session',
  });
  const { launch, install, sessions, frame, evidence } = await fixture(onTestFinished, { flashcardStudy });
  const { sessionId, send, command, direct } = await launch('cards:land');
  expect((await send('start')).card.id).toBe('c1');
  const rating = command('activity', { type: 'rate', cardId: 'c1', rating: 'again' });
  const first = await direct(rating);
  expect(first.status).toBe('accepted');
  expect(await direct(rating)).toEqual(first);
  sessions.disconnect('phone');
  await install().connect(sessionId);
  expect(frame.mock.lastCall[0].activity.card.id).toBe('c2');
  expect(state.events.filter(row => row.type === 'flashcard_review')).toHaveLength(1);
  deck.cards[1].front = face('replacement');
  expect((await install().connect(sessionId)).sessionId).toBe(sessionId);
  expect(frame.mock.lastCall[0].activity.kind).toBe('unavailable');
  expect(evidence.listEvidence({ learnerIds: ['sam'] })).toEqual([]);
});

it('uses the assigned Guided Lesson action and native receipt, keeping private target tokens in School', async ({ onTestFinished }) => {
  const { GuidedLessonService } = await import('../application/GuidedLessonService.mjs');
  const { loadCourse } = await import('../domain/guidedLesson/course.mjs');
  const { fixture: guidedFixture } = await import('../domain/guidedLesson/fixture.mjs');
  const course = loadCourse(guidedFixture());
  let native = { status: {}, events: [], safety: {} };
  const guidedLessonService = new GuidedLessonService({
    store: { read: () => structuredClone(native), update: (_, change) => { change(native); return structuredClone(native); } },
    readCourse: () => course, listCourseIds: () => ['test'],
    assignment: ({ learnerId }) => learnerId === 'sam' && {}, today: () => '2026-12-17', now: () => 1000,
  });
  const { launch, stored } = await fixture(onTestFinished, { schoolReads: { guidedLessonService, materials: () => [] } });
  const { send, act } = await launch('guided:test');
  const { sitting } = await send('start');
  expect(sitting).not.toHaveProperty('target');
  expect(sitting).not.toHaveProperty('sittingId');
  expect(sitting.allowed).not.toContain('ask');
  const next = await act(sitting.stage === 'teach' ? { type: 'guided', operation: 'continue' } :
    { type: 'guided', operation: 'inventory', value: [] });
  expect(next.sitting.revision).toBe(sitting.revision + 1);
  expect(native.events).toHaveLength(1);
  expect(stored()).not.toContain(native.status.target);
});

it('recovers a committed close after a lost evidence acknowledgement with one durable result', async ({ onTestFinished }) => {
  const { launch, install, sessions, evidence, frame } = await fixture(onTestFinished);
  const { sessionId, send, act } = await launch('lesson:earth');
  await send('start');
  await act({ type: 'next' });
  await act({ type: 'open' });
  await act({ type: 'vote', choice: 1 });
  const append = evidence.appendEvidence.bind(evidence);
  vi.spyOn(evidence, 'appendEvidence').mockImplementationOnce(row => { append(row); throw Error('Lost acknowledgement'); });
  await expect(act({ type: 'close' })).rejects.toThrow('Lost acknowledgement');
  sessions.disconnect('phone');
  const resumed = await install().connect(sessionId);
  expect(frame.mock.lastCall[0]).toMatchObject({ pending: false, activity: { poll: { status: 'closed' } } });
  await resumed.send('finish');
  expect(evidence.listEvidence({ learnerIds: ['sam'] })).toMatchObject([{ measures: { correct: 0 } }]);
});

it('does not accept a graded flag from a family publication as an adopted School mapping', async ({ onTestFinished }) => {
  const { launch, evidence, stored } = await fixture(onTestFinished, { schoolReads: { materials: () => [] } });
  const { send, act } = await launch('lesson:earth');
  await send('start');
  expect(await act({ type: 'next' })).toMatchObject({ graded: false });
  await act({ type: 'open' });
  await act({ type: 'vote', choice: 0 });
  await act({ type: 'close' });
  await send('finish');
  expect(evidence.listEvidence({ learnerIds: ['sam'] })).toEqual([]);
  expect(JSON.parse(stored())[0].evidence).toEqual([]);
});

it('uses the approved unit and native bank for a single attributed response', async ({ onTestFinished }) => {
  const unit = { unitId: 'earth', title: 'Earth', bank: 'weather', courseId: 'science' };
  const { launch, evidence } = await fixture(onTestFinished, {
    schoolReads: { materials: () => [{ ...unit, revision: fingerprint(unit) }], instructionUnit: () => unit },
    schoolService: { getBank: () => ({ id: 'weather', items: [{ id: 'rain', prompt: 'Frozen?',
      type: 'multiple_choice', choices: ['Ice', 'Steam'], answer: 'Ice' }] }) },
  });
  const { send, act } = await launch('earth');
  expect(await send('start')).toMatchObject({ beat: { id: 'rain' } });
  await act({ type: 'open' });
  await act({ type: 'vote', choice: 0 });
  await act({ type: 'close' });
  await send('finish');
  expect(evidence.listEvidence({ learnerIds: ['sam'] })).toMatchObject([{ learning: { courseId: 'science' },
    measures: { correct: 1 } }]);
});

it('distinguishes a missing evidence directory from unreadable and corrupt day files', async ({ onTestFinished }) => {
  const { root, evidence } = await fixture(onTestFinished);
  const read = () => evidence.listEvidence({ learnerIds: ['sam'] });
  expect(read()).toEqual([]);
  const dir = root + '/sam/apps/school/learning-evidence';
  ensureDir(dir + '/2026-12-28.yml');
  expect(read).toThrow();
  writeFileAtomic(dir + '/2026-12-27.yml', 'invalid: true');
  expect(read).toThrow(/corrupt/);
});
