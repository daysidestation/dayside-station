import { describeRoles, isDelegableRolePermission, isPatternReachable, validateRolePolicy } from '../domain/roleGrants.mjs';

const denied = { status: 403 };
const only = (row, fields) => row && Object.keys(row).every(key => fields.includes(key));
export const workloadSubject = subject => ['device', 'service'].includes(subject?.kind);
const equalTarget = (a, b) => a?.type === b?.type && a?.id === b?.id;

export function assignmentRole(policy, catalog, roleId) {
  const role = describeRoles(policy, catalog, { validatePermissions: false }).find(row => row.id === roleId);
  if (!role) return null;
  const actions = new Set([...role.direct, ...role.inherited.map(row => row.action)]);
  // Everything the role gives its holder: what it names, and what its patterns hand over, administrator-level included.
  const handed = new Set((role.covered ?? []).filter(entry => entry.wide).map(entry => entry.action));
  const permissions = catalog.filter(entry => actions.has(entry.id)
    && (isDelegableRolePermission(entry) || (handed.has(entry.id) && isPatternReachable(entry))));
  return permissions.length ? { ...role, permissions } : null;
}

export function createAssignmentTargets({ eligibleTargets, externalSubject, workloadTargets, directory, canDelegate, accessService, householdWide }) {
  async function targets(identity, policy, role, subject) {
    if (!role || new Set(role.permissions.map(entry => entry.resourceType)).size !== 1) return [];
    const rows = workloadSubject(subject) ? await workloadTargets(identity, role, subject) : await eligibleTargets(identity, role);
    const result = [];
    for (const target of rows) {
      if (target.householdId !== identity.householdId || !target.id || !target.label
          || role.permissions.some(entry => entry.resourceType !== target.type)) continue;
      const permitted = await Promise.all(role.permissions.map(async entry => {
        const decision = await accessService.explain({
          ctx: { ...identity, surface: 'browser' }, action: entry.id,
          resource: target, policy,
        });
        return decision.matchedGrants?.effect === 'allow';
      }));
      if (permitted.every(Boolean) && !result.some(row => equalTarget(row, target))) result.push(target);
    }
    return result;
  }

  async function recipients(identity, policy, assignment, role) {
    const { householdId } = identity;
    const { subject } = assignment;
    if (subject.kind === 'group') {
      const group = policy.groups?.find(row => row.id === subject.id);
      return group ? group.personIds.map(id => directory.member(householdId, id)) : null;
    }
    if (subject.kind === 'person') return [directory.member(householdId, subject.id)];
    if (subject.kind !== 'account') return null;
    const member = directory.forAccount(householdId, subject.id);
    if (member) return [member];
    const external = await externalSubject(identity, subject.id, role, assignment.resource);
    return external ? [external] : null;
  }

  async function verify(identity, policy, next, assignment, role, { newGrant = false, added = null, memberIds = null } = {}) {
    if (!role) return denied;
    if (workloadSubject(assignment.subject)) {
      // Workload roles are explicit, resource-bound and fixed at publication.
      // A definition edit cannot silently expand an existing delegation.
      if (!assignment.resource || added || role.future.length) return denied;
      const available = await targets(identity, policy, role, assignment.subject);
      const target = available.find(row => equalTarget(row, assignment.resource));
      if (!target || !target.workloadBinding) return denied;
      const workloadActions = role.permissions.map(entry => entry.id);
      if (!newGrant && (assignment.workloadBinding !== target.workloadBinding
          || assignment.targetBinding !== target.binding
          || !workloadActions.every(action => assignment.workloadActions?.includes(action)))) return denied;
      return { people: [], target, assignment: { ...assignment, workloadBinding: target.workloadBinding,
        workloadActions: newGrant ? workloadActions : assignment.workloadActions,
        ...(target.binding ? { targetBinding: target.binding } : {}) } };
    }
    const people = memberIds === null ? await recipients(identity, next, assignment, role)
      : memberIds.map(id => directory.member(identity.householdId, id));
    if (!people || people.some(member => !member?.active || member.ageClass !== 'adult' || !member.accountId
        || member.accountId === identity.actor.id
        || (!member.external && directory.forAccount(identity.householdId, member.accountId)?.personId !== member.personId))) return denied;
    const external = people.some(member => member.external);
    const resource = assignment.resource;
    const scoped = external || !role.permissions.every(householdWide);
    if (!resource && scoped) return denied;
    let target;
    if (resource) {
      const available = await targets(identity, policy, added ? { ...role, permissions: role.permissions.filter(entry => added.has(entry.id)) } : role);
      target = available.find(row => equalTarget(row, resource));
      // Check the complete role's eligibility when editing a definition, even
      // where some of its unchanged leaves no longer belong to the grantor.
      if (added) {
        const all = await eligibleTargets(identity, role);
        if (!all.some(row => row.householdId === identity.householdId && equalTarget(row, resource)
            && row.binding === target?.binding) || role.permissions.some(entry => entry.resourceType !== resource.type)) return denied;
      }
      if (!target) return denied;
    } else {
      for (const entry of role.permissions.filter(entry => !added || added.has(entry.id))) {
        if (!await canDelegate(identity, policy, entry)) return denied;
      }
    }

    const subjectAccountId = assignment.subject.kind === 'person' ? people[0]?.accountId : undefined;
    const subjectHomeId = external ? people[0].householdId : undefined;
    const subjectPersonId = assignment.subject.kind === 'account' ? people[0]?.personId : undefined;
    const subjectMembers = assignment.subject.kind === 'group'
      ? people.map(({ personId, accountId }) => ({ personId, accountId })) : undefined;
    if (subjectMembers && !newGrant && memberIds === null) {
      // New group membership is a separate reviewed policy change. Existing
      // pins must still name the same active accounts, even during restore.
      if (assignment.subjectMembers) {
        if (subjectMembers.length !== assignment.subjectMembers.length || subjectMembers.some(member =>
          !assignment.subjectMembers.some(pin => pin.personId === member.personId && pin.accountId === member.accountId))) return denied;
      } else if (assignment.targetBinding || !added) return denied;
    }
    if (!newGrant && ((target?.binding && !assignment.targetBinding)
        || (assignment.targetBinding !== undefined && assignment.targetBinding !== target?.binding)
        || (assignment.subjectAccountId !== undefined && assignment.subjectAccountId !== subjectAccountId)
        || (assignment.subjectHomeId !== undefined && assignment.subjectHomeId !== subjectHomeId)
        || (assignment.subjectPersonId !== undefined && assignment.subjectPersonId !== subjectPersonId))) return denied;
    return { people, target, assignment: {
      ...assignment,
      ...(target?.binding ? { targetBinding: target.binding } : {}),
      ...(subjectAccountId ? { subjectAccountId } : {}),
      ...(subjectHomeId ? { subjectHomeId } : {}),
      ...(subjectPersonId ? { subjectPersonId } : {}),
      ...(subjectMembers ? { subjectMembers } : {}),
    } };
  }

  function apply(policy, candidate, catalog) {
    const assignments = policy.assignments ?? [];
    if (candidate.kind === 'revoke') {
      if (!only(candidate, ['householdId', 'kind', 'assignmentId']) || !assignments.some(row => row.id === candidate.assignmentId)) return null;
      return { ...policy, assignments: assignments.filter(row => row.id !== candidate.assignmentId) };
    }
    const row = candidate.assignment;
    if (!only(candidate, ['householdId', 'kind', 'assignment']) || !only(row, ['id', 'roleId', 'subject', 'resource'])
        || assignments.some(existing => existing.id === row.id)) return null;
    const next = { ...policy, assignments: [...assignments, row] };
    validateRolePolicy(next, catalog);
    return next;
  }
  return { targets, recipients, verify, apply };
}
