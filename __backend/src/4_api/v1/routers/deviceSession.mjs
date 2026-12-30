/**
 * What a device shows to sign its own pages in as its owner: its fleet id and its own
 * token, or the session of its pairing, over HTTPS only. Null when any of them is missing.
 * __docs/reference/devices/ownership.md
 */
export function presentedDevice(req) {
  const deviceId = /^fleet:([A-Za-z0-9._-]{1,96})$/.exec(req.get('X-Dayside-Device') ?? '')?.[1];
  const token = /^Bearer (\S+)$/i.exec(req.get('Authorization') ?? '')?.[1];
  const secure = req.secure || req.get('x-forwarded-proto') === 'https';
  return secure && deviceId && token ? { deviceId, token, householdId: req.householdId ?? null } : null;
}

/** `deviceLost(device)`: whether this is the right token of a device marked lost. */
export function refuseDevice(req, res, logger, deviceLost = null) {
  const device = presentedDevice(req);
  if (device && deviceLost?.(device)) return res.status(403).json({ code: 'device_lost' });
  logger?.warn?.('auth.device-session.refused', { device: req.get('X-Dayside-Device')?.slice(0, 100) ?? null });
  return res.status(401).json({ code: 'unauthenticated' });
}

/** A program that keeps its own sign-in asks for it in the answer. A page gets only the cookie. */
export const wantsToken = req => req.body?.token === true;

/** `?device=<id>` on the public context: whether that device belongs to somebody, never to whom. Said at home or to somebody signed in. */
export const ownedAnswer = (req, deviceOwned, fromHome) => (deviceOwned && (req.user?.sub || fromHome(req)) && typeof req.query.device === 'string' && req.query.device
  ? { deviceOwned: Boolean(deviceOwned(req.query.device)) } : {});
