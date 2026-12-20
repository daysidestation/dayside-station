export function mountAdministration(router, api, { path = '/' } = {}) {
  const prefix = path === '/' ? '' : path;
  const activation = `${prefix}/activate`;
  if (router.stack.some(layer => layer.route?.path === activation && layer.route.methods.post)) {
    throw new Error(`Duplicate household policy activation mount: ${activation}`);
  }

  function handle(method) {
    return async (req, res) => {
      const { revision, candidate, digest } = req.body ?? {};
      if (req.authIdentity?.householdId !== req.householdId) return res.sendStatus(403);
      const result = await api[method](req.authIdentity, method === 'preview' ? candidate : digest, revision);
      res.set('Cache-Control', 'no-store').status(result.status ?? 200).json(result);
    };
  }
  router.get(path, handle('inspect'));
  router.post(`${prefix}/preview`, handle('preview'));
  router.post(activation, handle('activate'));
  return router;
}
