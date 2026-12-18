import { expect, it, vi } from 'vitest';
import { authorizeAction, recordCommitted, restrictions } from './interaction.mjs';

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
  const c = { safety: {}, decision, freeMs: 100, now: () => 0 };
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
