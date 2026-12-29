import { profileRoles } from '#shared/contracts/rolePermissions.mjs';
import { createStartForMember } from '../../../../__app_modules/games/emulator/server/application/startForMember.mjs';
import { createJudgeRuntime } from '../access/accessWarningMode.mjs';

/**
 * Who may start whose game in one household.
 *
 *   scoped sign-in     the member list says who is whose guardian; no role stands in for that
 *   without it         the profile's roles, and the age class of the member list the access rules
 *                      judge by: the saved one, or the one an import would propose
 *
 * Ids are member (person) ids. __docs/reference/iam/README.md
 */
export function createGamePlayers({ householdId, configService, dataService, scopedAuth = null, clock = Date.now, logger = null }) {
  const scoped = Boolean(scopedAuth?.routes.enabledFor({ householdId }));
  let judge;
  const unscoped = () => (judge ??= createJudgeRuntime({ configService, dataService, clock }));
  const directory = () => (scoped ? scopedAuth : unscoped()).directory;
  const member = id => directory().member(householdId, id);

  function profileRolesOf(id) {
    const { profile } = unscoped().accounts.readLegacyIdentity(member(id).storageKey);
    // A profile that names another household gives no role in this one.
    return (profile?.household_id ?? householdId) === householdId ? profileRoles(profile) : [];
  }

  return createStartForMember({
    members: () => (directory().snapshot(householdId)?.members ?? []).map(row => row.personId),
    isMember: id => member(id) !== null,
    ageClassOf: id => member(id)?.ageClass ?? null,
    rolesOf: scoped ? () => [] : profileRolesOf,
    isGuardian: (adultId, childId) => scoped && directory().isGuardian(householdId, adultId, childId),
    logger,
  });
}
