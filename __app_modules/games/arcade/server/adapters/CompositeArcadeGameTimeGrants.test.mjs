import { describe, it, expect } from 'vitest';
import { CompositeArcadeGameTimeGrants } from './CompositeArcadeGameTimeGrants.mjs';
import { IArcadeGameTimeGrant } from '../application/ports/IArcadeGameTimeGrant.mjs';
import { EnforceArcadeGameBudget } from '../application/usecases/EnforceArcadeGameBudget.mjs';

// IF13.4: one place owns the order the two grant sources are asked in.
const SESSION = { id: 'ps_1', deviceId: 'tv', playedMs: 60_000, userId: 'kid', isEnded: () => false };

function source(answer) {
  const calls = { forSession: 0, mayStart: 0, sessionEnded: [] };
  return {
    calls,
    async forSession() { calls.forSession += 1; if (answer instanceof Error) throw answer; return answer; },
    async mayStart() { calls.mayStart += 1; return null; },
    async sessionEnded(...args) { calls.sessionEnded.push(args); },
  };
}
const compose = (first, second) => {
  const primary = source(first); const fallback = source(second);
  return { primary, fallback, grants: new CompositeArcadeGameTimeGrants({ primary, fallback }) };
};
const LOCAL = { grantedMs: 20 * 60_000, grantRef: 'ledger:kid:2026-12-01' };

describe('CompositeArcadeGameTimeGrants: who answers', () => {
  it('is a grants port', () => {
    expect(compose(null, null).grants).toBeInstanceOf(IArcadeGameTimeGrant);
  });

  it('a denial (zero time) is the answer: the fallback is not asked', async () => {
    const t = compose({ grantedMs: 0, grantRef: 'unpaid' }, LOCAL);
    expect(await t.grants.forSession(SESSION)).toEqual({ grantedMs: 0, grantRef: 'unpaid' });
    expect([t.primary.calls.forSession, t.fallback.calls.forSession]).toEqual([1, 0]);
  });

  it('unlimited is the answer: the fallback is not asked', async () => {
    const t = compose({ grantedMs: null, grantRef: 'admin' }, LOCAL);
    expect(await t.grants.forSession(SESSION)).toEqual({ grantedMs: null, grantRef: 'admin' });
    expect([t.primary.calls.forSession, t.fallback.calls.forSession]).toEqual([1, 0]);
  });

  it('a limited grant is the answer: the fallback is not asked', async () => {
    const t = compose({ grantedMs: 600_000, grantRef: 'g1' }, LOCAL);
    expect((await t.grants.forSession(SESSION)).grantRef).toBe('g1');
    expect([t.primary.calls.forSession, t.fallback.calls.forSession]).toEqual([1, 0]);
  });

  it('a failure is passed on: the fallback is not asked, so local time never stands in for a broken market', async () => {
    const t = compose(new Error('market store unreadable'), LOCAL);
    await expect(t.grants.forSession(SESSION)).rejects.toThrow('market store unreadable');
    expect([t.primary.calls.forSession, t.fallback.calls.forSession]).toEqual([1, 0]);
  });

  it('abstention (null) asks the fallback: two calls, and its answer stands', async () => {
    const t = compose(null, LOCAL);
    expect(await t.grants.forSession(SESSION)).toEqual(LOCAL);
    expect([t.primary.calls.forSession, t.fallback.calls.forSession]).toEqual([1, 1]);
    const both = compose(null, null);
    expect(await both.grants.forSession(SESSION)).toBeNull();
    expect([both.primary.calls.forSession, both.fallback.calls.forSession]).toEqual([1, 1]);
  });

  it('a malformed answer from the first source is not abstention: it is returned for the enforcer to refuse', async () => {
    const t = compose({ grantRef: 'g1' }, LOCAL);
    expect(await t.grants.forSession(SESSION)).toEqual({ grantRef: 'g1' });
    expect(t.fallback.calls.forSession).toBe(0);
  });

  it('launch permission and the end of a session go to the first source only', async () => {
    const t = compose(null, null);
    expect(await t.grants.mayStart({ deviceId: 'tv', userId: 'kid' })).toBeNull();
    await t.grants.sessionEnded(SESSION, { reason: 'expired' });
    expect([t.primary.calls.mayStart, t.fallback.calls.mayStart]).toEqual([1, 0]);
    expect(t.primary.calls.sessionEnded).toEqual([[SESSION, { reason: 'expired' }]]);
    expect(t.fallback.calls.sessionEnded).toEqual([]);
  });

  it('has no launch opinion when the first source has none to give', async () => {
    const grants = new CompositeArcadeGameTimeGrants({ primary: { forSession: async () => null }, fallback: source(null) });
    expect(grants.mayStart).toBeUndefined();
    await expect(grants.sessionEnded(SESSION)).resolves.toBeUndefined();
  });

  it('needs both sources', () => {
    expect(() => new CompositeArcadeGameTimeGrants({ primary: source(null) })).toThrow(/fallback/);
    expect(() => new CompositeArcadeGameTimeGrants({ fallback: source(null) })).toThrow(/primary/);
  });
});

describe('CompositeArcadeGameTimeGrants under the enforcer', () => {
  const run = async (first, second) => {
    const t = compose(first, second);
    const killed = []; const seen = [];
    const enforcer = new EnforceArcadeGameBudget({
      grants: t.grants,
      terminator: { endPlay: async (d) => { killed.push(d); return { ok: true }; } },
      sessions: { save: async () => {} },
      logger: { info() {}, warn: (e) => seen.push(e), error: (e) => seen.push(e) },
    });
    await enforcer.progress({ ...SESSION, end() {} });
    return { ...t, killed, seen };
  };

  it('a market that is not selling (an invalid config abstains) leaves the session to local time', async () => {
    // MarketArcadeGrants answers null while its config is invalid or not live.
    const t = await run(null, { grantedMs: 30_000, grantRef: 'ledger:kid:2026-12-01' });
    expect(t.killed).toEqual(['tv']); // 60 s played against 30 s of local time
    expect(t.fallback.calls.forSession).toBe(1);
  });

  it('a market that fails skips this check: nothing is stopped and local time is not consulted', async () => {
    const t = await run(new Error('market store unreadable'), { grantedMs: 30_000, grantRef: 'ledger:kid:2026-12-01' });
    expect(t.killed).toEqual([]);
    expect(t.seen).toEqual(['arcade.budget.grant_unavailable']);
    expect(t.fallback.calls.forSession).toBe(0);
  });
});
