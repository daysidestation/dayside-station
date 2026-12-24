/**
 * What a device shows to sign its own pages in as its owner: its fleet id and its own
 * token, over HTTPS only. Null when any of them is missing.
 * __docs/reference/devices/ownership.md
 */
export function presentedDevice(req) {
  const deviceId = /^fleet:([A-Za-z0-9._-]{1,96})$/.exec(req.get('X-Dayside-Device') ?? '')?.[1];
  const token = /^Bearer (\S+)$/i.exec(req.get('Authorization') ?? '')?.[1];
  const secure = req.secure || req.get('x-forwarded-proto') === 'https';
  return secure && deviceId && token ? { deviceId, token, householdId: req.householdId ?? null } : null;
}

export function refuseDevice(req, res, logger) {
  logger?.warn?.('auth.device-session.refused', { device: req.get('X-Dayside-Device')?.slice(0, 100) ?? null });
  return res.status(401).json({ code: 'unauthenticated' });
}
