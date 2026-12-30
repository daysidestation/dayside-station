import { routePathWithin } from '#system/http/routePath.mjs';

const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function named(value) {
  try { return decodeURIComponent(value); } catch { return null; }
}

/**
 * A page can stay open while the sign-in it shares changes to somebody else's: the phone app signs its owner in again
 * after a visitor's session ended. What the visitor typed must not be saved as the owner's. So such a page names the
 * person it was opened for in `X-Dayside-Person` (URI-encoded `sub`) with each change, and when somebody else is
 * signed in the change is refused before any handler.
 *
 * With nobody signed in, routes that need a person take the head of household. So a page of anybody else is refused then
 * too, except where it signs in; the head's own page goes on as before.
 *
 * The header only ever refuses. It signs nobody in and gives no right, and a request without it goes on as before. __docs/reference/devices/ownership.md
 *
 * @param {{headOfHousehold: () => string|null, logger?: Object}} options
 */
export function statedPerson({ headOfHousehold, logger }) {
  return (req, res, next) => {
    const stated = CHANGES.has(req.method) ? req.get('X-Dayside-Person') : null;
    if (!stated) return next();
    const signedIn = req.user?.sub ?? null;
    if (!signedIn && routePathWithin(req.path, '/auth')) return next();
    if (named(stated) === (signedIn ?? headOfHousehold())) return next();
    logger?.warn?.('auth.other_person.refused', { method: req.method, path: req.path, signedIn: Boolean(signedIn) });
    res.set('Cache-Control', 'private, no-store');
    if (!signedIn) return res.status(401).json({ code: 'signed_out', error: 'Nobody is signed in' });
    return res.status(409).json({ code: 'other_person', error: 'Somebody else is signed in now' });
  };
}
