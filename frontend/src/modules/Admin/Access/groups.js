// Household groups, read from the access policy: how a group is named, who can
// be in one, and which roles it can be given. The server decides each of these
// again; what is here says it before anybody asks.
import { GROUP, PERSON, capital } from './words.js';

/** Every group made on these pages has this in front of its id. The server takes no new group without it. */
const MADE_HERE = 'policy.';
const BUILT_IN = ['owner', 'admin', 'member'];

// An accent or an apostrophe goes and its word stays whole, so a name still reads as itself.
const slug = name => name.normalize('NFD').replace(/[\p{M}\u0027\u2018\u2019\u02bc]+/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '');
/** The id a name gives, or null while the name has no letter or figure. */
export const groupIdOf = name => (slug(name) ? MADE_HERE + slug(name) : null);
export const madeHere = id => id.startsWith(MADE_HERE) && id.length > MADE_HERE.length;
/**
 * A group keeps no name beside its id, so its name is read back from the id.
 * Only an id these pages would give that name has one: any other is shown as it
 * is, so none reads as something odd and no two groups share a name.
 */
export function groupName(id) {
  if (!madeHere(id)) return null;
  const name = capital(id.slice(MADE_HERE.length).replaceAll('-', ' '));
  return groupIdOf(name) === id ? name : null;
}

/** Why a name cannot be used, or null when it can. Saving under an id that exists would change that group, not make one. */
export function nameTaken(id, policy) {
  if (!id) return null;
  const same = other => other.toLowerCase() === id.toLowerCase();
  if ((policy?.groups ?? []).some(group => same(group.id))) return GROUP.taken.group;
  if ((policy?.membershipGroups ?? []).some(group => same(group.id)) || (policy?.subjects ?? []).some(row => row.kind === 'person' && same(row.id))) return GROUP.taken.other;
  return null;
}

/** The person signed in: the one who could be in a group and whom this sign-in may give nothing. Null where the policy cannot be changed. */
export function selfOf(policy) {
  if (!policy?.canChange) return null;
  const others = new Set((policy.assignmentSubjects ?? []).filter(row => row.kind === 'person').map(row => row.id));
  const rest = (policy.groupMemberIds ?? []).filter(id => !others.has(id));
  return rest.length === 1 ? rest[0] : null;
}

/**
 * Who can be put in a group, and why the others cannot. `signsIn(id)` is true,
 * false, or null when it is not known.
 */
export function choosable(policy, signsIn = () => null) {
  const eligible = new Set(policy?.groupMemberIds ?? []);
  const self = selfOf(policy);
  const out = { can: [], cannot: [] };
  for (const { id } of (policy?.subjects ?? []).filter(row => row.kind === 'person')) {
    if (id === self) out.cannot.push({ id, why: GROUP.cannot.self });
    else if (eligible.has(id)) out.can.push(id);
    else { const known = signsIn(id); out.cannot.push({ id, why: known === false ? GROUP.cannot.noAccount : known ? GROUP.cannot.notAdult : GROUP.cannot.either }); }
  }
  return out;
}

/** The roles a group is given, one row each. */
export const rolesOfGroup = (policy, id) => (policy?.assignments ?? []).filter(row => row.subject?.kind === 'group' && row.subject.id === id);
export const roleName = (policy, id) => policy?.roles?.find(role => role.id === id)?.name ?? id;

/** What some roles cover today: each permission with the first of the roles that gives it. */
export function coveredBy(policy, roleIds) {
  const from = new Map();
  for (const id of roleIds) {
    const role = policy?.roles?.find(row => row.id === id);
    for (const action of [...role?.direct ?? [], ...(role?.inherited ?? []).map(row => row.action)]) if (!from.has(action)) from.set(action, id);
  }
  return from;
}

/** The custom roles as a choice, without those already held. A role bound to one machine, or with nothing in it, is shown and cannot be chosen. */
export function roleChoices(policy, held = new Set()) {
  const household = new Set(policy?.householdRoles ?? []);
  const empty = role => !role.direct?.length && !role.inherited?.length && !role.future?.length;
  return (policy?.roles ?? []).filter(role => !BUILT_IN.includes(role.id) && !held.has(role.id))
    .map(role => ({ value: role.id, disabled: !household.has(role.id), bound: !household.has(role.id) && !empty(role),
      label: household.has(role.id) ? role.name : empty(role) ? PERSON.roleEmpty(role.name) : PERSON.roleBound(role.name) }));
}

/** Why a group's roles cannot be changed from this sign-in, or null when they can. */
export function cannotGiveGroup(policy, group) {
  if (group.personIds.includes(selfOf(policy))) return GROUP.youAreIn;
  if ((policy?.assignmentSubjects ?? []).some(row => row.kind === 'group' && row.id === group.id)) return null;
  return GROUP.someoneCannot;
}
