import { it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fixture } from '../domain/guidedLesson/fixture.mjs';
import { loadCourse } from '../domain/guidedLesson/course.mjs';
import { withJudgeConfig } from '../domain/guidedLesson/judgeProfile.mjs';
import { seedConfig } from '../../cli/guidedLesson.mjs';
import { YamlGuidedLessonStore } from '../adapters/guidedLesson/YamlGuidedLessonStore.mjs';
import { GuidedLessonService } from '../application/GuidedLessonService.mjs';
import { createGuidedLessonRouter } from './guidedLesson.mjs';

function setup({ onTestFinished }, { learnCards = true, burst, ...extra } = {}) {
  const dir = mkdtempSync(tmpdir() + '/gl-');
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const store = new YamlGuidedLessonStore({ configService: { getUserDir: () => dir } });
  const data = fixture();
  const secret = data.lessons[0].journey[0].answer;
  data.lessons[0].steps[0].examples = [{ ko: secret, gloss: 'hidden' }];
  data.lessons[1].journey.push({
    ...data.lessons[0].journey[0],
    id: 'mark',
    location: { book: 'Workbook', page: 23, exercise: 1, part: 1 },
    answer: 'O',
  });
  // The shipped judge profiles, as a course read from the catalog has them.
  // `burst` changes the shipped misuse profile's rage-quit burst (1: every piece of junk pauses).
  const profile = (id) => (id === 'tutor-misuse' && burst ? { ...seedConfig.profile(id), burst } : seedConfig.profile(id));
  const course = withJudgeConfig(loadCourse(data), { ...seedConfig, profile });
  const service = new GuidedLessonService({
    store,
    readCourse: () => course,
    assignment: async () => ({}),
    today: () => '2026-12-17',
    now: () => 1000,
    ...extra,
  });
  const app = express();
  app.use((req, res, next) => {
    req.user = { sub: req.get('actor') };
    next();
  });
  app.use(
    createGuidedLessonRouter({
      service,
      grants: { verify: (token, { learnerId }) => ({ ok: token === learnerId }) },
      teacherGate: {
        assert: ({ userId }) => {
          if (userId !== 'adult') throw Error();
        },
      },
    }),
  );
  const api = request(app);
  const raw = async (path, body, code = 200) =>
    (
      await api
        .post('/a/test/' + path)
        .set('X-School-Guided-Grant', 'a')
        .send(body)
        .expect(code)
    ).body;
  // These cases begin past each skill's teaching card; the teach test covers it.
  const post = async (path, body, code) => {
    const v = await raw(path, body, code);
    if (!learnCards || v.stage !== 'teach') return v;
    const { sittingId, revision, target } = v;
    return post('actions', { sittingId, revision, target, type: 'continue', key: crypto.randomUUID() });
  };
  const action = (v, type, value, key = crypto.randomUUID(), code) =>
    post(
      'actions',
      { sittingId: v.sittingId, revision: v.revision, target: v.target, type, value, key },
      code,
    );
  return { api, post, action, secret, service };
}
it('checks launch ownership and teacher identity, forbids skipped steps and replays accepted keys', async (t) => {
  const { api, post, action, secret } = setup(t);
  await api.post('/b/test/open').set('X-School-Guided-Grant', 'a').expect(403);
  await api.get('/staff/a/test?by=adult').set('actor', 'a').expect(403);
  const open = await post('open', {});
  await action(open, 'confirm', null, 'skip', 409);
  const [v, retry] = await Promise.all([1, 2].map(() => action(open, 'inventory', [], 'one')));
  expect(v).toEqual(retry);
  await action(open, 'inventory', [], 'other', 409);
  const hint = await action(v, 'hint');
  const closed = await action(hint, 'close');
  const resumed = await post('open', {});
  expect(closed.stage).toBe('closed');
  expect(resumed.stage).toBe('target');
  expect(JSON.stringify([open, v, hint, closed, resumed])).not.toContain(secret);
  const transfer = await action(resumed, 'answer', secret);
  expect(transfer.text).toBe(secret);
  const blocked = await action(transfer, 'confirm');
  expect(blocked.restrictions.progression).toBe(true);
  expect(blocked.stage).toBe('transfer');
  const report = (await api.get('/staff/a/test').set('actor', 'adult').expect(200)).body;
  expect(report.flags).toHaveLength(1);
  expect(report.evidence).toHaveLength(2);
});
it('suppresses delayed replies after misuse and never speaks hidden examples', async (t) => {
  let release, started;
  const ready = new Promise((resolve) => (started = resolve));
  const execute = vi.fn(async () => ({ audio: Buffer.from('ok'), contentType: 'audio/mpeg' }));
  const { action, post, secret, service } = setup(t, {
    decision: {
      evaluate: async (state, questions) => {
        // The question to the tutor is screened last; its reply is held back.
        if (questions.misuse && state.action !== 'ask') return { answers: { misuse: { type: 'yesNo', probability: 0 } } };
        return new Promise((resolve) => {
          started();
          release = resolve;
        });
      },
    },
    getSpokenClip: { execute },
    burst: { count: 1, withinSeconds: 60 },
  });
  const v = await action(await post('open', {}), 'inventory', []);
  const pending = action(v, 'ask', 'Please explain');
  await ready;
  const other = { learnerId: 'a', courseId: 'another' };
  let open = await service.open(other);
  if (open.stage === 'teach')
    open = await service.action(other, { ...open, type: 'continue', key: 'continue' });
  const next = await service.action(other, {
    ...open,
    type: 'inventory',
    value: [],
    key: 'inventory',
  });
  const blocked = await service.action(other, {
    ...next,
    type: 'answer',
    value: 'asdfasdf',
    key: 'mash',
  });
  release({ answers: { misuse: { type: 'yesNo', probability: 0 } } });
  expect(blocked.restrictions.free).toBe(true);
  expect((await pending).reply).toBeUndefined();
  expect(JSON.stringify(blocked)).not.toContain(secret);
  await action(blocked, 'play', secret, 'fake', 409);
  expect(execute).not.toHaveBeenCalled();
});

it.runIf(process.env.GUIDED_TEST_ROOT)(
  'composes the staged course with assignment checks, private content and a purpose-bound grant',
  async ({ onTestFinished }) => {
    const { createGuidedLessonRuntime } = await import('../composition/guidedLesson.mjs');
    const dir = mkdtempSync(tmpdir() + '/gl-');
    onTestFinished(() => rmSync(dir, { recursive: true }));
    const courseId = 'korean-3-2-review',
      learnerId = 'a';
    const programs = [{ programId: 'guided-lesson', courseId }];
    const { guidedLessonGrants, router } = createGuidedLessonRuntime(
      {
        mountReceiptKey: 'a'.repeat(32),
        dataDir: process.env.GUIDED_TEST_ROOT,
        configService: { getUserDir: () => dir },
        schoolLifecycle: { stores: { assignments: { get: async () => ({ programs }) } } },
      },
      () => Date.parse('2026-12-17T12:00Z'),
    );
    const grant = guidedLessonGrants.issue({ learnerId, courseId, unitId: 'test' });
    const app = express();
    app.use(router);
    const post = () =>
      request(app)
        .post('/a/' + courseId + '/open')
        .set('X-School-Guided-Grant', grant);
    const { body } = await post().expect(200);
    expect(body.location).toMatchObject({ book: 'Workbook', page: 16 });
    expect(body.stage).toBe('teach');
    programs.length = 0;
    await post().expect(403);
  },
);
it('makes one scoped clip available and expires free restrictions on resume', async (t) => {
  let time = 1000;
  const execute = vi.fn(async () => ({
    audio: Buffer.from('clip'),
    contentType: 'audio/mpeg',
    secret: 'hidden',
  }));
  const { action, post, api, secret } = setup(t, {
    now: () => time,
    getSpokenClip: { execute },
    burst: { count: 1, withinSeconds: 60 },
  });
  const v = await action(await post('open', {}), 'inventory', []);
  const help = await action(v, 'example');
  expect(JSON.stringify(help)).not.toContain(secret);
  await action(help, 'answer', 'asdfasdf');
  time += 60000;
  const { body } = await api.get('/a/test').set('X-School-Guided-Grant', 'a').expect(200);
  expect(body.allowed).toContain('answer');
  expect(body.audio[0]).toMatchObject({ label: 'Hear where to write', narrate: true });
  const result = await action(body, 'play', body.audio[0].handle);
  expect(JSON.stringify(result)).not.toContain('hidden');
  expect(result.clip.audio).toBe(Buffer.from('clip').toString('base64'));
  expect(JSON.stringify(execute.mock.calls)).not.toContain(secret);
});
it('keeps tutor support attached to the transfer after reload', async (t) => {
  let time = 1000;
  const { action, post, secret, api } = setup(t, { now: () => time });
  const target = await action(await post('open', {}), 'inventory', []);
  const helped = await action(target, 'ask', 'What next?');
  expect(helped.reply).toBeTruthy();
  // A question to the tutor is not a rung on the hint ladder.
  expect(target.nextHelp).toBe('why');
  expect(helped.nextHelp).toBe('why');
  expect(JSON.stringify(helped)).not.toContain(secret);
  const transfer = await action(helped, 'answer', secret);
  await action(transfer, 'close');
  time += 1000;
  const resumed = await post('open', {});
  expect(resumed.text).toBe(secret);
  const active = await api.get('/staff/a/test').set('actor', 'adult').expect(200);
  expect(active.body.targets[0]).toMatchObject({ assisted: true, status: 'transfer' });
  await action(resumed, 'confirm');
  const { body } = await api.get('/staff/a/test').set('actor', 'adult').expect(200);
  expect(body.targets[0].assisted).toBe(true);
});

it('skips practice choices that reveal an analogue still needed on paper', async (t) => {
  const data = fixture();
  const target = data.lessons[0].journey[0];
  target.media = 'missing';
  // Held until its recording is supplied, so practice comes first.
  data.course.policy = { ...data.course.policy, missingMedia: 'hold' };
  const secret = target.analogue.answer;
  data.lessons[0].steps[0].items = [
    { id: 'unsafe', prompt: 'First', answer: 'option', decoys: [secret] },
    { id: 'safe', prompt: 'Second', answer: 'yes', decoys: ['no'] },
  ];
  const course = loadCourse(data);
  const { post, api } = setup(t, { readCourse: () => course });
  const report = await api.get('/staff/a/test').set('actor', 'adult').expect(200);
  expect(report.body.targets[0].pendingMedia).toBe('missing');
  const view = await post('open', {});
  expect(JSON.stringify(view)).not.toContain(secret);
  expect(view.prompt).toEqual(['Second']);
  expect(view.response.with.options.sort()).toEqual(['no', 'yes']);
});

it('plans a blank whose recording is missing, says so on screen, and reports it to a grown-up', async (t) => {
  const data = fixture();
  data.lessons[0].journey[0].media = 'track-9';
  const course = loadCourse(data);
  const { post, action, api } = setup(t, { readCourse: () => course });
  const v = await action(await post('open', {}), 'inventory', []);
  expect(v.stage).toBe('target');
  expect(v.audioMissing.track).toBe('9');
  const report = (await api.get('/staff/a/test').set('actor', 'adult').expect(200)).body;
  expect(report.targets[0]).toMatchObject({ status: 'open', missingMedia: 'track-9' });
  expect(report.targets[0].pendingMedia).toBeUndefined();
});

it('merges delayed misuse into the learner timing history committed by another course', async (t) => {
  let started, finish;
  const ready = new Promise((resolve) => (started = resolve));
  const { api, action, post } = setup(t, {
    decision: {
      evaluate: () =>
        new Promise((resolve) => {
          started();
          finish = resolve;
        }),
    },
    burst: { count: 1, withinSeconds: 60 },
  });
  const a = await action(await post('open', {}), 'inventory', []);
  const pending = action(a, 'answer', 'review this');
  await ready;
  const second = async (path, body = {}) =>
    (
      await api
        .post('/a/second/' + path)
        .set('X-School-Guided-Grant', 'a')
        .send(body)
        .expect(200)
    ).body;
  const act = (view, type, value) =>
    second('actions', { ...view, type, value, key: crypto.randomUUID() });
  let opened = await second('open');
  if (opened.stage === 'teach') opened = await act(opened, 'continue');
  const b = await act(opened, 'inventory', []);
  const hint = await act(b, 'hint');
  finish({ answers: { misuse: { probability: 1 } } });
  expect((await pending).restrictions.free).toBe(true);
  const blocked = await act(hint, 'teach');
  expect(blocked.restrictions.progression).toBe(true);
  expect(blocked.stage).toBe('target');
  const { body } = await api.get('/staff/a/test').set('actor', 'adult').expect(200);
  expect(body.flags.map((f) => f.reason)).toEqual(['misuse', 'rapid']);
});

it('rejects overlapping keys before decision work and accepts exact offline answers', async (t) => {
  let start, finish;
  const started = new Promise((resolve) => {
    start = resolve;
  });
  const wait = new Promise((resolve) => {
    finish = resolve;
  });
  const evaluate = vi.fn(async () => {
    start();
    if (evaluate.mock.calls.length === 1) await wait;
    throw Error('offline');
  });
  const { action, post, secret } = setup(t, { decision: { evaluate } });
  const v = await action(await post('open', {}), 'inventory', []);
  // A line the rules cannot settle is screened by the misuse model first.
  const pending = action(v, 'answer', 'review this');
  await started;
  try {
    await action(v, 'answer', secret, 'other', 409);
  } finally {
    finish();
  }
  await pending;
  expect(Object.keys(evaluate.mock.calls[0][1])).toEqual(['misuse']);
  // An exact answer needs no model at all, offline or not.
  const calls = evaluate.mock.calls.length;
  const { action: act2, post: post2, secret: exact } = setup(t, { decision: { evaluate } });
  const w = await act2(await post2('open', {}), 'inventory', []);
  expect((await act2(w, 'answer', exact)).stage).toBe('transfer');
  expect(evaluate).toHaveBeenCalledTimes(calls);
});

// The reviewer's bug (2026-12-18): the misuse model saw only the line, and its
// unsure band refused real answers without grading them.
it('grades an answer the misuse model is unsure about, refuses only junk, and never screens a right answer', async (t) => {
  let misuse = 0.5;
  const evaluate = vi.fn(async (facts, questions) => {
    if (questions.misuse) return { answers: { misuse: { type: 'yesNo', probability: misuse } } };
    // The answer judge: right with a slip.
    return { answers: { correct: { score: 2, confidence: 0.9 }, slip: { choice: 'spelling', confidence: 0.9 }, effort: { probability: 1 } } };
  });
  let clock = 1000;
  const { post, action, secret } = setup(t, { decision: { evaluate }, now: () => (clock += 30000) });
  const v = await action(await post('open', {}), 'inventory', []);
  // Rated 0.5: graded as usual, and the judge accepts it.
  const graded = await action(v, 'answer', secret + '요요');
  expect(graded.stage).toBe('transfer');
  expect(graded.structured).toBeUndefined();
  const [facts] = evaluate.mock.calls.find(([, q]) => q.misuse);
  expect(facts).toMatchObject({ action: 'answer', answer: secret });
  expect(facts.sentence).toEqual(expect.any(String));
  // Rated 0.99: junk.
  misuse = 0.99;
  const second = setup(t, { decision: { evaluate }, now: () => (clock += 30000) });
  const w = await second.action(await second.post('open', {}), 'inventory', []);
  const junked = await second.action(w, 'answer', secret + '요요');
  expect(junked.feedback).toBe('Try again.');
  expect(junked.stage).toBe(w.stage);
  // Right by the rules: no misuse call at all.
  const before = evaluate.mock.calls.filter(([, q]) => q.misuse).length;
  expect((await second.action(w, 'answer', second.secret)).stage).toBe('transfer');
  expect(evaluate.mock.calls.filter(([, q]) => q.misuse).length).toBe(before);
});

it.runIf(process.env.GUIDED_TEST_ROOT)(
  'keeps printed prompts and offers practice despite missing tracks',
  async () => {
    const { readCourse } = await import('../../cli/guidedLesson.mjs');
    const { planDay, reduce, currentItem } = await import('../domain/guidedLesson/engine.mjs');
    const { project } = await import('../application/guidedLesson/view.mjs');
    const course = readCourse(process.env.GUIDED_TEST_ROOT, 'korean-3-2-review');
    const safety = {};
    const view = (progress) => project({ status: { progress }, safety }, course, { safety }).view;
    let state = {};
    const practiced = new Set();
    for (let d = 17; d < 25; d++) {
      state = planDay(course, state, { day: '2026-12-' + d });
      if (d === 17)
        for (const t of course.journey) {
          const current = { stage: 'target', targetId: t.id, skill: t.skill };
          expect(view({ ...state, current }).prompt, t.id).toEqual(t.prompt);
        }
      for (let n = 0; state.current && n < 500; n++) {
        const { stage, skill } = state.current;
        const item = currentItem(state);
        if (stage === 'practice') practiced.add(skill);
        state = reduce(
          state,
          stage === 'teach'
            ? { type: 'continue' }
            : stage === 'inventory'
            ? { type: 'inventory', value: [] }
            : ['transfer', 'meaning'].includes(stage)
              ? { type: 'confirm' }
              : { type: 'answer', value: item.answer ?? '우리 집이에요' },
        );
      }
      expect(state.current).toBeNull();
    }
    expect([...practiced]).toEqual(expect.arrayContaining(['geot-gatda', 'neurago', 'kka-bwa']));
  },
);

it('requires a correct rule choice before construction and assisted transfer', async (t) => {
  let time = 0;
  const { action, post, secret } = setup(t, { now: () => (time += 1000) });
  const v = await action(await post('open', {}), 'inventory', []);
  const q = await action(v, 'teach');
  expect(q).toMatchObject({
    stage: 'checkpoint',
    explanation: 'A worry is a possibility.',
    response: { use: 'choice@1' },
  });
  await action(q, 'answer', '늦을까 봐', 'skip', 400);
  const retry = await action(q, 'answer', 'Having extra time');
  expect(retry.stage).toBe('checkpoint');
  const guided = await action(retry, 'answer', 'Being late');
  expect(guided.stage).toBe('guided');
  expect(JSON.stringify([q, retry, guided])).not.toContain(secret);
  expect((await action(guided, 'answer', '늦을까 봐')).text).toBe(secret);
});
it('reports the course title, its lessons, the next target and each target lesson', async (t) => {
  const { api } = setup(t);
  const report = (await api.get('/staff/a/test').set('actor', 'adult').expect(200)).body;
  expect(report.title).toBe('Course');
  expect(report.lessons).toEqual([{ id: 'a', title: 'a' }, { id: 'b', title: 'b' }]);
  expect(report.next).toBe(report.targets[0].id);
  expect(report.targets.map((x) => x.lessonId)).toEqual(['a', 'b']);
});

it('logs every action with what the learner typed and only the verdict that action made', async (t) => {
  const logger = { info: vi.fn() };
  let clock = 1000;
  // Paced like a learner, so the answers are not read as misuse.
  const { post, action } = setup(t, { logger, now: () => (clock += 30000) });
  const open = await post('open', {});
  const v = await action(open, 'inventory', []);
  const wrong = await action(v, 'answer', '  my typed try  ');
  const lastLog = () => logger.info.mock.calls.at(-1);
  expect(lastLog()[0]).toBe('school.guided-lesson.action');
  expect(lastLog()[1]).toMatchObject({ action: 'answer', outcome: 'done', typed: 'my typed try', correct: false });
  expect(lastLog()[1].stage).toBeTruthy();
  const hinted = await action(wrong, 'hint');
  expect(lastLog()[1]).toMatchObject({ action: 'hint', correct: null, mistake: null, typed: undefined, hints: 1 });
  const again = await action(hinted, 'answer', 'still wrong');
  expect(lastLog()[1]).toMatchObject({ action: 'answer', correct: false });
  // Deferring records no verdict, so the log must not repeat the last answer's.
  await action(again, 'defer');
  expect(lastLog()[1]).toMatchObject({ action: 'defer', correct: null, mistake: null });
});

it('logs an action held back by a restriction as refused', async (t) => {
  const logger = { info: vi.fn() };
  const { post, action } = setup(t, { logger });
  const open = await post('open', {});
  let v = await action(open, 'inventory', []);
  // Answers fired with no time between them are read as misuse and held back.
  for (let i = 0; i < 6 && v.allowed.includes('answer'); i++) v = await action(v, 'answer', 'fast ' + i);
  expect(v.allowed).not.toContain('answer');
  await action(v, 'answer', 'one more');
  expect(logger.info.mock.calls.at(-1)[1]).toMatchObject({ action: 'answer', outcome: 'refused', typed: 'one more' });
});

// A fake decision model: the misuse screen always passes, and the answer
// judge gets `level` / `slip`. `judged` records only the answer-judge calls.
function fakeDecision(level, slip) {
  const judged = vi.fn();
  return {
    judged,
    isConfigured: () => true,
    async evaluate(facts, questions) {
      if (questions.misuse) return { answers: { misuse: { type: 'yesNo', probability: 0 } } };
      judged(facts, questions);
      return {
        model: 'fake',
        answers: {
          correct: { type: 'score', score: level, confidence: 0.9 },
          slip: { type: 'choice', choice: slip, confidence: 0.9 },
        },
      };
    },
  };
}

it('counts a spacing-only difference as right with a correction, without asking the model', async (t) => {
  let clock = 1000;
  const logger = { info: vi.fn(), warn: vi.fn() };
  const decision = fakeDecision(0, 'different');
  const { post, action } = setup(t, { logger, decision, now: () => (clock += 30000) });
  const v = await action(await post('open', {}), 'inventory', []);
  const spaced = await action(v, 'answer', '잊어버릴까봐');
  expect(decision.judged).not.toHaveBeenCalled();
  expect(spaced).toMatchObject({ stage: 'transfer', text: '잊어버릴까 봐', correction: '잊어버릴까 봐' });
  expect(logger.info.mock.calls.at(-1)[1]).toMatchObject({ correct: true, slip: 'spacing', by: 'rules' });
});

it('lets the model accept a spelling slip, and logs its verdict on the action', async (t) => {
  let clock = 1000;
  const logger = { info: vi.fn(), warn: vi.fn() };
  const decision = fakeDecision(2, 'spelling');
  const { post, action } = setup(t, { logger, decision, now: () => (clock += 30000) });
  const v = await action(await post('open', {}), 'inventory', []);
  const done = await action(v, 'answer', '잊어버릴가 봐');
  expect(decision.judged).toHaveBeenCalledOnce();
  expect(decision.judged.mock.calls[0][0]).toMatchObject({
    sentence: '당연하지. ___ 수첩에도 적어 놨어.',
    answer: '잊어버릴까 봐',
    attempt: '잊어버릴가 봐',
  });
  expect(done).toMatchObject({ stage: 'transfer', text: '잊어버릴까 봐', correction: '잊어버릴까 봐' });
  expect(logger.info.mock.calls.map(([e]) => e)).toContain('school.guided-lesson.judge');
  expect(logger.info.mock.calls.at(-1)).toEqual([
    'school.guided-lesson.action',
    expect.objectContaining({ correct: true, slip: 'spelling', by: 'model', confidence: 0.9 }),
  ]);
});

it('never asks the model about an exact answer', async (t) => {
  let clock = 1000;
  const decision = fakeDecision(0, 'different');
  const { post, action, secret } = setup(t, { decision, now: () => (clock += 30000) });
  const v = await action(await post('open', {}), 'inventory', []);
  expect((await action(v, 'answer', secret)).stage).toBe('transfer');
  expect(decision.judged).not.toHaveBeenCalled();
});

it('never lets a throwing logger fail a committed action', async (t) => {
  const logger = { info: () => { throw Error('log down'); } };
  const { post, action } = setup(t, { logger });
  const v = await action(await post('open', {}), 'inventory', []);
  expect((await action(v, 'hint')).allowed).toBeDefined();
});
it("applies a raised time limit at once: the capped lesson continues at the same place with the same evidence", async (t) => {
  let time = 1000;
  // A short limit stands in for the usual 20 minutes: each action counts at
  // most one active minute, and the hint ladder runs out after three taps.
  let policy = { activeMinutes: 3 };
  const { action, post, api } = setup(t, { now: () => time, assignment: async () => ({ policy }) });
  const opened = await post('open', {});
  expect(opened.timeLeftMin).toBe(3);
  let v = await action(opened, 'inventory', []);
  const place = v.location;
  for (let i = 0; i < 2; i++) {
    time += 60000;
    v = await action(v, 'hint');
  }
  expect(v.timeLeftMin).toBe(1);
  time += 60000;
  v = await action(v, 'hint');
  expect(v.stage).toBe('done');
  expect(v.timeUp).toMatch(/^That's today's time/);
  const before = (await api.get('/staff/a/test').set('actor', 'adult').expect(200)).body;
  // Reopening under the same limit stays stopped.
  expect((await post('open', {})).timeUp).toMatch(/^That's today's time/);
  // A grown-up raises the limit; nobody closes the sitting.
  policy = { activeMinutes: 240 };
  const resumed = await post('open', {});
  expect(resumed.stage).toBe('target');
  expect(resumed.timeUp).toBeUndefined();
  expect(resumed.location).toEqual(place);
  // Its help ladder is where he left it.
  expect(resumed.nextHelp).toBe('answer');
  expect(resumed.timeLeftMin).toBe(237);
  const after = (await api.get('/staff/a/test').set('actor', 'adult').expect(200)).body;
  expect(after.evidence).toEqual(before.evidence);
  expect(after.activeMs).toBe(before.activeMs);
  // The report reads "assisted" off the live place, which the cap had paused.
  const statuses = (r) => r.targets.map(({ id, status, misses }) => ({ id, status, misses }));
  expect(statuses(after)).toEqual(statuses(before));
  expect(after.next).toBe(before.targets[0].id);
  // The same policy again reuses the sitting as it stands.
  const again = await post('open', {});
  expect(again.sittingId).toBe(resumed.sittingId);
  expect(again.revision).toBe(resumed.revision);
});
it('re-plans a record saved before the policy digest once, keeping the place', async (t) => {
  let time = 1000;
  const { action, post, service } = setup(t, { now: () => time });
  const v = await action(await post('open', {}), 'inventory', []);
  const hinted = await action(v, 'hint');
  const scope = { learnerId: 'a', courseId: 'test', day: '2026-12-17' };
  service.store.update(scope, ({ status }) => {
    delete status.progress.policyDigest;
  });
  const once = await post('open', {});
  expect(once.location).toEqual(hinted.location);
  expect(once.nextHelp).toBe(hinted.nextHelp);
  expect(once.sittingId).not.toBe(hinted.sittingId);
  const twice = await post('open', {});
  expect(twice.sittingId).toBe(once.sittingId);
  expect(await action(twice, 'hint')).toMatchObject({ stage: 'target' });
});
it('reads a policy the same in any key order, and drops a removed limit back to the default', async (t) => {
  let policy = { activeMinutes: 240, newPerDay: 2 };
  const { post } = setup(t, { assignment: async () => ({ policy }) });
  const first = await post('open', {});
  expect(first.timeLeftMin).toBe(240);
  policy = { newPerDay: 2, activeMinutes: 240 };
  expect((await post('open', {})).sittingId).toBe(first.sittingId);
  policy = { newPerDay: 2 };
  expect((await post('open', {})).timeLeftMin).toBe(20);
});

// Owner ruling 2026-12-18: junk is not dignified. One piece is "Try again." on
// the same blank; only a burst (a rage quit) pauses.
it('answers one swear word or mash with a plain try again: no pause, no ladder, no counted try', async (t) => {
  let clock = 1000;
  const logger = { info: vi.fn(), warn: vi.fn() };
  const { post, action } = setup(t, { logger, now: () => (clock += 30000) });
  const v = await action(await post('open', {}), 'inventory', []);
  for (const value of ['shit', 'asdfasdf']) {
    const after = await action(v, 'answer', value);
    expect(after.feedback).toBe('Try again.');
    expect(after.restrictions).toEqual({ free: false, progression: false });
    expect(after.allowed).toContain('answer');
    // Nothing moved: the same blank, revision, help rung and mistake.
    for (const key of ['stage', 'target', 'revision', 'nextHelp', 'mistake', 'reveal', 'explanation'])
      expect(after[key], key).toEqual(v[key]);
    expect(JSON.stringify(after)).not.toContain(value);
    // Logged, with what he typed, so a grown-up can see it.
    expect(logger.info.mock.calls.at(-1)).toEqual([
      'school.guided-lesson.action',
      expect.objectContaining({ outcome: 'refused', junk: true, typed: value }),
    ]);
  }
  // Junk never counted as a try: the next real answer is the first miss.
  const wrong = await action(v, 'answer', '화났어요');
  expect(wrong.revision).toBeGreaterThan(v.revision);
});

it('pauses with a calm line on four pieces of junk in a minute, and not when they are spread out', async (t) => {
  let clock = 1000;
  const { post, action } = setup(t, { now: () => clock });
  const v = await action(await post('open', {}), 'inventory', []);
  let after;
  for (let i = 0; i < 4; i++) {
    clock += 10000;
    after = await action(v, 'answer', 'shit');
  }
  expect(after.restrictions.free).toBe(true);
  expect(after.notice).toBe("Let's take a short break. Your place is saved.");
  expect(after.feedback).not.toBe('Try again.');

  let slow = 1000;
  const spread = setup(t, { now: () => slow });
  const w = await spread.action(await spread.post('open', {}), 'inventory', []);
  for (let i = 0; i < 4; i++) {
    slow += 75000;
    after = await spread.action(w, 'answer', 'shit');
  }
  expect(after.restrictions.free).toBe(false);
  expect(after.feedback).toBe('Try again.');
});
