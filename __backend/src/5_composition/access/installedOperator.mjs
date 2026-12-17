import { LocalOperatorAuthority } from '#apps/auth/LocalOperatorAuthority.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { NodeAuthenticationPrimitives } from '#adapters/auth/NodeAuthenticationPrimitives.mjs';
import { YamlOwnerClaims } from '#adapters/auth/YamlOwnerClaims.mjs';
import { installationRolesFor, isEligibleOwner } from '#domains/access/services/OwnerSuccession.mjs';

export function createInstalledOperator({ options, dataService, scopedAuth, cutover }) {
  const authentication = new NodeAuthenticationPrimitives();
  const memberFor = (householdId, personId) => {
    if (!scopedAuth.routes.enabledFor({ householdId })) return null;
    const member = scopedAuth.directory.member(householdId, personId);
    return member?.active && member.accountId && member.ageClass === 'adult'
      && !scopedAuth.eligibilityConflicts(householdId, member) ? member : null;
  };
  function ownerFor(householdId, personId, recovery = false) {
    if (householdId !== options.primaryHousehold?.()) return null;
    const member = memberFor(householdId, personId);
    if (recovery ? !rolesFor(member).includes('installation-owner') : !isEligibleOwner(member)) return null;
    const credential = scopedAuth.accounts.credentialFor(member.accountId);
    return { ...member, hasPassword: Boolean(credential?.passwordDigest), credentialRevision: credential?.revision ?? 0 };
  }
  function rolesFor(member) {
    return installationRolesFor(member, options.primaryHousehold(), scopedAuth.delegation.snapshot()?.installationOwner);
  }
  function administratorFor(householdId, personId) {
    if (householdId !== options.primaryHousehold?.()) return null;
    const member = memberFor(householdId, personId);
    return member && rolesFor(member).includes('installation-admin') ? member : null;
  }
  function findFactorRecoveryAccount({ householdId, personId }) {
    if (!scopedAuth.accountFactors || !scopedAuth.sessionStore?.revokeAccount) return null;
    return administratorFor(householdId, personId)?.accountId;
  }
  async function issue({ householdId, personId }, recover, expectedAccount) {
    const member = recover ? administratorFor(householdId, personId) : memberFor(householdId, personId);
    if (!member || (recover && member.accountId !== expectedAccount)) {
      throw new ApplicationError('Adult member required', { code: 'forbidden' });
    }
    if (!scopedAuth.accountFactors) throw new ApplicationError('Factors unavailable', { code: 'policy_adapter_unavailable' });
    const { accountId } = member;
    const result = await scopedAuth.accountFactors.issueClaim({ householdId, accountId, recover });
    if (recover) scopedAuth.sessionStore.revokeAccount(accountId);
    return result;
  }
  return new LocalOperatorAuthority({
    ...options, cutover, clock: Date.now, store: new YamlOwnerClaims({ dataService }),
    inspectStaleGrants() {
      const stale = [];
      for (const householdId of scopedAuth.supportHouseholds()) {
        const { grants, revision } = scopedAuth.policies.read(householdId);
        for (const { id, grantee, effect } of grants) {
          if (effect !== 'allow' || !['person', 'account'].includes(grantee.kind)) continue;
          const method = grantee.kind === 'person' ? 'member' : 'forAccount';
          if (!scopedAuth.directory[method](householdId, grantee.id)?.active) stale.push({ householdId, id, revision });
        }
      }
      return { stale };
    },
    async notifyRecovery(event) {
      // Always emit a local alert even if external delivery is offline.
      await options.notifyRecovery(event);
      if (!options.sendRecoveryAlert) return;
      // Recipient discovery and delivery are best effort after the local alert.
      void Promise.resolve().then(async () => {
        const primary = options.primaryHousehold();
        const recipients = scopedAuth.directory.snapshot(primary)?.members ?? [];
        await Promise.allSettled(recipients.map(async ({ personId }) => {
          const member = administratorFor(primary, personId);
          if (member?.storageKey) await options.sendRecoveryAlert(member.storageKey);
        }));
      }).catch(() => {});
    },
    revokeAccount: accountId => scopedAuth.sessionStore.revokeAccount(accountId),
    inspect: () => scopedAuth.importer.preview(),
    importMemberships: digest => scopedAuth.importer.apply(digest),
    secrets: { issue: () => authentication.createInviteToken(), digest: value => authentication.hashSecret(value),
      verify: (value, digest) => authentication.verifySecret(value, digest) },
    findDesignatedOwner: ownerFor, findRecoveryOwner: (id, person) => ownerFor(id, person, true),
    async bootstrapInstallation(householdId, personId, rotate) {
      const refused = () => new ApplicationError('Installation bootstrap unavailable', { code: 'forbidden' });
      const candidate = () => {
        const state = scopedAuth.delegation.snapshot();
        const member = memberFor(householdId, personId);
        if (!member || !state || Object.hasOwn(state, 'installationOwner')
            || householdId !== options.primaryHousehold()
            || !state.homes.some(home => home.primary && home.householdId === householdId && home.personIds.includes(personId))
            || !scopedAuth.accounts.credentialFor(member.accountId)?.passwordDigest) throw refused();
        return { state, member };
      };
      const { member } = candidate();
      const factor = await scopedAuth.accountFactors?.currentRevision(member.accountId);
      if (!Number.isSafeInteger(factor) || factor < 1) throw refused();
      await rotate();
      const { state, member: current } = candidate();
      if (current.accountId !== member.accountId || current.revision !== member.revision) throw refused();
      const installationOwner = { personId, accountId: member.accountId };
      scopedAuth.sessionStore.revokeAccount(member.accountId);
      return scopedAuth.delegation.update(state, state.revision, { id: 'local-operator' }, { installationOwner });
    },
    issueFactorEnrollment: target => issue(target, false),
    findFactorRecoveryAccount,
    recoverAccountFactors: (target, accountId) => issue(target, true, accountId),
  });
}
