import { ValidationError } from '#domains/core/errors/index.mjs';

/**
 * Permission patterns: what a role holds.
 *
 *   *            everything a role can hold
 *   school.*     every permission of the service `school`, now and later
 *   school.a.*   every permission under that prefix of the permission's path
 *   school.read  one permission, by its id
 *
 * A pattern is matched against a permission's **path**, never against a route or
 * a verb. The path is the id when the id starts with the service that declares
 * the permission. Where it does not (`admin.shutdown.read`, declared by
 * `shutdown`), the path leads with the service: `shutdown.admin.read`. So
 * `shutdown.*` is everything `shutdown` declares, and no blanket reaches a
 * permission of another service. An exact entry names the permission's id.
 *
 * A stored pattern is its text, or `{ pattern, effects?, ordinary? }`:
 * `effects` narrows it to permissions whose every effect is listed, and
 * `ordinary` to the reviewed ordinary defaults, which is all a whole-service
 * selection of the older kind ever gave.
 * __docs/reference/iam/permission-matrix.md
 */
export const patternEffects = Object.freeze(['read', 'write', 'execute']);
const segment = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const invalid = message => { throw new ValidationError(message, { code: 'invalid_binding' }); };

/** The path a pattern is matched against, as segments. */
export function permissionPathSegments({ id, serviceId }) {
  const parts = String(id).split('.');
  if (!serviceId) return parts;
  const service = String(serviceId).split('.');
  const at = parts.findIndex((_part, index) => service.every((part, offset) => parts[index + offset] === part));
  if (at === 0) return parts;
  return at > 0 ? [...service, ...parts.slice(0, at), ...parts.slice(at + service.length)] : [...service, ...parts];
}

export const permissionPath = permission => permissionPathSegments(permission).join('.');

/** One stored pattern, checked and in one shape. Anything else is refused. */
export function parsePattern(entry) {
  const stored = typeof entry === 'string' ? { pattern: entry } : entry;
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)
      || Object.keys(stored).some(key => !['pattern', 'effects', 'ordinary'].includes(key))
      || typeof stored.pattern !== 'string' || stored.pattern.length > 200) invalid('Invalid permission pattern');
  const { pattern: text, effects, ordinary } = stored;
  if (ordinary !== undefined && ordinary !== true) invalid('Invalid permission pattern');
  if (effects !== undefined && (!Array.isArray(effects) || !effects.length || new Set(effects).size !== effects.length
      || effects.some(effect => !patternEffects.includes(effect)))) invalid('Invalid pattern effects');
  const parts = text.split('.');
  const blanket = parts.at(-1) === '*';
  const prefix = blanket ? parts.slice(0, -1) : parts;
  if (!prefix.every(part => segment.test(part)) || (!blanket && !prefix.length)) invalid('Invalid permission pattern');
  return {
    pattern: text, kind: !blanket ? 'exact' : prefix.length ? 'prefix' : 'all', prefix,
    effects: effects ? patternEffects.filter(effect => effects.includes(effect)) : null, ordinary: ordinary === true,
  };
}

/** A pattern as it is stored: its text when it has no narrowing. */
export function storedPattern({ pattern, effects, ordinary }) {
  return effects || ordinary ? { pattern, ...(effects ? { effects } : {}), ...(ordinary ? { ordinary: true } : {}) } : pattern;
}

/** As people read it: `school.* (read)`. */
export function patternLabel({ pattern, effects, ordinary }) {
  const notes = [...(effects ? [effects.join(', ')] : []), ...(ordinary ? ['ordinary only'] : [])];
  return notes.length ? `${pattern} (${notes.join('; ')})` : pattern;
}

export const patternKey = parsed => JSON.stringify([parsed.pattern, parsed.effects, parsed.ordinary]);

/** Whether the pattern's name and effects cover the permission. What a role may hold at all is decided by its caller. */
export function patternCovers(parsed, permission) {
  if (parsed.effects && !(permission.effects ?? []).every(effect => parsed.effects.includes(effect))) return false;
  if (parsed.kind === 'all') return true;
  if (parsed.kind === 'exact') return permission.id === parsed.pattern;
  const path = permissionPathSegments(permission);
  return path.length >= parsed.prefix.length && parsed.prefix.every((part, index) => path[index] === part);
}

/**
 * A whole-service selection of the older kind, as the pattern that covers the
 * same permissions: the service's reviewed ordinary defaults, with its effects.
 * A selection that was not for the future gave nothing of its own.
 */
export function selectorPattern(selector) {
  const { serviceId, effects, includeFuture } = selector ?? {};
  if (typeof serviceId !== 'string' || typeof includeFuture !== 'boolean' || (effects !== '*' && !Array.isArray(effects))) invalid('Invalid service selector');
  if (!includeFuture) return null;
  return { pattern: `${serviceId}.*`, ...(effects === '*' ? {} : { effects: patternEffects.filter(effect => effects.includes(effect)) }), ordinary: true };
}

/** A role's patterns: the ones it stores, then its older selections read as patterns. */
export function rolePatterns(role) {
  const seen = new Set();
  return [...(role.patterns ?? []).map(parsePattern),
    ...(role.selectors ?? []).map(selectorPattern).filter(Boolean).map(parsePattern)]
    .filter(parsed => !seen.has(patternKey(parsed)) && seen.add(patternKey(parsed)));
}

/** A role as it is written now: its selections of the older kind become patterns, and are stored no more. */
export function withPatterns(role) {
  if (!Array.isArray(role.selectors) || !Array.isArray(role.patterns ?? [])) return role;
  const { selectors, ...rest } = role;
  const own = role.patterns ?? [];
  const known = new Set(own.map(entry => patternKey(parsePattern(entry))));
  const converted = selectors.map(selectorPattern).filter(Boolean).map(parsePattern)
    .filter(parsed => !known.has(patternKey(parsed)) && known.add(patternKey(parsed))).map(storedPattern);
  return converted.length || role.patterns ? { ...rest, patterns: [...own, ...converted] } : rest;
}

/** How many permissions a list covers, by the service that declares them. */
/** What only an administrator could do until a role was given a pattern over it. */
export const administratorLevel = permission => permission.authority === 'admin' || permission.id.startsWith('admin.');

export function coverage(permissions) {
  const services = new Map();
  for (const { serviceId } of permissions) services.set(serviceId, (services.get(serviceId) ?? 0) + 1);
  return {
    total: permissions.length, sensitive: permissions.filter(permission => permission.sensitive).length,
    administratorLevel: permissions.filter(administratorLevel).length,
    services: [...services].sort(([a], [b]) => a.localeCompare(b)).map(([serviceId, count]) => ({ serviceId, count })),
  };
}
