import { expect, it, vi } from 'vitest';
import { authorizeAction, recordCommitted, restrictions } from './interaction.mjs';
import { validateJudgeProfile } from '../../domain/guidedLesson/judgeProfile.mjs';
import { readSeedJudgeProfile, seedConfig } from '../../../cli/guidedLesson.mjs';
import { topicIn } from '../../domain/guidedLesson/topics.mjs';
import { withJudgeConfig } from '../../domain/guidedLesson/judgeProfile.mjs';

// The shipped tutor profiles (config), as the service puts them on the context.
const judges = Object.fromEntries(
  ['rubric', 'explain', 'misuse'].map((kind) => [kind, validateJudgeProfile(readSeedJudgeProfile('tutor-' + kind), 'tutor-' + kind)]),
);

it('pauses on a burst of mashes, persists across courses and pauses rapid buttons independently', async () => {
  let t = 100;
  // Three mashes already this minute: the fourth is a rage quit.
  const c = { judges, now: () => t, safety: { junk: [40, 60, 80] } };
  expect(await authorizeAction(c, { type: 'answer', value: 'asdfasdf' })).toEqual({ allowed: false, junk: true, burst: true });
  expect(c.safety.junk).toEqual([]);
  expect(JSON.stringify(c.safety)).not.toContain('asdf');
  const next = { ...c, course: 'other', safety: structuredClone(c.safety) };
  expect((await authorizeAction(next, { type: 'talk' })).allowed).toBe(false);
  for (const type of ['hint','hint','help','confirm']) {
    t += 40;
    const grant = await authorizeAction(next, { type });
    expect(grant.allowed).toBe(true);
    expect(recordCommitted(next, { type }).allowed).toBe(type !== 'confirm');
  }
  t += 30000;
  expect(restrictions(next)).toEqual({ free: true, progression: false });
  t = 60100;
  expect(restrictions(next).free).toBe(false);
});

it('allows fast answers, typos, repeated syllables and double taps', async () => {
  const c = { safety: {}, now: () => 0 };
  for (const value of ['하하하하', '잊어버릴까 봐']) {
    expect((await authorizeAction(c, { type: 'answer', value })).allowed).toBe(true);
    recordCommitted(c, { type: 'answer' });
  }
  expect(restrictions(c).progression).toBe(false);
});

it('gives an unsure question the reviewed default and grades an unsure answer; one confident piece of junk is try again, with no pause', async () => {
  const decision = { evaluate: vi.fn() };
  const c = { judges, safety: {}, decision, freeMs: 100, now: () => 0 };
  decision.evaluate.mockResolvedValue({ answers: { misuse: { probability: 0.51 } } });
  // An unsure question gets the reviewed default answer; an unsure answer is graded.
  expect(await authorizeAction(c, { type: 'ask', value: 'what is this?' })).toEqual({ allowed: true, reviewedOnly: true });
  expect(await authorizeAction(c, { type: 'answer', value: '왼쪽이 더 커요' })).toEqual({ allowed: true });
  decision.evaluate.mockResolvedValue({ answers: { misuse: { probability: 0.99 } } });
  expect(await authorizeAction(c, { type: 'ask', value: 'what is this?' })).toMatchObject({ allowed: false, junk: true });
  expect(restrictions(c).free).toBe(false);
  expect(c.safety.freeUntil).toBeUndefined();
  expect(c.safety.flags).toBeUndefined();
});

it('pauses only on a burst: four pieces of junk in a minute, not four spread over five minutes', async () => {
  let t = 0;
  const burst = { judges, safety: {}, now: () => t, freeMs: 100 };
  for (let i = 0; i < 3; i++) {
    t += 10000;
    expect(await authorizeAction(burst, { type: 'answer', value: 'shit' })).toMatchObject({ junk: true });
    expect(restrictions(burst).free).toBe(false);
  }
  t += 10000;
  expect(await authorizeAction(burst, { type: 'answer', value: 'shit' })).toMatchObject({ junk: true, burst: true });
  expect(restrictions(burst).free).toBe(true);
  expect(burst.safety.flags.map((f) => f.reason)).toEqual(['misuse']);
  t = 0;
  const spread = { judges, safety: {}, now: () => t, freeMs: 100 };
  for (let i = 0; i < 4; i++) {
    t += 75000;
    expect(await authorizeAction(spread, { type: 'answer', value: 'asdfasdf' })).toMatchObject({ junk: true });
    expect(restrictions(spread).free).toBe(false);
  }
  expect(spread.safety.flags).toBeUndefined();
});

it('lets ambiguous nonsense through offline without recording misconduct', async () => {
  const c = { judges, safety: {} };
  expect(await authorizeAction(c, { type: 'ask', value: 'zmxcnvbgh' })).toEqual({ allowed: true });
  expect(c.safety.flags).toBeUndefined();
});

it('matches list words as whole tokens, mashes doubled and runs anywhere, and skips a settled answer', async () => {
  const gate = (value, extra = {}) => authorizeAction({ judges, safety: {}, now: () => 0 }, { type: 'answer', value, ...extra });
  expect(await gate('shit')).toMatchObject({ junk: true });
  expect(await gate('oh shit!')).toMatchObject({ junk: true });
  // Inside another word it is not the word.
  expect(await gate('shitake')).toEqual({ allowed: true });
  expect(await gate('asdfasdf')).toMatchObject({ junk: true });
  expect(await gate('asdf')).toEqual({ allowed: true });
  expect(await gate('xqwertyx')).toMatchObject({ junk: true });
  expect(await gate('ㅋㅋㅋㅋㅋㅋㅋㅋ')).toMatchObject({ junk: true });
  // Right or close by the rules: never screened, so never junk.
  expect(await gate('shit', { settled: true })).toEqual({ allowed: true });
});

it('takes the misuse thresholds from the course profile, not code', async () => {
  const decision = { evaluate: vi.fn(async () => ({ answers: { misuse: { probability: 0.6 } } })) };
  const seed = { judges, safety: {}, decision, freeMs: 100, now: () => 0 };
  // The seed reads 0.6 as unsure: the reviewed default, without a flag.
  expect(await authorizeAction(seed, { type: 'ask', value: 'what is this?' })).toEqual({ allowed: true, reviewedOnly: true });
  expect(restrictions(seed).free).toBe(false);
  // A stricter profile calls 0.5 junk, and its burst of two pauses on the second.
  const raw = readSeedJudgeProfile('tutor-misuse');
  raw.verdict.rules[0].when.misuse.atLeast = 0.5;
  raw.burst = { count: 2, withinSeconds: 60 };
  const strict = { judges: { ...judges, misuse: validateJudgeProfile(raw, 'tutor-misuse') }, safety: {}, decision, freeMs: 100, now: () => 0 };
  expect(await authorizeAction(strict, { type: 'ask', value: 'what is this?' })).toMatchObject({ junk: true });
  expect(restrictions(strict).free).toBe(false);
  expect(await authorizeAction(strict, { type: 'ask', value: 'what is this?' })).toMatchObject({ junk: true, burst: true });
  expect(restrictions(strict).free).toBe(true);
  // The instructions come from the profile.
  expect(decision.evaluate.mock.calls[0][1].misuse.instructions).toBe(raw.questions[0].instructions);
  expect(decision.evaluate.mock.calls[0][0]).toMatchObject({ action: 'ask', line: 'what is this?' });
});

it('reads the misuse probability at the edges as the profile says, and an impossible one as unsure', async () => {
  const gate = async (probability) => {
    const c = {
      judges,
      safety: {},
      now: () => 0,
      freeMs: 100,
      decision: { evaluate: async () => ({ answers: { misuse: { probability } } }) },
    };
    const result = await authorizeAction(c, { type: 'ask', value: 'what is this?' });
    return restrictions(c).free ? 'restricted' : result.junk ? 'junk' : result.reviewedOnly ? 'reviewed' : 'allowed';
  };
  expect(await gate(0.98)).toBe('junk');
  expect(await gate(0.9799)).toBe('reviewed');
  expect(await gate(0.2)).toBe('allowed');
  expect(await gate(0.2001)).toBe('reviewed');
  // Outside 0..1 is no answer: unsure, so a question gets the reviewed default.
  for (const p of [1.5, -0.2]) expect(await gate(p)).toBe('reviewed');
});

it("takes the language's swear words and keyboard mashes from the topic's words", async () => {
  const topic = topicIn(
    withJudgeConfig({ lessons: [{ adapter: { use: 'korean@1' } }], steps: [], journey: [] }, seedConfig),
    'korean@1',
  );
  for (const value of ['씨발', 'ㅁㄴㅇㄹㅁㄴㅇㄹ']) {
    const c = { topic, safety: {}, now: () => 0, freeMs: 100 };
    expect(await authorizeAction(c, { type: 'answer', value })).toMatchObject({ allowed: false, junk: true });
    expect(restrictions(c).free).toBe(false);
    // Without the topic's lists the generic filter does not know them.
    const bare = { safety: {}, now: () => 0 };
    expect((await authorizeAction(bare, { type: 'answer', value })).allowed).toBe(true);
  }
});
