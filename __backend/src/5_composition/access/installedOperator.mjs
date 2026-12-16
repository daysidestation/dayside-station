import { LocalOperatorAuthority } from '#apps/auth/LocalOperatorAuthority.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { NodeAuthenticationPrimitives } from '#adapters/auth/NodeAuthenticationPrimitives.mjs';
import { YamlOwnerClaims } from '#adapters/auth/YamlOwnerClaims.mjs';
import { isEligibleOwner } from '#domains/access/services/OwnerSuccession.mjs';

export function createInstalledOperator({ options, dataService, scopedAuth, cutover }) {
  const authentication = new NodeAuthenticationPrimitives();
  const memberFor = (householdId, personId) => {
    if (!scopedAuth.routes.enabledFor({ householdId })) return null;
    const member = scopedAuth.directory.member(householdId, personId);
    return member?.active && member.accountId && member.ageClass === 'adult'
      && !scopedAuth.eligibilityConflicts(householdId, member) ? member : null;
  };
  function ownerFor(householdId, personId) {
    const member = memberFor(householdId, personId);
    if (!isEligibleOwner(member)) return null;
    const credential = scopedAuth.accounts.credentialFor(member.accountId);
    return { ...member, hasPassword: Boolean(credential?.passwordDigest), credentialRevision: credential?.revision ?? 0 };
  }
  async function issue({ householdId, personId }, recover) {
    const member = memberFor(householdId, personId);
    if (!member) throw new ApplicationError('Adult member required', { code: 'forbidden' });
    if (!scopedAuth.accountFactors) throw new ApplicationError('Factors unavailable', { code: 'policy_adapter_unavailable' });
    const { accountId } = member;
    const result = await scopedAuth.accountFactors.issueClaim({ householdId, accountId, recover });
    if (recover) scopedAuth.sessionStore.revokeAccount(accountId);
    return result;
  }
  return new LocalOperatorAuthority({
    ...options, cutover, clock: Date.now, store: new YamlOwnerClaims({ dataService }),
    inspect: () => scopedAuth.importer.preview(),
    importMemberships: digest => scopedAuth.importer.apply(digest),
    secrets: { issue: () => authentication.createInviteToken(), digest: value => authentication.hashSecret(value),
      verify: (value, digest) => authentication.verifySecret(value, digest) },
    findDesignatedOwner: ownerFor, findRecoveryOwner: ownerFor,
    issueFactorEnrollment: target => issue(target, false),
    recoverAccountFactors: target => issue(target, true),
  });
}
