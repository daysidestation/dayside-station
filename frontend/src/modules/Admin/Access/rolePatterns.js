// What a role holds, as the browser reads it: patterns (`school.*`,
// `school.reports.*`, one permission's id) matched against a permission's path.
// The server decides what a pattern covers and who may give it
// (__docs/reference/iam/permission-matrix.md); what is here says it before
// anybody asks, and the review says it for certain.

import { accessCallerKinds } from '@shared-contracts/access.mjs';
import { ROLE_EDIT } from './words.js';

const ORDINARY = ['read', 'write', 'execute'];
const ACCESS_ACTIONS = ['grants.change', 'household.assign', 'installation.assign', 'access.invite.manage', 'access.sessions.manage', 'explorer.assume'];

/** The path a pattern is matched against: the id, with the service that declares it first. */
export function pathOf({ id, serviceId, path }) {
  if (path) return path;
  const parts = String(id).split('.');
  if (!serviceId) return parts.join('.');
  const service = String(serviceId).split('.');
  const at = parts.findIndex((_part, index) => service.every((part, offset) => parts[index + offset] === part));
  if (at === 0) return parts.join('.');
  return (at > 0 ? [...service, ...parts.slice(0, at), ...parts.slice(at + service.length)] : [...service, ...parts]).join('.');
}

/** A stored pattern in one shape: `{ pattern, prefix, blanket, effects, ordinary }`. */
export function parsePattern(entry) {
  const stored = typeof entry === 'string' ? { pattern: entry } : entry;
  const parts = stored.pattern.split('.');
  const blanket = parts.at(-1) === '*';
  return { pattern: stored.pattern, blanket, prefix: blanket ? parts.slice(0, -1) : parts, effects: stored.effects ?? null, ordinary: stored.ordinary === true };
}
/** As it is stored: its text when nothing narrows it. */
export const storedPattern = ({ pattern, effects, ordinary }) => (effects || ordinary
  ? { pattern, ...(effects ? { effects } : {}), ...(ordinary ? { ordinary: true } : {}) } : pattern);
/** As people read it: `school.* (read)`. */
export function patternLabel(entry) {
  const { pattern, effects, ordinary } = parsePattern(entry);
  const notes = [...(effects ? [effects.join(', ')] : []), ...(ordinary ? [ROLE_EDIT.ordinaryOnly] : [])];
  return notes.length ? ROLE_EDIT.noted(pattern, notes) : pattern;
}
export const patternKey = entry => { const parsed = parsePattern(entry); return JSON.stringify([parsed.pattern, parsed.effects, parsed.ordinary]); };

const validCallers = kinds => Array.isArray(kinds) && kinds.length > 0 && new Set(kinds).size === kinds.length
  && [...kinds].every(kind => accessCallerKinds.includes(kind));

/** The catalog names callers directly. The permission tree puts them in conditions. */
export function callerKindsOf(row) {
  const { callerKinds, conditions } = row;
  const tree = conditions?.callerKinds;
  if (callerKinds === undefined) return validCallers(tree) ? tree : null;
  if (!validCallers(callerKinds)) return null;
  if (tree !== undefined && (!validCallers(tree) || tree.length !== callerKinds.length
    || tree.some(kind => !callerKinds.includes(kind)))) return null;
  return callerKinds;
}

/** What any pattern may hand over: what a person of the household can call, and is not the administration of access itself. */
export function reachable(row) {
  const authority = row.authority ?? row.conditions?.authority;
  const administrator = authority === 'admin' || row.id.startsWith('admin.');
  return row.scope === 'household' && row.effects?.length > 0 && row.effects.every(effect => ORDINARY.includes(effect))
    && callerKindsOf(row)?.includes('account')
    && !row.id.startsWith('harness.') && !row.id.startsWith('admin.') && !ACCESS_ACTIONS.includes(row.id)
    && authority !== 'owner' && !(row.serviceId === 'iam' && administrator);
}
/** A selection saved before patterns covers less: reviewed ordinary administrator defaults. */
const ordinaryDefault = row => reachable(row) && !row.authority && !row.conditions?.authority
  && row.sensitive === false && row.defaultRoles?.includes('admin');

/** Whether the pattern covers the permission today. */
export function patternCovers(entry, row) {
  const parsed = entry.prefix ? entry : parsePattern(entry);
  if (!parsed.blanket) return row.id === parsed.pattern;
  if (parsed.effects && !(row.effects ?? []).every(effect => parsed.effects.includes(effect))) return false;
  if (!(parsed.ordinary ? ordinaryDefault(row) : reachable(row))) return false;
  const path = pathOf(row).split('.');
  return parsed.prefix.every((part, index) => path[index] === part);
}

/** A role's whole-app selections of the older kind, read as the patterns the server now stores for them. */
export function selectorPatterns(selectors = []) {
  return selectors.filter(row => row.includeFuture !== false).map(row => storedPattern({
    pattern: `${row.serviceId}.*`, effects: row.effects === '*' ? null : ORDINARY.filter(effect => row.effects.includes(effect)), ordinary: true }));
}

/** The role as the editor holds it: named ids in `direct`, everything wider in `patterns`. */
export function draftOf(definition) {
  const { selectors, ...rest } = definition;
  const patterns = [...(definition.patterns ?? []), ...selectorPatterns(selectors)];
  const seen = new Set();
  return { ...rest, direct: [...(definition.direct ?? [])], patterns: patterns.filter(entry => !seen.has(patternKey(entry)) && seen.add(patternKey(entry))) };
}

/**
 * What the draft holds of the listed permissions: id → `{ named, by }`, where
 * `by` is the label of the pattern that covers it, if one does.
 */
export function heldBy(draft, rows) {
  const parsed = (draft.patterns ?? []).map(parsePattern);
  const named = new Set([...(draft.direct ?? []), ...parsed.filter(entry => !entry.blanket).map(entry => entry.pattern)]);
  const held = new Map();
  for (const row of rows) {
    const by = parsed.find(entry => entry.blanket && patternCovers(entry, row));
    if (by || named.has(row.id)) held.set(row.id, { named: named.has(row.id), by: by ? patternLabel(by) : null });
  }
  return held;
}

const under = (path, prefix) => path.length >= prefix.length && prefix.every((part, index) => path[index] === part);

/** The draft's own blanket over exactly this path, if it holds one. */
export const blanketAt = (draft, path) => (draft.patterns ?? []).find(entry => parsePattern(entry).pattern === `${path}.*`) ?? null;

/**
 * A tick on a node of the tree. On: the role holds `<path>.*`, and what it held
 * under that path one by one is folded into it. Off: the pattern goes, and so
 * does everything the role held under the path.
 */
export function tickPath(draft, path, on, rows = []) {
  const prefix = path.split('.');
  const below = entry => { const parsed = parsePattern(entry); return under(parsed.prefix, prefix); };
  const paths = new Map(rows.map(row => [row.id, pathOf(row).split('.')]));
  const beneath = id => under(paths.get(id) ?? id.split('.'), prefix);
  const patterns = (draft.patterns ?? []).filter(entry => !below(entry));
  // A named permission the pattern cannot reach stays named, so ticking a node never drops one.
  const reach = new Map(rows.map(row => [row.id, reachable(row)]));
  const direct = (draft.direct ?? []).filter(id => !beneath(id) || (on && reach.get(id) === false));
  return { ...draft, direct, patterns: on ? [...patterns, `${path}.*`] : patterns };
}

/** A tick on one permission: it is named, or no longer named. */
export function tickId(draft, id, on) {
  const direct = (draft.direct ?? []).filter(action => action !== id);
  return { ...draft, direct: on ? [...direct, id] : direct, patterns: (draft.patterns ?? []).filter(entry => parsePattern(entry).pattern !== id) };
}

/** Narrows a blanket to reads, or widens it again. */
export function narrowPattern(draft, entry, readsOnly) {
  const key = patternKey(entry);
  return { ...draft, patterns: draft.patterns.map(row => (patternKey(row) !== key ? row
    : storedPattern({ pattern: parsePattern(row).pattern, effects: readsOnly ? ['read'] : null, ordinary: parsePattern(row).ordinary }))) };
}
export const dropPattern = (draft, entry) => ({ ...draft, patterns: draft.patterns.filter(row => patternKey(row) !== patternKey(entry)) });

const sorted = list => [...list].sort();
/** Whether two drafts hold the same things. */
export const sameHoldings = (a, b) => JSON.stringify([sorted(a.direct ?? []), sorted((a.patterns ?? []).map(patternKey))])
  === JSON.stringify([sorted(b.direct ?? []), sorted((b.patterns ?? []).map(patternKey))]);
