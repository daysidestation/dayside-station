import { RewardError } from '../contracts/RewardError.mjs';
import {
  normalizeRewardEpisodes, setsForChild, orderSetEpisodes, eligibleEpisodes, rewardCapability,
} from '../domain/services/rewardEpisodes.mjs';

const LOG = 'fitness.reward_episode';
const WATCHED_PERCENT = 90;
/** A claim made just before the school-day boundary still plays out: exempt for this long after the claim. */
const PLAY_THROUGH_MS = 3 * 3600_000;

export { RewardError };

/**
 * Reward-episode claim ledger: one earned episode per child per school day.
 * Entitlement (the gate) is consulted only to open a claim; resume, complete and
 * the allowance exemption are answered by the ledger alone.
 */
export class RewardEpisodeService {
  #store; #intents; #rewardConfig; #gate; #catalog; #clock; #logger; #queues = new Map();

  constructor({ store, intents, rewardConfig, gate, catalog, clock, logger }) {
    this.#store = store; this.#intents = intents; this.#rewardConfig = rewardConfig;
    this.#gate = gate; this.#catalog = catalog; this.#clock = clock; this.#logger = logger;
  }

  #serial(householdId, work) {
    const prior = this.#queues.get(householdId) ?? Promise.resolve();
    const run = prior.catch(() => {}).then(work);
    this.#queues.set(householdId, run);
    run.finally(() => { if (this.#queues.get(householdId) === run) this.#queues.delete(householdId); }).catch(() => {});
    return run;
  }

  #log(event, data) { this.#logger?.info?.(`${LOG}.${event}`, data); }

  #deny(childId, code, status, extra) {
    this.#log('denied', { childId, reason: code });
    return new RewardError(code, status, extra);
  }

  /** A malformed household config is a server fault: 500 config-invalid, message kept server-side. */
  #config(householdId) {
    try {
      return normalizeRewardEpisodes(this.#rewardConfig(householdId));
    } catch (error) {
      this.#logger?.error?.(`${LOG}.config_invalid`, { householdId, error: error?.message });
      throw new RewardError('config-invalid', 500);
    }
  }

  /** Dormant switch (`reward_episodes.enabled: false`): the feature refuses new work; config and ledger stay intact. */
  #refuseWhenDisabled(config, childId) {
    if (config.enabled === false) throw this.#deny(childId, 'REWARDS_DISABLED', 409);
  }

  /** The claim (if any) in `days` (newest first) whose period has not ended. */
  #current(days, childId, now) {
    for (const day of days) {
      const c = day.claims?.[childId];
      if (c && c.periodEndsAt > now) return c;
    }
    return null;
  }

  /** Fail-closed entitlement: 'available' only for granted, non-degraded, determinate. */
  async #decide(householdId, childId, config, nowMs) {
    let g;
    try {
      g = await this.#gate({ householdId, childId, capabilityId: rewardCapability(config), nowMs });
    } catch (error) {
      this.#logger?.warn?.(`${LOG}.gate_failed`, { childId, error: error?.message });
      return { gate: null, reason: 'indeterminate' };
    }
    if (!g) return { gate: null, reason: 'not-earned' };
    if (g.degraded || g.basisState === 'indeterminate') return { gate: g, reason: 'indeterminate' };
    if (!g.granted) return { gate: g, reason: 'not-earned' };
    // A grant we cannot date cannot be ledgered: fail closed.
    if (typeof g.schoolDay !== 'string' || !g.schoolDay || !Number.isFinite(g.periodEndsAt) || g.periodEndsAt <= nowMs) {
      this.#logger?.warn?.(`${LOG}.gate_incomplete`, { childId, schoolDay: g.schoolDay ?? null, periodEndsAt: g.periodEndsAt ?? null });
      return { gate: null, reason: 'not-earned' };
    }
    return { gate: g, reason: null };
  }

  #isStale(c, now) { return !!c && c.periodEndsAt <= now && c.completedAt == null && c.forfeitedAt == null; }

  #needsSweep(days) {
    const now = this.#clock.now();
    return days.some((day) => Object.values(day.claims ?? {}).some((c) => this.#isStale(c, now)));
  }

  /** Stamp forfeitedAt on uncompleted claims whose period has ended. Caller holds the household's #serial. */
  async #sweepLocked(householdId, days) {
    const now = this.#clock.now();
    for (const day of days) {
      const stale = Object.entries(day.claims ?? {})
        .filter(([, c]) => this.#isStale(c, now))
        .map(([childId]) => childId);
      if (!stale.length) continue;
      const fresh = await this.#store.loadDay({ householdId, schoolDay: day.schoolDay });
      const stamped = [];
      for (const childId of stale) {
        const c = fresh.claims[childId];
        if (!c || c.periodEndsAt > now || c.completedAt != null || c.forfeitedAt != null) continue;
        c.forfeitedAt = now;
        stamped.push(c);
      }
      if (!stamped.length) continue;
      await this.#store.saveDay({ householdId, schoolDay: day.schoolDay, value: { schoolDay: day.schoolDay, claims: fresh.claims } });
      day.claims = fresh.claims;
      for (const c of stamped) {
        this.#log('forfeit', { childId: c.childId, episodeId: c.episodeId, schoolDay: day.schoolDay });
      }
    }
  }

  async #episodesFor(set) {
    const resolved = {};
    try {
      for (const [i, source] of set.sources.entries()) {
        if (source.kind === 'show') {
          resolved[i] = (await this.#catalog.listShowEpisodes(source.show)) ?? [];
        } else {
          const eps = await Promise.all(source.episodes.map((id) => this.#catalog.getEpisode(id)));
          resolved[i] = eps.filter(Boolean);
        }
      }
    } catch (error) {
      this.#logger?.warn?.(`${LOG}.catalog_unavailable`, { setId: set.id, error: error?.message });
      throw new RewardError('catalog-unavailable', 503);
    }
    return orderSetEpisodes(set, resolved);
  }

  #claimedIds(progress, childId, set) {
    if (set.pick !== 'in_order') return [];
    const ids = progress?.children?.[childId]?.[set.id];
    return Array.isArray(ids) ? ids : [];
  }

  async status({ householdId, childIds }) {
    const config = this.#config(householdId);
    // Dormant: same shape as "no sets configured", so the badge draws nothing, even for a standing claim.
    if (config.enabled === false) return childIds.map((childId) => ({ childId, state: 'unavailable', reason: 'disabled', schoolDay: null }));
    const days = await this.#store.recentDays({ householdId });
    if (this.#needsSweep(days)) await this.#serial(householdId, () => this.#sweepLocked(householdId, days));
    const now = this.#clock.now();
    return Promise.all(childIds.map(async (childId) => {
      const claim = this.#current(days, childId, now);
      if (claim) {
        return { childId, state: claim.completedAt != null ? 'completed' : 'claimed', schoolDay: claim.schoolDay, claim };
      }
      if (setsForChild(config, childId).length === 0) {
        return { childId, state: 'unavailable', reason: 'no-sets', schoolDay: null };
      }
      const { gate, reason } = await this.#decide(householdId, childId, config, now);
      const schoolDay = gate?.schoolDay ?? null;
      return reason ? { childId, state: 'locked', reason, schoolDay } : { childId, state: 'available', schoolDay };
    }));
  }

  async options({ householdId, childId }) {
    const config = this.#config(householdId);
    this.#refuseWhenDisabled(config, childId);
    const progress = await this.#store.loadProgress({ householdId });
    const sets = [];
    for (const set of setsForChild(config, childId)) {
      const ordered = await this.#episodesFor(set);
      const episodes = eligibleEpisodes(set, ordered, this.#claimedIds(progress, childId, set));
      if (episodes.length) sets.push({ id: set.id, label: set.label, pick: set.pick, episodes });
    }
    return { sets };
  }

  async openScan({ householdId, childId }) {
    this.#refuseWhenDisabled(this.#config(householdId), childId);
    return this.#intents.open({ householdId, childId });
  }

  async claim({ householdId, childId, intentId, setId, episodeId }) {
    // Dormant: refuse before the scan is spent or anything is read or written.
    const config = this.#config(householdId);
    this.#refuseWhenDisabled(config, childId);
    // First, and single use: a refused claim still burns the scan.
    if (!this.#intents.consume({ intentId, childId })) throw this.#deny(childId, 'scan-not-verified', 403);

    // Slow ports (gate, catalog) are read OUTSIDE the household lock so a stalled
    // provider never blocks status/resume/complete. Their outcomes are captured
    // as values and judged inside the lock, in the documented check order.
    const decision = await this.#decide(householdId, childId, config, this.#clock.now());
    const set = setsForChild(config, childId).find((s) => s.id === setId) ?? null;
    let ordered = null;
    let catalogError = null;
    if (set && !decision.reason) {
      try { ordered = await this.#episodesFor(set); } catch (error) { catalogError = error; }
    }

    return this.#serial(householdId, async () => {
      const nowMs = this.#clock.now();
      const days = await this.#store.recentDays({ householdId });
      const current = this.#current(days, childId, nowMs);
      if (current) throw this.#deny(childId, 'already-claimed', 409, { claim: current });

      const { gate } = decision;
      const day = gate?.schoolDay ? await this.#store.loadDay({ householdId, schoolDay: gate.schoolDay }) : null;
      const existing = day?.claims?.[childId];
      if (existing) throw this.#deny(childId, 'already-claimed', 409, { claim: existing });
      if (decision.reason) throw this.#deny(childId, 'not-earned', 403);

      if (!set) throw this.#deny(childId, 'unknown-set', 400);
      if (catalogError) throw this.#deny(childId, catalogError.code ?? 'catalog-unavailable', catalogError.status ?? 503);

      const progress = await this.#store.loadProgress({ householdId });
      const eligible = eligibleEpisodes(set, ordered, this.#claimedIds(progress, childId, set));
      const episode = eligible.find((e) => e.id === episodeId);
      if (!episode) throw this.#deny(childId, 'not-eligible', 400);

      const claim = {
        childId, schoolDay: gate.schoolDay, setId, episodeId,
        title: episode.title ?? null, thumbnail: episode.thumbnail ?? null, duration: episode.duration ?? null,
        claimedAt: nowMs, periodEndsAt: gate.periodEndsAt, completedAt: null, forfeitedAt: null,
      };
      // The day ledger first: a recorded claim matters more than in_order progress.
      await this.#store.saveDay({ householdId, schoolDay: gate.schoolDay, value: { schoolDay: gate.schoolDay, claims: { ...day.claims, [childId]: claim } } });
      if (set.pick === 'in_order') {
        const children = { ...progress.children };
        const mine = { ...(children[childId] ?? {}) };
        const ids = Array.isArray(mine[setId]) ? mine[setId] : [];
        if (!ids.includes(episodeId)) {
          mine[setId] = [...ids, episodeId];
          children[childId] = mine;
          await this.#store.saveProgress({ householdId, value: { children } });
        }
      }
      this.#log('claimed', { childId, setId, episodeId, schoolDay: gate.schoolDay });
      return { claim };
    });
  }

  async resume({ householdId, childId, intentId }) {
    this.#refuseWhenDisabled(this.#config(householdId), childId);
    return this.#serial(householdId, async () => {
      if (!this.#intents.consume({ intentId, childId })) throw this.#deny(childId, 'scan-not-verified', 403);
      const days = await this.#store.recentDays({ householdId });
      await this.#sweepLocked(householdId, days);
      const claim = this.#current(days, childId, this.#clock.now());
      if (!claim || claim.completedAt != null) throw this.#deny(childId, 'nothing-to-resume', 404);
      this.#log('resumed', { childId, episodeId: claim.episodeId, schoolDay: claim.schoolDay });
      return { claim };
    });
  }

  async complete({ householdId, childId, episodeId, percent }) {
    if (typeof percent !== 'number' || !(percent >= WATCHED_PERCENT)) return { completed: false };
    if (this.#config(householdId).enabled === false) return { completed: false }; // dormant: nothing is written
    return this.#serial(householdId, async () => {
      const now = this.#clock.now();
      const days = await this.#store.recentDays({ householdId });
      // The claim for this episode that is still playable: current, or past its
      // period but inside the play-through window (forfeit-stamped or not).
      let current = null;
      for (const d of days) {
        const c = d.claims?.[childId];
        if (c && c.episodeId === episodeId && this.#playable(c, now)) { current = c; break; }
      }
      if (!current || current.completedAt != null) return { completed: false };
      const day = await this.#store.loadDay({ householdId, schoolDay: current.schoolDay });
      const claim = day.claims[childId];
      if (!claim || claim.episodeId !== episodeId || claim.completedAt != null) return { completed: false };
      claim.completedAt = now;
      await this.#store.saveDay({ householdId, schoolDay: current.schoolDay, value: { schoolDay: current.schoolDay, claims: day.claims } });
      this.#log('completed', { childId, episodeId, schoolDay: current.schoolDay });
      return { completed: true };
    });
  }

  /**
   * True while `contentId` is a reward claimed by a participant and still inside
   * its playable window, max(periodEndsAt, claimedAt + 3h). Neither a forfeit
   * stamp nor completion ends it: completion is stamped at 90%, and the last 10%
   * must not be metered or paused behind the allowance.
   * A missing ledger reads as no claims; a corrupt ledger or store failure THROWS —
   * the caller (playback metering) must treat a throw as "not exempt".
   */
  async isExempt({ householdId, contentId, participantIds, nowMs }) {
    if (!contentId || !Array.isArray(participantIds) || participantIds.length === 0) return false;
    // Dormant: no exemption at all, existing claims included (they lapse with the switch).
    if (this.#config(householdId).enabled === false) return false;
    const riders = new Set(participantIds);
    const days = await this.#store.recentDays({ householdId });
    return days.some((day) => Object.values(day.claims ?? {}).some((c) => c
      && c.episodeId === contentId
      && riders.has(c.childId)
      && this.#playable(c, nowMs)));
  }

  #playable(c, nowMs) { return nowMs < Math.max(c.periodEndsAt, c.claimedAt + PLAY_THROUGH_MS); }
}
