/**
 * A person's place in the household, as the member profiles and the household
 * file record it: `owner`, `admin` or `member`. This is the one reading of it.
 * Today's checks (the Admin and Finance guards, the member list a migration
 * proposes) each read the same fields, and a change to them is made only by
 * `applyRole` and `applyHandover`.
 *
 *   owner   household.head is this person, and their profile has type `owner`
 *   admin   the profile holds one of the roles that open Admin
 *   member  neither
 *
 * The head is what makes one person the owner. Type `owner` alone does not: a
 * household may give it to each parent, and other features read it (who may
 * approve with a parent code, who supervises). So a membership change gives the
 * type to a new owner and never takes it from anybody.
 */
export const ADMIN_ROLES = Object.freeze(['admin', 'household-admin']);
/** Roles that carry the household's authority. Only a membership change gives or takes them. */
export const PROTECTED_ROLES = Object.freeze(['sysadmin', ...ADMIN_ROLES]);
const ADULT_AFTER = 18;

const rolesOf = profile => (Array.isArray(profile?.roles) ? profile.roles.filter(role => typeof role === 'string') : []);

export function membershipOf(household, profile, personId) {
  if (household?.head === personId && profile?.type === 'owner') return 'owner';
  return rolesOf(profile).some(role => PROTECTED_ROLES.includes(role)) ? 'admin' : 'member';
}

/** An adult by the profile's birth year, exactly as the sign-in checks count it. Unknown is not an adult. */
export function isAdultProfile(profile, year) {
  return Number.isInteger(profile?.birthyear) && profile.birthyear >= 1900 && year - profile.birthyear > ADULT_AFTER;
}

/** What of a profile decides the person's place. Two profiles with the same key are the same place. */
export function membershipKey(profile) {
  return JSON.stringify([profile?.type === 'owner', PROTECTED_ROLES.filter(role => rolesOf(profile).includes(role))]);
}

const without = (roles, dropped) => roles.filter(role => !dropped.includes(role));
const withRoles = (roles, added) => [...roles, ...added.filter(role => !roles.includes(role))];

/** The profile of somebody who is not the owner, as an administrator or as a member. Every other role is kept. */
export function applyRole(profile, role) {
  const kept = without(rolesOf(profile), PROTECTED_ROLES);
  return { ...profile, roles: role === 'admin' ? withRoles(kept, ADMIN_ROLES) : kept };
}

/**
 * A handover in the order it is written, so that every state on the way has an
 * owner and leaves the person handing over inside Admin:
 *   1 the outgoing owner also becomes an administrator (still the owner)
 *   2 the successor's profile becomes an owner's (not yet the head)
 *   3 the household names the successor as its head    <- the handover
 *   4 the outgoing owner's profile gives up the owner's role (its type stays: see above)
 */
export function applyHandover(household, outgoing, successor, successorId) {
  const prepared = { ...outgoing, roles: withRoles(rolesOf(outgoing), ADMIN_ROLES) };
  return {
    prepared,
    // An administrator who becomes the owner keeps the administrator roles: nothing is taken on the way.
    successor: { ...successor, type: 'owner', roles: withRoles(rolesOf(successor), ['sysadmin']) },
    household: { ...household, head: successorId },
    outgoing: applyRole(prepared, 'admin'),
  };
}
