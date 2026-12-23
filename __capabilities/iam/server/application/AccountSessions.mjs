// Verification ports consume opaque evidence. Neither a request body nor a
// provider's display name is an identity.
import { isHarnessSession } from './HarnessRuns.mjs';

export class AccountSessions {
  /** Set only in a synthetic installation, where test runs may sign members in. */
  harness = null;

  constructor({ sessionStore, memberships, credentialRevision, verifyRequest, enrollment, clock = Date.now }) {
    Object.assign(this, { sessionStore, memberships, credentialRevision, verifyRequest, enrollment, clock });
  }

  authenticate(request) {
    const claims = this.verifyRequest(request);
    if (!claims?.sid || !claims.aid || !Number.isFinite(claims.exp) || claims.exp * 1000 <= this.clock()) return null;
    const { hid: householdId, aid: accountId, sid } = claims;
    if (isHarnessSession(sid) && !this.harness?.admits(sid)) return null;
    const session = this.sessionStore.resolve({ householdId, accountId, sid });
    if (!session || !Number.isSafeInteger(session.credentialRevision)
        || this.credentialRevision(accountId) !== session.credentialRevision) return null;
    const membership = this.memberships.forAccount(householdId, accountId);
    if (!membership?.active || membership.ageClass !== 'adult' || membership.householdId !== householdId
        || membership.accountId !== accountId || membership.personId !== claims.sub
        || (session.membershipRevision !== undefined && session.membershipRevision !== membership.revision)) return null;
    const expiresAt = Math.min(claims.exp * 1000, session.expiresAt);
    return {
      actor: { kind: 'account', id: accountId }, householdId, membership, session,
      evidence: [{ kind: 'session', ref: sid, expiresAt }],
    };
  }

  redeem(invite, subject) {
    return this.enrollment.acceptLinkedInvite(invite, subject);
  }

  list(scope) {
    return scope?.householdId ? this.sessionStore.list(scope) : [];
  }

  revoke(scope, sid) {
    return !!scope?.householdId && this.sessionStore.revoke({ ...scope, sid });
  }
}
