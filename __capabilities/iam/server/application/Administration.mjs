import { applyRoleChange, describeRoleChanges } from '../domain/roleChanges.mjs';
import { builtInParentPermissions, describeRoles, expandRoleGrants, isDelegableRolePermission, isPatternReachable, validateRolePolicy } from '../domain/roleGrants.mjs';
import { permissionPath } from '../domain/permissionPatterns.mjs';
import { assignmentRole, createAssignmentTargets, workloadSubject } from './AssignmentTargets.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { requireRecentProof } from './RecentProof.mjs';
import { outcomeOf, settle, together, unknown } from './AccessCoverage.mjs';

const denied = { status: 403 };
const stale = { status: 409 };
const unavailable = { status: 503 };

// Internal Admin projection. Callers must authorize the viewer before disclosing grant sources.
export function createDecisionProjection(accessService) {
  return async function projectDecision(ctx, descriptor, snapshot, resource, unavailable = false, catalogAvailable = true) {
    const { matchedGrants, ...effective } = await accessService.explain({ ctx, action: descriptor.id, resource, policy: snapshot });
    const { exceptions: _exceptions, mandatoryLimits: _limits, ...grant } = matchedGrants
      ?? { effect: 'deny', reason: effective.reason, sources: [], revision: effective.policyRevision };
    const access = unavailable ? 'unavailable'
      : effective.conditional || effective.effect === 'challenge' ? 'conditional'
        : effective.effect === 'allow' ? 'allowed' : effective.effect === 'unavailable' ? 'unavailable' : 'denied';
    return { ...grant, access, effective: catalogAvailable ? effective : {
      effect: effective.effect, reason: effective.reason, policyRevision: effective.policyRevision, conditional: effective.conditional,
    } };
  };
}

export function createAdministration({ hash, policies, directory, accessService, current, audit, actions, services, history, permissions = () => [], catalogVersion = () => null, eligibleTargets = async () => [], externalSubject = async () => null, externalSubjects = () => [], householdWide = entry => entry.resourceType === 'household', workloadTargets = async () => [], enrolledWorkloads = () => [], targetVersion = () => null, matrixActions = () => [], unlistedActions = () => [], clock = Date.now }) {
  const pending = new Map();
  const assignmentTargets = createAssignmentTargets({ eligibleTargets, externalSubject, workloadTargets, directory, canDelegate, accessService, householdWide });

  async function authorized(identity, action, effect, dispatch, mode = 'live') {
    if (!identity?.householdId || identity.actor?.kind !== 'account'
        || identity.membership?.householdId !== identity.householdId
        || !identity.membership.roles.some(role => ['admin', 'owner'].includes(role))) return denied;
    const { householdId } = identity;
    try {
      const ctx = { ...identity, surface: 'browser' };
      const revalidate = () => current(identity);
      if (dispatch) return await dispatch({ ctx, revalidate, invoke: effect });
      const trace = accessService.telemetry.start({ mode });
      return await trace.run(() => accessService.runAuthorized({
        ctx, action,
        resource: action === 'admin.enter' ? { type: 'app', id: 'admin', householdId } : { type: 'policy', id: householdId, householdId },
        revalidate, telemetryTrace: trace,
      }, input => effect(input, trace)), result => {
        if (result?.status === 409) return { effect: 'deny', reason: 'stale_revision' };
        if (result?.status === 403) return { effect: 'deny', reason: 'forbidden' };
        if (result?.status === 503) return { effect: 'unavailable', reason: 'store_unreadable' };
      });
    } catch (error) {
      if (error.code === 'stale_revision') return stale;
      if (error.code === 'store_unreadable') return unavailable;
      return denied;
    }
  }

  function reviewState(householdId) {
    const policy = policies.readForDecision(householdId);
    const roster = directory.snapshot(householdId);
    const members = roster.members.filter(m => m.active && m.householdId === householdId
      && directory.member(householdId, m.personId)?.personId === m.personId);
    const delegated = services(householdId);
    const enabled = actions(householdId, delegated);
    const version = hash([policy, roster.revision, members, delegated, enabled, permissions(householdId), catalogVersion(), targetVersion(householdId)]);
    return { householdId, policy, members, enabled, delegated, version };
  }

  function subjectContext(householdId, actor, target) {
    return workloadSubject(actor)
      ? { householdId, actor, surface: 'service', credentialGrants: target?.credentialGrants, deviceOwner: target?.deviceOwner }
      : { householdId, actor, surface: 'browser' };
  }

  // The viewer's verified context is available only for that same account.
  function memberContext(identity, member) {
    return member.accountId === identity.actor.id
      ? { ...identity, surface: 'browser' }
      : subjectContext(identity.householdId, { kind: 'account', id: member.accountId });
  }

  async function memberResource(identity, member, descriptor) {
    return descriptor.resolveResource
      ? await descriptor.resolveResource(memberContext(identity, member)) ?? descriptor.resource
      : { ...descriptor.resource, ownerId: descriptor.relationship === 'subject' ? member.personId : null };
  }

  const projectDecision = createDecisionProjection(accessService);

  function review(identity, action, effect, mode, catalogAvailable = true) {
    return authorized(identity, action, (_input, trace) => accessService.review(async () => {
      const { householdId } = identity;
      const state = reviewState(householdId);
      const { policy, members } = state;
      const changeDecision = await accessService.explain({
        ctx: { ...identity, surface: 'browser' }, action: 'grants.change',
        resource: { type: 'policy', id: householdId, householdId }, policy,
      });
      const canChange = changeDecision.effect === 'allow' && !changeDecision.conditional
        && requireRecentProof(identity.session, 'grants.change', clock()) === 'allow';
      const editable = (member, descriptor) => canChange && descriptor?.editable === true && member.ageClass === 'adult'
        && !!member.accountId && member.accountId !== identity.actor.id
        && directory.forAccount(householdId, member.accountId)?.personId === member.personId;
      const resourceFor = (membership, descriptor) => memberResource(identity, membership, descriptor);
      const explainFor = (ctx, descriptor, snapshot, resource, unavailable) =>
        projectDecision(ctx, descriptor, snapshot, resource, unavailable, catalogAvailable);
      const permission = async (membership, descriptor, snapshot = policy, resource) => explainFor(
        memberContext(identity, membership), descriptor, snapshot, resource ?? await resourceFor(membership, descriptor),
        !membership.accountId || membership.ageClass !== 'adult');
      return effect({ householdId, ...state, permission, editable, resourceFor, explainFor, canChange, trace });
    }), null, mode);
  }

  // Definitions can be assigned household-wide. Target-limited grants do not
  // authorize them. Use the policy grant projection, with invocation-specific
  // proof, relationship and eligibility checks still independently required.
  async function canDelegate(identity, policy, entry) {
    if (!isDelegableRolePermission(entry) && !isPatternReachable(entry)) return false;
    const { householdId } = identity;
    const ctx = { ...identity, surface: 'browser' };
    const resources = [
      { type: entry.resourceType, id: null, householdId },
      { type: entry.resourceType, id: null, householdId, ownerId: identity.membership.personId },
    ];
    for (const row of [...policy.grants, ...policy.installationLimits ?? []]) {
      if (row.action === entry.id && row.effect === 'deny' && row.resource?.type === entry.resourceType) {
        resources.push({ ...row.resource, householdId }, { ...row.resource, householdId, ownerId: identity.membership.personId });
      }
    }
    for (const resource of resources) {
      const decision = await accessService.explain({ ctx, action: entry.id, resource, policy });
      if (decision.matchedGrants?.effect !== 'allow') return false;
    }
    return true;
  }

  const rosterSubject = member => ({ kind: 'person', id: member.personId, label: member.personId, profileKey: member.storageKey });
  const assignmentMember = member => member.ageClass === 'adult' && Boolean(member.accountId);
  const projectAssignment = ({ id, roleId, subject, resource }) => ({ id, roleId, subject, resource });

  function assignmentProjections(policy, members, catalog, workloads) {
    const byPerson = new Map(members.map(member => [
      member.personId,
      new Set(expandRoleGrants(policy, catalog, {
        householdId: member.householdId, actor: { kind: 'account', id: member.accountId }, membership: member,
      }).filter(grant => grant.source.kind === 'assignment').map(grant => grant.source.id)),
    ]));
    const directAssignments = [], derivedAssignments = [], unavailableAssignments = [];
    const assignments = (policy.assignments ?? []).map(row => {
      const projected = projectAssignment(row);
      const groupId = row.subject.kind === 'group' ? row.subject.id : null;
      if (workloadSubject(row.subject)) {
        const workload = workloads.find(w => w.kind === row.subject.kind && w.id === row.subject.id);
        if (!row.workloadBinding) return projected;
        const available = workload && (!row.targetBinding || row.targetBinding === workload.binding)
          && expandRoleGrants(policy, catalog, { householdId: policy.householdId, actor: row.subject,
            credentialGrants: workload.grants }).some(grant => grant.source.id === row.id);
        return { ...projected, available: Boolean(available) };
      }
      if (!['person', 'account', 'group'].includes(row.subject.kind)) return projected;
      const group = groupId && policy.groups?.find(item => item.id === groupId);
      const recipients = members.filter(member => row.subject.kind === 'person' ? row.subject.id === member.personId
        : row.subject.kind === 'account' ? row.subject.id === member.accountId : group?.personIds.includes(member.personId));
      // External account grants depend on independently verified relationships.
      // The local roster cannot determine their availability.
      if (row.subject.kind === 'account' && !recipients.length) return projected;
      let available = false;
      for (const member of recipients) {
        const contribution = { ...projected, personId: member.personId, ...(groupId ? { groupId } : {}) };
        if (byPerson.get(member.personId).has(row.id)) {
          available = true;
          (groupId ? derivedAssignments : directAssignments).push(contribution);
        } else {
          unavailableAssignments.push({ ...contribution, available: false });
        }
      }
      return { ...projected, available };
    });
    return { assignments, directAssignments, derivedAssignments, unavailableAssignments };
  }

  async function effectiveResources(identity, state, subject, descriptor, entry) {
    const { householdId, members } = state;
    const member = members.find(row => subject.kind === 'person' ? row.personId === subject.id
      : subject.kind === 'account' && row.accountId === subject.id);
    const role = entry && { permissions: [entry], future: [] };
    if (workloadSubject(subject)) {
      if (!role) return [];
      return (await workloadTargets(identity, role, subject)).map(resource => ({
        resource, ctx: subjectContext(householdId, subject, resource),
      }));
    }
    const targets = role ? await eligibleTargets(identity, role) : [];
    if (member) {
      const resource = await memberResource(identity, member, descriptor);
      const options = descriptor.resourceOptions ?? (resource.id ? [resource] : []);
      return [...options, ...targets].map(resource => ({ resource, ctx: memberContext(identity, member) }));
    }
    if (subject.kind !== 'account' || !role || !externalSubjects(identity).some(row => row.kind === subject.kind && row.id === subject.id)) return [];
    const external = [];
    for (const resource of targets) {
      if (await externalSubject(identity, subject.id, role, resource)) {
        external.push({ resource, ctx: subjectContext(householdId, subject) });
      }
    }
    return external;
  }

  // Each action a review may show, with its permission. Listed once for a review: building the list costs
  // as much as the household has permissions.
  function effectiveDescriptors(state) {
    const enabled = new Set(state.enabled.map(row => row.id));
    const entries = new Map(permissions(state.householdId).map(row => [row.id, row]));
    return [...state.enabled, ...matrixActions(state.householdId).filter(row => !enabled.has(row.id))]
      .map(descriptor => ({ descriptor, entry: entries.get(descriptor.id) }));
  }

  async function effectiveChoices(identity, state, subjects) {
    const descriptors = effectiveDescriptors(state);
    return Promise.all(subjects.filter(subject => subject.kind !== 'group').map(async ({ kind, id, label }) => {
      const subject = { kind, id };
      const actions = new Map();
      for (const { descriptor, entry } of descriptors) {
        const callerKind = kind === 'person' ? 'account' : kind;
        if (!descriptor.callerKinds?.includes(callerKind)) continue;
        for (const { resource } of await effectiveResources(identity, state, subject, descriptor, entry)) {
          if (resource.householdId !== state.householdId || !resource.id) continue;
          const row = actions.get(descriptor.id) ?? { id: descriptor.id, resources: [] };
          if (!row.resources.some(target => target.type === resource.type && target.id === resource.id)) {
            row.resources.push({ type: resource.type, id: resource.id, label: resource.label ?? resource.id });
          }
          actions.set(descriptor.id, row);
        }
      }
      return { ...subject, label, actions: [...actions.values()] };
    }));
  }

  function effective(identity, input, dispatch) {
    return authorized(identity, 'admin.enter', async () => {
      const only = (value, fields) => value && typeof value === 'object' && !Array.isArray(value)
        && Object.keys(value).every(key => fields.includes(key));
      if (!only(input, ['subject', 'action', 'resource', 'revision'])
          || !only(input.subject, ['kind', 'id']) || !only(input.resource, ['type', 'id', 'householdId'])
          || !['person', 'account', 'device', 'service'].includes(input.subject.kind)
          || !isAccessIdentifier(input.subject.id) || !isAccessIdentifier(input.action)
          || !isAccessIdentifier(input.resource.type) || typeof input.resource.id !== 'string'
          || (input.resource.householdId !== undefined && input.resource.householdId !== identity.householdId)
          || !Number.isSafeInteger(input.revision) || input.revision < 0) return denied;
      const state = reviewState(identity.householdId);
      if (input.revision !== state.policy.revision) return stale;
      const candidates = [];
      for (const { descriptor, entry } of effectiveDescriptors(state).filter(row => row.descriptor.id === input.action)) {
        candidates.push(...(await effectiveResources(identity, state, input.subject, descriptor, entry)).map(row => ({ ...row, descriptor })));
      }
      const target = candidates.find(({ resource }) => resource.householdId === state.householdId
        && resource.type === input.resource.type && resource.id === input.resource.id);
      if (!target) return denied;
      const result = await projectDecision(target.ctx, target.descriptor, state.policy, target.resource);
      if (reviewState(state.householdId).version !== state.version) return stale;
      if (!current(identity)) return denied;
      const receipt = audit({ householdId: state.householdId, realActor: identity.actor.id,
        effectiveActor: identity.actor.id, subjectKind: input.subject.kind, subjectId: input.subject.id,
        action: 'admin.enter', reviewedAction: target.descriptor.id, effect: result.effective.effect,
        reason: result.effective.reason, policyRevision: result.effective.policyRevision });
      if (typeof receipt !== 'string' || !receipt) return unavailable;
      return result.effective;
    }, dispatch, 'simulation');
  }

  /**
   * What the policy gives one person, device or service, for every permission in
   * one answer, and for each operation in `requirements` that needs several. Each
   * case is the same explanation `effective` gives. A verified `target` narrows the
   * permissions on that kind of resource to it. Writes nothing and grants nothing.
   */
  function coverage(identity, { subject, target = null, requirements = [] }) {
    return review(identity, 'admin.enter', async state => {
      const { householdId, policy, members, version } = state;
      const isPerson = subject.kind === 'person';
      const member = isPerson ? members.find(row => row.personId === subject.id) : null;
      if (isPerson && !member) return { status: 404 };
      const workload = isPerson ? null : enrolledWorkloads(householdId).find(row => row.kind === subject.kind && row.id === subject.id);
      const answer = { revision: policy.revision, enrolled: Boolean(member?.accountId || workload),
        target: target && { ...target, verified: false }, permissions: [], operations: [] };
      if (answer.enrolled) {
        // A person is reviewed without a session, as `effective` does for anybody but the viewer. The
        // enrollment read above verified the workload's own credential, which is its only evidence here.
        const ctx = member ? subjectContext(householdId, { kind: 'account', id: member.accountId })
          : { ...subjectContext(householdId, { kind: subject.kind, id: subject.id }, { credentialGrants: workload.grants, deviceOwner: workload.deviceOwner }),
            evidence: [{ kind: subject.kind, expiresAt: clock() + 60_000 }] };
        const self = member?.personId ?? workload?.deviceOwner?.personId ?? null;
        const others = members.find(row => row.personId !== self)?.personId ?? null;
        const rules = [...policy.grants, ...policy.installationLimits ?? [], ...policy.assignments ?? []].filter(row => row.resource);
        const actions = new Map();
        for (const row of [...effectiveDescriptors(state), ...unlistedActions(householdId).map(descriptor => ({ descriptor }))]) {
          actions.set(row.descriptor.id, [...actions.get(row.descriptor.id) ?? [], row]);
        }
        // Stands for every target nothing names. The evaluator takes only a real id, so it is one that no rule,
        // credential or question uses.
        const taken = new Set([...rules, ...workload?.grants ?? []].map(row => row.resource?.id).concat(target?.id));
        let anyOther = 'any-other-target';
        for (let n = 1; taken.has(anyOther); n += 1) anyOther = 'any-other-target-' + n;
        const results = new Map();
        for (const [id, rows] of actions) {
          const type = rows[0].entry?.resourceType ?? rows[0].descriptor.resource.type;
          const cases = [];
          const chosen = target?.type === type ? target : null;
          for (const { descriptor, entry } of rows) {
            const explain = async (resource, extra = {}) => {
              const { effective: decision } = await projectDecision(ctx, descriptor, descriptor.scope === 'system' ? null : policy, resource);
              cases.push({ ...outcomeOf(decision, descriptor), ...extra });
            };
            // Whose record it is changes the evaluator's answer only for these.
            const byOwner = descriptor.scope === 'person' || Boolean(descriptor.relationship);
            const eachOwner = async (resource, extra) => {
              if (!byOwner) return explain(resource, extra);
              if (self) await explain({ ...resource, ownerId: self }, { ...extra, owner: 'own' });
              if (others) await explain({ ...resource, ownerId: others }, { ...extra, owner: 'others' });
              return undefined;
            };
            const role = entry && descriptor.callerKinds.includes(ctx.actor.kind) ? { permissions: [entry], future: [] } : null;
            const verified = !role ? [] : isPerson ? await eligibleTargets(identity, role) : await workloadTargets(identity, role, subject);
            const resource = member && descriptor.scope !== 'system' ? await memberResource(identity, member, descriptor) : descriptor.resource;
            const options = descriptor.resourceOptions ?? (resource.id && !byOwner ? [resource] : []);
            const known = [...verified.filter(row => row.householdId === householdId && row.type === type), ...options.map(row => ({ ...row, option: true }))]
              .filter(row => !chosen || (row.type === type && row.id === chosen.id));
            for (const { option, ...row } of known) {
              const shown = { id: row.id, ...(row.label ? { label: row.label } : {}) };
              if (chosen) answer.target = { ...chosen, ...shown, verified: true };
              await explain(row, { target: shown, ...(option ? { option } : {}) });
            }
            if (chosen && known.length) continue;
            // A rule can name a target nothing here can verify. It keeps the binding it was published with.
            const named = new Map(rules.filter(row => row.resource.type === type && (row.action === undefined || row.action === id)
              && !known.some(item => item.id === row.resource.id) && (!chosen || row.resource.id === chosen.id))
              .map(row => [row.resource.id, { ...row.resource, householdId, ...(row.targetBinding ? { binding: row.targetBinding } : {}) }]));
            for (const row of named.values()) await eachOwner(row, { target: { id: row.id, verified: false } });
            if (!options.length) await eachOwner({ type, id: anyOther, householdId: resource.householdId });
          }
          let result = settle(cases, type);
          // The target was asked for by name and could not be verified: only an answer that is the same for all stands.
          if (chosen && !answer.target.verified && result.limits?.some(limit => ['target', 'owner'].includes(limit.kind))) result = unknown('target_unverified');
          results.set(id, { id, ...result, type, cases });
        }
        const shown = ({ type: _type, cases: _cases, ...row }) => row;
        answer.permissions = [...results.values()].map(shown);
        answer.operations = requirements.map(({ id, needs }) => ({ id,
          ...together(needs.map(need => results.get(need) ?? { id: need, ...unknown('not_reviewable') })) }));
      }
      if (reviewState(householdId).version !== version) return stale;
      return current(identity) ? answer : denied;
    }, 'simulation');
  }

  function inspect(identity, { catalogAvailable = false } = {}) {
    return review(identity, 'admin.enter', async state => {
      const { householdId, policy, members, enabled, permission, editable, delegated, canChange } = state;
      const catalog = catalogAvailable ? permissions(householdId) : [];
      const workloads = catalogAvailable ? enrolledWorkloads(householdId) : [];
      const personal = new Map();
      for (const { id, action, effect, grantee } of policy.grants) {
        if (grantee.kind !== 'person') continue;
        const key = JSON.stringify([action, grantee.id]);
        personal.set(key, [...personal.get(key) ?? [], { id, effect }]);
      }
      const workloadSubjects = await Promise.all(workloads.map(async ({ kind, id, label, category, grants }) => {
        const targets = [];
        for (const entry of catalog.filter(entry => isDelegableRolePermission(entry)
          && grants.some(grant => grant.action === entry.id))) {
          const available = await assignmentTargets.targets(identity, policy, { permissions: [entry], future: [] }, { kind, id });
          for (const { type, id, label } of available) {
            const target = targets.find(row => row.type === type && row.id === id);
            if (target) target.actions.push(entry.id);
            else targets.push({ type, id, label, actions: [entry.id] });
          }
        }
        return { kind, id, label, category, limits: [...new Set(grants.map(grant => grant.action))], targets };
      }));
      return {
        householdId, revision: policy.revision, canChange, catalogAvailable,
        ...(catalogAvailable ? {
          roleCatalogSize: catalog.length,
          roleCatalogVersion: hash(catalog),
          roles: describeRoles(policy, catalog, { validatePermissions: false }).map(role => {
            const definition = policy.roles?.find(row => row.id === role.id);
            return { ...role, canChange: canChange && Boolean(definition),
              ...(definition ? { definition } : { asParent: builtInParentPermissions(role.id, catalog).map(entry => entry.id) }) };
          }),
          // What may be named one by one in a role. A pattern reaches further, and the review of it says how far.
          roleActions: canChange ? (await Promise.all(catalog.filter(isDelegableRolePermission).map(async entry =>
            await canDelegate(identity, policy, entry) ? entry.id : null))).filter(Boolean) : [],
          ...assignmentProjections(policy, members, catalog, workloads),
          subjects: [...members.map(rosterSubject), ...(policy.groups ?? []).map(group => ({ kind: 'group', id: group.id, label: group.id })), ...externalSubjects(identity), ...workloadSubjects],
          effectiveSubjects: await effectiveChoices(identity, state, [...members.map(rosterSubject), ...externalSubjects(identity), ...workloadSubjects]),
          groups: (policy.groups ?? []).map(group => ({
            ...group, personIds: group.personIds.filter(id => members.some(member => member.personId === id)),
          })),
          membershipGroups: [...new Set(members.flatMap(member => member.groups ?? []))].map(id => ({
            id, personIds: members.filter(member => member.groups?.includes(id)).map(member => member.personId),
          })),
          membershipSources: members.map(member => ({ personId: member.personId, roles: member.roles })),
          groupMemberIds: members.filter(assignmentMember).map(member => member.personId),
          householdRoles: describeRoles(policy, catalog, { validatePermissions: false }).filter(role => {
            const assigned = assignmentRole(policy, catalog, role.id);
            return assigned?.permissions.every(householdWide);
          }).map(role => role.id),
          assignmentSubjects: [
            ...members.filter(member => assignmentMember(member) && member.accountId !== identity.actor.id)
              .map(rosterSubject),
            ...(policy.groups ?? []).filter(group => group.personIds.every(id =>
              members.some(member => member.personId === id && assignmentMember(member) && member.accountId !== identity.actor.id)))
              .map(group => ({ kind: 'group', id: group.id, label: group.id + ' (group)' })),
            ...externalSubjects(identity),
            ...workloadSubjects,
          ],
        } : {}),
        services: delegated, history: history(householdId),
        permissions: await Promise.all(members.flatMap(member => enabled.map(async descriptor => ({
          personId: member.personId, editable: editable(member, descriptor), action: descriptor.id,
          service: descriptor.resource.type === 'service' ? descriptor.resource.id : null,
          ...(descriptor.serviceId ? { serviceId: descriptor.serviceId, effects: descriptor.effects } : {}),
          ...await permission(member, descriptor),
          exceptions: personal.get(JSON.stringify([descriptor.id, member.personId])) ?? [],
        })))),
      };
    }, 'live', catalogAvailable);
  }

  const same = (left, right) => hash(left) === hash(right);

  function personalChange(policy, member, action, effect) {
    const id = 'personal.' + hash([policy.householdId ?? member.householdId, member.personId, action]);
    const previous = policy.grants.find(g => g.id === id);
    if (previous && (previous.mandatory || previous.resource || previous.scope !== 'household'
        || previous.action !== action || previous.grantee.kind !== 'person' || previous.grantee.id !== member.personId)) return null;
    const grants = policy.grants.filter(g => g.id !== id);
    if (effect !== 'inherit') grants.push({
      id, action, effect, grantee: { kind: 'person', id: member.personId }, scope: 'household', mandatory: false,
    });
    return { ...policy, grants };
  }

  const targetsFor = (identity, role, subject) => workloadSubject(subject)
    ? workloadTargets(identity, role, subject) : eligibleTargets(identity, role);

  // `*` also covers whatever is declared later, so only the owner puts it on a role or hands such a role to anyone.
  const mayGiveEverything = identity => identity.membership.roles.includes('owner');
  // Read from the role and its parents alone: the rest of a candidate is not yet checked when this is asked.
  const holdsEverything = (snapshot, roleId, seen = new Set()) => {
    const role = (snapshot.roles ?? []).find(row => row.id === roleId);
    if (!role || seen.has(roleId)) return false;
    seen.add(roleId);
    const own = (Array.isArray(role.patterns) ? role.patterns : []).some(entry => entry === '*' || entry?.pattern === '*');
    return own || (Array.isArray(role.parents) ? role.parents : []).some(parent => holdsEverything(snapshot, parent, seen));
  };

  async function prepareRoleChanges(identity, state, next) {
    const { householdId, policy, members, permission, resourceFor, explainFor } = state;
    const catalog = permissions(householdId);
    const roleChanges = describeRoleChanges(policy, next, catalog);
    const byAction = new Map(catalog.map(entry => [entry.id, entry]));
    const added = new Set(roleChanges.flatMap(row => [
      ...row.addedSources.map(source => source.action),
      ...row.addedFuture.flatMap(source => source.actions),
    ]));
    // Nobody gives more than they hold. Every other pattern is checked permission by permission.
    if (roleChanges.some(row => row.addedFuture.some(source => source.pattern === '*')) && !mayGiveEverything(identity)) return denied;
    for (const action of added) {
      if (!await canDelegate(identity, policy, byAction.get(action))) return denied;
    }
    const changes = new Map();
    for (const row of roleChanges) {
      const affected = new Set([
        ...[...row.addedSources, ...row.removedSources].map(source => source.action),
        ...[...row.addedFuture, ...row.removedFuture].flatMap(source => source.actions),
      ]);
      for (const assignment of next.assignments ?? []) {
        if (assignment.roleId !== row.roleId) continue;
        const { subject } = assignment;
        const targets = subject.kind === 'person' ? [subject.id]
          : subject.kind === 'account' ? members.filter(m => m.accountId === subject.id).map(m => m.personId)
            : subject.kind === 'group' ? next.groups.find(group => group.id === subject.id)?.personIds ?? [] : [];
        const people = targets.map(id => members.find(m => m.personId === id));
        const gains = row.addedSources.length > 0 || row.addedFuture.length > 0;
        let verifiedTarget;
        if (gains) {
          const role = assignmentRole(next, catalog, assignment.roleId);
          const added = new Set([...row.addedSources.map(source => source.action), ...row.addedFuture.flatMap(source => source.actions)]);
          const result = await assignmentTargets.verify(identity, policy, next, assignment, role, { added });
          if (result.status) return result;
          verifiedTarget = result.target;
        }
        if (!verifiedTarget && assignment.resource) {
          const role = assignmentRole(policy, catalog, assignment.roleId);
          if (role) verifiedTarget = (await targetsFor(identity, role, assignment.subject)).find(target => target.householdId === householdId
            && target.type === assignment.resource.type && target.id === assignment.resource.id
            && (!assignment.targetBinding || target.binding === assignment.targetBinding));
        }
        const recipients = people.filter(Boolean).map(member => ({ member, subject: { kind: 'person', id: member.personId } }));
        if (['device', 'service'].includes(subject.kind) || subject.kind === 'account' && !people.length) recipients.push({ subject });
        for (const action of affected) {
          const entry = byAction.get(action);
          if (!entry || assignment.resource && assignment.resource.type !== entry.resourceType) continue;
          const descriptor = state.enabled.find(item => item.id === action) ?? {
            id: action, resource: { type: entry.resourceType, id: null, householdId },
          };
          for (const recipient of recipients) {
            const resolved = recipient.member ? await resourceFor(recipient.member, descriptor) : descriptor.resource;
            const resource = assignment.resource && (resolved.type !== assignment.resource.type || resolved.id !== assignment.resource.id)
              ? { ...assignment.resource, householdId } : resolved;
            const target = verifiedTarget ?? resource;
            const explain = async snapshot => {
              const decision = recipient.member ? await permission(recipient.member, descriptor, snapshot, target)
                : await explainFor(subjectContext(householdId, recipient.subject, verifiedTarget), descriptor, snapshot, target);
              return assignment.resource && !verifiedTarget ? { ...decision, access: 'unavailable' } : decision;
            };
            const key = hash([recipient.subject, action, resource]);
            if (!changes.has(key)) changes.set(key, { subject: recipient.subject, action, resource: { type: target.type, id: target.id, householdId },
              before: await explain(policy), after: await explain(next) });
          }
        }
      }
    }
    return { roleChanges, changes: [...changes.values()] };
  }

  // Retained members retain their original pins, including a pin to a revoked account.
  async function prepareGroups(identity, state, next, { restore }) {
    const { policy, householdId, members } = state;
    const prior = new Map((policy.groups ?? []).map(group => [group.id, group]));
    const desired = new Map((next.groups ?? []).map(group => [group.id, group]));
    const groupChanges = [];
    const groupAssignments = new Map();
    const previous = new Map((policy.assignments ?? []).map(row => [row.id, row]));
    const withoutPins = row => {
      const { subjectMembers, ...rest } = row;
      return rest;
    };
    for (const id of new Set([...prior.keys(), ...desired.keys()])) {
      const before = prior.get(id), after = desired.get(id);
      if (same(before ?? null, after ?? null)) continue;
      if (after && (!isAccessIdentifier(id) || !Array.isArray(after.personIds)
          || Object.keys(after).some(key => !['id', 'personIds'].includes(key))
          || (!before && !restore && (!id.startsWith('policy.') || id.length === 'policy.'.length))
          || (!before && members.some(member => member.personId === id || member.groups?.includes(id))))) return denied;
      const added = (after?.personIds ?? []).filter(personId => !before?.personIds.includes(personId));
      if (added.length > 0 && !mayGiveEverything(identity) && (next.assignments ?? []).some(row => row.subject.kind === 'group'
          && row.subject.id === id && holdsEverything(next, row.roleId))) return denied;
      const removed = (before?.personIds ?? []).filter(personId => !after?.personIds.includes(personId));
      if (added.some(personId => !members.some(member => member.personId === personId && assignmentMember(member)))) return denied;
      groupChanges.push({ id, added, removed });
    }
    const assignments = [];
    for (const row of next.assignments ?? []) {
      const old = previous.get(row.id);
      const delta = row.subject.kind === 'group' && groupChanges.find(group => group.id === row.subject.id);
      if (!delta || !old || !same(withoutPins(old), withoutPins(row))) {
        assignments.push(row);
        continue;
      }
      let pins = old.subjectMembers?.filter(pin => !delta.removed.includes(pin.personId));
      let target;
      if (delta.added.length) {
        // Legacy unpinned rows need an explicit revoke and reassignment before
        // they can receive new people. Never silently pin existing accounts.
        if (!pins) return denied;
        const verified = await assignmentTargets.verify(identity, policy, next, old,
          assignmentRole({ ...next, assignments: [] }, permissions(householdId), old.roleId), { memberIds: delta.added });
        if (verified.status) return verified;
        pins = [...pins, ...verified.assignment.subjectMembers];
        target = verified.target;
      }
      if (restore && !same(pins ?? null, row.subjectMembers ?? null)) {
        // Historical roster order may differ, but account evidence must match.
        if (!pins || !row.subjectMembers || pins.length !== row.subjectMembers.length
            || pins.some(pin => !row.subjectMembers.some(other => same(pin, other)))) return denied;
      }
      assignments.push({ ...row, ...(pins ? { subjectMembers: pins } : {}) });
      groupAssignments.set(row.id, target);
    }
    const candidate = { ...next, assignments };
    validateRolePolicy(candidate, permissions(householdId));
    return { next: candidate, groupChanges, groupAssignments };
  }

  async function prepareAssignments(identity, state, next, { assignmentEdit, groupAssignments = new Map() }) {
    const { householdId, policy, members, permission, explainFor, resourceFor } = state;
    const catalog = permissions(householdId);
    const previous = new Map((policy.assignments ?? []).map(row => [row.id, row]));
    const desired = new Map((next.assignments ?? []).map(row => [row.id, row]));
    const changes = new Map();
    const assignmentChanges = [];
    const changed = [...new Set([...previous.keys(), ...desired.keys()])].filter(id =>
      !same(previous.get(id) ?? null, desired.get(id) ?? null) || groupAssignments.has(id));
    const verified = new Map();
    for (const id of changed) {
      const row = desired.get(id);
      if (!row) continue;
      if (groupAssignments.has(id)) {
        verified.set(id, groupAssignments.get(id));
        continue;
      }
      const old = previous.get(id);
      if (!mayGiveEverything(identity) && holdsEverything(next, row.roleId)) return denied;
      if (!assignmentEdit && old?.subject.kind === 'group' && row.subject.kind === 'group'
          && old.subject.id === row.subject.id && old.subjectMembers && row.subjectMembers
          && old.subjectMembers.some(pin => row.subjectMembers.some(other => other.personId === pin.personId && other.accountId !== pin.accountId))) return denied;
      const result = await assignmentTargets.verify(identity, policy, next, row, assignmentRole(next, catalog, row.roleId), { newGrant: assignmentEdit });
      if (result.status) return result;
      desired.set(id, result.assignment);
      verified.set(id, result.target);
    }
    const candidate = { ...next, assignments: [...desired.values()] };
    for (const id of changed) {
      const before = previous.get(id), after = desired.get(id);
      for (const [row, snapshot] of [[before, policy], [after, candidate]]) {
        if (!row) continue;
        const role = assignmentRole(snapshot, catalog, row.roleId);
        if (!role) continue;
        const target = !row.resource ? null : (row === after && verified.get(id))
          || (await targetsFor(identity, role, row.subject)).find(t => t.householdId === householdId && t.type === row.resource.type
              && t.id === row.resource.id && (!row.targetBinding || t.binding === row.targetBinding));
        const groupRecipients = row.subject.kind === 'group'
          ? snapshot.groups.find(group => group.id === row.subject.id)?.personIds ?? [] : [];
        const otherSnapshot = snapshot === policy ? candidate : policy;
        const otherMembers = otherSnapshot.groups?.find(group => group.id === row.subject.id)?.personIds ?? [];
        const recipients = row.subject.kind === 'group'
          ? groupRecipients.filter(id => !groupAssignments.has(row.id) || !otherMembers.includes(id)).map(id => ({ kind: 'person', id }))
          : [row.subject];
        for (const subject of recipients) {
          const member = members.find(m => subject.kind === 'person' ? m.personId === subject.id : subject.kind === 'account' && m.accountId === subject.id);
          const recipient = member ? { kind: 'person', id: member.personId } : subject;
          for (const entry of role.permissions) {
            const descriptor = state.enabled.find(item => item.id === entry.id) ?? { id: entry.id, resource: { type: entry.resourceType, id: null, householdId } };
            const resource = target ?? (row.resource ? { ...row.resource, householdId }
              : member ? await resourceFor(member, descriptor) : descriptor.resource);
            const key = hash([recipient, entry.id, resource.type, resource.id]);
            const explain = async snapshot => {
              const decision = member ? await permission(member, descriptor, snapshot, resource)
                : await explainFor(subjectContext(householdId, subject, target), descriptor, snapshot, resource);
              return row.resource && !target ? { ...decision, access: 'unavailable' } : decision;
            };
            changes.set(key, { subject: recipient, action: entry.id, resource: { type: resource.type, id: resource.id, householdId },
              before: await explain(policy), after: await explain(candidate) });
          }
        }
      }
      const project = row => row ? { id: row.id, roleId: row.roleId, subject: row.subject, resource: row.resource } : null;
      if (!groupAssignments.has(id)) assignmentChanges.push({ before: project(before), after: project(after) });
    }
    return { next: { ...next, assignments: [...desired.values()] }, assignmentChanges, changes: [...changes.values()] };
  }

  async function prepare(identity, candidate, state, catalogAvailable) {
    const { householdId, policy, members, enabled, permission, editable, resourceFor } = state;
    if (!candidate || candidate.householdId !== householdId
        || requireRecentProof(identity.session, 'grants.change', clock()) !== 'allow') return denied;
    const restore = candidate.kind === 'restore';
    const roleEdit = ['saveRole', 'retireRole'].includes(candidate.kind);
    const assignmentEdit = ['assign', 'revoke'].includes(candidate.kind);
    const groupEdit = candidate.kind === 'saveGroup';
    if ((roleEdit || assignmentEdit || groupEdit) && !catalogAvailable) return denied;
    let next = policy;
    let normalized;
    const edits = [];
    if (roleEdit) {
      next = applyRoleChange(policy, candidate, permissions(householdId));
      normalized = candidate;
    } else if (assignmentEdit) {
      next = assignmentTargets.apply(policy, candidate, permissions(householdId));
      if (!next) return denied;
      normalized = candidate;
    } else if (groupEdit) {
      const group = candidate.group;
      if (Object.keys(candidate).some(key => !['householdId', 'kind', 'group'].includes(key))
          || !group || Object.keys(group).some(key => !['id', 'personIds'].includes(key))
          || !isAccessIdentifier(group.id) || !Array.isArray(group.personIds)
          || !group.personIds.every(isAccessIdentifier)) return denied;
      const normalizedGroup = { id: group.id, personIds: [...new Set(group.personIds)] };
      next = { ...policy, groups: [...(policy.groups ?? []).filter(row => row.id !== group.id), normalizedGroup] };
      normalized = { householdId, kind: 'saveGroup', group: normalizedGroup };
    } else if (restore) {
      if (Object.keys(candidate).some(key => !['householdId', 'kind', 'sourceRevision'].includes(key))
          || !Number.isSafeInteger(candidate.sourceRevision) || candidate.sourceRevision < 0) return denied;
      normalized = { householdId, kind: 'restore', sourceRevision: candidate.sourceRevision };
      const snapshot = policies.recoverySnapshot?.(householdId, candidate.sourceRevision);
      if (!snapshot) return stale;
      // Validate every restored field using its current authoring authority.
      if (['bindings', 'groupProfiles'].some(field => !same(policy[field] ?? [], snapshot[field] ?? []))) return denied;
      if (!same(policy.groups ?? [], snapshot.groups ?? [])) {
        if (!catalogAvailable) return denied;
        next = { ...next, groups: snapshot.groups };
      }
      if (!same(policy.roles ?? [], snapshot.roles ?? [])) {
        if (!catalogAvailable) return denied;
        next = { ...next, roles: snapshot.roles };
      }
      if (!same(policy.assignments ?? [], snapshot.assignments ?? [])) {
        if (!catalogAvailable) return denied;
        next = { ...next, assignments: snapshot.assignments };
      }
      const old = new Map(policy.grants.map(g => [g.id, g]));
      const wanted = new Map(snapshot.grants.map(g => [g.id, g]));
      for (const id of new Set([...old.keys(), ...wanted.keys()])) {
        const before = old.get(id), after = wanted.get(id);
        if (same(before ?? null, after ?? null)) continue;
        const grant = after ?? before;
        if ([before, after].some(g => g && (g.mandatory || g.resource || g.scope !== 'household' || g.grantee.kind !== 'person'
            || g.id !== 'personal.' + hash([householdId, g.grantee.id, g.action])))) return denied;
        edits.push({ personId: grant.grantee.id, action: grant.action, effect: after?.effect ?? 'inherit' });
      }
    } else {
      if (Object.keys(candidate).some(key => !['householdId', 'personId', 'action', 'effect'].includes(key))) return denied;
      const { personId, action, effect } = candidate;
      normalized = { householdId, personId, action, effect };
      edits.push({ personId, action, effect });
    }
    const affected = [];
    for (const { personId, action, effect } of edits) {
      const member = members.find(m => m.personId === personId);
      const descriptor = enabled.find(row => row.id === action);
      if (!member || !editable(member, descriptor) || !['allow', 'deny', 'inherit'].includes(effect)) return denied;
      next = personalChange(next, member, action, effect);
      if (!next) return denied;
      affected.push({ member, descriptor });
    }
    const changes = [];
    for (const { member, descriptor } of affected) {
      const resource = await resourceFor(member, descriptor);
      changes.push({ subject: { kind: 'person', id: member.personId }, action: descriptor.id, resource,
        before: await permission(member, descriptor, policy, resource), after: await permission(member, descriptor, next, resource) });
    }
    const groupResult = groupEdit || !same(policy.groups ?? [], next.groups ?? [])
      ? await prepareGroups(identity, state, next, { restore }) : null;
    if (groupResult?.status) return groupResult;
    if (groupResult) next = groupResult.next;
    const assignmentResult = assignmentEdit || groupResult || !same(policy.assignments ?? [], next.assignments ?? [])
      ? await prepareAssignments(identity, state, next, { assignmentEdit: candidate.kind === 'assign', groupAssignments: groupResult?.groupAssignments }) : null;
    if (assignmentResult?.status) return assignmentResult;
    if (assignmentResult) {
      next = assignmentResult.next;
      changes.push(...assignmentResult.changes);
    }
    const roleResult = roleEdit || !same(policy.roles ?? [], next.roles ?? []) ? await prepareRoleChanges(identity, state, next) : null;
    if (roleResult?.status) return roleResult;
    if (roleResult) changes.push(...roleResult.changes);
    const diff = restore ? { kind: 'restore', sourceRevision: candidate.sourceRevision }
      : roleEdit || assignmentEdit || groupEdit ? { kind: candidate.kind } : { personId: candidate.personId, action: candidate.action, effect: candidate.effect, before: changes[0].before, after: changes[0].after };
    if (groupResult) diff.groupChanges = groupResult.groupChanges;
    if (roleResult) diff.roleChanges = roleResult.roleChanges;
    if (assignmentResult) diff.assignmentChanges = assignmentResult.assignmentChanges;
    return { normalized, next, diff, changes };
  }

  function change(identity, candidate, revision, expectedDigest, catalogAvailable = true) {
    return review(identity, 'grants.change', async state => {
      const { householdId, policy, version, trace } = state;
      if (revision !== policy.revision) return stale;
      if (requireRecentProof(identity.session, 'grants.change', clock()) !== 'allow') return denied;
      if (expectedDigest !== undefined && pending.get(expectedDigest)?.version !== version) return stale;
      const prepared = await prepare(identity, candidate, state, catalogAvailable);
      if (prepared.status) return expectedDigest !== undefined && ['assign', 'revoke', 'restore', 'saveRole', 'saveGroup'].includes(candidate?.kind) && prepared.status === 403 ? stale : prepared;
      const { normalized, next, diff, changes } = prepared;
      const roleActions = (diff.roleChanges ?? []).flatMap(row => [
        ...[...row.addedSources, ...row.removedSources].map(source => source.action),
        ...[...row.addedFuture, ...row.removedFuture].flatMap(source => source.actions),
      ]);
      const actor = { realActor: identity.actor.id, effectiveActor: identity.actor.id };
      const digest = hash([actor, identity.session.id, householdId, version, normalized, next, changes]);
      if (expectedDigest === undefined) {
        if (reviewState(householdId).version !== version) return stale;
        if (pending.size >= 256) pending.delete(pending.keys().next().value);
        pending.set(digest, { candidate: normalized, version });
        return { digest, diff, changes };
      }
      if (digest !== expectedDigest) return stale;
      // Explanation can await proof and domain lookups. Reauthorize at the
      // actual write boundary and reject any changed policy or directory.
      return accessService.runAuthorized({
        ctx: { ...identity, surface: 'browser' }, action: 'grants.change',
        resource: { type: 'policy', id: householdId, householdId }, revalidate: () => current(identity), telemetryTrace: trace,
      }, () => {
        if (reviewState(householdId).version !== version) return stale;
        if (requireRecentProof(identity.session, 'grants.change', clock()) !== 'allow') return denied;
        const receipt = audit({ householdId, ...actor, action: 'grants.change', effect: 'allow', reason: 'granted', policyRevision: revision });
        if (typeof receipt !== 'string' || !receipt) return denied;
        if (current(identity) !== true || requireRecentProof(identity.session, 'grants.change', clock()) !== 'allow') return denied;
        if (reviewState(householdId).version !== version) return stale;
        const updated = policies.activate(householdId, revision, next, {
          receipt, at: clock(), ...actor,
          subjects: [...new Map([
            ...changes.map(row => row.subject),
            ...(diff.groupChanges ?? []).flatMap(row => [...row.added, ...row.removed].map(id => ({ kind: 'person', id }))),
            ...(diff.assignmentChanges ?? []).flatMap(row => [row.before?.subject, row.after?.subject].filter(Boolean)),
          ].map(subject => [hash(subject), subject])).values()],
          actions: [...new Set([...changes.map(row => row.action), ...roleActions])],
          scopes: changes.map(({ action, resource }) => ({ action, resource })),
          ...(normalized.kind === 'restore' ? { sourceRevision: normalized.sourceRevision } : {}),
        });
        pending.delete(digest);
        return { revision: updated.revision };
      });
    }, expectedDigest === undefined ? 'simulation' : 'live', catalogAvailable);
  }

  return {
    inspect,
    history: (identity, query = {}) => authorized(identity, 'admin.enter', () => {
      const { kind, id } = query;
      const fields = Object.keys(query);
      const filtered = fields.length > 0;
      if (filtered && (fields.length !== 2 || !['person', 'role', 'group', 'screen', 'permission'].includes(kind) || !isAccessIdentifier(id))) {
        return { status: 400, code: 'invalid_history_filter' };
      }
      const { householdId } = identity;
      const policy = policies.read(householdId);
      if (kind === 'group' && !policy.groups?.some(group => group.id === id)) return { status: 404, code: 'not_found' };
      const rows = history(householdId, policy);
      return {
        revision: policy.revision,
        history: !filtered ? rows : rows.filter(row => kind === 'permission' ? row.actions?.includes(id)
          : row.entities.some(entity => entity.kind === kind && entity.id === id)),
      };
    }),
    effective,
    coverage,
    targets: (identity, roleId, dispatch) => authorized(identity, 'admin.enter', async () => {
      const policy = policies.readForDecision(identity.householdId);
      const role = assignmentRole(policy, permissions(identity.householdId), roleId);
      if (!role) return denied;
      const targets = await assignmentTargets.targets(identity, policy, role);
      return { targets: targets.map(({ type, id, label }) => ({ type, id, label })) };
    }, dispatch),
    catalog: (identity, dispatch) => authorized(identity, 'admin.enter', () => {
      const catalog = permissions(identity.householdId);
      return {
        roleCatalogVersion: hash(catalog),
        permissions: catalog.map(entry => ({ ...entry, path: permissionPath(entry) })),
      };
    }, dispatch),
    preview: (identity, candidate, revision, { catalogAvailable = true } = {}) => change(identity, candidate, revision, undefined, catalogAvailable),
    activate: (identity, digest, revision, { catalogAvailable = true } = {}) => change(identity, pending.get(digest)?.candidate, revision, digest ?? null, catalogAvailable),
  };
}
