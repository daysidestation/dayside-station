export class HttpStateGatesIdentityAdapter {
  actorFromRequest(req) {
    // X-Dayside-Device is an observability hint, not an authentication
    // credential. Only a verified token or the existing network-trust boundary
    // can establish an attesting actor in this foundation.
    const id = req.user?.sub ?? (req.isLocal ? 'trusted-local-network' : null);
    if (!id) throw Object.assign(new Error('Authentication required'), { name: 'StateGatesApplicationError', code: 'UNAUTHENTICATED', status: 401 });
    const member = req.authIdentity?.membership;
    const scoped = Boolean(req.user?.sub && req.authIdentity?.householdId === req.householdId && member?.personId === id);
    return Object.freeze({
      id,
      kind: req.user?.sub ? 'user' : 'network',
      scoped,
      roles: Object.freeze([...(scoped ? member.roles : req.roles ?? req.user?.roles ?? [])]),
      authenticatedBy: req.user?.sub ? 'token' : 'network_trust',
    });
  }
}
export default HttpStateGatesIdentityAdapter;
