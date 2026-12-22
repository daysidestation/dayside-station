import express from 'express';
import { registerHttpSelectors } from '#system/http/inspectableRouterMount.mjs';
import { accessErrorStatus } from '#api/utils/accessErrorStatus.mjs';

// Identity comes from the session. Reject overrides (403) before checking unknown command fields (400).
const DENIED_IDENTITY_KEYS = ['deviceId', 'userId', 'householdId', 'hid', 'homeId', 'household'];

const contracts = new WeakMap();
export function bindHouseholdNfc(req, authorize) {
  contracts.set(req, authorize);
}

export function authorizeHouseholdNfc(req, effect) {
  const identity = req.authIdentity;
  const member = identity?.membership;
  if (identity && !member?.active) return null;
  const roles = identity ? member.roles : req.user?.roles;
  if (!roles?.some((role) => role === 'owner' || role === 'admin')) return null;
  const contract = contracts.get(req);
  return contract ? contract(effect) : effect({ canRead: true, canMap: true, canRemove: true });
}

export function createAdminNfcRouter({ manager, authorize = authorizeHouseholdNfc }) {
  const router = express.Router();
  const commands = Object.freeze({ read: true, map: true, remove: true });
  router.post('/', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const identity = req.authIdentity;
    if (identity ? !identity.session || identity.actor?.kind !== 'account' : !req.user?.sid)
      return res.sendStatus(401);
    const householdId = identity ? identity.householdId : req.user.hid;
    const body = req.body;
    if (
      !householdId ||
      req.screen ||
      (req.householdId && req.householdId !== householdId) ||
      Object.keys(req.query).length ||
      req.get('x-device-id') ||
      (req.get('x-dayside-device') && !/^(browser|ephemeral):[a-z0-9_-]+$/i.test(req.get('x-dayside-device'))) ||
      DENIED_IDENTITY_KEYS.some((k) => body?.[k] !== undefined)
    )
      return res.sendStatus(403);
    if (
      typeof body?.op !== 'string' ||
      !Object.hasOwn(commands, body.op) ||
      Object.keys(body).some((k) => !['op', 'uid', 'revision', 'contentId', 'trigger', 'personId'].includes(k))
    )
      return res.sendStatus(400);
    try {
      const result = await authorize(req, (grants) => manager.handle({ ...grants, householdId }, body));
      if (!result) return res.sendStatus(403);
      return res.json(result);
    } catch (err) {
      if (err.status === 409) return res.status(409).json({ status: 'STALE_REVISION', refreshRequired: true });
      return res.sendStatus([400, 403].includes(err.status) ? err.status : (accessErrorStatus(err) ?? 503));
    }
  });
  registerHttpSelectors(router, '/', 'POST', commands);
  return router;
}
