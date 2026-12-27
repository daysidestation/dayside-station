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

/**
 * `identityOf(req)` gives the verified person, by default the scoped sign-in's. `before(req,
 * method)` may answer in the application's place with `{ status, body }`: the mounting side's
 * own check of every request. `shape(result, method)` adds what the mounting side knows.
 * `onSaved()` is called when a change was published, before it is answered.
 * Without them the routes are those of an installation with scoped sign-in.
 */
export function mountAdministration(router, api, { path = '/', includeCatalog = true, identityOf = req => req.authIdentity, before = null, shape = result => result, onSaved = null, failed = null } = {}) {
  const prefix = path === '/' ? '' : path;
  const activation = `${prefix}/activate`;
  if (router.stack.some(layer => layer.route?.path === activation && layer.route.methods.post)) {
    throw new Error(`Duplicate household policy activation mount: ${activation}`);
  }

  function handle(method) {
    const answer = async (req, res) => {
      const { revision, candidate, digest } = req.body ?? {};
      res.set('Cache-Control', 'no-store');
      const refusal = await before?.(req, method);
      if (refusal) return res.status(refusal.status).json(refusal.body);
      const identity = await identityOf(req);
      if (identity?.householdId !== req.householdId) return res.sendStatus(403);
      const dispatch = takeCatalogDispatch(req);
      const result = shape(method === 'catalog'
        ? await api.catalog(identity, dispatch)
        : method === 'effective' ? await api.effective(identity, req.body, dispatch)
        : method === 'targets' ? await api.targets(identity, req.query.roleId, dispatch)
        : method === 'history' ? await api.history(identity, req.query)
        : method === 'inspect' ? await api.inspect(identity, { catalogAvailable: includeCatalog })
        : await api[method](identity, method === 'preview' ? candidate : digest, revision, { catalogAvailable: includeCatalog }), method);
      if (method === 'activate' && !result.status) onSaved?.();
      const body = method === 'history' && result.code ? { code: result.code } : result;
      res.set('Cache-Control', 'no-store').status(result.status ?? 200).json(body);
    };
    if (!before) return answer;
    // The mounting side's own checks read stored records. One that cannot be read refuses the request.
    return async (req, res) => {
      try { return await answer(req, res); } catch (error) {
        failed?.(error);
        if (res.headersSent) return undefined;
        return res.set('Cache-Control', 'no-store').status(503).json({ code: 'policy_unavailable' });
      }
    };
  }
  router.get(path, handle('inspect'));
  router.get(`${prefix}/history`, handle('history'));
  if (includeCatalog) {
    router.get(`${prefix}/catalog`, handle('catalog'));
    router.get(`${prefix}/targets`, handle('targets'));
    router.post(`${prefix}/effective`, handle('effective'));
  }
  router.post(`${prefix}/preview`, handle('preview'));
  router.post(activation, handle('activate'));
  return router;
}
