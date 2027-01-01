import express from 'express';

/**
 * The household's devices, from the one registry (DeviceRegistryService):
 *   GET /api/v1/fleet/devices       every device: connection, software and vitals (admin Devices page)
 *   GET /api/v1/fleet/hardware      the hardware every device can see (HardwareManifests). It holds network addresses,
 *                                   so it needs an administrator or the operator key, like the commands below
 *   GET /api/v1/fleet/checks        the hardware checklist and its answers (HardwareCheckService)
 *   POST /api/v1/fleet/checks/start and /checks/:id   open a round; answer one check
 *   GET /api/v1/fleet/status        the hardware and services that are not screens or speakers, their
 *                                   state and when last heard from (the phone's Devices tab, Other)
 *   POST /api/v1/fleet/:id/commands   tell a screen to do something and wait for its answer (DeviceCommandService).
 *                                   Needs an administrator or the operator key: a screenshot or a log is not for
 *                                   everyone on the home network
 *   GET /api/v1/fleet/:id/screen-checks   what the checks after each deploy saw on a screen (ScreenChecks), and
 *   GET /api/v1/fleet/:id/screen-checks/:build/:page   the picture of one page
 *   PUT /api/v1/fleet/:id/package/:digest?at=N   the next part of a package for a device, after the first N bytes
 *                                   (DevicePackages). It installs nothing: that takes the command above, and the device
 *                                   checks who signed it
 *   GET /api/v1/fleet/:id?q=&hours=  one member's drill-down: what it is, and its
 *                                   newest log events, narrowed by the words in q
 * The log events come from the household log store through this server; the
 * phone never reaches the store itself.
 */
// Not 502 or 504: a proxy in front may put its own page in place of the answer, and the reason with it.
const DEVICE_ID = /^[a-z0-9][a-z0-9_-]{0,99}$/i;
const STATUS = { in_use: 409, offline: 409, unsupported: 422, failed: 424, no_answer: 424 };

export function createFleetRouter({ deviceRegistry, hardwareChecks, deviceCommands = null, hardwareManifests = null, screenChecks = () => null, packages = () => null, operatorOf = async () => null }) {
  const router = express.Router();
  router.get('/status', async (req, res, next) => {
    try { res.json({ ok: true, ...(await deviceRegistry.status()) }); } catch (err) { next(err); }
  });
  router.get('/devices', async (req, res, next) => {
    try { res.json({ ok: true, ...(await deviceRegistry.devices()) }); } catch (err) { next(err); }
  });
  router.get('/hardware', async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      if (!await operatorOf(req)) return res.status(401).json({ ok: false, error: 'operator_required' });
      if (!hardwareManifests) return res.status(503).json({ ok: false, error: 'not_set_up' });
      return res.json({ ok: true, ...hardwareManifests.list(req.householdId) });
    } catch (err) { return next(err); }
  });
  router.get('/checks', (req, res) => { res.json({ ok: true, ...hardwareChecks.view() }); });
  router.post('/checks/start', (req, res) => { res.json({ ok: true, ...hardwareChecks.start() }); });
  router.post('/checks/:id', (req, res, next) => {
    try {
      const view = hardwareChecks.answer(req.params.id, req.body?.state);
      if (!view) return res.status(404).json({ ok: false, error: 'not_a_check' });
      return res.json({ ok: true, ...view });
    } catch (err) {
      if (err.code === 'INVALID_ANSWER') return res.status(400).json({ ok: false, error: 'invalid_answer' });
      if (err.code === 'NO_ROUND') return res.status(409).json({ ok: false, error: 'not_started' });
      return next(err);
    }
  });
  router.post('/:id/commands', async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const by = await operatorOf(req);
      if (!by) return res.status(401).json({ ok: false, error: 'operator_required' });
      if (!deviceCommands) return res.status(503).json({ ok: false, error: 'not_set_up' });
      const { action, params, interrupt } = req.body ?? {};
      if (typeof action !== 'string') return res.status(400).json({ ok: false, error: 'action_required' });
      const answer = await deviceCommands.run({ deviceId: req.params.id, action, params, interrupt: interrupt === true, by });
      return res.status(STATUS[answer.state] ?? 200).json({ ok: answer.state === 'done', ...answer });
    } catch (err) { return next(err); }
  });
  router.put('/:id/package/:digest', async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      if (!packages()) return res.status(503).json({ ok: false, error: 'not_set_up' });
      const answer = await packages().add(req.params.id, req.params.digest, Number(req.query.at ?? 0), req);
      return res.status(answer.ok ? 200 : answer.error === 'invalid' ? 400 : 409).json(answer);
    } catch (err) { return next(err); }
  });
  router.get('/:id/screen-checks', (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      if (!screenChecks()) return res.status(503).json({ ok: false, error: 'not_set_up' });
      if (!DEVICE_ID.test(req.params.id)) return res.status(404).json({ ok: false, error: 'not_found' });
      return res.json({ ok: true, runs: screenChecks().results(req.params.id) });
    } catch (err) { return next(err); }
  });
  router.get('/:id/screen-checks/:build/:page', (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      if (!screenChecks()) return res.status(503).json({ ok: false, error: 'not_set_up' });
      const { id, build, page } = req.params;
      const picture = [id, build, page].every(part => DEVICE_ID.test(part)) ? screenChecks().picture(id, build, page) : null;
      if (!picture) return res.status(404).json({ ok: false, error: 'not_found' });
      return res.type(picture[0] === 0xff ? 'image/jpeg' : 'image/png').send(picture);
    } catch (err) { return next(err); }
  });
  router.get('/:id', async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const detail = await deviceRegistry.detail(req.params.id, {
        search: typeof req.query.q === 'string' ? req.query.q : '',
        hours: Number(req.query.hours) || 24,
      });
      if (!detail) return res.status(404).json({ ok: false, error: 'not_a_member' });
      res.json({ ok: true, ...detail });
    } catch (err) { next(err); }
  });
  return router;
}
