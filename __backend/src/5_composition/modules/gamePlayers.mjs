import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { profileRoles, rolesAllow } from '#shared/contracts/rolePermissions.mjs';
import { createStartForMember } from '../../../../__app_modules/games/emulator/server/application/startForMember.mjs';
import { cached } from '../access/accessWarningMode.mjs';
import { createMembershipRuntime } from '../access/memberships.mjs';

const KEPT_MS = 5000;

/**
 * The member list of a household without scoped sign-in: the saved one, or the one an import would propose.
 * A member whose records cannot be read stays on it, with their age unknown.
 */
function unscopedMembers({ configService, dataService, clock, logger }) {
  const { memberships, importer, accounts } = createMembershipRuntime({ configService, dataService, clock, logger });
  const onUnreadable = (memberId, error) => logger?.warn?.('games.member_record_unreadable', {
    memberId, error: error.cause?.message ?? error.message,
  });
  const read = cached(clock, KEPT_MS, id => memberships.read(id) ?? importer.proposedRoster(id, { onUnreadable }));
  return {
    accounts,
    directory: new MembershipDirectory({ memberships: { read }, householdExists: id => configService.householdExists(id) }),
  };
}

/**
 * Who may start whose game in one household.
 *
 *   scoped sign-in     the member list says who is whose guardian; no role stands in for that.
 *                      For play hours its owner and parent roles count as well
 *   without it         the profile's roles, and the age class on the member list
 *
 * Ids are member (person) ids. __docs/reference/iam/README.md
 */
export function createGamePlayers({ householdId, configService, dataService, scopedAuth = null, clock = Date.now, logger = null }) {
  const scoped = Boolean(scopedAuth?.routes.enabledFor({ householdId }));
  let kept;
  const unscoped = () => (kept ??= unscopedMembers({ configService, dataService, clock, logger }));
  const directory = () => (scoped ? scopedAuth : unscoped()).directory;
  const member = id => directory().member(householdId, id);

  function profileRolesOf(id) {
    const { profile } = unscoped().accounts.readLegacyIdentity(member(id).storageKey);
    // A profile that names another household gives no role in this one.
    return (profile?.household_id ?? householdId) === householdId ? profileRoles(profile) : [];
  }

  /** Who signs in with this name: the member id their session carries, or null. */
  function memberForLogin(name) {
    if (!name || !scoped) return name || null;
    try { return directory().forLogin(householdId, name)?.personId ?? null; } catch (error) {
      logger?.warn?.('games.login_lookup.unavailable', { error: error.message });
      return null;
    }
  }

  const start = createStartForMember({
    members: () => (directory().snapshot(householdId)?.members ?? []).map(row => row.personId),
    isMember: id => member(id) !== null,
    ageClassOf: id => member(id)?.ageClass ?? null,
    rolesOf: scoped ? () => [] : profileRolesOf,
    isCalledParent: id => scoped && rolesAllow(member(id)?.roles, 'games.start-for-member'),
    isGuardian: (adultId, childId) => scoped && directory().isGuardian(householdId, adultId, childId),
    logger,
  });
  return { ...start, memberForLogin };
}
