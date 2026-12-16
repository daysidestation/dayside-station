const fixedRefusals = new WeakSet();

export function fixedHttpRefusal(status, message, { privateResponse = false, code = null } = {}) {
  if (!Number.isInteger(status) || status < 400 || status > 599 || typeof message !== 'string') {
    throw new TypeError('A fixed HTTP refusal requires an error status and message');
  }
  const body = code ? { code } : { ...(privateResponse && { ok: false }), error: message };
  const handler = (_req, res) => {
    if (privateResponse) res.set('Cache-Control', 'private, no-store');
    return res.status(status).json(body);
  };
  fixedRefusals.add(handler);
  return handler;
}

export function isFixedHttpRefusal(handler) {
  return fixedRefusals.has(handler);
}

export function fixedHttpPrefixPattern(path) {
  if (!/^\/(?:[\w.~-]+(?:\/[\w.~-]+)*\/?)?$/.test(path)) return null;
  return path === '/' ? '/{*splat}' : path.replace(/\/$/, '') + '{/*splat}';
}
