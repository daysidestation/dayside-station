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
