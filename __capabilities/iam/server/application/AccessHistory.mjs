import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';

const names = new Map([['owner', 'Owner'], ['admin', 'Administrator'], ['member', 'Member']]);
const fallback = { person: 'Household member', role: 'Household role', group: 'Household group', screen: 'Screen' };
// The old policy-audit writer kept its newest 50 entries, newest first.
const LEGACY_AUTHORIZATION_LIMIT = 50;
const display = ({ label, id }) => `${label} (${id})`;
const byId = (list, key = 'id') => new Map((list ?? []).map(row => [row[key], row]));

// A stored snapshot is plain data. The current policy also contains value objects.
// Field ordering and prototypes do not tell us that a grant changed.
function same(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && same(left[key], right[key]));
}

function changes(before, after, key) {
  const old = byId(before, key), next = byId(after, key);
  const pairs = [];
  for (const id of new Set([...old.keys(), ...next.keys()])) {
    if (!same(old.get(id), next.get(id))) pairs.push([old.get(id), next.get(id)]);
  }
  return pairs;
}

function changedOnlyMembers(old, next) {
  if (!old || !next || old.subject?.kind !== 'group') return false;
  const { subjectMembers: _old, ...left } = old;
  const { subjectMembers: _new, ...right } = next;
  return same(left, right);
}

// Editing a parent also changes what a role below it supplies. An account
// receipt for this edit belongs to the pins on those roles, even when the
// assignment itself did not need to be rewritten.
function affectedRoles(edits, before, after) {
  const ids = new Set(edits.map(([old, next]) => (next ?? old).id));
  if (!ids.size) return ids;
  const children = new Map();
  for (const state of [before, after]) for (const role of state.roles ?? []) {
    for (const parent of role.parents ?? []) {
      if (!children.has(parent)) children.set(parent, new Set());
      children.get(parent).add(role.id);
    }
  }
  for (const id of ids) for (const child of children.get(id) ?? []) ids.add(child);
  return ids;
}

function publicationText(row, entities) {
  const subject = entities.map(display).join(', ');
  const detail = subject ? `Changed access for ${subject}.` : 'Changed the household policy.';
  if (Number.isSafeInteger(row.sourceRevision)) return `Restored revision ${row.sourceRevision}.${subject ? ' ' + detail : ''}`;
  if (row.note === 'seeded from profiles and declared defaults') {
    return `Saved the initial policy from member profiles and permission defaults${subject ? ' for ' + subject : ''}.`;
  }
  if (row.note === 'added the defaults of newly declared permissions') {
    return `Added defaults for new permissions${subject ? ' for ' + subject : ''}.`;
  }
  return detail;
}

/**
 * Only references suitable for the household administrator leave this projection.
 * A receipt names affected subjects, but an edit to an unused role has none.
 * Compare the saved states on either side of that exact publication to find it.
 */
export function projectAccessHistory({ policy, members, personName, screens, membership, authorizations }) {
  const snapshots = new Map((policy.recovery ?? []).filter(row => row.householdId === policy.householdId)
    .map(row => [row.revision, row]));
  snapshots.set(policy.revision, policy);
  const devices = byId(screens);
  const people = new Map(), accounts = new Map();
  for (const member of members) {
    if (member.householdId !== policy.householdId || !member.active) continue;
    people.set(member.personId, member);
    if (member.accountId) accounts.set(member.accountId, member.personId);
  }
  const labels = new Map();
  function entity(kind, id, name) {
    const label = typeof name === 'string' && name.trim() && name.trim() !== id ? name.trim() : fallback[kind];
    return { kind, id, label };
  }
  function person(id) {
    if (!labels.has(id)) labels.set(id, entity('person', id, people.has(id) ? personName(id) : null));
    return labels.get(id);
  }
  function published(row) {
    const before = snapshots.get(row.oldRevision), after = snapshots.get(row.newRevision);
    // An account can change hands. A recorded assignment identifies the person
    // at the time, and a share from another household never names a local person.
    const assignments = changes(before?.assignments, after?.assignments);
    const roleEdits = before && after ? changes(before.roles, after.roles) : [];
    const affected = affectedRoles(roleEdits, before, after);
    const pinned = new Map();
    const relevant = assignments.flat();
    if (affected.size) {
      for (const state of [before, after]) {
        relevant.push(...(state.assignments ?? []).filter(row => affected.has(row.roleId)));
      }
    }
    for (const assignment of relevant) {
      if (!assignment) continue;
      const { subject, subjectHomeId, subjectPersonId } = assignment;
      if (subject?.kind !== 'account' || (!subjectPersonId && !subjectHomeId)) continue;
      if (!pinned.has(subject.id)) pinned.set(subject.id, new Set());
      if ((!subjectHomeId || subjectHomeId === policy.householdId) && isAccessIdentifier(subjectPersonId)) {
        pinned.get(subject.id).add(subjectPersonId);
      }
    }
    const entities = new Map();
    const add = ref => { if (isAccessIdentifier(ref.id)) entities.set(ref.kind + ':' + ref.id, ref); };
    const role = id => {
      if (!isAccessIdentifier(id)) return;
      const named = after?.roles?.find(item => item.id === id) ?? before?.roles?.find(item => item.id === id);
      add(entity('role', id, named?.name ?? names.get(id)));
    };
    const screen = id => {
      if (devices.has(id)) add(entity('screen', id, devices.get(id).name));
    };
    function subject(who, state) {
      if (!isAccessIdentifier(who?.id)) return;
      if (who.kind === 'person') add(person(who.id));
      if (who.kind === 'account') {
        if (pinned.has(who.id)) {
          for (const id of pinned.get(who.id)) add(person(id));
        } else if (accounts.has(who.id)) add(person(accounts.get(who.id)));
      }
      if (who.kind === 'role') role(who.id);
      if (who.kind === 'device' || who.kind === 'screen') screen(who.id);
      if (who.kind === 'group') {
        add(entity('group', who.id));
        if (!state) return;
        for (const id of state.groups?.find(group => group.id === who.id)?.personIds ?? []) add(person(id));
      }
    }
    const target = resource => {
      if (resource?.householdId && resource.householdId !== policy.householdId) return;
      if (resource?.type === 'device' || resource?.type === 'screen') screen(resource.id);
    };
    for (const who of row.subjects) subject(who);
    for (const scope of row.scopes ?? []) target(scope?.resource);
    if (before && after) {
      for (const [old, next] of roleEdits) role((next ?? old).id);
      for (const [old, next] of changes(before.groups, after.groups)) {
        add(entity('group', (next ?? old).id));
        const left = new Set(old?.personIds), right = new Set(next?.personIds);
        for (const id of new Set([...left, ...right])) if (left.has(id) !== right.has(id)) add(person(id));
        for (const state of [before, after]) for (const { roleId, subject } of state.assignments ?? []) {
          if (subject.kind === 'group' && subject.id === (next ?? old).id) role(roleId);
        }
      }
      for (const [old, next] of [...assignments, ...changes(before.grants, after.grants)]) {
        if (changedOnlyMembers(old, next)) {
          // Updating a group's roster rewrites the member pins on its existing
          // assignments. The retained members' access was untouched.
          add(entity('group', next.subject.id));
          role(next.roleId);
          target(next.resource);
          for (const [a, b] of changes(old.subjectMembers, next.subjectMembers, 'personId')) {
            add(person((b ?? a).personId));
          }
          continue;
        }
        for (const [value, state] of [[old, before], [next, after]]) {
          if (!value) continue;
          if (value.roleId) role(value.roleId);
          subject(value.subject ?? value.grantee, state);
          target(value.resource);
        }
      }
    }
    const refs = [...entities.values()];
    return {
      kind: 'published', receipt: row.receipt, at: row.at, oldRevision: row.oldRevision, newRevision: row.newRevision,
      actions: row.actions.filter(isAccessIdentifier), affectedCount: row.subjects.length, entities: refs, sentence: publicationText(row, refs),
      ...(Number.isSafeInteger(row.sourceRevision) ? { sourceRevision: row.sourceRevision } : {}),
      ...(typeof row.note === 'string' && row.note ? { note: row.note } : {}),
    };
  }

  function membershipChange(row, index) {
    const recipient = person(row.person), actor = person(row.actor);
    // The membership writer records intent first. In the newest-first log a
    // correction immediately precedes that attempt, even on a tied timestamp.
    const later = membership[index - 1];
    const corrected = (later?.failed || later?.incomplete)
      && ['change', 'actor', 'person', 'from', 'to'].every(key => later[key] === row[key]);
    const handover = row.change === 'handover';
    const action = handover ? `hand over ownership from ${display(actor)} to ${display(recipient)}`
      : `make ${display(recipient)} ${row.to === 'admin' ? 'an administrator' : 'a member'}`;
    const sentence = row.incomplete ? `The attempt to ${action} did not finish cleanly. ${handover ? "Check both people's places." : "Check the person's place."}`
      : row.failed ? `The attempt to ${action} failed. Nothing changed.`
        : corrected ? `Recorded an attempt to ${action}.`
          : handover ? `${display(actor)} handed ownership to ${display(recipient)}.`
          : `${display(actor)} made ${display(recipient)} ${row.to === 'admin' ? 'an administrator' : 'a member'}.`;
    return { ...row, entities: handover ? [actor, recipient] : [recipient], sentence };
  }

  return [
    ...(policy.changes ?? []).map(published),
    ...authorizations.slice(0, LEGACY_AUTHORIZATION_LIMIT)
      .filter(row => typeof row?.receipt === 'string' && Number.isSafeInteger(row.at) && Number.isSafeInteger(row.revision))
      .map(({ receipt, at, revision }) => ({ kind: 'authorization', receipt, at, revision, entities: [],
        sentence: 'A change was authorized. No revision was recorded with it.' })),
    ...membership.map(membershipChange),
  ].sort((a, b) => b.at - a.at || (b.newRevision ?? b.revision ?? 0) - (a.newRevision ?? a.revision ?? 0));
}
