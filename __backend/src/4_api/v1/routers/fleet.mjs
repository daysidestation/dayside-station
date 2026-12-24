import express from 'express';

/**
 * The household's devices, from the one registry (DeviceRegistryService):
 *   GET /api/v1/fleet/devices       every device: connection, software and vitals (admin Devices page)
 *   GET /api/v1/fleet/checks        the hardware checklist and its answers (HardwareCheckService)
 *   POST /api/v1/fleet/checks/start and /checks/:id   open a round; answer one check
 *   GET /api/v1/fleet/status        the hardware and services that are not screens or speakers, their
 *                                   state and when last heard from (the phone's Devices tab, Other)
 *   GET /api/v1/fleet/:id?q=&hours=  one member's drill-down: what it is, and its
 *                                   newest log events, narrowed by the words in q
 * The log events come from the household log store through this server; the
 * phone never reaches the store itself.
 */
export function createFleetRouter({ deviceRegistry, hardwareChecks }) {
  const router = express.Router();
  router.get('/status', async (req, res, next) => {
    try { res.json({ ok: true, ...(await deviceRegistry.status()) }); } catch (err) { next(err); }
  });
  router.get('/devices', async (req, res, next) => {
    try { res.json({ ok: true, ...(await deviceRegistry.devices()) }); } catch (err) { next(err); }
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
  router.get('/:id', async (req, res, next) => {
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
