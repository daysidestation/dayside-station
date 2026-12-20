const mountPaths = new WeakMap();

// Record the actual layer when an app module uses a different Express instance.
export function mountInspectableRouter(parent, path, child) {
  const offset = parent.stack.length;
  parent.use(path, child);
  const layer = parent.stack[offset];
  if (parent.stack.length === offset + 1 && layer?.handle === child) mountPaths.set(layer, path);
}

export function inspectableRouterMountPath(layer) {
  return mountPaths.get(layer);
}

const selectorRegistries = new WeakMap();

/** Attach the actual dispatcher registry to the Express route that invokes it. */
export function registerHttpSelectors(router, path, method, registry) {
  const route = router.stack.findLast(layer => layer.route?.path === path && layer.route.methods[method.toLowerCase()])?.route;
  if (!route) throw new Error(`Missing dispatcher route: ${method} ${path}`);
  if (!selectorRegistries.has(route)) selectorRegistries.set(route, new Map());
  selectorRegistries.get(route).set(method.toUpperCase(), registry);
}

export function httpSelectorRegistry(route, method) {
  return selectorRegistries.get(route)?.get(method);
}
