// Snapshot an explicit allowlist of handlers that perform their own proof checks.
// The complete middleware sequence matters (e.g. the bridge's verifyPairing).
const checks = new WeakMap();

export function recordEmbeddedAuthority(router, family, operations) {
  const allowed = new Set(operations);
  for (const layer of router.stack) {
    const { route } = layer;
    if (!route || Object.keys(route.methods).length !== 1) continue;
    const method = Object.keys(route.methods)[0];
    if (!allowed.has(method + ' ' + route.path)) continue;
    checks.set(layer, {
      path: ('/api/v1/' + family + route.path).replace(/\/$/, ''), method,
      handlers: route.stack.map(row => row.handle),
    });
  }
}

export function hasEmbeddedAuthority(layer, path) {
  const proof = checks.get(layer);
  const canonicalPath = typeof path === 'string' ? path.replace(/\/+$/, '') : path;
  return !!proof && proof.path === canonicalPath && Object.keys(layer.route.methods).length === 1
    && layer.route.methods[proof.method] === true && proof.handlers.length === layer.route.stack.length
    && proof.handlers.every((handle, i) => layer.route.stack[i].handle === handle);
}
