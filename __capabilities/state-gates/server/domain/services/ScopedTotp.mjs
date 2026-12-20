export const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value);
const legacyId = 'tablet_totp_secret';

/** Authenticator kind and credential ownership are independent. */
function validOwner(kind, owner) {
  if (!['app', 'card'].includes(kind) || !validId(owner?.id)) return false;
  return owner.type === 'user' || owner.type === 'role';
}

const record = value => value && typeof value === 'object' && !Array.isArray(value);
const ids = list => Array.isArray(list) && list.every(validId);

/** Absent policy uses installation data. Explicit changes never retarget the legacy key implicitly. */
export function otpPolicy(config, defaults) {
  if (config == null) config = defaults;
  if (!record(config) || !Object.keys(config).length
    || Object.keys(config).some(key => !Object.hasOwn(defaults, key))) return null;
  const { requiredRole, legacyRole, roles } = { ...defaults, ...config };
  if (!validId(requiredRole) || !validId(legacyRole) || !record(roles) || !Object.hasOwn(roles, requiredRole)) return null;
  for (const [name, rule] of Object.entries(roles)) {
    if (!validId(name) || !record(rule)
      || Object.keys(rule).some(key => !['profileTypes', 'profileRoles'].includes(key))) return null;
    const { profileTypes = [], profileRoles = [] } = rule;
    if (!ids(profileTypes) || !ids(profileRoles) || !(profileTypes.length || profileRoles.length)) return null;
  }
  return { requiredRole, legacyRole, rule: roles[requiredRole] };
}

export function matchesRole(profile, householdId, { profileTypes = [], profileRoles = [] }) {
  if (!profile || profile.active === false || profile.disabled === true || profile.status === 'inactive') return false;
  if ([profile.householdId, profile.household_id].some(id => id != null && id !== householdId)) return false;
  return profileTypes.includes(profile.type)
    || (Array.isArray(profile.roles) && profile.roles.some(role => profileRoles.includes(role)));
}

export function eligibleCredential({ kind, owner }, { requiredRole, members }, subjectId = null) {
  // Only the trusted assignment resolver can produce a shared user proof.
  // A shared code cannot establish which person presented it.
  if (owner?.type === 'users') {
    return kind === 'card' && ids(owner.ids) && owner.ids.length > 1
      && owner.ids.every(id => members.has(id)) && (subjectId === null || owner.ids.includes(subjectId));
  }
  return validOwner(kind, owner) && (owner.type === 'role' ? owner.id === requiredRole : members.has(owner.id));
}

/** Validate the entire set before accepting any credential. Keys stay in the adapter. */
export function scopedCredentials(legacySecret, entries = [], legacyRole) {
  if (!Array.isArray(entries) || entries.length > 32) return null;
  const ids = new Set([legacyId]);
  const result = [];
  if (legacySecret != null && legacySecret !== '') {
    if (!validId(legacyRole)) return null;
    result.push({ id: legacyId, kind: 'app', owner: { type: 'role', id: legacyRole }, secret: legacySecret, enabled: true, legacy: true });
  }
  for (const item of entries) {
    if (!validId(item?.id) || ids.has(item.id) || typeof item.enabled !== 'boolean'
      || !validOwner(item.kind, item.owner)) return null;
    if (item.enrollmentStep !== undefined && (!Number.isSafeInteger(item.enrollmentStep) || item.enrollmentStep < 0)) return null;
    ids.add(item.id);
    if (!item.enabled && item.secret == null) continue;
    if (typeof item.secret !== 'string' || item.secret.length > 256) return null;
    result.push({ id: item.id, kind: item.kind, owner: { type: item.owner.type, id: item.owner.id },
      secret: item.secret, enabled: item.enabled, enrollmentStep: item.enrollmentStep });
  }
  return result;
}
