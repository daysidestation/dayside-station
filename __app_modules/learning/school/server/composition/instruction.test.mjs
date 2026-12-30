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
    const post = async (path, input, status = 200) => (await request(app).post('/api/v1/instruct/' + path)
      .set('Sec-Fetch-Site', 'same-origin').send(input).expect(status)).body;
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
    const enroll = async id => {
      const entry = (await get('library')).materials.find(row => row.id === id);
      expect(entry).toBeTruthy();
      const material = { owner: 'school', id, revision: entry.revision };
      const draft = { id: 'nature', title: 'Nature', activities: [{ provider: 'school.lesson', slotId: 'earth', config: { material } }] };
      const { programRef: ref } = await post('library/publish', { draft, expectedRevision: 0 });
      await post('library/adopt', { ref, expectedRevision: 1 });
      const { runId } = await post('enrollments/enroll', { ref, participantId: 'sam',
        term: { calendar: { kind: 'on-demand', timezone: 'UTC', rollover: '00:00' }, range: { count: 1 } } });
      return { runId, key: runId + ':step:1' };
    };
    const open = (assignmentId, expectedRevision, status) =>
      post('sessions', { mode: 'instructor-led', assignmentId, expectedRevision }, status);
    const launch = async id => {
      const { key } = await enroll(id);
      const { sessionId } = await open(key, 1);
      return { ...await connect(sessionId), key };
    };
    return { sessions, enroll, launch, open, post, connect, get };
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
  const { sessionId, send, command, direct, key } = await launch('cards:land');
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
  const resumed = await install().connect(sessionId);
  expect(frame.mock.lastCall[0].activity.kind).toBe('unavailable');
  await resumed.send('finish');
  const restart = install();
  await restart.open(key, 2, 409);
  expect((await restart.get('sessions')).sessions).toEqual([]);
  deck.cards[1].front = face('c2');
  await restart.open(key, 2);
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

it('never counts an answer the instructor entered as the learner\'s own work', async ({ onTestFinished }) => {
  const { GuidedLessonService } = await import('../application/GuidedLessonService.mjs');
  const { loadCourse } = await import('../domain/guidedLesson/course.mjs');
  const { fixture: guidedFixture } = await import('../domain/guidedLesson/fixture.mjs');
  const { currentItem } = await import('../domain/guidedLesson/engine.mjs');
  const course = loadCourse(guidedFixture());
  let native = { status: {}, events: [], safety: {} };
  const guidedLessonService = new GuidedLessonService({
    store: { read: () => structuredClone(native), update: (_, change) => { change(native); return structuredClone(native); } },
    readCourse: () => course, listCourseIds: () => ['test'],
    assignment: ({ learnerId }) => learnerId === 'sam' && {}, today: () => '2026-12-17', now: () => 1000,
  });
  const { launch } = await fixture(onTestFinished, { schoolReads: { guidedLessonService, materials: () => [] } });
  const { send, act } = await launch('guided:test');
  let { sitting } = await send('start');
  for (let step = 0; step < 12 && !sitting.allowed.includes('answer'); step++) {
    const operation = ['continue', 'inventory', 'confirm'].find(type => sitting.allowed.includes(type));
    ({ sitting } = await act({ type: 'guided', operation, ...(operation === 'inventory' && { value: [] }) }));
  }
  const item = currentItem({ ...native.status.progress, course });
  const before = structuredClone(native);
  await act({ type: 'teaching', move: 'demonstrate' });
  await act({ type: 'guided', operation: 'answer', value: item.answer });
  expect(native).toEqual(before);
  expect((await act({ type: 'teaching', move: 'your-turn' })).sitting).toEqual(sitting);
  await act({ type: 'guided', operation: 'answer', value: item.answer });
  const [answer] = native.status.progress.evidence.filter(row => 'correct' in row).slice(-1);
  expect(answer).toMatchObject({ correct: true, assisted: true, independent: false });
  expect(native.events.at(-1)).toMatchObject({ type: 'answer', enteredBy: 'adult' });
  expect(Object.values(native.status.progress.skills).every(skill => skill.passes.length === 0)).toBe(true);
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

it('releases the room after a stalled School evidence reply and checks the original receipt before retry', async ({ onTestFinished }) => {
  const timers = new Set();
  const schedule = (fn, ms) => {
    if (ms === 10000) timers.add(fn);
    return () => timers.delete(fn);
  };
  const { launch, sessions, evidence, frame, connect } = await fixture(onTestFinished, { schedule });
  const { sessionId, send, act } = await launch('lesson:earth');
  await send('start');
  await act({ type: 'next' });
  await act({ type: 'open' });
  await act({ type: 'vote', choice: 1 });
  const append = evidence.appendEvidence.bind(evidence);
  const write = vi.spyOn(evidence, 'appendEvidence').mockImplementationOnce(row => {
    append(row);
    return new Promise(() => {});
  });
  const closing = act({ type: 'close' });
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
  for (const expire of timers) expire();
  await expect(closing).rejects.toMatchObject({ code: 'receipt_timeout' });
  sessions.disconnect('phone');
  const resumed = await connect(sessionId);
  expect(frame.mock.lastCall[0]).toMatchObject({ pending: false, activity: { poll: { status: 'closed' } } });
  await resumed.send('finish');
  expect(write).toHaveBeenCalledOnce();
  expect(evidence.listEvidence({ learnerIds: ['sam'] })).toHaveLength(1);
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

for (const concepts of [undefined, ['water']]) it('keeps an unmapped bank poll ungraded ' +
  (concepts ? 'with concepts' : 'without concepts'), async ({ onTestFinished }) => {
  const unit = { unitId: 'earth', title: 'Earth', bank: 'weather', courseId: 'science' };
  const { launch, evidence, stored } = await fixture(onTestFinished, {
    schoolReads: { materials: () => [{ ...unit, revision: fingerprint(unit) }], instructionUnit: () => unit },
    schoolService: { getBank: () => ({ id: 'weather', items: [{ id: 'rain', prompt: 'Frozen?',
      type: 'multiple_choice', choices: ['Ice', 'Steam'], answer: 'Ice', concepts }] }) },
  });
  const { send, act } = await launch('earth');
  const start = await send('start');
  await act({ type: 'open' });
  await act({ type: 'vote', choice: 0 });
  await act({ type: 'close' });
  await send('finish');
  expect(evidence.listEvidence({ learnerIds: ['sam'] })).toEqual([]);
  expect(JSON.parse(stored())[0].evidence).toEqual([]);
  expect(start).toMatchObject({ beat: { id: 'rain' }, graded: false });
});

it('distinguishes a missing evidence directory from unparsable and unreadable day files', async ({ onTestFinished }) => {
  const { root, evidence } = await fixture(onTestFinished);
  const read = () => evidence.listEvidence({ learnerIds: ['sam'] });
  expect(read()).toEqual([]);
  const dir = root + '/sam/apps/school/learning-evidence';
  // A day file that is not a list (a half-synced file) is skipped, not fatal.
  ensureDir(dir);
  writeFileAtomic(dir + '/2026-12-27.yml', 'invalid: true');
  expect(read()).toEqual([]);
  // A day file that cannot be read at all still fails the read.
  ensureDir(dir + '/2026-12-28.yml');
  expect(read).toThrow(/EISDIR/);
});

it('freezes the deck on Schedule launch before Live opens and rejects changed content on both routes', async ({ onTestFinished }) => {
  const deck = { id: 'land', title: 'Land', revision: '1', cards: [{ cardId: 'first' }] };
  const flashcardStudy = { listDecks: () => [deck], getDeck: () => deck };
  const { enroll, post, install } = await fixture(onTestFinished, { flashcardStudy });
  const assignment = await enroll('cards:land');
  await post('enrollments/launch', { ...assignment, expectedRevision: 1 });
  const restart = install();
  await restart.post('enrollments/launch', { ...assignment, expectedRevision: 1 });
  deck.cards[0].cardId = 'changed';
  await restart.post('enrollments/launch', { ...assignment, expectedRevision: 2 }, 409);
  await restart.open(assignment.key, 2, 409);
  expect((await restart.get('sessions')).sessions).toEqual([]);
  deck.cards[0].cardId = 'first';
  await restart.open(assignment.key, 2);
});

for (const changed of [true, false]) it('compares a concurrent Schedule launch with ' +
  (changed ? 'changed content' : 'unchanged content'), async ({ onTestFinished }) => {
  const deck = { id: 'land', title: 'Land', revision: '1', cards: [{ cardId: 'first' }] };
  const reading = Promise.withResolvers();
  const proceed = Promise.withResolvers();
  let first = true;
  const flashcardStudy = { listDecks: () => [deck], getDeck: async () => {
    const selected = structuredClone(deck);
    if (first) {
      first = false;
      reading.resolve();
      await proceed.promise;
    }
    return selected;
  } };
  const { enroll, post, open, get } = await fixture(onTestFinished, { flashcardStudy });
  const assignment = await enroll('cards:land');
  const pending = open(assignment.key, 1, changed ? 409 : 200);
  await reading.promise;
  if (changed) deck.cards[0].cardId = 'winner';
  try {
    await post('enrollments/launch', { ...assignment, expectedRevision: 1 });
  } finally {
    proceed.resolve();
  }
  await pending;
  expect((await get('sessions')).sessions).toHaveLength(changed ? 0 : 1);
  if (changed) await open(assignment.key, 2);
});
