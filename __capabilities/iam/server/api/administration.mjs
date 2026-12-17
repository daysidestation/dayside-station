export function mountAdministration(router, api) {
  function handle(method) {
    return async (req, res) => {
      const { revision, candidate, digest } = req.body ?? {};
      if (req.authIdentity?.householdId !== req.householdId) return res.sendStatus(403);
      const result = await api[method](req.authIdentity, method === 'preview' ? candidate : digest, revision);
      res.set('Cache-Control', 'no-store').status(result.status ?? 200).json(result);
    };
  }
  router.get('/', handle('inspect'));
  router.post('/preview', handle('preview'));
  router.post('/activate', handle('activate'));
  return router;
}
