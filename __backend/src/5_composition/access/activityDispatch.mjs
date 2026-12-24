// Explicit selectors used by the mounted handler. Object routes also compare
// the fetched object's owner in the application before releasing its data.
const userKey = req => req.authIdentity?.membership?.storageKey;
const marketPerson = req => req.params?.id;
const quotedPerson = req => req.body?.person;
const intentOwner = req => {
  const { owner, details } = req.body ?? {};
  if ([details?.person, details?.creator, details?.owner].some(key => key !== undefined && key !== owner)) return null;
  return owner;
};
const learner = req => req.body?.learnerId;
const queryPerson = req => req.query?.person;
const sender = req => req.query?.from;
const rider = req => req.body?.record?.rider?.user_id;
const suspension = req => req.body?.riderId;
const progress = req => req.params?.riderId;
const best = req => req.query?.userId;

const market = new Map([
  ['people/:id/bank', marketPerson], ['people/:id/statement/print', marketPerson],
  ['people/:id/chores/:choreId/done', marketPerson],
  ['quotes', quotedPerson], ['intents', intentOwner], ['intents/:id', userKey],
  ['transfers/preview', sender], ['cash-out/quote', queryPerson], ['deposits/preview', queryPerson],
]);

export function activityBinding(path, policy) {
  if (policy.scope !== 'person' || !policy.callerKinds.includes('account')) return false;
  if (policy.owner === 'economy' && path.startsWith('/api/v1/economy/market/')) {
    const route = path.slice('/api/v1/economy/market/'.length);
    if (['grants', 'grants/:id', 'grants/:id/usage', 'grants/:id/close'].includes(route)) return userKey;
    return market.get(route) ?? false;
  }
  if (policy.owner !== 'fitness' || !path.startsWith('/api/v1/fitness/')) return false;
  const route = path.slice('/api/v1/fitness/'.length);
  if (/^(skyline-(glider|invaders)|reflex-ball)\/runs$/.test(route)) return rider;
  if (/^(skyline-(glider|invaders)|reflex-ball)\/runs\/:runId$/.test(route)) return userKey;
  if (route === 'school-attempts/:workSessionId/plan') return userKey;
  if (/^school-attempts\/:workSessionId\/(accept|decline|assess)$/.test(route)) return learner;
  if (route === 'skyline-glider/suspensions') return suspension;
  if (route === 'skyline-invaders/progress/:riderId/controls') return progress;
  if (['receipt/:sessionId', 'receipt/:sessionId/print{/:location}', 'sessions/:sessionId'].includes(route)) return userKey;
  if (route === 'cycle-races/personal-bests') return best;
  return false;
}

// These commands act on somebody else's wallet or progress. They require
// both a named adult grant and an active target in the installation roster.
export function activityTargetAllowed(req, policy, directory, primary) {
  const action = policy.id;
  const valid = key => {
    if (typeof key !== 'string' || !key || key === 'guest') return false;
    const member = directory?.storageOwner(primary, key);
    return Boolean(member?.active && member.householdId === primary && member.storageKey === key);
  };
  const safeKey = id => typeof id === 'string' && /^[a-zA-Z0-9_:-][a-zA-Z0-9_.:-]{0,180}$/.test(id);
  if (action.startsWith('fitness.shared.') || action.startsWith('earnings.')) {
    if ([req.params?.sessionId, req.params?.raceId, req.params?.ref, req.body?.ref, req.body?.nextRef, req.body?.sessionId,
      req.body?.sourceSessionId, req.body?.targetSessionId].some(id => id !== undefined && !safeKey(id))) return false;
  }
  if (action === 'fitness.shared.race.write') {
    const race = req.body?.record;
    const keys = Object.keys(race?.participants ?? {});
    return safeKey(race?.race?.id) && keys.some(valid) &&
      keys.every(key => valid(key) || /^ghost:[a-zA-Z0-9_-]+$/.test(key));
  }
  if (action === 'fitness.shared.observe.write') {
    const ids = req.body?.participantIds;
    return Array.isArray(ids) && ids.every(valid) && !(req.body?.guestIds?.length);
  }
  if (action === 'fitness.shared.save.write') {
    const data = req.body?.sessionData;
    const keys = Object.keys(data?.participants ?? {});
    return safeKey(data?.sessionId) && keys.length > 0 && keys.every(valid);
  }
  if (action.startsWith('economy.issuer.')) return valid(req.params?.userId);
  if (['economy.market.parent.cash-in.write', 'economy.market.parent.free-grant.write'].includes(action)) {
    return valid(req.body?.person);
  }
  if (action.startsWith('fitness.unlock.')) {
    const key = req.authIdentity?.membership?.storageKey;
    return valid(req.params?.riderId) && valid(key) && (!req.body?.unlockedBy || req.body.unlockedBy === key);
  }
  return true;
}
