// Composition for reward episodes: the State Gates and content-catalog ports the
// RewardEpisodeService expects, and the one-per-process wiring of service, scan
// intents (on the identity relay) and router. Kept out of fitnessApi.mjs so it can
// be composed and tested without the rest of the Fitness API's dependencies.
import { RewardEpisodeService } from '../application/RewardEpisodeService.mjs';
import { RewardScanIntents } from '../application/RewardScanIntents.mjs';
import { YamlRewardEpisodeStore } from '../adapters/persistence/YamlRewardEpisodeStore.mjs';
import { createFitnessRewardEpisodesRouter } from '../api/fitnessRewardEpisodes.mjs';

const SCHOOL_DAY_PREFIX = 'school-day:';
const SCHOOL_DAY_PERIOD = /^school-day:\d{4}-\d{2}-\d{2}$/;

// State Gates returns one item per period it knows for the subject (approvals-current,
// fitness-week:..., school-day:...). The reward is earned per school day, so only a
// school-day interval decides; the same filter useSkylineAccess applies.
const isSchoolDay = (item) => item?.period?.kind === 'interval'
  && typeof item.period.id === 'string' && SCHOOL_DAY_PERIOD.test(item.period.id);

const isCurrent = (item, nowMs) => {
  const period = item?.period;
  if (!period || !Number.isFinite(period.startsAt) || period.startsAt > nowMs) return false;
  if (period.endsAt != null && !(period.endsAt > nowMs)) return false;
  return item.validUntil == null || item.validUntil > nowMs;
};

const cleanlyGranted = (item) => item.decision === 'granted' && !item.degraded && item.basisState !== 'indeterminate';

/**
 * Gate port: `({ householdId, childId, capabilityId, nowMs }) => Promise<gate|null>`,
 * gate = `{ granted, degraded, basisState, schoolDay, periodEndsAt, reasons }`.
 * Null when State Gates is absent or has no current item (not earned). A State
 * Gates failure is logged and re-thrown so the service reports indeterminate;
 * either way the claim fails closed.
 */
export function createRewardEpisodeGate({ stateGates, logger = null }) {
  if (typeof stateGates?.getCurrentEntitlements !== 'function') return async () => null;
  return async ({ householdId, childId, capabilityId, nowMs = Date.now() }) => {
    let result;
    try {
      result = await stateGates.getCurrentEntitlements(householdId, { capabilityId, subjectKind: 'learner', subjectId: childId });
    } catch (error) {
      // Re-thrown: the service reads a throw as an outage (indeterminate), not as not-earned.
      logger?.warn?.('fitness.reward_episode.gate_read_failed', { childId, capabilityId, error: error?.message });
      throw error;
    }
    const current = (Array.isArray(result?.items) ? result.items : []).filter((item) => isSchoolDay(item) && isCurrent(item, nowMs));
    if (current.length === 0) return null;
    // Several current school-day items for one capability and learner should not
    // happen; if they do, the least favourable one decides.
    const item = current.find((i) => !cleanlyGranted(i)) ?? current[0];
    return {
      granted: item.decision === 'granted',
      degraded: item.degraded === true,
      basisState: item.basisState ?? null,
      schoolDay: item.period.id.slice(SCHOOL_DAY_PREFIX.length),
      periodEndsAt: item.period.endsAt ?? null,
      reasons: Array.isArray(item.reasons) ? [...item.reasons] : [],
    };
  };
}

const num = (v) => (Number.isFinite(v) ? v : null);

function toEpisode(item) {
  if (!item || typeof item.id !== 'string' || !item.id) return null;
  return {
    id: item.id,
    title: item.title ?? null,
    thumbnail: item.thumbnail ?? null,
    duration: num(item.duration), // seconds
    seasonIndex: num(item.metadata?.parentIndex),
    episodeIndex: num(item.metadata?.itemIndex),
  };
}

/** Catalog port: `{ listShowEpisodes(showId), getEpisode(id) }` returning Episodes. */
export function createRewardEpisodeCatalog({ fitnessPlayableService, contentCatalog }) {
  return {
    async listShowEpisodes(showId) {
      const result = await fitnessPlayableService.getPlayableEpisodes(showId);
      return (result?.items ?? []).map(toEpisode).filter(Boolean);
    },
    async getEpisode(id) {
      if (typeof contentCatalog?.getItem !== 'function') throw new Error('content catalog not configured');
      return toEpisode(await contentCatalog.getItem(id));
    },
  };
}

/**
 * Build the reward-episode service and router, and register the scan intents
 * on the identity relay (once: call this once per process).
 */
export function composeRewardEpisodes({
  configService, fitnessConfigService, fitnessPlayableService, contentCatalog,
  stateGates = null, identityRelay = null, householdId, clock = { now: () => Date.now() }, logger = null,
}) {
  if (!stateGates) logger?.warn?.('fitness.reward_episode.no_state_gates', {});
  const intents = new RewardScanIntents({ clock, logger });
  const service = new RewardEpisodeService({
    store: new YamlRewardEpisodeStore({ configService }),
    intents,
    // The raw config: the normalized projection drops keys it does not know.
    rewardConfig: (id) => fitnessConfigService.getPublicConfig(id)?.reward_episodes,
    gate: createRewardEpisodeGate({ stateGates, logger }),
    catalog: createRewardEpisodeCatalog({ fitnessPlayableService, contentCatalog }),
    clock,
    logger,
  });
  const unsubscribe = typeof identityRelay?.onMatched === 'function'
    ? identityRelay.onMatched((match) => intents.onMatched(match))
    : null;
  const router = createFitnessRewardEpisodesRouter({ service, householdId, logger });
  return { service, intents, router, unsubscribe };
}
