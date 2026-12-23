import { expandHarnessRoles, harnessActionOf, harnessGrants } from '../domain/harnessRoles.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';

const MAX_RUN_MS = 4 * 3600_000;
const PERSONA = 'harness-';
const PERMIT_MS = 5 * 60_000;

/** A session that belongs to a test run. Without a live run behind it, it signs nobody in. */
export const isHarnessSession = sid => typeof sid === 'string' && sid.startsWith(PERSONA);

/**
 * Test runs inside one synthetic installation.
 *
 * A run token names the run, its principal, its roles and this installation, and is
 * signed with a key only the runner and this server hold. Its life is measured on the
 * real clock, so moving the controlled clock neither extends nor ends a run.
 */
export class HarnessRuns {
  #personas = new Map();
  #scopes = new WeakSet();

  constructor({ installationId, householdId, sign, verify, revocations, sessions, memberships, credentialRevision, clock, realNow = Date.now, createId }) {
    Object.assign(this, { installationId, householdId, sign, verify, revocations, sessions, memberships, credentialRevision, clock, realNow, createId });
  }

  #live(scope) {
    return scope.expiresAt > this.realNow() && !this.revocations.has(scope.runId);
  }

  /** @returns the run behind a token, or null. */
  authenticate(token) {
    const claims = this.verify(token);
    const held = expandHarnessRoles(claims?.roles);
    if (!held || claims.kind !== 'run' || claims.ins !== this.installationId
        || !isAccessIdentifier(claims.run) || !isAccessIdentifier(claims.sub)
        || !Number.isFinite(claims.iat) || !Number.isFinite(claims.exp) || (claims.exp - claims.iat) * 1000 > MAX_RUN_MS) return null;
    const scope = Object.freeze({ runId: claims.run, principalId: claims.sub, held: Object.freeze(held), expiresAt: claims.exp * 1000 });
    if (!this.#live(scope)) return null;
    this.#scopes.add(scope);
    return scope;
  }

  /** The caller of a harness operation, for the access service. */
  contextFor(scope) {
    return {
      householdId: this.householdId, actor: { kind: 'service', id: scope.principalId }, surface: 'service', harness: scope,
      // The token was checked just now on the real clock. Policy time may be years away.
      evidence: [{ kind: 'service', ref: scope.runId, expiresAt: this.clock() + 60_000 }],
      credentialGrants: scope.held.map(id => ({ action: harnessActionOf(id) })),
    };
  }

  /** The run acting in this context: the harness itself, or a persona it signed in. */
  runFor(context) {
    const direct = context?.harness;
    if (direct) return this.#scopes.has(direct) && this.#live(direct) ? { ...direct, persona: false } : null;
    const sid = context?.session?.id ?? context?.evidence?.find(proof => proof.kind === 'session')?.ref;
    if (!isHarnessSession(sid)) return null;
    const row = this.#personas.get(sid);
    return row && this.#live(row.scope)
      ? { runId: row.scope.runId, principalId: row.scope.principalId, held: row.held, strong: row.strong, persona: true } : null;
  }

  admits(sid) {
    return this.runFor({ session: { id: sid } }) !== null;
  }

  grants(run, action, permissions, actor) {
    return harnessGrants({ held: run.held, action, permissions, actor });
  }

  /**
   * Signs a member in for this run. The persona has the member's own access. Roles listed
   * in `elevate` are added on top, and only those the run already holds. `strong` counts
   * as a passkey sign-in: there is no passkey to press in a test run.
   */
  assume(scope, { personId, elevate = [], strong = false }) {
    const extra = elevate.length ? expandHarnessRoles(elevate) : [];
    const member = isAccessIdentifier(personId) ? this.memberships.member(this.householdId, personId) : null;
    const credentialRevision = member?.accountId ? this.credentialRevision(member.accountId) : null;
    if (!extra || !extra.every(id => scope.held.includes(id)) || !member?.active || member.ageClass !== 'adult'
        || !Number.isSafeInteger(credentialRevision)) return null;
    const session = this.sessions.create({
      id: PERSONA + this.createId(), username: member.personId, accountId: member.accountId, householdId: this.householdId,
      userAgent: 'test-harness', credentialRevision, membershipRevision: member.revision,
      ...(strong === true && { authMethod: 'passkey' }),
    });
    if (!session) return null;
    this.#personas.set(session.id, { scope, held: Object.freeze(extra), strong: strong === true });
    return { member, session };
  }

  /** Permission for the runner to build one test installation. The server never builds it. */
  permit(scope, name) {
    if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{1,30}$/.test(name)) return null;
    const now = this.realNow();
    return this.sign({ kind: 'installation', ins: this.installationId, run: scope.runId, sub: scope.principalId, name,
      jti: this.createId(), iat: Math.floor(now / 1000), exp: Math.floor((now + PERMIT_MS) / 1000) });
  }

  revoke(scope) {
    this.revocations.add(scope.runId, scope.expiresAt);
    for (const [sid, row] of this.#personas) {
      if (row.scope.runId !== scope.runId) continue;
      this.#personas.delete(sid);
    }
  }
}
