/** What a device sends to sign its own web pages in: its id, its own token, and whether the link is private. */
export function deviceCredential(req) {
  const deviceId = /^fleet:([A-Za-z0-9._-]{1,96})$/.exec(req.get('X-Dayside-Device') ?? '')?.[1] ?? null;
  const token = /^Bearer (\S+)$/i.exec(req.get('Authorization') ?? '')?.[1] ?? null;
  const secure = req.secure || req.get('x-forwarded-proto') === 'https';
  return { deviceId, token, secure, usable: Boolean(secure && deviceId && token) };
}
