/**
 * Admin Virtual Devices Router: makes the demo household's devices do things.
 *
 * Mounted at /api/v1/admin/virtual-devices, in the demo household only.
 * Everywhere else these addresses answer 404, and in a demo that points at a real
 * device every one answers 409. Otherwise the answer is the whole state.
 * - GET  /state  - the devices, the sequences and scenes, what is running, what was just done
 * - POST /run    - { device, action, values }, { sequence } or { scene }
 * - POST /next   - { run, cue } plays the cue that a running scene waits for
 * - POST /stop   - { run } stops one thing, {} stops everything and mends every fault
 * - POST /fault  - { device, fault }, a null fault mends it
 */
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

const REFUSALS = {
  unknown_device: [404, 'There is no device with this name.'],
  unknown_action: [400, 'This device cannot do that.'],
  unknown_sequence: [404, 'There is no sequence with this name.'],
  unknown_scene: [404, 'There is no scene with this name.'],
  unknown_run: [404, 'This scene is not running any more.'],
  not_yet: [409, 'This cannot be played yet. Do what the scene says first, then press it again.'],
  unknown_fault: [400, 'This device does not break in that way.'],
  bad_value: [400, 'One of the values is not allowed.'],
  nobody_listens: [409, 'Nothing in the station listens to this device now.'],
  not_available: [409, 'Virtual devices are switched off, because this household points at a real device. The station\'s log says which.'],
};
const word = (value) => (typeof value === 'string' && value.length <= 80 ? value : undefined);

/** @param {{hardware: Object, checkAuthority: Function}} config `checkAuthority` asks whether the requester is an administrator */
export function createAdminVirtualDevicesRouter({ hardware, checkAuthority }) {
  if (typeof checkAuthority !== 'function') throw new TypeError('Virtual devices require checkAuthority');
  const router = express.Router();
  const answer = (run) => asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { allowed, status = 403, code = 'forbidden' } = await checkAuthority(req);
    if (!allowed) return res.status(status).json({ code, error: 'Sign in as an administrator to continue.' });
    const outcome = await run(req.body ?? {});
    if (!outcome.refused) return res.json(outcome);
    const [refusal, error] = REFUSALS[outcome.refused];
    return res.status(refusal).json({ code: outcome.refused, error });
  });

  router.get('/state', answer(async () => { await hardware.look(); return hardware.state(); }));
  router.post('/run', answer(async ({ device, action, values, sequence, scene, visitor }) => {
    await hardware.look();
    return hardware.run({
      device: word(device), action: word(action), values: values && typeof values === 'object' ? values : {}, sequence: word(sequence), scene: word(scene), visitor: word(visitor) ?? null,
    });
  }));
  router.post('/next', answer(async ({ run, cue, visitor }) => {
    await hardware.look();
    return hardware.next({ run: word(run), cue, visitor: word(visitor) ?? null });
  }));
  router.post('/stop', answer(({ run, visitor }) => hardware.stop({ run: run == null ? null : word(run) ?? '', visitor: word(visitor) ?? null })));
  router.post('/fault', answer(({ device, fault, visitor }) => hardware.setFault({
    device: word(device), fault: fault ?? null, visitor: word(visitor) ?? null,
  })));
  return router;
}
