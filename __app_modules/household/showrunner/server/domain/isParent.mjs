const PARENT_ROLES = ['parent', 'owner', 'guardian'];

/** Only a parent runs a show: the household profile says who is one. */
export function isParent(profile) {
  if (!profile) return false;
  if (profile.type === 'owner') return true;
  return [profile.role, ...(Array.isArray(profile.roles) ? profile.roles : [])].some((role) => PARENT_ROLES.includes(role));
}
