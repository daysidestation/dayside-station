import { describeContent } from '../Household/ContentLimits.jsx';
import { ROLE_EDIT, orList } from './words.js';

// A role's whole-app selections and content limits, in the words
// the role page, the role form and the review share. The server decides what a
// selection gives and whether limits are valid; what is here says it before
// anybody asks, and the preview says it for certain.

const ORDER = ['read', 'write', 'execute'];
export const EFFECTS = ORDER.map(id => [id, ROLE_EDIT.effect[id]]);
const AUTHORITY = ['grants.change', 'household.assign', 'installation.assign', 'access.invite.manage', 'access.sessions.manage', 'explorer.assume'];

/** The effects of a selection, in the order they are offered. `*` stays `*`. */
export const orderedEffects = effects => (effects === '*' ? '*' : ORDER.filter(id => effects.includes(id)));

/** "reads or writes", or "does anything ordinary" for every effect. */
export function effectWords(effects) {
  if (effects === '*' || ORDER.every(id => effects.includes(id))) return ROLE_EDIT.anyEffect;
  const words = EFFECTS.filter(([id]) => effects.includes(id)).map(([, word]) => word);
  return words.length ? orList(words) : ROLE_EDIT.noEffect;
}

/** One selection as a sentence about the service. */
export const selectionWords = selector => ROLE_EDIT.selection(selector.serviceId, effectWords(selector.effects), selector.includeFuture !== false);

export const selectionKey = selector => JSON.stringify([selector.serviceId, selector.effects === '*' ? '*' : orderedEffects(selector.effects), selector.includeFuture !== false]);

/** A permission a selection can pick up: ordinary, given to administrators by default, and not one that hands out access. */
const selectable = row => row.scope === 'household' && row.sensitive === false && row.effects?.length > 0
  && row.effects.every(effect => ORDER.includes(effect)) && row.defaultRoles?.includes('admin')
  && !row.authority && !row.id.startsWith('admin.') && !AUTHORITY.includes(row.id);

/** The services a selection can name, from the permission list. */
export const selectableServices = permissions => [...new Set(permissions.filter(selectable).map(row => row.serviceId))].sort();

/**
 * The permissions a selection gives today. A permission is included when
 * everything it does is among the chosen effects, so one that reads and writes
 * is not part of "reads".
 */
export function selectionPermissions(selector, permissions) {
  if (selector.includeFuture === false) return [];
  return permissions.filter(row => selectable(row) && row.serviceId === selector.serviceId
    && (selector.effects === '*' || row.effects.every(effect => selector.effects.includes(effect))));
}

const LIMIT_KEYS = ['unrestricted', 'maxRating', 'libraries', 'labels', 'people', 'items'];

/**
 * The limits two chosen parent roles set differently and the role does not set
 * itself, in words. The server refuses such a role, so the form says it first.
 */
export function parentsDisagree(draft, roles) {
  const inherited = (draft.parents ?? []).map(id => roles.find(role => role.id === id)?.content).filter(Boolean);
  return LIMIT_KEYS.filter(key => !(draft.content && key in draft.content)
    && new Set(inherited.filter(row => key in row).map(row => JSON.stringify(row[key]))).size > 1).map(key => ROLE_EDIT.limitWord[key]);
}

/** The limits in force on a role, one line each, with where each comes from. */
export function limitLines(content, own) {
  if (!content) return [];
  return describeContent(content).map(text => {
    const key = ROLE_EDIT.limitStarts.find(([start]) => text.startsWith(start))?.[1] ?? 'items';
    const here = Boolean(own && key in own);
    const added = key === 'blockLabels' && here && content.blockLabels.length > own.blockLabels.length;
    return { key, text, from: added ? ROLE_EDIT.limitFrom.both : here ? ROLE_EDIT.limitFrom.own : ROLE_EDIT.limitFrom.parent };
  });
}

export const limitWords = content => (content ? describeContent(content).join('. ') + '.' : ROLE_EDIT.noLimit);

/** The people who hold a role in the policy, directly or through a group. */
export function roleHolderIds(roleId, policy) {
  const groups = new Map((policy?.groups ?? []).map(group => [group.id, group.personIds ?? []]));
  // The server has already resolved each assignment to a person, whatever its subject is.
  const resolved = [...policy?.directAssignments ?? [], ...policy?.derivedAssignments ?? []]
    .filter(row => row.roleId === roleId && row.personId).map(row => row.personId);
  return [...new Set([...resolved, ...(policy?.assignments ?? []).filter(row => row.roleId === roleId).flatMap(({ subject }) =>
    subject?.kind === 'person' ? [subject.id] : subject?.kind === 'group' ? groups.get(subject.id) ?? [] : [])])];
}
