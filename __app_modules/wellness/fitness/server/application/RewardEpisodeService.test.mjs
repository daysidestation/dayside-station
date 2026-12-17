import { describe, it, expect, beforeEach, vi } from 'vitest';
import { RewardEpisodeService, RewardError } from './RewardEpisodeService.mjs';

const H = 'h1';
const at = (iso) => Date.parse(iso);
const DAY = '2026-12-16';
const START = at('2026-12-16T04:00:00Z');
const END = at('2026-12-17T04:00:00Z');

const ep = (id, seasonIndex, episodeIndex) => ({
  id, title: `Title ${id}`, thumbnail: `/thumb/${id}.jpg`, duration: 1320, seasonIndex, episodeIndex,
});

const RAW = {
  sets: [
    { id: 'cartoons', label: 'Cartoons', pick: 'free_pick', sources: [
      { show: 'cat:show-1', exclude: ['cat:e3'] },
      { episodes: ['cat:x1', 'cat:missing'] },
    ] },
    { id: 'series', label: 'Series', pick: 'in_order', sources: [{ show: 'cat:show-2' }] },
  ],
  overrides: { 'child-c': [] },
};

function memoryStore() {
  const days = new Map(); // `${h}:${day}` -> { schoolDay, claims }
  let progress = new Map();
  const clone = (v) => structuredClone(v);
  const store = {
    writes: 0,
    async loadDay({ householdId, schoolDay }) {
      return clone(days.get(`${householdId}:${schoolDay}`) ?? { schoolDay, claims: {} });
    },
    async saveDay({ householdId, schoolDay, value }) {
      if (!value?.claims || typeof value.claims !== 'object' || Array.isArray(value.claims)) throw new TypeError('bad claims');
      store.writes += 1;
      days.set(`${householdId}:${schoolDay}`, clone({ schoolDay, claims: value.claims }));
    },
    async recentDays({ householdId, limit = 2 }) {
      return [...days.entries()]
        .filter(([k]) => k.startsWith(`${householdId}:`))
        .map(([, v]) => clone(v))
        .sort((a, b) => b.schoolDay.localeCompare(a.schoolDay))
        .slice(0, limit);
    },
    async loadProgress({ householdId }) { return clone(progress.get(householdId) ?? { children: {} }); },
    async saveProgress({ householdId, value }) { store.writes += 1; progress.set(householdId, clone({ children: value.children })); },
    rawDay: (schoolDay) => days.get(`${H}:${schoolDay}`),
  };
  return store;
}

describe('RewardEpisodeService', () => {
  let t, clock, logger, store, intents, verified, decisions, catalog, gate, service;

  const verify = (childId) => {
    const intentId = `intent-${childId}-${verified.size}`;
    verified.add(`${intentId}|${childId}`);
    return intentId;
  };
  const claimFor = (childId, over = {}) => service.claim({
    householdId: H, childId, intentId: verify(childId), setId: 'cartoons', episodeId: 'cat:e1', ...over,
  });
  const statusOf = async (childId) => (await service.status({ householdId: H, childIds: [childId] }))[0];
  const loggedNames = () => logger.info.mock.calls.map((c) => c[0]).concat(logger.warn.mock.calls.map((c) => c[0]));

  beforeEach(() => {
    t = at('2026-12-16T17:00:00Z');
    clock = { now: () => t };
    logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    store = memoryStore();
    verified = new Set();
    intents = {
      open: vi.fn(({ childId }) => ({ intentId: `opened-${childId}`, expiresAt: t + 60_000 })),
      consume: vi.fn(({ intentId, childId }) => verified.delete(`${intentId}|${childId}`)),
    };
    decisions = {};
    gate = vi.fn(async ({ childId }) => {
      const d = childId in decisions ? decisions[childId] : 'granted';
      if (d === null) return null;
      return {
        granted: d === 'granted' || d === 'degraded',
        degraded: d === 'degraded',
        basisState: d === 'indeterminate' ? 'indeterminate' : 'known',
        schoolDay: DAY, periodEndsAt: END, reasons: [],
      };
    });
    catalog = {
      down: false,
      listShowEpisodes: vi.fn(async (showId) => {
        if (catalog.down) throw new Error('provider down');
        if (showId === 'cat:show-1') return [ep('cat:e2', 1, 2), ep('cat:e1', 1, 1), ep('cat:e3', 1, 3)];
        if (showId === 'cat:show-2') return [ep('cat:s2', 1, 2), ep('cat:s1', 1, 1), ep('cat:s3', 1, 3)];
        return [];
      }),
      getEpisode: vi.fn(async (id) => {
        if (catalog.down) throw new Error('provider down');
        return id === 'cat:x1' ? ep('cat:x1') : null;
      }),
    };
    service = new RewardEpisodeService({ store, intents, rewardConfig: () => RAW, gate, catalog, clock, logger });
  });

  describe('dormant (enabled: false)', () => {
    const off = () => { service = new RewardEpisodeService({ store, intents, rewardConfig: () => ({ ...RAW, enabled: false }), gate, catalog, clock, logger }); };
    it('reports unavailable for every child, even one with a standing claim', async () => {
      await claimFor('child-a');
      off();
      const rows = await service.status({ householdId: H, childIds: ['child-a', 'child-b'] });
      expect(rows.map((r) => r.state)).toEqual(['unavailable', 'unavailable']);
    });
    it('refuses options, scan, claim, resume with REWARDS_DISABLED and writes nothing', async () => {
      off();
      const writes = store.writes;
      for (const call of [
        () => service.options({ householdId: H, childId: 'child-a' }),
        () => service.openScan({ householdId: H, childId: 'child-a' }),
        () => claimFor('child-a'),
        () => service.resume({ householdId: H, childId: 'child-a', intentId: verify('child-a') }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'REWARDS_DISABLED', status: 409 });
      }
      expect(store.writes).toBe(writes);
      expect(await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 100 })).toEqual({ completed: false });
    });
    it('gives no exemption, and flipping back restores the claim and exemption', async () => {
      await claimFor('child-a');
      const args = { householdId: H, contentId: 'cat:e1', participantIds: ['child-a'], nowMs: t };
      expect(await service.isExempt(args)).toBe(true);
      off();
      expect(await service.isExempt(args)).toBe(false);
      service = new RewardEpisodeService({ store, intents, rewardConfig: () => ({ ...RAW, enabled: true }), gate, catalog, clock, logger });
      expect(await service.isExempt(args)).toBe(true);
      expect((await statusOf('child-a')).state).toBe('claimed');
    });
  });

  describe('config', () => {
    it('wraps a malformed config in RewardError config-invalid 500 and logs the message at error', async () => {
      service = new RewardEpisodeService({ store, intents, rewardConfig: () => ({ sets: 'nope' }), gate, catalog, clock, logger });
      for (const call of [
        () => service.status({ householdId: H, childIds: ['child-a'] }),
        () => service.options({ householdId: H, childId: 'child-a' }),
      ]) {
        const err = await call().catch((e) => e);
        expect(err).toBeInstanceOf(RewardError);
        expect(err).toMatchObject({ code: 'config-invalid', status: 500, extra: {} });
      }
      expect(logger.error).toHaveBeenCalledWith('fitness.reward_episode.config_invalid', expect.objectContaining({ householdId: H, error: expect.stringContaining('sets') }));
    });
  });

  describe('status', () => {
    it('is available when the gate grants', async () => {
      expect(await statusOf('child-a')).toEqual({ childId: 'child-a', state: 'available', schoolDay: DAY });
      expect(gate).toHaveBeenCalledWith({ householdId: H, childId: 'child-a', capabilityId: 'fitness.reward-episode', nowMs: t });
    });

    it('is locked/not-earned when denied or when no entitlement item exists', async () => {
      decisions['child-a'] = 'denied';
      decisions['child-b'] = null;
      const out = await service.status({ householdId: H, childIds: ['child-a', 'child-b'] });
      expect(out[0]).toMatchObject({ childId: 'child-a', state: 'locked', reason: 'not-earned' });
      expect(out[1]).toMatchObject({ childId: 'child-b', state: 'locked', reason: 'not-earned' });
    });

    it('is locked/indeterminate when degraded, indeterminate, or the gate throws', async () => {
      decisions['child-a'] = 'degraded';
      decisions['child-b'] = 'indeterminate';
      const out = await service.status({ householdId: H, childIds: ['child-a', 'child-b'] });
      expect(out.map((s) => [s.state, s.reason])).toEqual([['locked', 'indeterminate'], ['locked', 'indeterminate']]);
      gate.mockRejectedValueOnce(new Error('gates down'));
      expect(await statusOf('child-a')).toMatchObject({ state: 'locked', reason: 'indeterminate' });
    });

    it('is unavailable/no-sets for a child with no sets', async () => {
      expect(await statusOf('child-c')).toMatchObject({ childId: 'child-c', state: 'unavailable', reason: 'no-sets' });
    });

    it('is claimed after a claim (even if the gate now denies) and completed after complete', async () => {
      const { claim } = await claimFor('child-a');
      decisions['child-a'] = 'denied';
      expect(await statusOf('child-a')).toEqual({ childId: 'child-a', state: 'claimed', schoolDay: DAY, claim });
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 92 });
      const s = await statusOf('child-a');
      expect(s.state).toBe('completed');
      expect(s.claim.completedAt).toBe(t);
    });

    it('reads recentDays once for many children', async () => {
      const spy = vi.spyOn(store, 'recentDays');
      await service.status({ householdId: H, childIds: ['child-a', 'child-b', 'child-c'] });
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('stamps forfeitedAt on a stale uncompleted claim, once, and logs forfeit', async () => {
      await claimFor('child-a');
      t = END + 1000;
      decisions['child-a'] = 'denied';
      expect(await statusOf('child-a')).toMatchObject({ state: 'locked', reason: 'not-earned' });
      expect(store.rawDay(DAY).claims['child-a'].forfeitedAt).toBe(END + 1000);
      expect(logger.info).toHaveBeenCalledWith('fitness.reward_episode.forfeit', expect.objectContaining({ childId: 'child-a', episodeId: 'cat:e1', schoolDay: DAY }));
      const writes = store.writes;
      t += 5000;
      await statusOf('child-a');
      expect(store.writes).toBe(writes);
      expect(store.rawDay(DAY).claims['child-a'].forfeitedAt).toBe(END + 1000);
    });

    it('still succeeds while the catalog is down', async () => {
      catalog.down = true;
      await expect(statusOf('child-a')).resolves.toMatchObject({ state: 'available' });
    });
  });

  describe('options', () => {
    it('lists ordered, eligible episodes per set (free_pick all, in_order next)', async () => {
      const { sets } = await service.options({ householdId: H, childId: 'child-a' });
      expect(sets.map((s) => [s.id, s.label, s.pick])).toEqual([['cartoons', 'Cartoons', 'free_pick'], ['series', 'Series', 'in_order']]);
      expect(sets[0].episodes.map((e) => e.id)).toEqual(['cat:e1', 'cat:e2', 'cat:x1']);
      expect(sets[1].episodes.map((e) => e.id)).toEqual(['cat:s1']);
    });

    it('free_pick does not exclude prior claims; in_order advances on progress', async () => {
      await claimFor('child-a', { setId: 'series', episodeId: 'cat:s1' });
      const { sets } = await service.options({ householdId: H, childId: 'child-a' });
      expect(sets[1].episodes.map((e) => e.id)).toEqual(['cat:s2']);
      const other = await service.options({ householdId: H, childId: 'child-b' });
      expect(other.sets[1].episodes.map((e) => e.id)).toEqual(['cat:s1']);
      expect(other.sets[0].episodes.map((e) => e.id)).toEqual(['cat:e1', 'cat:e2', 'cat:x1']);
    });

    it('omits sets whose eligible list is empty', async () => {
      catalog.listShowEpisodes.mockImplementation(async (showId) => (showId === 'cat:show-2' ? [] : [ep('cat:e1', 1, 1)]));
      const { sets } = await service.options({ householdId: H, childId: 'child-a' });
      expect(sets.map((s) => s.id)).toEqual(['cartoons']);
    });

    it('returns no sets for a child with none', async () => {
      expect(await service.options({ householdId: H, childId: 'child-c' })).toEqual({ sets: [] });
    });

    it('throws catalog-unavailable 503 when the catalog fails', async () => {
      catalog.down = true;
      const err = await service.options({ householdId: H, childId: 'child-a' }).catch((e) => e);
      expect(err).toBeInstanceOf(RewardError);
      expect([err.code, err.status]).toEqual(['catalog-unavailable', 503]);
    });
  });

  describe('openScan', () => {
    it('delegates to intents.open', async () => {
      expect(await service.openScan({ householdId: H, childId: 'child-a' })).toEqual({ intentId: 'opened-child-a', expiresAt: t + 60_000 });
      expect(intents.open).toHaveBeenCalledWith({ householdId: H, childId: 'child-a' });
    });
  });

  describe('claim', () => {
    it('saves the claim with the gate period and episode details, and logs claimed', async () => {
      const { claim } = await claimFor('child-a');
      expect(claim).toEqual({
        childId: 'child-a', schoolDay: DAY, setId: 'cartoons', episodeId: 'cat:e1',
        title: 'Title cat:e1', thumbnail: '/thumb/cat:e1.jpg', duration: 1320,
        claimedAt: t, periodEndsAt: END, completedAt: null, forfeitedAt: null,
      });
      expect(store.rawDay(DAY).claims['child-a']).toEqual(claim);
      expect(logger.info).toHaveBeenCalledWith('fitness.reward_episode.claimed', expect.objectContaining({ childId: 'child-a', episodeId: 'cat:e1', setId: 'cartoons', schoolDay: DAY }));
    });

    it('appends in_order progress only for in_order sets', async () => {
      await claimFor('child-a', { setId: 'series', episodeId: 'cat:s1' });
      expect((await store.loadProgress({ householdId: H })).children).toEqual({ 'child-a': { series: ['cat:s1'] } });
      await claimFor('child-b');
      expect((await store.loadProgress({ householdId: H })).children).toEqual({ 'child-a': { series: ['cat:s1'] } });
    });

    it('lets each child claim separately on the same day', async () => {
      await claimFor('child-a');
      await claimFor('child-b', { episodeId: 'cat:e2' });
      expect(Object.keys(store.rawDay(DAY).claims).sort()).toEqual(['child-a', 'child-b']);
    });

    const refusal = async (promise, code, status) => {
      const err = await promise.catch((e) => e);
      expect(err).toBeInstanceOf(RewardError);
      expect([err.code, err.status]).toEqual([code, status]);
      return err;
    };

    it('refuses without a verified scan (403) and logs denied', async () => {
      await refusal(service.claim({ householdId: H, childId: 'child-a', intentId: 'nope', setId: 'cartoons', episodeId: 'cat:e1' }), 'scan-not-verified', 403);
      expect(logger.info).toHaveBeenCalledWith('fitness.reward_episode.denied', { childId: 'child-a', reason: 'scan-not-verified' });
      expect(store.writes).toBe(0);
    });

    it('burns the scan even when the claim is refused', async () => {
      decisions['child-a'] = 'denied';
      const intentId = verify('child-a');
      await refusal(service.claim({ householdId: H, childId: 'child-a', intentId, setId: 'cartoons', episodeId: 'cat:e1' }), 'not-earned', 403);
      decisions['child-a'] = 'granted';
      await refusal(service.claim({ householdId: H, childId: 'child-a', intentId, setId: 'cartoons', episodeId: 'cat:e1' }), 'scan-not-verified', 403);
    });

    it('refuses a second claim the same day with 409 carrying the first claim', async () => {
      const { claim } = await claimFor('child-a');
      const err = await refusal(claimFor('child-a', { episodeId: 'cat:e2' }), 'already-claimed', 409);
      expect(err.extra).toEqual({ claim });
    });

    it('records exactly one of two concurrent claims', async () => {
      const results = await Promise.allSettled([claimFor('child-a'), claimFor('child-a', { episodeId: 'cat:e2' })]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((r) => r.status === 'rejected').reason;
      expect([rejected.code, rejected.status]).toEqual(['already-claimed', 409]);
      expect(rejected.extra.claim.episodeId).toBe('cat:e1');
      expect(store.rawDay(DAY).claims['child-a'].episodeId).toBe('cat:e1');
    });

    it('refuses not-earned (403) when denied, degraded, indeterminate, or no item', async () => {
      for (const d of ['denied', 'degraded', 'indeterminate', null]) {
        decisions['child-a'] = d;
        await refusal(claimFor('child-a'), 'not-earned', 403);
      }
      expect(store.writes).toBe(0);
    });

    it('refuses an unknown set (400), including a set not given to this child', async () => {
      await refusal(claimFor('child-a', { setId: 'nope' }), 'unknown-set', 400);
      await refusal(claimFor('child-c', { setId: 'cartoons' }), 'unknown-set', 400);
    });

    it('refuses an ineligible episode (400): excluded, unknown, or out of order', async () => {
      await refusal(claimFor('child-a', { episodeId: 'cat:e3' }), 'not-eligible', 400);
      await refusal(claimFor('child-a', { episodeId: 'cat:missing' }), 'not-eligible', 400);
      await refusal(claimFor('child-a', { setId: 'series', episodeId: 'cat:s2' }), 'not-eligible', 400);
      expect(store.writes).toBe(0);
    });

    it('fails closed (403 not-earned, nothing written) on a grant without schoolDay or periodEndsAt', async () => {
      for (const broken of [{ schoolDay: undefined }, { periodEndsAt: undefined }, { schoolDay: '' }, { periodEndsAt: 'soon' }, { periodEndsAt: t - 1 }]) {
        gate.mockResolvedValueOnce({ granted: true, degraded: false, basisState: 'known', schoolDay: DAY, periodEndsAt: END, reasons: [], ...broken });
        await refusal(claimFor('child-a'), 'not-earned', 403);
      }
      expect(store.writes).toBe(0);
      gate.mockResolvedValueOnce({ granted: true, degraded: false, basisState: 'known', reasons: [] });
      expect(await statusOf('child-a')).toMatchObject({ state: 'locked', reason: 'not-earned' });
    });

    it('returns 409 for a child holding a current claim even when the gate now returns null', async () => {
      const { claim } = await claimFor('child-a');
      decisions['child-a'] = null;
      const err = await refusal(claimFor('child-a', { episodeId: 'cat:e2' }), 'already-claimed', 409);
      expect(err.extra).toEqual({ claim });
    });

    it('a stalled catalog during a claim blocks neither status nor resume', async () => {
      await claimFor('child-b');
      catalog.listShowEpisodes.mockImplementation(() => new Promise(() => {}));
      const stalled = claimFor('child-a');
      let settled = false;
      stalled.finally(() => { settled = true; }).catch(() => {});
      const out = await service.status({ householdId: H, childIds: ['child-a', 'child-b'] });
      expect(out.map((s) => s.state)).toEqual(['available', 'claimed']);
      await expect(service.resume({ householdId: H, childId: 'child-b', intentId: verify('child-b') })).resolves.toMatchObject({ claim: { childId: 'child-b' } });
      await service.complete({ householdId: H, childId: 'child-b', episodeId: 'cat:e1', percent: 100 });
      expect(store.rawDay(DAY).claims['child-b'].completedAt).toBe(t);
      expect(settled).toBe(false);
    });

    it('status concurrent with a claim settles both and never sees a half-written claim', async () => {
      const [claimed, statuses] = await Promise.all([claimFor('child-a'), service.status({ householdId: H, childIds: ['child-a'] })]);
      expect(['available', 'claimed']).toContain(statuses[0].state);
      if (statuses[0].state === 'claimed') expect(statuses[0].claim).toEqual(claimed.claim);
      expect(await statusOf('child-a')).toMatchObject({ state: 'claimed', claim: claimed.claim });
    });

    it('throws catalog-unavailable 503 and leaves the store untouched', async () => {
      catalog.down = true;
      await refusal(claimFor('child-a'), 'catalog-unavailable', 503);
      expect(store.writes).toBe(0);
      expect(store.rawDay(DAY)).toBeUndefined();
    });
  });

  describe('resume', () => {
    it('resumes from the ledger alone while the gate denies and the catalog is down', async () => {
      const { claim } = await claimFor('child-a');
      decisions['child-a'] = 'denied';
      catalog.down = true;
      gate.mockClear();
      const out = await service.resume({ householdId: H, childId: 'child-a', intentId: verify('child-a') });
      expect(out).toEqual({ claim });
      expect(gate).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith('fitness.reward_episode.resumed', expect.objectContaining({ childId: 'child-a', episodeId: 'cat:e1' }));
    });

    it('requires a verified scan', async () => {
      await claimFor('child-a');
      const err = await service.resume({ householdId: H, childId: 'child-a', intentId: 'nope' }).catch((e) => e);
      expect([err.code, err.status]).toEqual(['scan-not-verified', 403]);
    });

    it('has nothing to resume without a claim, or after completion', async () => {
      let err = await service.resume({ householdId: H, childId: 'child-a', intentId: verify('child-a') }).catch((e) => e);
      expect([err.code, err.status]).toEqual(['nothing-to-resume', 404]);
      await claimFor('child-a');
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 95 });
      err = await service.resume({ householdId: H, childId: 'child-a', intentId: verify('child-a') }).catch((e) => e);
      expect([err.code, err.status]).toEqual(['nothing-to-resume', 404]);
    });

    it('after periodEndsAt → 404 and the claim is stamped forfeitedAt', async () => {
      await claimFor('child-a');
      t = END;
      const err = await service.resume({ householdId: H, childId: 'child-a', intentId: verify('child-a') }).catch((e) => e);
      expect([err.code, err.status]).toEqual(['nothing-to-resume', 404]);
      expect(store.rawDay(DAY).claims['child-a'].forfeitedAt).toBe(END);
      expect(loggedNames()).toContain('fitness.reward_episode.forfeit');
      expect(logger.info).toHaveBeenCalledWith('fitness.reward_episode.denied', { childId: 'child-a', reason: 'nothing-to-resume' });
    });
  });

  describe('complete', () => {
    it('stamps completedAt at >= 90% for the current claim, idempotently', async () => {
      await claimFor('child-a');
      t += 1000;
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 90 });
      const stamped = store.rawDay(DAY).claims['child-a'].completedAt;
      expect(stamped).toBe(t);
      const writes = store.writes;
      t += 1000;
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 99 });
      expect(store.rawDay(DAY).claims['child-a'].completedAt).toBe(stamped);
      expect(store.writes).toBe(writes);
      expect(logger.info.mock.calls.filter((c) => c[0] === 'fitness.reward_episode.completed')).toHaveLength(1);
    });

    it('stamps completedAt after periodEndsAt inside the play-through window; the exemption runs on to the window end', async () => {
      t = at('2026-12-17T03:55:00Z');
      await claimFor('child-a');
      t = at('2026-12-17T04:20:00Z');
      await statusOf('child-a'); // forfeit sweep stamps it first
      expect(store.rawDay(DAY).claims['child-a'].forfeitedAt).toBe(t);
      const exempt = () => service.isExempt({ householdId: H, contentId: 'cat:e1', participantIds: ['child-a'], nowMs: t });
      expect(await exempt()).toBe(true);
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e2', percent: 100 });
      expect(store.rawDay(DAY).claims['child-a'].completedAt).toBeNull();
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 95 });
      const stamped = t;
      expect(store.rawDay(DAY).claims['child-a'].completedAt).toBe(stamped);
      expect(await exempt()).toBe(true); // the last 10% still plays unmetered
      t += 60_000;
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 100 });
      expect(store.rawDay(DAY).claims['child-a'].completedAt).toBe(stamped);
    });

    it('is a no-op past the play-through window', async () => {
      t = at('2026-12-17T03:55:00Z');
      await claimFor('child-a');
      t = at('2026-12-17T06:55:00Z');
      const writes = store.writes;
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 100 });
      expect(store.writes).toBe(writes);
      expect(store.rawDay(DAY).claims['child-a'].completedAt).toBeNull();
    });

    it('forfeit sweep concurrent with complete loses neither stamp', async () => {
      t = at('2026-12-17T03:55:00Z');
      await claimFor('child-a');
      t = at('2026-12-17T04:10:00Z');
      await Promise.all([
        service.status({ householdId: H, childIds: ['child-a'] }),
        service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 100 }),
      ]);
      const c = store.rawDay(DAY).claims['child-a'];
      expect(c.completedAt).toBe(t);
      // and the reverse order of arrival
      await store.saveDay({ householdId: H, schoolDay: DAY, value: { schoolDay: DAY, claims: { 'child-a': { ...c, completedAt: null, forfeitedAt: null } } } });
      await Promise.all([
        service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 100 }),
        service.status({ householdId: H, childIds: ['child-a'] }),
      ]);
      expect(store.rawDay(DAY).claims['child-a'].completedAt).toBe(t);
    });

    it('is a no-op below 90%, for another episode, or with no claim', async () => {
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 100 });
      await claimFor('child-a');
      const writes = store.writes;
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 89.9 });
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e2', percent: 100 });
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 'x' });
      expect(store.writes).toBe(writes);
      expect(store.rawDay(DAY).claims['child-a'].completedAt).toBeNull();
    });
  });

  describe('isExempt', () => {
    const LATE_DAY = '2026-12-15';
    const seed = async (over = {}) => {
      const claim = {
        childId: 'child-a', schoolDay: LATE_DAY, setId: 'cartoons', episodeId: 'cat:e1', title: 'T', thumbnail: null,
        duration: 1320, claimedAt: at('2026-12-16T03:55:00Z'), periodEndsAt: START, completedAt: null, forfeitedAt: null, ...over,
      };
      await store.saveDay({ householdId: H, schoolDay: LATE_DAY, value: { schoolDay: LATE_DAY, claims: { 'child-a': claim } } });
    };
    const exempt = (nowMs, over = {}) => service.isExempt({ householdId: H, contentId: 'cat:e1', participantIds: ['child-b', 'child-a'], nowMs, ...over });

    it('covers an episode claimed just before the boundary for 3h after the claim', async () => {
      await seed();
      expect(await exempt(at('2026-12-16T04:30:00Z'))).toBe(true);
      expect(await exempt(at('2026-12-16T06:54:59Z'))).toBe(true);
      expect(await exempt(at('2026-12-16T06:55:00Z'))).toBe(false);
      expect(await exempt(at('2026-12-16T06:56:00Z'))).toBe(false);
    });

    it('stays exempt even after the claim is stamped forfeit (playing across the boundary)', async () => {
      await seed({ forfeitedAt: START });
      expect(await exempt(at('2026-12-16T04:30:00Z'))).toBe(true);
    });

    it('covers a normal claim until periodEndsAt', async () => {
      await claimFor('child-a');
      expect(await exempt(at('2026-12-17T03:59:00Z'))).toBe(true);
      expect(await exempt(END)).toBe(false);
    });

    it('is false for another content id or a claimer not participating', async () => {
      await claimFor('child-a');
      expect(await exempt(t, { contentId: 'cat:e2' })).toBe(false);
      expect(await exempt(t, { participantIds: ['child-b'] })).toBe(false);
      expect(await exempt(t, { participantIds: [] })).toBe(false);
      expect(await exempt(t)).toBe(true);
    });

    it('stays exempt after complete (stamped at 90%) for the rest of the playable window', async () => {
      await claimFor('child-a');
      await service.complete({ householdId: H, childId: 'child-a', episodeId: 'cat:e1', percent: 90 });
      expect(store.rawDay(DAY).claims['child-a'].completedAt).toBe(t);
      expect(await exempt(t + 60_000)).toBe(true);
      expect(await exempt(at('2026-12-17T03:59:00Z'))).toBe(true);
      expect(await exempt(END)).toBe(false);
    });

    it('lets a store failure throw (caller treats it as not exempt)', async () => {
      store.recentDays = async () => { throw new Error('Corrupt reward episode ledger'); };
      await expect(exempt(t)).rejects.toThrow('Corrupt');
    });
  });

  it('exports RewardError with code, status and extra', () => {
    const e = new RewardError('already-claimed', 409, { claim: { id: 1 } });
    expect(e).toBeInstanceOf(Error);
    expect([e.code, e.status, e.extra]).toEqual(['already-claimed', 409, { claim: { id: 1 } }]);
  });
});
