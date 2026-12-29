/**
 * Intake routing policy, read from the household's `media/intake.yml`:
 *
 *   sources:
 *     <sourceId>:
 *       default_screen: <deviceId>   # where the phone's audio plays on its own
 *       auto_route: true             # optional, default true
 *
 * routeFor() answers for one source: `{ screen }` when it auto-routes, or
 * `{ screen: null, reason }` when it does not. A missing file, a missing entry
 * or a malformed one never throws.
 *
 * @param {unknown} raw the parsed YAML (or null)
 * @param {string} sourceId
 * @returns {{ screen: string|null, reason?: string }}
 */
export function routeFor(raw, sourceId) {
  const sources = raw && typeof raw === 'object' ? raw.sources : null;
  if (!sources || typeof sources !== 'object') return { screen: null, reason: 'no-config' };
  const entry = sources[sourceId];
  if (!entry || typeof entry !== 'object') return { screen: null, reason: 'source-not-configured' };
  if (entry.auto_route === false) return { screen: null, reason: 'auto-route-off' };
  const screen = typeof entry.default_screen === 'string' ? entry.default_screen.trim() : '';
  if (!screen) return { screen: null, reason: 'no-default-screen' };
  return { screen };
}

export default routeFor;
