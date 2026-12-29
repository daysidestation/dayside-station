import { createFoundationActionCatalog, foundationGrants } from '#apps/auth/ActionCatalog.mjs';
import { createAccessAudit } from '../../../../__capabilities/authorization/server/adapters/AccessAudit.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';

// Bridge single-household password sessions while scoped enrollment is pending.
// A signed token identifies the session. Neither token roles nor LAN roles confer access.
export function createLiveBrowserPolicy({ dataService, configService, sessionStore, logger, clock = Date.now }) {
  let provisioned = false;
  function enabled() {
    const entry = dataService.system.readStrictEntry('auth/iam-rollout');
    if (!entry.found && !provisioned) return false;
    if (!entry.found || typeof entry.value?.enabled !== 'boolean') throw new Error('Invalid IAM switch');
    provisioned = true;
    if (!entry.value.enabled) return false;
    if (configService.getAllHouseholdIds().length !== 1) throw new Error('Scoped enrollment required');
    return true;
  }

  function forAccount(householdId, accountId) {
    if (!isAccessIdentifier(accountId) || !configService.getAllHouseholdIds().includes(householdId)) return null;
    const roster = dataService.household.readStrictEntry('household', householdId).value;
    if (roster?.household_id !== householdId || !Array.isArray(roster.users) || !roster.users.includes(accountId)) return null;
    const profile = dataService.user.readStrictEntry('profile', accountId).value;
    const year = new Date(clock()).getUTCFullYear();
    if (profile?.household_id !== householdId || !Number.isInteger(profile.birthyear)
        || profile.birthyear < 1900 || year - profile.birthyear <= 18 || !Array.isArray(profile.roles)) return null;
    const roles = [];
    if (roster.head === accountId && profile.type === 'owner' && profile.roles.includes('sysadmin')) roles.push('owner');
    if (profile.roles.includes('admin')) roles.push('admin');
    if (profile.roles.includes('parent')) roles.push('parent');
    return { householdId, personId: accountId, accountId, ageClass: 'adult', active: true, revision: 1, roles };
  }

  const grants = [...foundationGrants(), ...['owner', 'admin', 'parent'].map(id => ({
    action: 'finance.enter', scope: 'household', effect: 'allow', grantee: { kind: 'role', id },
  }))];
  const audit = createAccessAudit(record => dataService.system.writeAtomic(`auth/audit/${record.receipt}`, record), clock);
  const service = new AccessService({
    audit,
    catalog: createFoundationActionCatalog(), memberships: { forAccount }, clock, logger,
    policies: { read: householdId => ({ householdId, revision: 1, grants }) },
  });
  const session = (sid, accountId) => Boolean(sid && sessionStore.list().some(row => row.id === sid && row.username === accountId));
  const current = user => session(user?.sid, user?.sub);
  return {
    enabled, forAccount, session, audit,
    /** The account behind an admitted session, for an app that checks each operation itself. */
    identify(user, householdId) {
      const membership = user?.hid === householdId && current(user) ? forAccount(householdId, user.sub) : null;
      return membership && {
        householdId, membership, actor: { kind: 'account', id: user.sub }, session: { id: user.sid },
        evidence: [{ kind: 'session', ref: user.sid, expiresAt: user.expiresAt }],
      };
    },
    /** Whether that session, its roles and the policy itself still stand. */
    isCurrent({ householdId, membership, session: held }) {
      const now = enabled() && session(held?.id, membership?.accountId) ? forAccount(householdId, membership.accountId) : null;
      return now !== null && now.roles.length === membership.roles.length && now.roles.every(role => membership.roles.includes(role));
    },
    async run({ user, householdId, action }, effect) {
      if (!user || user.hid !== householdId || !current(user)) throw Object.assign(new Error('Session required'), { code: 'unauthenticated' });
      return service.runAuthorized({
        ctx: { householdId, surface: 'browser', actor: { kind: 'account', id: user.sub },
          evidence: [{ kind: 'session', ref: user.sid, expiresAt: user.expiresAt }] },
        action, resource: { householdId, type: 'app', id: action === 'finance.enter' ? 'finance' : 'admin' },
      }, () => {
        if (!current(user) || !enabled()) throw Object.assign(new Error('Session or policy changed'), { code: 'stale_revision' });
        return effect();
      });
    },
  };
}
