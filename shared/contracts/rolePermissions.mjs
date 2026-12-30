/**
 * Which household roles hold each permission, for the checks that ask a role directly.
 *
 * Code asks for the permission, never for a role: a role is a name one household chose
 * (`parent` in a family, something else in a dorm or a barracks). Role ids are stored in
 * households' data, so an id here is never renamed or removed without a migration.
 *
 * These checks stay until permission enforcement is on for every household
 * (__docs/reference/iam/README.md). A new operation declares its action in its owner's
 * api.contract.yml; add a row here only when it must also be restricted before then.
 */
const row = (...roles) => Object.freeze(roles);
const host = row('sysadmin', 'parent', 'gaming-host');
// A token from the old sign-in or a role from the network proves no scoped membership.
const beforeScopedSignIn = Object.freeze({
  'participants.manage': host,
  'state-gates.administer': row('admin', 'sysadmin'),
  'state-gates.attest': row('admin', 'sysadmin', 'parent'),
});

export const ROLE_PERMISSIONS = Object.freeze({
  'arcade.play-unlimited': row('owner', 'sysadmin', 'parent', 'gaming-host'),
  'content-filter.review': row('owner', 'admin', 'sysadmin', 'parent', 'guardian'),
  // A declared screen inherits network roles and has no signed-in household administrator.
  'participants.host-screen': host,
  'participants.manage': row('owner', 'admin', ...host),
  'games.host': host,
  // Another member's game, when they are a child or a teen. No bare `guardian`: it would allow every child.
  // A guardian of a named child is asked for as MembershipDirectory.isGuardian (gamePlayers.mjs).
  'games.start-for-member': row('owner', 'parent'),
  'lessons.publish': row('owner', 'admin', 'sysadmin', 'parent', 'lesson-publisher'),
  'places.edit': row('owner', 'admin', 'sysadmin', 'parent'),
  'piano.attempts.write': row('sysadmin', 'parent', 'kiosk', 'piano-instructor', 'gaming-host'),
  'piano.recordings.delete': row('owner', 'admin', 'sysadmin', 'parent'),
  // A technical sysadmin account is nobody in the household, so it runs no shows.
  'shows.run': row('owner', 'admin', 'parent', 'guardian'),
  'state-gates.administer': row('owner', ...beforeScopedSignIn['state-gates.administer']),
  'state-gates.attest': row('owner', ...beforeScopedSignIn['state-gates.attest']),
});

/** @param {Iterable<string>|null|undefined} roles @param {keyof typeof ROLE_PERMISSIONS} permission */
export function rolesAllow(roles, permission, { scoped = false } = {}) {
  if (!Object.hasOwn(ROLE_PERMISSIONS, permission)) throw new TypeError(`Unknown permission: ${permission}`);
  if (roles == null || typeof roles === 'string') return false;
  const allowed = scoped ? ROLE_PERMISSIONS[permission] : beforeScopedSignIn[permission] ?? ROLE_PERMISSIONS[permission];
  return [...roles].some((role) => allowed.includes(role));
}

/** The roles a household profile carries. Its owner is marked by `type`, not by a role. */
export function profileRoles(profile) {
  if (!profile || typeof profile !== 'object') return [];
  return [...(profile.type === 'owner' ? ['owner'] : []), ...(profile.role ? [profile.role] : []),
    ...(Array.isArray(profile.roles) ? profile.roles : [])].map(String);
}
