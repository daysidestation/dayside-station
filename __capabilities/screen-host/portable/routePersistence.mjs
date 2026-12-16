/**
 * Which screen URL suffixes stay in the address bar after the screen handles
 * them, so a reload re-opens the same place.
 *
 * The screen config declares it: `routes.<suffix>.persistPath: true|false`.
 * A suffix whose config says nothing keeps its path when it is the place a
 * nested app route returns to: some configured route `<suffix>/<more>` opens
 * an app, and `<suffix>` itself does not. That is the menu a person comes back
 * to from the app, so dropping it would strand a reload on the screen root.
 * The screen-host housekeeping step writes exactly these suffixes into the
 * config as `persistPath: true`; until it has run, the host keeps them anyway
 * and warns that the config does not say so.
 */

/** Whether `route` (a screen config route) opens an app. */
const opensApp = (route) => Boolean(route && typeof route === 'object' && route.app);

/** The suffixes that a nested app route in `routes` returns to, sorted. */
export function appReturnTargets(routes = {}) {
  if (!routes || typeof routes !== 'object') return [];
  const targets = new Set();
  for (const [key, route] of Object.entries(routes)) {
    if (!opensApp(route)) continue;
    const segments = key.split('/').filter(Boolean);
    for (let length = segments.length - 1; length > 0; length -= 1) {
      const prefix = segments.slice(0, length).join('/');
      if (opensApp(routes[prefix])) continue;
      targets.add(prefix);
      break;
    }
  }
  return [...targets].sort();
}

/**
 * `{persist, declared}` for a screen URL suffix: `declared` is whether the
 * screen config said so (`persistPath` is a boolean on that route).
 */
export function screenPathPersistence(subPath, routes = {}) {
  const configured = routes?.[subPath]?.persistPath;
  if (typeof configured === 'boolean') return { persist: configured, declared: true };
  return { persist: appReturnTargets(routes).includes(subPath), declared: false };
}
