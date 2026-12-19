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

it('drops the first mash, persists across courses and pauses rapid buttons independently', async () => {
  let t = 100;
  const c = { now: () => t, safety: {} };
  expect((await authorizeAction(c, { type: 'answer', value: 'asdfasdf' })).allowed).toBe(false);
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

it('routes ambiguity to structured help without a flag, restricts only confident misuse', async () => {
  const decision = { evaluate: vi.fn() };
  const c = { judges, safety: {}, decision, freeMs: 100, now: () => 0 };
  for (const probability of [0.51, 0.99]) {
    decision.evaluate.mockResolvedValue({ answers: { misuse: { probability } } });
    const result = await authorizeAction(c, { type: 'ask', value: 'what is this?' });
    expect(result.allowed).toBe(false);
    expect(restrictions(c).free).toBe(probability > 0.9);
  }
  expect(c.safety.freeUntil).toBe(100);
});

it('uses structured help offline for ambiguous nonsense without recording misconduct', async () => {
  const c = { safety: {} };
  expect(await authorizeAction(c, { type: 'ask', value: 'zmxcnvbgh' }))
    .toEqual({ allowed: false, structured: true });
  expect(c.safety.flags).toBeUndefined();
});

it('takes the misuse thresholds from the course profile, not code', async () => {
  const decision = { evaluate: vi.fn(async () => ({ answers: { misuse: { probability: 0.6 } } })) };
  const seed = { judges, safety: {}, decision, freeMs: 100, now: () => 0 };
  // The seed sends 0.6 to structured help without a flag.
  expect(await authorizeAction(seed, { type: 'ask', value: 'what is this?' })).toEqual({ allowed: false, structured: true });
  expect(restrictions(seed).free).toBe(false);
  // A stricter profile pauses free input at 0.5.
  const raw = readSeedJudgeProfile('tutor-misuse');
  raw.verdict.rules[0].when.misuse.atLeast = 0.5;
  const strict = { judges: { ...judges, misuse: validateJudgeProfile(raw, 'tutor-misuse') }, safety: {}, decision, freeMs: 100, now: () => 0 };
  expect((await authorizeAction(strict, { type: 'ask', value: 'what is this?' })).allowed).toBe(false);
  expect(restrictions(strict).free).toBe(true);
  // The instructions come from the profile.
  expect(decision.evaluate.mock.calls[0][1].misuse.instructions).toBe(raw.questions[0].instructions);
  expect(decision.evaluate.mock.calls[0][0]).toEqual({ action: 'ask', line: 'what is this?' });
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
    return restrictions(c).free ? 'restricted' : result.allowed ? 'allowed' : 'structured';
  };
  expect(await gate(0.98)).toBe('restricted');
  expect(await gate(0.9799)).toBe('structured');
  expect(await gate(0.2)).toBe('allowed');
  expect(await gate(0.2001)).toBe('structured');
  // Outside 0..1 is no answer: structured help, as the old 0.5 guard did.
  for (const p of [1.5, -0.2]) expect(await gate(p)).toBe('structured');
});

it("takes the language's swear words and keyboard mashes from the topic's words", async () => {
  const topic = topicIn(
    withJudgeConfig({ lessons: [{ adapter: { use: 'korean@1' } }], steps: [], journey: [] }, seedConfig),
    'korean@1',
  );
  for (const value of ['씨발', 'ㅁㄴㅇㄹㅁㄴㅇㄹ']) {
    const c = { topic, safety: {}, now: () => 0, freeMs: 100 };
    expect((await authorizeAction(c, { type: 'answer', value })).allowed).toBe(false);
    expect(restrictions(c).free).toBe(true);
    // Without the topic's lists the generic filter does not know them.
    const bare = { safety: {}, now: () => 0 };
    expect((await authorizeAction(bare, { type: 'answer', value })).allowed).toBe(true);
  }
});
