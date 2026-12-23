import { ValidationError } from '#domains/core/errors/index.mjs';

/**
 * Content limits held by roles. A permission says whether a caller may use an
 * operation. These rules say which items that operation may name or return.
 * The same decision serves a requested item and every row of a list.
 */
const levels = new Map(Object.entries({
  G: 0, 'TV-Y': 0, 'TV-G': 0, PG: 1, 'TV-Y7': 1, 'TV-PG': 1, 'PG-13': 2, 'TV-14': 2, R: 3, 'TV-MA': 3, 'NC-17': 4,
}));
const lists = ['libraries', 'items', 'labels', 'blockLabels', 'people'];
const keys = ['unrestricted', 'maxRating', ...lists];
const invalid = message => { throw new ValidationError(message, { code: 'invalid_binding' }); };
const text = value => typeof value === 'string' && value.trim() === value && value.length > 0;
const fold = value => String(value).toLowerCase();

export function validateContentRules(rules) {
  if (rules === null || typeof rules !== 'object' || Array.isArray(rules)
      || !Object.keys(rules).length || Object.keys(rules).some(key => !keys.includes(key))) invalid('Invalid content rules');
  if ('unrestricted' in rules && (rules.unrestricted !== true
      || Object.keys(rules).some(key => !['unrestricted', 'blockLabels'].includes(key)))) invalid('Invalid content rules');
  if ('maxRating' in rules && !levels.has(rules.maxRating)) invalid('Unknown content rating');
  for (const key of lists) {
    if (key in rules && (!Array.isArray(rules[key]) || !rules[key].every(text)
        || new Set(rules[key]).size !== rules[key].length)) invalid('Invalid content rules');
  }
}

/** A role's own fields win over its parents'. Blocked labels add up. */
export function effectiveContentRules(roleId, roles, ancestors = []) {
  const role = roles.find(row => row.id === roleId);
  if (!role || ancestors.includes(roleId)) return null;
  const inherited = (role.parents ?? []).map(id => effectiveContentRules(id, roles, [...ancestors, roleId])).filter(Boolean);
  // Two parents that disagree cannot be merged into one safe answer.
  const base = {};
  for (const key of keys.filter(key => key !== 'blockLabels')) {
    const values = [...new Set(inherited.filter(row => key in row).map(row => JSON.stringify(row[key])))];
    if (values.length > 1 && !(role.content && key in role.content)) invalid('Parent roles disagree about content');
    if (values.length) base[key] = JSON.parse(values[0]);
  }
  const blockLabels = [...new Set([...inherited, role.content ?? {}].flatMap(row => row.blockLabels ?? []))];
  const own = role.content ?? {};
  // Lifting or setting a limit replaces the other form.
  if (own.unrestricted) for (const key of Object.keys(base)) delete base[key];
  else if (Object.keys(own).some(key => key !== 'blockLabels')) delete base.unrestricted;
  const result = { ...base, ...own, ...(blockLabels.length ? { blockLabels } : {}) };
  return Object.keys(result).length ? result : null;
}

const has = (allowed, values) => {
  const wanted = new Set(allowed.map(fold));
  return (values ?? []).some(value => wanted.has(fold(value)));
};

/**
 * @param {object} item { libraryId, lineage, labels, rating, people, applies }; a
 *   missing fact never satisfies a limit that needs it. `applies` marks a limit
 *   that has no meaning for this kind of item, such as a rating on a photo.
 */
function meets(rules, item) {
  if (rules.unrestricted) return null;
  // Naming one item is a parent's deliberate exception to rating and library.
  if (rules.items && has(rules.items, item.lineage)) return null;
  const applies = key => key in rules && item.applies?.[key === 'maxRating' ? 'rating' : key] !== false;
  const selects = ['libraries', 'labels', 'people'].some(key => key in rules);
  if (!selects && !('maxRating' in rules)) return 'items' in rules ? 'content_not_listed' : null;
  if (applies('libraries') && !has(rules.libraries, [item.libraryId])) return 'content_library';
  if (applies('labels') && !has(rules.labels, item.labels)) return 'content_label';
  if (applies('people') && !has(rules.people, item.people)) return 'content_person';
  if (applies('maxRating')) {
    const level = levels.get(item.rating);
    if (level === undefined) return 'content_unrated';
    if (level > levels.get(rules.maxRating)) return 'content_rating';
  }
  return null;
}

/**
 * @param {object[]} sets effective rules, one per role the caller holds. No set
 *   means the household has placed no content limit on this caller.
 */
export function decideContent(sets, item) {
  if (!sets.length) return { effect: 'allow', reason: 'content_unlimited' };
  if (!item) return { effect: 'deny', reason: 'content_unknown' };
  if (sets.some(rules => rules.blockLabels && (!Array.isArray(item.labels) || has(rules.blockLabels, item.labels)))) {
    return { effect: 'deny', reason: 'content_blocked_label' };
  }
  let reason = null;
  for (const rules of sets) {
    const refusal = meets(rules, item);
    if (!refusal) return { effect: 'allow', reason: 'content_allowed' };
    reason ??= refusal;
  }
  return { effect: 'deny', reason };
}

export const filterContent = (sets, items, describe) =>
  (sets.length ? items.filter(item => decideContent(sets, describe(item)).effect === 'allow') : items);
