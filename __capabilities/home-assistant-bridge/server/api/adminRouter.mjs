/**
 * Home Assistant bridge admin API: what Admin uses to choose what HA sees and
 * to manage pairings. Mounted beside the HA-facing router at
 * /api/v1/home-assistant; its paths all start with /admin. Receives wired
 * services from the capability's composition; imports none.
 *
 *   GET    /admin/exposure        the household's exposure
 *   PUT    /admin/exposure        save it (400 on invalid), then tell HA: manifest_changed
 *   GET    /admin/candidates      {gates: [{id, subjectKinds}], subjects, triggers}
 *   GET    /admin/preview         the manifest HA would get
 *   GET    /admin/pairings        pairings, each with `connected`
 *   POST   /admin/pairings/code   a one-time pairing code (shown once)
 *   DELETE /admin/pairings/:id    revoke and drop its streams → 204
 *
 * The permission gate enforces the admin session; this router also refuses a
 * caller without an admin role, the way device-trust double-checks. Pairings
 * are per household: every pairing route uses the request household's store.
 *
 * @module home-assistant-bridge/api/adminRouter
 */
import express from 'express';
import { asyncHandler, errorHandlerMiddleware } from '#system/http/middleware/index.mjs';

const ADMIN_ROLES = new Set(['sysadmin', 'admin']);

const isAdmin = (req) => (req.roles ?? req.user?.roles ?? []).some(role => ADMIN_ROLES.has(role));

/**
 * @param {object} deps
 * @param {{load: Function, save: Function}} deps.exposure - HouseholdExposureStore
 * @param {(hid: string) => {list: Function, createCode: Function, revoke: Function}} deps.pairingsFor - the household's YamlPairingStore
 * @param {{send: Function, isConnected: Function, disconnect: Function}} deps.hub - StreamHub
 * @param {{manifest: Function}} deps.bridge - HomeAssistantBridge
 * @param {{getCurrentGates: Function}} deps.gates - state-gates operations
 * @param {(hid: string) => Promise<Array>|Array} deps.listTriggers - [{location, type, value, label}]
 * @param {(hid: string) => Promise<Array>|Array} deps.listSubjects - [{kind, id}]
 * @param {() => number} deps.now - epoch ms
 */
export function createHomeAssistantAdminRouter({ exposure, pairingsFor, hub, bridge, gates, listTriggers, listSubjects, now }) {
  if (!exposure || typeof pairingsFor !== 'function' || !hub || !bridge || typeof gates?.getCurrentGates !== 'function') {
    throw new TypeError('createHomeAssistantAdminRouter requires exposure, pairingsFor, hub, bridge and gates');
  }
  if (typeof listTriggers !== 'function' || typeof listSubjects !== 'function' || typeof now !== 'function') {
    throw new TypeError('createHomeAssistantAdminRouter requires listTriggers, listSubjects and now');
  }
  const router = express.Router();

  router.use('/admin', (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (isAdmin(req)) return next();
    res.status(req.user ? 403 : 401).json({ error: 'A household admin is required', code: 'ADMIN_REQUIRED' });
  });

  router.get('/admin/exposure', asyncHandler(async (req, res) => {
    res.json(await exposure.load(req.householdId));
  }));

  router.put('/admin/exposure', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    const saved = await exposure.save(hid, req.body);
    hub.send({ type: 'manifest_changed' }, { hid });
    res.json(saved);
  }));

  router.get('/admin/candidates', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    const [current, subjects, triggers] = await Promise.all([gates.getCurrentGates(hid), listSubjects(hid), listTriggers(hid)]);
    res.json({
      gates: (current?.definitions ?? []).map(d => ({ id: d.id, subjectKinds: [...(d.subjectKinds ?? [])] })),
      subjects,
      triggers,
    });
  }));

  router.get('/admin/preview', asyncHandler(async (req, res) => {
    res.json(await bridge.manifest(req.householdId));
  }));

  router.get('/admin/pairings', asyncHandler(async (req, res) => {
    const list = await pairingsFor(req.householdId).list();
    res.json(list.map(p => ({ ...p, connected: hub.isConnected(p.id) })));
  }));

  router.post('/admin/pairings/code', asyncHandler(async (req, res) => {
    res.json(await pairingsFor(req.householdId).createCode({ now: now() }));
  }));

  router.delete('/admin/pairings/:id', asyncHandler(async (req, res) => {
    const id = req.params.id;
    if (!(await pairingsFor(req.householdId).revoke(id))) {
      res.status(404).json({ error: 'No such pairing', code: 'PAIRING_UNKNOWN' });
      return;
    }
    // Pairing ids are random UUIDs, so one id names one household's pairing.
    hub.disconnect(id);
    res.status(204).end();
  }));

  router.use('/admin', errorHandlerMiddleware({ shape: 'string' }));
  return router;
}
export default createHomeAssistantAdminRouter;
