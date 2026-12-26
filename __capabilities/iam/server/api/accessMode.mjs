/**
 * The access mode, for Admin: read it, and switch between `off` and `warn`.
 *
 *   GET  <path>                  -> { mode, live, enforce: { ready, missing, procedure } }
 *   POST <path> { mode }         -> { mode }            off | warn
 *                                   409 enforce_needs_activation { missing, procedure }
 *                                   409 enforce_active { procedure }
 *                                   400 invalid_mode
 *                                   403 administrator_required
 *
 * Mount it on the Admin router, behind that router's own guard. `admitted` adds the
 * mounting side's check of every request. `mayChange` says whether this request comes
 * from a proven administrator: a guard that trusts the house network is not proof, so
 * without it the mode is read here and set from the command line.
 * `api` is `{ read(), set(mode) }` (accessModeRuntime.mjs).
 */
export function mountAccessMode(router, api, { path = '/access/mode', admitted = () => true, mayChange = () => true } = {}) {
  const guarded = handler => (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (admitted(req) !== true) return res.status(403).json({ code: 'forbidden' });
    try {
      return handler(req, res);
    } catch (error) {
      if (error.code === 'changed_concurrently') return res.status(409).json({ code: error.code });
      return res.status(503).json({ code: 'mode_unavailable' });
    }
  };
  router.get(path, guarded((_req, res) => res.json(api.read())));
  router.post(path, guarded((req, res) => {
    if (mayChange(req) !== true) return res.status(403).json({ code: 'administrator_required' });
    const wanted = req.body?.mode;
    if (!['off', 'warn', 'enforce'].includes(wanted)) return res.status(400).json({ code: 'invalid_mode' });
    const { mode, enforce } = api.read();
    if (mode === 'enforce') return res.status(409).json({ code: 'enforce_active', procedure: enforce.procedure });
    if (wanted === 'enforce') {
      return res.status(409).json({ code: 'enforce_needs_activation', missing: enforce.missing, procedure: enforce.procedure });
    }
    return res.json({ mode: api.set(wanted) });
  }));
  return router;
}
