import { createStrongSignInCheck } from './strongSignIn.mjs';
import { createAccountFactors } from './accountFactors.mjs';
import { DataServiceAuthSessionStore } from '#adapters/auth/DataServiceAuthSessionStore.mjs';
import { NodeAuthenticationPrimitives } from '#adapters/auth/NodeAuthenticationPrimitives.mjs';
import { YamlEnrollmentRepository } from '#adapters/auth/YamlEnrollmentRepository.mjs';
import { resolveBrowserSessionPolicy } from '#domains/access/services/BrowserSessionPolicy.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { AuthService } from '#apps/auth/AuthService.mjs';
import { AccountEnrollments } from '#apps/auth/AccountEnrollments.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { createAccessFoundation } from './foundation.mjs';

export function createScopedAuthRuntime({
  configService, dataService, logger, enabledHouseholds, clock = Date.now, operator = null, browserCutover = null,
}) {
  const enabled = new Set(enabledHouseholds);
  const foundation = createAccessFoundation({
    configService, dataService, clock, logger,
    strongSignIn: (ctx, action) => checkSignIn(ctx, action),
  });
  const eligibilityConflicts = (householdId, member) => Boolean(member?.accountId && (configService.getAllHouseholdIds?.() ?? []).some(id => {
    if (id === householdId) return false;
    const linked = foundation.directory.forAccount(id, member.accountId);
    return linked !== null && linked.ageClass !== member.ageClass;
  }));
  const authentication = new NodeAuthenticationPrimitives();
  const authService = new AuthService({
    memberships: foundation.directory, accounts: foundation.accounts, authentication, logger,
  });

  function readAuthConfiguration() {
    try {
      const record = dataService.system.readStrictEntry('config/auth');
      if (!record.found) return {};
      if (!record.value || typeof record.value !== 'object' || Array.isArray(record.value)) throw new Error('Invalid authentication configuration');
      return record.value;
    } catch (cause) {
      throw new InfrastructureError('Authentication configuration unavailable', { code: 'store_unreadable', cause });
    }
  }
  const accountFactors = createAccountFactors({
    config: readAuthConfiguration().iam?.factors,
    dataRoot: configService.getDataDir?.(),
    directory: {
      forAccount(householdId, accountId) {
        const member = foundation.directory.forAccount(householdId, accountId);
        if (!enabled.has(householdId) || !member || eligibilityConflicts(householdId, member)
          || !foundation.accounts.credentialFor(accountId)?.passwordDigest) return null;
        return member;
      },
    },
    clock,
  });
  const signingConfig = () => readAuthConfiguration().jwt ?? null;
  const sessionPolicy = householdId => {
    const current = readAuthConfiguration();
    return resolveBrowserSessionPolicy(current.browserSessions, current.iam?.households?.[householdId]?.browserSessions);
  };
  const sessionStore = new DataServiceAuthSessionStore({ dataService, clock, logger, policyFor: sessionPolicy });
  const checkSignIn = createStrongSignInCheck({
    sessionStore, accountFactors,
    policyFor: (id, surface) => browserCutover && ({
      [surface]: browserCutover.requiresFactor(id, surface === 'finance' ? 'finance-household' : 'admin'),
    }),
  });
  const enrollment = new AccountEnrollments({
    accounts: foundation.accounts, memberships: foundation.directory,
    store: new YamlEnrollmentRepository({ dataService }), authentication, clock,
    id: () => `invite-${authentication.createInviteToken().slice(0, 24)}`,
    operator, revokeAccountSessions: accountId => sessionStore.revokeAccount(accountId),
  });
  const enabledFor = req => enabled.has(req.householdId);
  const boundFor = req => req.householdBinding?.ingressKind !== 'service'
    && (req.householdBinding?.mapped === true || req.householdBinding?.designated === true);
  const credentialRevision = accountId => foundation.accounts.credentialFor(accountId)?.revision ?? null;
  const tokenOptions = { enabledFor, boundFor, signingConfig, memberships: foundation.directory, credentialRevision };
  const routes = {
    accountFactors,
    enabledFor, boundFor, signingConfig, sessionPolicy, enrollment, authService, accessService: foundation.accessService,
    now: clock,
    isCurrent({ householdId, membership, session }) {
      const current = foundation.directory.forAccount(householdId, membership.accountId);
      return current?.revision === membership.revision && current.ageClass === 'adult'
        && credentialRevision(membership.accountId) === session.credentialRevision;
    },
    publicContext(householdId) {
      const household = dataService.household.read('household', householdId) ?? {};
      return { sessionMode: 'scoped', factorsEnabled: Boolean(accountFactors), householdId, householdName: household.name ?? '', authMethod: 'password', needsSetup: false, setupAdmin: null };
    },
    async appsFor(identity) {
      const { householdId } = identity;
      const context = { ...identity, surface: 'browser' };
      const policyRevision = foundation.policies.read(householdId).revision;
      const apps = [];
      const stepUpApps = [];
      for (const [id, action] of [['admin', 'admin.enter'], ['finance', 'finance.enter']]) {
        const decision = await foundation.accessService.authorize(context, action, { type: 'app', id, householdId });
        if (decision.effect === 'unavailable') throw new InfrastructureError('App access unavailable', { code: decision.reason });
        if (decision.policyRevision !== policyRevision) throw new ApplicationError('App access changed', { code: 'stale_revision' });
        if (decision.effect === 'allow') apps.push(id);
        if (decision.reason === 'strong_sign_in_required') stepUpApps.push(id);
      }
      return { apps, stepUpApps, policyRevision };
    },
  };
  return { ...foundation, eligibilityConflicts, accountFactors, routes, tokenOptions, sessionStore, authService };
}
