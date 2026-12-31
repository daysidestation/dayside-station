import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { adminPrerequisites, readContractManifests } from '#composition/access/accessModelSources.mjs';
import { operationCoverage, outcomeOf, unknown } from '../../__capabilities/iam/server/application/AccessCoverage.mjs';
import { createDecisionProjection } from '../../__capabilities/iam/server/application/Administration.mjs';
import { createAccessModel } from '../../__capabilities/iam/server/public.mjs';
import { permissionMatrix } from './permission-matrix.mjs';

const householdId = 'fixture';
const revision = 7;
const roles = ['wildcard', 'read', 'write', 'inherited'].map(id => ({
  id, name: id, direct: [], parents: id === 'inherited' ? ['admin'] : [],
  patterns: id === 'inherited' ? [] : [id === 'wildcard' ? '*' : { pattern: '*', effects: [id] }],
}));

function fixture(permissions, spec) {
  const { role = 'member', kind = 'account', membership = role, surface = 'browser' } = spec;
  const actor = { kind, id: 'actor' };
  const member = { accountId: actor.id, personId: 'self', householdId, active: !spec.inactive,
    roles: [roles.some(r => r.id === membership) ? 'member' : membership], ageClass: 'adult' };
  const assignments = roles.some(r => r.id === role)
    ? [{ id: 'assignment', roleId: role, subject: actor, resource: null }] : [];
  const grants = (spec.grants ?? []).map(action => ({
    action, id: 'fixture-grant', effect: 'allow', grantee: actor, scope: spec.boundTarget ? 'resource' : 'household',
    resource: spec.boundTarget ? { type: permissions.get(action).resourceType, id: spec.boundTarget } : null,
  }));
  if (spec.deny) grants.push({ action: spec.deny, id: 'restriction', effect: 'deny',
    grantee: actor, scope: 'household', resource: null, mandatory: true });
  const policy = { revision, householdId, roles, assignments, grants };
  const system = { revision, householdId: null, grants: [{ action: 'installation.devices.read', id: 'system-grant',
    effect: 'allow', scope: 'system', resource: null, grantee: { kind: 'role', id: 'operator' } }] };
  const catalog = { action: id => permissions.get(id), permissions: () => [...permissions.values()] };
  const access = new AccessService({
    catalog, audit: () => true, clock: () => 1,
    policies: { read: scope => scope === null ? system : policy },
    installationAuthority: { rolesFor: () => spec.operator ? ['operator'] : [] },
    memberships: { forAccount: () => member, member: (_, personId) => ({ ...member, personId }) },
  });
  const ctx = { actor, householdId, surface, credentialGrants: spec.uncredentialed ? [] : grants,
    evidence: spec.noProof ? [] : [{ kind: kind === 'account' ? 'session' : kind, expiresAt: 10 }] };
  if (spec.noContext) delete ctx.surface;
  return { ctx, access, project: createDecisionProjection(access) };
}

export function* scenarios(matrix, permissions = new Map(matrix.permissions.map(p => [p.id, p]))) {
  for (const op of matrix.operations.filter(op => op.secondary.length)) {
    // All mandatory checks run even when a different check would already refuse the operation.
    yield { name: 'member', id: op.id, expected: 'deny', tag_lookup: true };
    if (permissions.get(op.primary).selected.wildcard && op.secondary.some(s => s.id === 'admin.enter')) {
      for (const membership of ['member', 'admin']) yield {
        name: 'wildcard-' + membership, id: op.id, role: 'wildcard', membership,
        expected: membership === 'admin' ? 'allow' : 'deny', tag_lookup: true,
      };
    }
  }
  for (const role of ['owner', 'admin', 'member', 'inherited', 'read', 'write']) {
    for (const owner of ['self', 'other']) {
      for (const variant of ['read', 'map']) {
        const allowed = owner === 'self' && (['owner', 'admin', 'inherited'].includes(role)
          || (variant === 'read' && role === 'read'));
        yield { id: 'nfc.admin~' + variant, name: role + '-' + owner, role, owner, expected: allowed ? 'allow' : 'deny' };
      }
    }
  }
  yield { id: 'nfc.taps', name: 'without-lookup', tag_lookup: false, expected: 'allow' };
  yield { id: 'nfc.taps', name: 'unknown-lookup', expected: 'indeterminate' };
  const read = { id: 'nfc.admin~read', role: 'admin' };
  for (const boundTarget of ['target', 'another']) yield {
    id: read.id, name: 'bound-' + boundTarget, grants: ['nfc.tags.read'], boundTarget,
    expected: boundTarget === 'target' ? 'allow' : 'deny',
  };
  yield { ...read, name: 'inactive', inactive: true, expected: 'deny' };
  yield { ...read, name: 'no-session', noProof: true, expected: 'indeterminate', enforcement: 'deny' };
  yield { ...read, name: 'no-context', noContext: true, expected: 'indeterminate' };
  yield { ...read, name: 'no-target', noTarget: true, expected: 'indeterminate' };
  yield { ...read, name: 'foreign', foreign: true, expected: 'deny' };
  yield { ...read, name: 'surface', surface: 'job', expected: 'deny' };
  yield { ...read, name: 'restriction', deny: 'nfc.tags.read', expected: 'deny' };
  yield { id: 'iam.catalog.list', name: 'wrong-caller', kind: 'device', grants: ['admin.enter'], expected: 'deny' };
  yield { id: 'admin.household.members.by-username.delete', name: 'owner-only', role: 'admin',
    grants: ['admin.profile.write'], expected: 'deny' };
  for (const owner of ['self', 'other']) yield { id: 'socket.upgrade.ws', name: owner, owner,
    grants: ['access.sessions.self'], expected: owner === 'self' ? 'allow' : 'deny' };
  for (const uncredentialed of [false, true]) {
    const expected = uncredentialed ? 'deny' : 'allow';
    const name = uncredentialed ? 'missing-credential-grant' : 'credential';
    yield { id: 'trigger.fire.get', name: 'screen-' + name, kind: 'device', surface: 'kiosk',
      grants: ['trigger.read'], uncredentialed, expected };
    yield { id: 'job.ambient-tv', name: 'service-' + name, kind: 'service', surface: 'job',
      grants: ['job.run'], uncredentialed, expected };
  }
  for (const operator of [true, false]) yield { id: 'admin.household.devices.get', role: 'admin',
    name: operator ? 'installation' : 'household-only', operator, expected: operator ? 'allow' : 'deny' };
}

export function decisionDimensions(permission) {
  if (!permission) return {};
  const personal = permission.scope === 'person' || permission.relationship;
  return {
    role: permission.callerKinds.includes('account') ? ['owner', 'admin', 'member'].filter(role => role in permission.selected) : [],
    caller: permission.callerKinds, target: personal ? ['self', 'other'] : ['resource'],
  };
}

export function* comparisonContexts(p) {
  const dimensions = decisionDimensions(p);
  for (const caller of dimensions.caller) {
    const preferred = { account: 'browser', anonymous: 'browser', device: 'kiosk', service: 'service' }[caller];
    const surface = p.surfaces.includes(preferred) ? preferred : p.surfaces[0];
    const proof = { account: 'session', anonymous: 'open', device: 'device', service: 'service' }[caller];
    for (const role of caller === 'account' ? dimensions.role : [null]) {
      for (const target of dimensions.target) {
        const ownerId = target === 'resource' ? null : target;
        const id = p.id === 'admin.enter' ? 'admin' : p.resourceType === 'household' ? householdId : 'target-' + target;
        const resource = { type: p.resourceType, id, householdId: p.scope === 'system' ? null : householdId, ownerId };
        yield { caller, role, surface, proof, target, resource };
      }
    }
  }
}

// Only definitive policy answers count. Two invalid requests can agree too.
export function comparisonStatus({ enforcement, explanation, access, conditional }) {
  if (!enforcement || !explanation) return 'incomplete';
  if (enforcement.effect !== explanation.effect || enforcement.reason !== explanation.reason
      || enforcement.policyRevision !== explanation.policyRevision) return 'mismatch';
  const reasons = { allow: ['granted'], deny: ['forbidden', 'explicit_denial'], challenge: ['approval_required'] };
  if (conditional !== false || enforcement.policyRevision !== revision
      || !reasons[enforcement.effect]?.includes(enforcement.reason)) return 'incomplete';
  return access === { allow: 'allowed', deny: 'denied', challenge: 'conditional' }[enforcement.effect]
    ? 'agreement' : 'mismatch';
}

export async function comparePrimary(p, context) {
  const { caller, role, surface, proof, resource } = context;
  if (!surface || !proof || !p.proof.includes(proof)) return { context, status: 'unsupported' };
  const actor = { kind: caller, id: caller + '-actor' };
  const member = { accountId: 'account-actor', personId: 'self', householdId, active: true,
    roles: [role ?? 'member'], ageClass: 'adult' };
  const target = { type: resource.type, id: resource.id };
  const workload = caller === 'device' || caller === 'service';
  const grant = { action: p.id, id: 'credential', effect: 'allow', grantee: actor,
    scope: p.scope === 'system' ? 'system' : 'resource', resource: target };
  const grants = workload ? [grant] : [];
  const ctx = { actor, householdId, surface, evidence: proof === 'open' ? [] : [{ kind: proof, expiresAt: 10 }] };
  if (workload) ctx.credentialGrants = [grant];
  if (caller === 'device' && p.relationship === 'device-owner') {
    ctx.deviceOwner = { accountId: member.accountId, personId: member.personId };
    grants.push({ ...grant, grantee: { kind: 'account', id: member.accountId }, id: 'owner' });
  }
  if (caller === 'device' && p.relationship === 'subject') {
    ctx.delegation = { householdId, actor, personId: member.personId, actions: [p.id], expiresAt: 10 };
  }
  // Household roles never confer installation authority. A system review
  // sees the account without operator rights, just like enforcement.
  if (caller === 'account') ctx.membership = member;
  const policy = { householdId: resource.householdId, revision, grants };
  const service = new AccessService({
    // Built-in defaults are per permission. Avoid expanding hundreds of
    // unrelated actions for every decision. No custom roles in this fixture.
    catalog: { action: id => id === p.id ? p : undefined, permissions: () => [p] },
    audit: () => true, clock: () => 1, policies: { read: () => policy },
    installationAuthority: { rolesFor: () => [] },
    memberships: { forAccount: (_, id) => id === member.accountId ? member : null,
      member: (_, personId) => personId === 'self' ? member : { ...member, personId, accountId: 'other-account' } },
  });
  const enforcement = await service.authorize(ctx, p.id, resource);
  const { access, effective } = await createDecisionProjection(service)(ctx, p, undefined, resource);
  const { effect, reason, policyRevision, conditional } = effective;
  const observation = { context, enforcement, explanation: { effect, reason, policyRevision }, access, conditional };
  return { ...observation, status: comparisonStatus(observation) };
}

function combine(checks) {
  return ['deny', 'indeterminate', 'challenge', 'allow'].find(effect => checks.some(row => row.actual === effect));
}

export async function decisionParity(manifests = readContractManifests()) {
  const matrix = permissionMatrix(manifests);
  const permissions = new Map(matrix.permissions.map(p => [p.id, p]));
  const operations = new Map(matrix.operations.map(op => [op.id, op]));
  const model = createAccessModel({ manifests, alsoNeeds: adminPrerequisites(),
    policy: { householdId, grants: [] }, roster: { members: [{ personId: 'self', active: true }] } });
  const requirements = new Map(model.coverageSubject('person', 'self').requirements.map(row => [row.id, row]));
  const results = [];
  const issues = [...matrix.issues];
  for (const spec of scenarios(matrix, permissions)) {
    const testId = spec.id + '/' + spec.name;
    const operation = operations.get(spec.id);
    const admin = model.operation(spec.id);
    if (!operation || !admin) {
      issues.push({ testId, code: 'missing-operation' });
      continue;
    }
    const { ctx, access, project } = fixture(permissions, spec);
    const checks = [];
    const adminAnswers = new Map();
    const requirement = requirements.get(spec.id) ?? { id: admin.id, needs: [admin.action] };
    const facts = { tag_lookup: spec.tag_lookup };
    const needs = [{ id: operation.primary, source: 'primary' }, ...operation.secondary];
    if (requirement.needs.length !== needs.length || needs.some(need => !requirement.needs.includes(need.id)
          || (requirement.conditions?.[need.id] ?? null) !== (need.condition ?? null))
        || admin.action !== operation.primary || admin.alsoNeeds.length !== operation.secondary.length
        || operation.secondary.some(s => !admin.alsoNeeds.includes(s.id)
          || (admin.additionalActionConditions?.[s.id] ?? null) !== s.condition)) {
      issues.push({ testId, code: 'admin-requirements' });
    }
    for (const need of needs) {
      const p = permissions.get(need.id);
      const selectedRole = spec.kind ? null : spec.role === 'inherited' ? 'inherit-admin' : spec.role ?? 'member';
      const selection = selectedRole && p.selected[selectedRole];
      const check = { ...need, selectedRole, selection, effects: p.effects };
      const resource = spec.noTarget ? null : { type: p.resourceType, id: p.id === 'admin.enter' ? 'admin' : 'target',
        householdId: p.scope === 'system' ? null : spec.foreign ? 'foreign' : householdId,
        ownerId: p.relationship || p.scope === 'person' ? spec.owner ?? 'self' : null };
      const projection = await project(ctx, p, undefined, resource);
      const effective = projection.effective;
      // Admin projects every permission even if this request will skip a check.
      const answer = effective.conditional ? unknown('context_unverified') : outcomeOf(effective, p);
      adminAnswers.set(p.id, { id: p.id, ...answer });
      if (need.condition && spec[need.condition] !== true) {
        const status = spec[need.condition] === false ? 'skipped' : 'indeterminate';
        checks.push({ ...check, actual: status, permission: answer.status, rule: need.condition });
        continue;
      }
      const decision = spec.noTarget || spec.noContext ? null : await access.authorize(ctx, p.id, resource);
      const actual = !decision || decision.effect === 'unavailable' || (spec.noProof && decision.reason === 'unauthenticated')
        ? 'indeterminate' : decision.effect;
      const explanation = effective.conditional || projection.access === 'unavailable' ? 'indeterminate'
        : { allowed: 'allow', denied: 'deny', conditional: 'challenge' }[projection.access];
      checks.push({ ...check, resource, actual, explanation, enforcement: decision, rule: effective.reason,
        origin: effective.sources, roles: effective.roleSources.map(r => r.roleId),
        grant: projection.effect, policyRevision: effective.policyRevision });
      if (actual !== explanation || (decision && (decision.reason !== effective.reason
          || decision.policyRevision !== effective.policyRevision || (spec.enforcement && decision.effect !== spec.enforcement)))) {
        issues.push({ testId, action: p.id, code: 'decision-mismatch' });
      }
    }
    const actual = combine(checks);
    const joint = operationCoverage(requirement, adminAnswers, facts);
    const explanation = { covered: 'allow', not_covered: 'deny', unknown: 'indeterminate', depends: 'challenge' }[joint.status];
    const blocker = actual === 'allow' ? null : checks.find(row => row.actual === actual)?.id;
    if (actual !== spec.expected || actual !== explanation || (spec.name === 'wildcard-member' && blocker !== 'admin.enter')) {
      issues.push({ testId, code: 'unexpected-result', actual, explanation, expected: spec.expected, blocker });
    }
    results.push({ testId, ...spec, actual, explanation, blocker, joint, checks });
  }
  const comparisons = [];
  for (const { id, primary } of matrix.operations) {
    const p = permissions.get(primary);
    const observations = [];
    if (p) for (const context of comparisonContexts(p)) {
      const observation = await comparePrimary(p, context);
      observations.push(observation);
      if (observation.status !== 'agreement') issues.push({ id, code: 'comparison-' + observation.status, context });
    }
    if (!observations.length) issues.push({ id, code: 'missing-comparison' });
    comparisons.push({ id, primary, observations });
  }
  return { assembly: 'declared', policyRevision: revision, issues, results, comparisons };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const report = await decisionParity();
  console.log(JSON.stringify({ revision: git('rev-parse', 'HEAD'), dirty: Boolean(git('status', '--porcelain')), ...report }));
  if (report.issues.length) process.exitCode = 1;
}
