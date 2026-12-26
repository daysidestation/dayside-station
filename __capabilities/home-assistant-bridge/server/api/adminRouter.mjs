/**
 * Home Assistant bridge admin API: what Admin uses to choose what HA sees and
 * to manage pairings. Mounted beside the HA-facing router at
 * /api/v1/home-assistant; its paths all start with /admin. Receives wired
 * services from the capability's composition; imports none.
 *
 *   GET    /admin/exposure        the household's exposure
 *   PUT    /admin/exposure        save it (400 on invalid), then tell HA: manifest_changed
 *   GET    /admin/candidates      {gates: [{id, subjectKinds}], subjects, triggers}, plus
 *                                  `errors: [{part, code}]` for any part that failed to load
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
import { markHttpMiddleware } from '#system/http/terminalHttpMount.mjs';
import { asyncHandler, errorHandlerMiddleware } from '#system/http/middleware/index.mjs';

const ADMIN_ROLES = new Set(['sysadmin', 'admin', 'owner']);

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
 * @param {object} [deps.logger]
 */
export function createHomeAssistantAdminRouter({ exposure, pairingsFor, hub, bridge, gates, listTriggers, listSubjects, now, logger = null }) {
  if (!exposure || typeof pairingsFor !== 'function' || !hub || !bridge || typeof gates?.getCurrentGates !== 'function') {
    throw new TypeError('createHomeAssistantAdminRouter requires exposure, pairingsFor, hub, bridge and gates');
  }
  if (typeof listTriggers !== 'function' || typeof listSubjects !== 'function' || typeof now !== 'function') {
    throw new TypeError('createHomeAssistantAdminRouter requires listTriggers, listSubjects and now');
  }
  const router = express.Router();

  router.use('/admin', markHttpMiddleware((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (isAdmin(req)) return next();
    res.status(req.user ? 403 : 401).json({ error: 'A household admin is required', code: 'ADMIN_REQUIRED' });
  }));

  router.get('/admin/exposure', asyncHandler(async (req, res) => {
    res.json(await exposure.load(req.householdId));
  }));

  router.put('/admin/exposure', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    const saved = await exposure.save(hid, req.body);
    // The save stands even if HA is not told; it re-reads the manifest on reconnect.
    try {
      hub.send({ type: 'manifest_changed' }, { hid });
    } catch (error) {
      logger?.warn?.('home-assistant.manifest_changed.send_failed', { householdId: hid, error: error?.message });
    }
    res.json(saved);
  }));

  router.get('/admin/candidates', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    // Each part loads on its own, so a state-gates 503 does not hide the triggers.
    const parts = {
      gates: async () => ((await gates.getCurrentGates(hid))?.definitions ?? []).map(d => ({ id: d.id, subjectKinds: [...(d.subjectKinds ?? [])] })),
      subjects: async () => (await listSubjects(hid)) ?? [],
      triggers: async () => (await listTriggers(hid)) ?? [],
    };
    const names = Object.keys(parts);
    const settled = await Promise.allSettled(names.map(name => parts[name]()));
    const body = {};
    const errors = [];
    settled.forEach((result, i) => {
      if (result.status === 'fulfilled') { body[names[i]] = result.value; return; }
      body[names[i]] = [];
      errors.push({ part: names[i], code: result.reason?.code ?? 'UNAVAILABLE' });
      logger?.warn?.('home-assistant.candidates.part_failed', { householdId: hid, part: names[i], error: result.reason?.message });
    });
    if (errors.length) body.errors = errors;
    res.json(body);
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
