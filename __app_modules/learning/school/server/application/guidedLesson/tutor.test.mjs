import { expect, it, vi } from 'vitest';
import { askTutor, judge, playSegment, safeText } from './tutor.mjs';
import { authorizeAction, recordCommitted } from './interaction.mjs';
import { validateJudgeProfile } from '../../domain/guidedLesson/judgeProfile.mjs';
import { readSeedJudgeProfile, seedConfig } from '../../../cli/guidedLesson.mjs';
import { topicIn } from '../../domain/guidedLesson/topics.mjs';
import { withJudgeConfig } from '../../domain/guidedLesson/judgeProfile.mjs';

// The Korean topic with its words from config, as the service puts it on the context.
const topic = topicIn(
  withJudgeConfig({ lessons: [{ adapter: { use: 'korean@1' } }], steps: [], journey: [] }, seedConfig),
  'korean@1',
);
// The shipped tutor profiles (config), as the service puts them on the context.
const judges = Object.fromEntries(
  ['rubric', 'explain', 'misuse'].map((kind) => [kind, validateJudgeProfile(readSeedJudgeProfile('tutor-' + kind), 'tutor-' + kind)]),
);

const help = { situation: 'School', facts: ['Look again.', 'Try the verb.', '비밀'], forbidden: ['비밀'], answer: 'private' };
// Screening asks `misuse`; the tutor asks `pick`. Answer each with its own shape.
const gateway = (answer) => ({
  evaluate: vi.fn(async (state, questions) => {
    if (questions.misuse) return { answers: { misuse: { type: 'yesNo', probability: 0 } } };
    return answer();
  }),
});
const pick = (key, confidence = 0.9) =>
  gateway(async () => ({ answers: { pick: { type: 'choice', choice: key, confidence } } }));
// Three pieces of junk already this minute: the next one is a rage quit, which
// pauses free input (one piece alone only gets "Try again.").
const onEdge = () => ({ junk: [Date.now(), Date.now(), Date.now()] });
const pickCalls = decision => decision.evaluate.mock.calls.filter(([, questions]) => questions.pick);

it('uses only approved facts for typed and spoken input', async () => {
  for (const input of [{ value: 'why?' }, { audio: Buffer.from('sample') }]) {
    const ai = { transcribe: vi.fn(async () => 'why?') };
    const decision = pick('c2');
    expect((await askTutor({ ai, decision, judges, safety: {} }, input, help)).text).toBe('Try the verb.');
    expect(pickCalls(decision)).toHaveLength(1);
    const [, questions] = pickCalls(decision)[0];
    expect(questions.pick.options).toEqual({ c1: 'Look again.', c2: 'Try the verb.' });
    expect(JSON.stringify(decision.evaluate.mock.calls)).not.toMatch(/private|비밀/);
  }
  expect(safeText('비. 밀', help.forbidden)).toBe(false);
});

it('falls back on invalid picks, low confidence and outages without granting credit', async () => {
  const outage = gateway(async () => { throw Error(); });
  for (const decision of [undefined, pick('c9'), pick('비밀'), pick('c3'), pick('c2', 0.2), outage,
    gateway(async () => ({ answers: { pick: { type: 'yesNo', probability: 1 } } }))]) {
    expect((await askTutor({ judges, safety: {}, decision }, { value: 'why?' }, help)).text).toBe('Look again.');
  }
  expect(await judge({ judges }, { value: 'hello', criteria: { form: 'formal' } })).toBe('uncertain');
});

it('screens transcripts, discards rejected text, blocks subsequent capture', async () => {
  const ai = { transcribe: vi.fn(async () => 'asdfasdf') };
  const decision = pick('c2');
  const c = { ai, decision, judges, safety: onEdge() };
  for (let i = 0; i < 2; i++) {
    expect((await askTutor(c, { audio: Buffer.from('a') }, help)).allowed).toBe(false);
  }
  expect(ai.transcribe).toHaveBeenCalledTimes(1);
  expect(pickCalls(decision)).toHaveLength(0);
  expect(JSON.stringify(c.safety)).not.toContain('asdf');
});

it('suppresses a late reply', async () => {
  const c = { judges, safety: onEdge(), decision: gateway(async () => {
    await authorizeAction(c, { type: 'answer', value: 'asdfasdf' });
    return { answers: { pick: { type: 'choice', choice: 'c1', confidence: 0.9 } } };
  }) };
  expect((await askTutor(c, { value: 'why?' }, help)).text).toBeUndefined();
  expect(pickCalls(c.decision)).toHaveLength(1);
});

it('grants only current natural lines', async () => {
  const execute = vi.fn(async () => 'clip');
  const c = { judges, topic, safety: {}, getSpokenClip: { execute } };
  const lines = [{ lang: 'ko', text: '안녕!' }, { lang: 'ko', text: '-(으)세요' }];
  expect(await playSegment(c, lines, 0)).toBe('clip');
  for (const i of [1, 2, 'secret']) expect(await playSegment(c, lines, i)).toBeNull();
  expect(execute).toHaveBeenCalledTimes(1);
});

it('requires a confident decision for every configured criterion', async () => {
  const input = { value: '한글', criteria: { form: 'noun', spacing: true } };
  const answers = { form: { probability: 1 } };
  const decision = { evaluate: async () => ({ answers }) };
  expect(await judge({ judges, decision }, input)).toBe('uncertain');
  answers.spacing = { probability: 0.99 };
  expect(await judge({ judges, decision }, input)).toBe('pass');
});

it('discards audio already in flight when a restriction takes effect', async () => {
  const c = { judges, safety: onEdge(), getSpokenClip: { execute: async () => {
    await authorizeAction(c, { type: 'ask', value: 'asdfasdf' });
    return 'clip';
  } } };
  expect(await playSegment(c, [{ lang: 'en', text: 'Hello.' }], 0)).toBeNull();
});

it('does not count unsuccessful tutor requests toward a rapid progression restriction', async () => {
  let time = 0;
  const c = { judges, safety: {}, now: () => time };
  for (let i = 0; i < 5; i++) {
    time += 30;
    expect(await askTutor(c, { value: 'why?' }, { ...help, facts: ['비밀'] }))
      .toEqual({ allowed: false, structured: true });
  }
  expect((await authorizeAction(c, { type: 'hint' })).allowed).toBe(true);
  expect(c.safety.flags).toBeUndefined();
});

it('allows natural punctuation and rejects pronunciation notation', async () => {
  const c = { judges, topic, safety: {}, getSpokenClip: { execute: async () => 'clip' } };
  for (const text of ['twenty-one', 'Wait…', 'Wait (a moment).'])
    expect(await playSegment(c, [{ lang: 'en', text }], 0)).toBe('clip');
  for (const text of ['-아요', '(으)세요', '가다/오다', '…할까 봐'])
    expect(await playSegment(c, [{ lang: 'ko', text }], 0)).toBeNull();
  expect(await playSegment(c, [{ lang: 'ko', text: '안녕하세요.' }], 0)).toBe('clip');
  // The Hangul notation is the topic's: with no topic, there is no Korean voice either.
  expect(await playSegment({ ...c, topic: undefined }, [{ lang: 'ko', text: '안녕하세요.' }], 0)).toBeNull();
});

it('does not restrict a failed fourth request after three rapid commits', async () => {
  let time = 0;
  const c = { judges, safety: {}, now: () => time };
  for (const type of ['hint', 'help', 'confirm']) {
    time += 30;
    recordCommitted(c, { type });
  }
  time += 30;
  expect(await askTutor(c, { value: 'why?' }, { ...help, facts: ['비밀'] }))
    .toEqual({ allowed: false, structured: true });
  expect(c.safety.flags).toBeUndefined();
  expect(c.safety.recent).toHaveLength(3);
  expect(recordCommitted(c, { type: 'hint' })).toEqual({ allowed: false });
  expect(c.safety.flags[0].reason).toBe('rapid');
});

it('asks only the rubric criteria an item sets, with their rules as data', async () => {
  const decision = { evaluate: vi.fn(async () => ({ answers: { form: { probability: 0.99 } } })) };
  const result = await judge({ judges, decision, safety: {} }, { value: '한글', criteria: { form: 'a noun' }, situation: 'S' });
  expect(result).toBe('pass');
  const [facts, questions] = decision.evaluate.mock.calls[0];
  expect(Object.keys(questions)).toEqual(['form']);
  expect(facts).toEqual({ response: '한글', situation: 'S', criteria: { form: 'a noun' } });
  // The rule is data, never in the instructions.
  expect(questions.form.instructions).not.toContain('a noun');
});

it('reads a rubric probability at the edges as the profile says, and an impossible one as unsure', async () => {
  const verdict = async (probability) =>
    judge(
      { judges, safety: {}, decision: { evaluate: async () => ({ answers: { form: { probability } } }) } },
      { value: '한글', criteria: { form: 'a noun' }, situation: 'S' },
    );
  expect(await verdict(0.95)).toBe('pass');
  expect(await verdict(0.9499)).toBe('uncertain');
  expect(await verdict(0.05)).toBe('fail');
  expect(await verdict(0.0501)).toBe('uncertain');
  for (const p of [-0.1, 1.5, NaN]) expect(await verdict(p)).toBe('uncertain');
});

it('gives a question the misuse model is unsure about the reviewed default answer, not a dead end', async () => {
  const decision = {
    evaluate: vi.fn(async (state, questions) =>
      questions.misuse
        ? { answers: { misuse: { type: 'yesNo', probability: 0.5 } } }
        : { answers: { pick: { type: 'choice', choice: 'c2', confidence: 0.9 } } },
    ),
  };
  const result = await askTutor({ judges, safety: {}, decision }, { value: 'why?' }, help);
  expect(result).toEqual({ allowed: true, text: 'Look again.' });
  expect(pickCalls(decision)).toHaveLength(0);
});
