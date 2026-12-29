import { createTelegramRecipients } from '#adapters/messaging/TelegramIdentityAdapter.mjs';
import { browserAccess } from './browserSurfaceInventory.mjs';
import { createSupport } from './support.mjs';
import { Provisioning, createAccountSessions } from '../../../../__capabilities/iam/server/public.mjs';
import { verifyToken } from '#system/auth/jwt.mjs';
import { installationRolesFor, transferHouseholdOwnership } from '#domains/access/services/OwnerSuccession.mjs';
import { createHash } from 'node:crypto';
import { resolveScope as bindScope } from '#domains/access/services/HouseholdResolution.mjs';
import { createStrongSignInCheck } from './strongSignIn.mjs';
import { createAccountFactors } from './accountFactors.mjs';
import { DataServiceAuthSessionStore } from '#adapters/auth/DataServiceAuthSessionStore.mjs';
import { NodeAuthenticationPrimitives } from '#adapters/auth/NodeAuthenticationPrimitives.mjs';
import { YamlEnrollmentRepository } from '#adapters/auth/YamlEnrollmentRepository.mjs';
import { resolveBrowserSessionPolicy } from '#domains/access/services/BrowserSessionPolicy.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { AuthService } from '#apps/auth/AuthService.mjs';
import { AccountEnrollments } from '#apps/auth/AccountEnrollments.mjs';
import { createAccessFoundation } from './foundation.mjs';

export function createScopedAuthRuntime({
  configService, dataService, logger, enabledHouseholds, clock = Date.now, operator = null, browserCutover = null, verifyRecipient = null, contractRegistry, deferContractInstall,
  deviceLost, deviceOwner, pairingHolds, deviceUnlocks,
}) {
  const enabled = new Set(enabledHouseholds);
  const foundation = createAccessFoundation({
    configService, dataService, clock, logger, contractRegistry, deferContractInstall,
    selectPolicy: browserCutover?.selectPolicy,
    installationAuthority: {
      rolesFor(accountId) {
        const primary = configService.getDefaultHouseholdId();
        return installationRolesFor(foundation.directory.forAccount(primary, accountId), primary, foundation.delegation.snapshot()?.installationOwner);
      },
    },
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
  const sessionStore = new DataServiceAuthSessionStore({ dataService, deviceLost, deviceOwner, pairingHolds, clock, logger, policyFor: sessionPolicy });
  const checkSignIn = createStrongSignInCheck({
    sessionStore, accountFactors, deviceUnlocks,
    policyFor: (id, surface) => browserCutover && ({
      [surface]: browserCutover.requiresFactor(id, surface === 'finance' ? 'finance-household' : 'admin'),
    }),
  });
  const telegramRecipients = createTelegramRecipients(() => readAuthConfiguration().iam?.telegramLinks ?? []);
  const enrollment = new AccountEnrollments({
    accounts: foundation.accounts, memberships: foundation.directory,
    store: new YamlEnrollmentRepository({ dataService }), authentication, clock,
    id: () => `invite-${authentication.createInviteToken().slice(0, 24)}`,
    isInstallationOwner: member => installationRolesFor(member, configService.getDefaultHouseholdId(),
      foundation.delegation.snapshot()?.installationOwner).includes('installation-owner'),
    operator, verifyRecipient: verifyRecipient ?? telegramRecipients.verifyRecipient, revokeAccountSessions: accountId => sessionStore.revokeAccount(accountId),
  });
  const enabledFor = req => enabled.has(req.householdId);
  const boundFor = req => req.householdBinding?.ingressKind !== 'service'
    && (req.householdBinding?.mapped === true || req.householdBinding?.designated === true);
  const credentialRevision = accountId => foundation.accounts.credentialFor(accountId)?.revision ?? null;
  const resolveScope = input => bindScope(input, personId => {
    if (foundation.registry.enrolled()) return foundation.homeOf(personId);
    return foundation.directory.member(input.origin, personId)?.householdId;
  });
  function personalStorage(scope) {
    if (!scope || scope.homeId !== scope.ownerId || scope.actingId !== scope.ownerId) return null;
    const member = foundation.directory.member(scope.ownerId, scope.personId);
    if (!member) return null;
    const store = foundation.personData.forStorageKey(scope.ownerId, member.storageKey);
    return {
      storageKey: member.storageKey,
      etag(path, value) {
        const hash = createHash('sha256').update(JSON.stringify([store.cacheKey(path), value])).digest('hex');
        return `"${hash}"`;
      },
    };
  }
  const accountSessions = createAccountSessions({
    sessionStore, memberships: foundation.directory, credentialRevision, enrollment, clock,
    verifyRequest(request) {
      if (!enabledFor(request) || !boundFor(request)) return null;
      const config = signingConfig();
      if (!config?.secret) return null;
      const claims = verifyToken(request.token, config.secret, {
        issuer: config.issuer, algorithms: [config.algorithm ?? 'HS256'], clockTimestamp: Math.floor(clock() / 1000),
      });
      return claims?.hid === request.householdId ? claims : null;
    },
  });

  const provisioning = new Provisioning({
    delegation: foundation.delegation, clock,
    installationRolesFor: (member, primary) => primary === configService.getDefaultHouseholdId()
      ? installationRolesFor(member, primary, foundation.delegation.snapshot()?.installationOwner) : [],
    ceilings: () => readAuthConfiguration().iam?.integrationCeilings ?? {},
    policyFor: id => foundation.policies.readForDecision(id),
    authenticate(request) {
      const identity = accountSessions.authenticate(request);
      return identity && !eligibilityConflicts(identity.householdId, identity.membership) ? identity : null;
    },
    factorRevision: id => accountFactors?.currentRevision(id),
    writeRole(member, role, enabled, expected) {
      const { householdId, accountId, personId } = member;
      const roster = foundation.directory.snapshot(householdId);
      if (roster.revision !== expected) return { ok: false };
      const revision = expected + 1;
      const roles = member.roles.filter(value => value !== role);
      if (enabled) roles.push(role);
      const members = roster.members.map(row => row.personId === personId ? { ...row, roles, revision } : row);
      sessionStore.revokeAllExcept({ householdId, accountId, sid: null });
      foundation.memberships.write(householdId, { ...roster, revision, members });
      return { ok: true, revision };
    },
  });

  async function transferOwner(request, successorId) {
    const actor = accountSessions.authenticate(request);
    if (!actor?.membership.roles.includes('owner') || !accountFactors) return false;
    const factorRevision = await accountFactors.currentRevision(actor.actor.id);
    const current = accountSessions.authenticate(request);
    if (!current || current.session.id !== actor.session.id || !current.membership.roles.includes('owner')
        || !Number.isSafeInteger(factorRevision) || factorRevision < 1 || current.session.factorRevision !== factorRevision
        || !['passkey', 'password-totp'].includes(current.session.authMethod)) return false;
    const { householdId, membership } = current;
    const successor = foundation.directory.member(householdId, successorId);
    if (!successor || !foundation.accounts.credentialFor(successor.accountId)?.passwordDigest) return false;
    const roster = foundation.directory.snapshot(householdId);
    const revision = roster.revision + 1;
    const members = transferHouseholdOwnership(roster.members, membership, successor, revision);
    // Retire legacy sessions without revision stamps before granting new authority.
    for (const accountId of [membership.accountId, successor.accountId]) {
      sessionStore.revokeAllExcept({ householdId, accountId, sid: null });
    }
    foundation.memberships.write(householdId, { ...roster, members, revision });
    return true;
  }

  const tokenOptions = { accountSessions, resolveScope, enabledFor, boundFor, signingConfig, memberships: foundation.directory, credentialRevision };
  const routes = {
    support: createSupport({ foundation, sessionStore, accountFactors, credentialRevision, clock, enabled,
      eligibilityConflicts, primary: () => configService.getDefaultHouseholdId() }),
    accountSessions, accountFactors,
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
      const { apps, stepUpApps, revision } = await browserAccess(identity, foundation, {
        householdId: configService.getDefaultHouseholdId?.(), now: clock(), access: routes.instructionAccess,
      });
      if (identity.householdId === configService.getDefaultHouseholdId?.()) {
        if (apps.includes('admin')) apps.push('auto');
        if (stepUpApps.includes('admin')) stepUpApps.push('auto');
      }
      return { apps, stepUpApps, policyRevision: revision };
    },
  };
  return { ...foundation, telegramRecipients, supportHouseholds: () => [...enabled], provisioning, accountSessions, transferOwner, personalStorage, resolveScope, eligibilityConflicts, accountFactors, routes, tokenOptions, sessionStore, authService };
}
