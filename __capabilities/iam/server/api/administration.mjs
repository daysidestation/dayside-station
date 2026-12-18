export function mountAdministration(router, api) {
  function send(res, result) {
    const { status = 200, ...body } = result ?? {};
    res.set('Cache-Control', 'no-store').status(status).json(body);
  }
  function handle(method) {
    return async (req, res) => {
      const { revision, candidate, digest, expectedRevision, operation } = req.body ?? {};
      if (req.authIdentity?.householdId !== req.householdId) return res.sendStatus(403);
      if (method !== 'inspect' && (operation !== undefined || expectedRevision !== undefined)) {
        if (!Number.isSafeInteger(expectedRevision) || revision !== undefined || candidate !== undefined
            || (method === 'preview' ? !operation || digest !== undefined : operation !== undefined || !digest)) {
          return res.sendStatus(400);
        }
        return send(res, method === 'preview'
          ? await api.previewAssignment(req.authIdentity, operation, expectedRevision)
          : await api.activateAssignment(req.authIdentity, digest, expectedRevision));
      }
      const result = await api[method](req.authIdentity, method === 'preview' ? candidate : digest, revision);
      send(res, result);
    };
  }
  router.get('/', handle('inspect'));
  router.post('/membership', async (req, res) => {
    if (req.authIdentity?.householdId !== req.householdId) return res.sendStatus(403);
    const result = await api.assignMembership(req.authIdentity, req.body ?? {});
    send(res, result);
  });
  router.post('/preview', handle('preview'));
  router.post('/activate', handle('activate'));
  return router;
}
