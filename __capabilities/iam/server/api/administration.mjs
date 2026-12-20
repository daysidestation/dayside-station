const catalogDispatches = new WeakMap();

// Only the installed contract adapter can supply this request-bound closure.
export function bindCatalogDispatch(req, dispatch) {
  catalogDispatches.set(req, dispatch);
}

export function takeCatalogDispatch(req) {
  const dispatch = catalogDispatches.get(req);
  catalogDispatches.delete(req);
  return dispatch;
}

export function mountAdministration(router, api, { path = '/', includeCatalog = true } = {}) {
  const prefix = path === '/' ? '' : path;
  const activation = `${prefix}/activate`;
  if (router.stack.some(layer => layer.route?.path === activation && layer.route.methods.post)) {
    throw new Error(`Duplicate household policy activation mount: ${activation}`);
  }

  function handle(method) {
    return async (req, res) => {
      const { revision, candidate, digest } = req.body ?? {};
      res.set('Cache-Control', 'no-store');
      if (req.authIdentity?.householdId !== req.householdId) return res.sendStatus(403);
      const dispatch = takeCatalogDispatch(req);
      const result = method === 'catalog'
        ? await api.catalog(req.authIdentity, dispatch)
        : method === 'effective' ? await api.effective(req.authIdentity, req.body, dispatch)
        : method === 'targets' ? await api.targets(req.authIdentity, req.query.roleId, dispatch)
        : method === 'inspect' ? await api.inspect(req.authIdentity, { catalogAvailable: includeCatalog })
        : await api[method](req.authIdentity, method === 'preview' ? candidate : digest, revision, { catalogAvailable: includeCatalog });
      res.set('Cache-Control', 'no-store').status(result.status ?? 200).json(result);
    };
  }
  router.get(path, handle('inspect'));
  if (includeCatalog) {
    router.get(`${prefix}/catalog`, handle('catalog'));
    router.get(`${prefix}/targets`, handle('targets'));
    router.post(`${prefix}/effective`, handle('effective'));
  }
  router.post(`${prefix}/preview`, handle('preview'));
  router.post(activation, handle('activate'));
  return router;
}
