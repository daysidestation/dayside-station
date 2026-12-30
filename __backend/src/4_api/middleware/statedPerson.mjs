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
 * The header only ever refuses. It signs nobody in and gives no right, a request without it goes on as before, and
 * where nobody is signed in the route decides as before. __docs/reference/devices/ownership.md
 */
export function statedPerson({ logger } = {}) {
  return (req, res, next) => {
    const stated = CHANGES.has(req.method) && req.user?.sub ? req.get('X-Dayside-Person') : null;
    if (!stated || named(stated) === req.user.sub) return next();
    logger?.warn?.('auth.other_person.refused', { method: req.method, path: req.path });
    res.set('Cache-Control', 'private, no-store');
    return res.status(409).json({ code: 'other_person', error: 'Somebody else is signed in now' });
  };
}
