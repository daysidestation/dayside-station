import { sha256Text } from '#system/utils/sha256.mjs';

export function requestDeviceId(req) {
  const { householdId, authIdentity: identity, screen } = req;
  if (!householdId) return null;
  if (screen) {
    if (!screen.id || screen.householdId !== householdId) return null;
    return screen.id.includes(':') ? screen.id : 'fleet:' + screen.id;
  }
  if (identity?.householdId !== householdId || identity.actor?.kind !== 'account'
      || !identity.actor.id || !identity.session?.id) return null;
  return 'browser:' + sha256Text([householdId, identity.actor.id, identity.session.id].join('\0')).slice(0, 32);
}

export function requireMediaHousehold(req, res, next) {
  const { householdId, playbackOwner } = req;
  if (!householdId || (playbackOwner !== undefined && playbackOwner !== householdId)
      || [req.body, req.query].some(input => [input?.household, input?.householdId, input?.hid]
        .some(value => value !== undefined && value !== householdId))) return res.sendStatus(403);
  return next();
}

export function mediaMutation(action, type, target) {
  return async (req, res, next) => {
    if (!req.runMediaMutation || req.playbackOwner !== req.householdId) return res.sendStatus(403);
    const id = target?.(req) ?? req.householdId;
    const selfEdit = !req.screen && action === 'media.screen.manage' && req.method === 'PATCH' && id === requestDeviceId(req);
    const allowed = await req.runMediaMutation(selfEdit ? 'media.screen.edit' : action,
      { type, id, householdId: req.householdId }, () => {
        req.selfScreenEdit = selfEdit;
        next();
        return true;
      });
    if (!allowed) return res.sendStatus(403);
  };
}
