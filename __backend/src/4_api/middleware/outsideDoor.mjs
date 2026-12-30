import { arrivesFromHome } from '#system/http/homeArrival.mjs';
import { routePathWithin } from '#system/http/routePath.mjs';
import { expandRolesToApps } from './permissionGate.mjs';

// The apps behind the door. Add a prefix to close another one. Bot webhooks, the phone
// intakes and the paired home bridge have their own proof and are not listed.
export const OUTSIDE_DOOR_APPS = [
  { path: '/health', personal: true },
  { path: '/health-dashboard', personal: true, personInPath: true },
  // Home controls. Some of their GETs act, so no method is let through.
  { path: '/home' }, { path: '/home-automation' }, { path: '/home-dashboard' },
  { path: '/participant-launches' }, { path: '/donow/portal' },
  { path: '/lifelog' }, { path: '/household' }, { path: '/system/reload' },
  { path: '/journalist/journal' }, { path: '/journalist/trigger' }, { path: '/journalist/morning' },
];

// Every spelling in which a request can say whose data it means.
const PERSON = ['user', 'userId', 'username', 'personId', 'ownerId'];

function decoded(segment) {
  try { return decodeURIComponent(segment); } catch { return null; }
}

/**
 * A door for apps that hold somebody's own data or act on the house. It stands
 * before every handler and is in force whether or not the household's access rules are.
 *
 *  - From outside the house without a valid sign-in: 401.
 *  - From outside, signed in, naming another person in a `personal` app: 403, unless an administrator.
 *  - At home: never refused, signed in or not. A sign-in must not take away what a screen beside it shows.
 *
 * It does not use `req.isLocal` or `req.roles`: the network gives those to
 * everybody who comes through the reverse proxy. __docs/reference/core/network-exposure.md
 *
 * @param {Object} options
 * @param {{ path: string, personal?: boolean, personInPath?: boolean }[]} options.apps - route prefixes
 *   under /api/v1. `personal`: one person's data. `personInPath`: the segment after the prefix names a person.
 * @param {Object} options.roles - role id to {apps}, as for permissionGate
 * @param {(req) => boolean} [options.fromHome] - whether a request certainly comes from the house
 * @param {(req) => boolean} [options.skip] - requests a stricter check already decides
 * @param {Object} [options.logger]
 */
export function outsideDoor({ apps, roles = {}, fromHome = req => arrivesFromHome(req), skip = () => false, logger }) {
  const administers = user => expandRolesToApps(user.roles ?? [], roles).some(app => app === '*' || app === 'admin');

  function namesAnother(req, app) {
    const named = [req.query, req.body].filter(data => data && typeof data === 'object')
      .flatMap(data => PERSON.map(key => data[key])).filter(value => value !== undefined);
    if (app.personInPath) {
      // Decoded once and compared whole, as the router will read it: `me%2F..%2Fyou` is not `me`.
      const segment = req.path.split('/').filter(Boolean)[app.path.split('/').filter(Boolean).length];
      if (segment !== undefined) named.push(decoded(segment));
    }
    return named.some(value => value !== req.user.sub);
  }

  return (req, res, next) => {
    const app = apps.find(({ path }) => routePathWithin(req.path, path));
    if (!app || skip(req)) return next();
    const refuse = (status, error) => {
      logger?.warn?.('outside_door.refused', { status, app: app.path, method: req.method });
      res.set('Cache-Control', 'private, no-store');
      return res.status(status).json({ error });
    };
    if (fromHome(req)) return next();
    if (!req.user?.sub) return refuse(401, 'Authentication required');
    if (app.personal && namesAnother(req, app) && !administers(req.user)) return refuse(403, 'Insufficient permissions');
    return next();
  };
}
