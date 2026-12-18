import { mediaRequestDevice } from '../../../../__app_modules/media/media/server/composition/api-runtime.mjs';
// Legacy household writes maintain the profile/roster mirror. They cannot
// appoint owners, create IAM memberships or reactivate removed accounts.
const profileFields = new Set(['display_name', 'group', 'group_label']);
const fields = (body, allowed) => body && typeof body === 'object' && !Array.isArray(body)
  && Object.entries(body).every(([k, v]) => allowed.has(k) && typeof v === 'string');

export function householdTargetAllowed(req, policy, directory, primary) {
  const live = key => {
    if (typeof key !== 'string' || !key) return false;
    const row = directory.storageOwner(primary, key);
    return row?.householdId === primary && row.storageKey === key && row.active === true;
  };
  if (policy.id === 'arcade.issue.write') {
    const issuer = req.authIdentity?.membership?.storageKey;
    return live(req.body?.userId) && live(issuer) && (!req.body.by || req.body.by === issuer);
  }
  if (policy.id === 'admin.roster.write') return fields(req.body, new Set(['name']));
  if (!policy.id.startsWith('admin.profile.')) return true;
  if (req.method === 'POST') return fields(req.body, new Set([...profileFields, 'username'])) && live(req.body.username);
  const key = req.params.username;
  if (req.method === 'DELETE') {
    const matches = directory.snapshot(primary)?.members?.filter(m => m.storageKey === key);
    return matches?.length === 1 && matches[0].householdId === primary && matches[0].active === false;
  }
  return live(key) && (req.method !== 'PUT' || fields(req.body, profileFields));
}

export function agendaOwner(req) {
  return req.authIdentity?.membership?.storageKey;
}

export function createMediaMutationRunner(req, runtime) {
  return async (action, resource, effect) => {
    const { authIdentity: identity, householdId } = req;
    if (!householdId || resource.householdId !== householdId || req.playbackOwner !== householdId
        || identity?.householdId !== householdId || identity.actor?.kind !== 'account' || !identity.session?.id) return false;
    const current = () => runtime.routes.isCurrent(identity) && Boolean(runtime.sessionStore.resolve({
      householdId, accountId: identity.actor.id, sid: identity.session.id,
    }));
    try {
      return await runtime.accessService.runAuthorized({
        ctx: { ...identity, surface: 'browser' }, action, resource, revalidate: current,
      }, effect);
    } catch (error) {
      if (error.accessDecision || error.code === 'stale_revision') return false;
      throw error;
    }
  };
}

export function installMediaRequestAccess({ routes, runtime, mediaOwner, playbackPolicy }) {
  return (req, _res, next) => {
    if (!routes.enabledFor(req)) return next();
    req.mediaRequestDevice = () => mediaRequestDevice(req);
    req.runMediaMutation = createMediaMutationRunner(req, runtime);
    req.authorizePlayback = (itemId, operation, registryAction = null) => {
      const stationId = req.currentMediaStation && req.screen.id;
      const actor = stationId ? { stationId, householdId: req.householdId }
        : { ...req.authIdentity, surface: 'browser' };
      if (actor.householdId !== req.householdId || (!stationId && !actor.session)) return { ok: false };
      const audience = stationId ? 'station:' + stationId : actor.membership?.personId;
      return playbackPolicy(req, registryAction ? req.householdId : mediaOwner)
        .authorizePlayback({ actor, itemId, operation, audience, registryAction });
    };
    next();
  };
}
