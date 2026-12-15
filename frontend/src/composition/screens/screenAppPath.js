/**
 * Resolve a screen URL suffix as a registered app plus an optional app-owned
 * path. Registration is injected to keep this parser independent of React and
 * the app registry implementation.
 */
export function resolveScreenAppPath(pathname, hasApp, routes = {}) {
  const match = String(pathname || '').match(/^\/screens?\/[^/]+\/(.+)$/);
  if (!match) return null;

  const segments = match[1].split('/').filter(Boolean);
  const exactRoute = routes?.[segments.join('/')];
  if (exactRoute?.app && hasApp(exactRoute.app)) {
    const appPath = exactRoute.appPath || null;
    return {
      appId: exactRoute.app,
      appPath,
      menuId: appPath ? `${exactRoute.app}/${appPath}` : exactRoute.app,
    };
  }
  const routeName = segments[0];
  const configuredApp = routes?.[routeName]?.app;
  // Preserve legacy one-segment app links. Nested app-owned paths are a
  // surface capability and must be mounted explicitly in screen config.
  const appId = configuredApp || (segments.length === 1 ? routeName : null);
  if (!appId || !hasApp(appId)) return null;

  const appPath = segments.slice(1).join('/') || null;
  return {
    appId,
    appPath,
    menuId: appPath ? `${appId}/${appPath}` : appId,
  };
}

/**
 * A screen URL carrying a path suffix or query is trying to launch content.
 * The boot screensaver must wait for the normal idle interval instead of
 * occupying the only fullscreen overlay slot before that launch is handled.
 */
export function hasInitialScreenAction(pathname, search = '') {
  const hasPathSuffix = /^\/screens?\/[^/]+\/.+/.test(String(pathname || ''));
  return hasPathSuffix || String(search || '').replace(/^\?/, '').length > 0;
}

// Existing screen links whose suffix is intentionally durable until their
// screen configuration can declare persistence explicitly.
const LEGACY_PERSISTENT_PATHS = new Set(['fhe']);

export function preservesScreenPath(subPath, routes = {}) {
  const configured = routes?.[subPath]?.persistPath;
  return typeof configured === 'boolean' ? configured : LEGACY_PERSISTENT_PATHS.has(subPath);
}

/**
 * Where an app opened from a screen route returns to: the nearest enclosing
 * route that does not itself open an app (`a/b/app` → `a/b`), else the screen
 * root. The host supplies it to the app, so no app knows a screen's routes.
 */
export function appRouteReturnPath(pathname, hasApp, routes = {}) {
  const match = String(pathname || '').match(/^(\/screens?\/[^/]+)\/(.+)$/);
  if (!match) return null;
  const [, base, suffix] = match;
  const segments = suffix.split('/').filter(Boolean);
  if (!routes?.[segments.join('/')]?.app) return base;
  for (let length = segments.length - 1; length > 0; length -= 1) {
    const prefix = segments.slice(0, length).join('/');
    const route = routes?.[prefix];
    if (!(route?.app && hasApp(route.app)) && !(length === 1 && hasApp(prefix))) return `${base}/${prefix}`;
  }
  return base;
}
