// Apply immediately after scoped session verification, including in warning
// mode. These accounts never inherit native APIs, role defaults or Admin.
const reads = new Set(['/auth/context', '/auth/setup-status', '/auth/me', '/instruct/assigned', '/instruct/assessment']);
const writes = new Set(['/auth/session', '/auth/logout', '/auth/activity']);

export function restrictedInstructionSession(req, res, next) {
  if (!req.authIdentity?.membership?.roles?.includes('instruct-only')) return next();
  res.set('Cache-Control', 'private, no-store');
  if ((['GET', 'HEAD'].includes(req.method) && reads.has(req.path))
      || (req.method === 'POST' && writes.has(req.path))) return next();
  return res.sendStatus(403);
}
