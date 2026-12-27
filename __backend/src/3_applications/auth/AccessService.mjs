import { currentRequestContext } from '#system/runtime/requestContext.mjs';
import { currentReview, runReview } from '#system/runtime/reviewScope.mjs';
import { AccessTelemetry } from './AccessTelemetry.mjs';
import { resolveGrants, expandRoleGrants, rolePermissions, isCurrentExplorerAssumption, usedCapabilities } from '../../../../__capabilities/iam/server/public.mjs';
import { checkPolicies } from '../../../../__capabilities/authorization/server/public.mjs';
import { decideAccess } from '#domains/access/services/AccessPolicy.mjs';
import { AccessDecision } from '#domains/access/value-objects/AccessDecision.mjs';
import { ResourceRef } from '#domains/access/value-objects/ResourceRef.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { EntityNotFoundError } from '#domains/core/errors/index.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';

const isBiometric = kind => typeof kind === 'string' && kind.startsWith('biometric_');
const scopeFor = (action, ctx) => action.scope === 'system' ? null : ctx.householdId;
const makeDecision = (effect, reason, policyRevision = null) => new AccessDecision({ effect, reason, policyRevision });

function requireAllowed(decision) {
  try {
    enforceDecision(decision);
  } catch (error) {
    error.accessDecision = decision;
    throw error;
  }
}

function enforceDecision(decision) {
  if (decision.effect === 'allow') return;
  if (decision.reason === 'foreign_resource') throw new EntityNotFoundError('Resource', 'unresolved');
  if (decision.effect === 'unavailable') {
    throw new InfrastructureError('Access service unavailable', { code: decision.reason });
  }
  const visible = ['unauthenticated', 'approval_required', 'stale_revision', 'strong_sign_in_required'];
  const code = visible.includes(decision.reason) ? decision.reason : 'forbidden';
  throw new ApplicationError('Access refused', { code });
}

function participantPerson(participant) {
  const person = participant.person ?? participant;
  return person.kind === 'user' ? person.id : null;
}

function audienceFor(projection, ctx) {
  if (projection.audience === 'room') return Object.freeze({ kind: 'room', roomId: ctx.roomId ?? null });
  if (projection.audience === 'participants') {
    return Object.freeze({
      kind: 'participants',
      activityId: ctx.activity?.id ?? null,
      participantPersonIds: Object.freeze((ctx.participants ?? []).map(participantPerson).filter(Boolean)),
    });
  }
  return Object.freeze({ kind: 'actor' });
}

export class AccessService {
  /** Set only in a synthetic installation (syntheticFence.mjs). */
  harness = null;
  constructor({ audit, catalog, policies, memberships, clock, logger, approvals = null, domains = {}, strongSignIn = null, selectPolicy = null, installationAuthority = null, monotonicClock, telemetry = new AccessTelemetry({ logger, catalog, monotonicClock }) }) {
    Object.assign(this, { audit, catalog, policies, memberships, clock, logger, approvals, domains, strongSignIn, selectPolicy, installationAuthority, telemetry });
  }

  #decide(ctx, action, resource, policy, selected = this.selectPolicy?.({ operation: action.id }), grants = null, reviewWithoutSession = false) {
    // The staged rollout chooses an evaluator per household operation. A test run is not part of it.
    const direct = this.harness?.runFor(ctx)?.persona === false;
    if (this.selectPolicy && !selected && !direct) return makeDecision('unavailable', 'policy_adapter_unavailable');
    return decideAccess(ctx, action, resource, policy, selected?.evaluator, grants ?? this.#grantResolver(ctx, policy), reviewWithoutSession);
  }

  // A test run acts through its own grants and an otherwise empty policy, so the
  // household's rules neither widen nor narrow it.
  #harnessResolver(run, seen) {
    return (context, action, resource, snapshot, evaluator) => {
      const grants = this.harness.grants(run, action, rolePermissions(this.catalog), context.actor);
      const policy = { householdId: resource.householdId, revision: snapshot.revision, grants: [] };
      const result = resolveGrants(context, action, resource, policy, evaluator, grants);
      if (seen) seen.sources = result.sources;
      return result;
    };
  }

  /** What a run's added roles allow this persona, when its own access does not. */
  #decideFenced(ctx, action, resource, policy) {
    const run = this.harness?.runFor(ctx);
    if (!run?.persona || !run.held.length) return null;
    const seen = {};
    const decision = decideAccess(ctx, action, resource, policy, 'candidate', this.#harnessResolver(run, seen), false, true);
    return decision.effect === 'allow' ? { decision, capability: usedCapabilities(seen.sources) } : null;
  }

  // Explaining many permissions for one member expands the same roles each time.
  // A workload's grants also depend on its credential, so those are not shared.
  #expandRoles(policy, ctx, roleId, review) {
    const expand = () => expandRoleGrants(policy, rolePermissions(this.catalog), ctx, roleId);
    if (!review || ctx.actor?.kind !== 'account' || ctx.credentialGrants) return expand();
    if (!review.has(policy)) review.set(policy, new Map());
    const known = review.get(policy);
    const key = JSON.stringify([ctx.householdId, ctx.actor.id, ctx.membership?.personId ?? null, ctx.membership?.revision ?? null, roleId]);
    if (!known.has(key)) known.set(key, expand());
    return known.get(key);
  }

  // A grant only ever applies to the action it names, so a review sorts the rows by action once.
  #grantsFor(actionId, rows, review) {
    if (!review.has(rows)) {
      const byAction = new Map();
      for (const row of rows) {
        if (byAction.has(row.action)) byAction.get(row.action).push(row); else byAction.set(row.action, [row]);
      }
      review.set(rows, byAction);
    }
    return review.get(rows).get(actionId) ?? [];
  }

  #grantResolver(ctx, policy, roleId = null, review = null) {
    const run = this.harness?.runFor(ctx);
    if (run && !run.persona) return this.#harnessResolver(run);
    const assumed = ctx.assumption;
    if (assumed) {
      const deny = () => ({ effect: 'deny', reason: 'forbidden', sources: [] });
      if (!isCurrentExplorerAssumption(assumed) || !Array.isArray(policy?.grants)) return deny;
      const scoped = { ...policy, grants: policy.grants.filter(row => row.effect === 'deny'
        || (row.grantee.kind === 'role' && row.grantee.id === assumed.roleId)) };
      const inherited = expandRoleGrants(scoped, rolePermissions(this.catalog), ctx, assumed.roleId);
      return (context, action, resource, _snapshot, evaluator) => {
        if (!isCurrentExplorerAssumption(assumed) || assumed.revision !== policy.revision || assumed.expiresAt <= context.now || !assumed.actions.includes(action.id)
            || !['type', 'id', 'householdId', 'ownerId', 'binding'].every(key => (resource[key] ?? null) === (assumed.resource[key] ?? null))) {
          return deny();
        }
        return resolveGrants(context, action, resource, scoped, evaluator, inherited, assumed.roleId);
      };
    }
    const inherited = policy ? this.#expandRoles(policy, ctx, roleId, review) : [];
    return (context, action, resource, snapshot, evaluator) => {
      // Only a review has sorted rows. A policy without a list of grants goes on as it is, to be refused.
      const sorted = review && Array.isArray(snapshot?.grants);
      const rows = sorted ? { ...snapshot, grants: this.#grantsFor(action.id, snapshot.grants, review) } : snapshot;
      return resolveGrants(context, action, resource, rows, evaluator, sorted ? this.#grantsFor(action.id, inherited, review) : inherited, roleId);
    };
  }

  async #evaluate(context, actionId, requestedResource, operationId = null, explanation = null) {
    const action = this.catalog.action(actionId);
    if (!action) return { decision: makeDecision('deny', 'unknown_action') };
    if (!requestedResource) return { action, decision: makeDecision('deny', 'foreign_resource') };
    let resource;
    let incomplete = false;
    try {
      resource = requestedResource instanceof ResourceRef ? requestedResource : new ResourceRef(requestedResource);
    } catch (error) {
      if (!explanation || error.code !== 'invalid_access_resource') throw error;
      // Review may supply a resource type before a verified target has been resolved.
      resource = requestedResource;
      incomplete = true;
    }
    const scope = scopeFor(action, context);
    if (scope !== resource.householdId || (action.scope !== 'system' && !scope)) {
      return { action, resource, decision: makeDecision('deny', 'foreign_resource') };
    }

    const now = this.clock();
    const evidence = (context.evidence ?? []).filter(item => !isBiometric(item.kind)
      && (item.kind !== 'self_claim' || !resource.ownerId
        || context.participants?.some(person => participantPerson(person) === resource.ownerId)));
    const input = { action, resource, operationId, approvalId: context.approval ?? null };
    const working = { ...context, now, evidence, membership: null, installationRoles: [], availableProofs: [] };
    const result = { action, resource, ctx: working, scope, input };
    if (explanation) {
      const baseProof = { account: 'session', device: 'device', service: 'service' }[working.actor?.kind];
      result.conditional = incomplete || !working.actor?.id || !working.surface
        || (action.scope === 'person' && !resource.ownerId)
        || Boolean(baseProof && !working.evidence.some(item => item.kind === baseProof
          && Number.isFinite(item.expiresAt) && item.expiresAt > now));
    }
    const reviewWithoutSession = Boolean(result.conditional && !incomplete
      && (action.scope !== 'person' || resource.ownerId)
      && working.actor?.kind === 'account' && working.actor.id && working.surface);
    let policy;
    try {
      if (context.actor?.kind === 'account' && context.actor.id) {
        if (scope !== null) working.membership = this.memberships.forAccount(scope, context.actor.id);
        else working.installationRoles = this.installationAuthority?.rolesFor(context.actor.id) ?? [];
      }
      if (action.relationship === 'device-owner' && context.actor?.kind === 'device' && context.deviceOwner?.accountId) {
        working.membership = this.memberships.forAccount(scope, context.deviceOwner.accountId);
      }
      policy = explanation?.policy ?? (this.policies.readForDecision ? this.policies.readForDecision(scope) : this.policies.read(scope));
      const review = explanation ? currentReview() : null;
      const selected = this.selectPolicy?.({ operation: action.id, review }) ?? null;
      let grants = this.#grantResolver(working, policy, explanation?.roleId, review);
      // Capture the selected grant result even where a prior caller/proof check refuses access.
      // Treat it as a grant summary only, and use this same result if IAM reaches grant resolution.
      if (explanation && working.actor?.id && (!this.selectPolicy || selected) && Array.isArray(policy?.grants)) {
        result.matchedGrants = grants(working, action, resource, policy, selected?.evaluator);
        grants = () => result.matchedGrants;
      }
      if (incomplete) return { ...result, decision: makeDecision('deny', 'foreign_resource', policy?.revision) };
      if (this.approvals?.inspect && this.approvals?.consume) working.availableProofs = this.approvals.kinds ?? [];
      let decision = this.#decide(working, action, resource, policy, selected, grants, reviewWithoutSession);
      const fenced = !explanation && decision.effect !== 'allow' ? this.#decideFenced(working, action, resource, policy) : null;
      if (fenced) return { ...result, ...fenced, fenced: true };
      if (reviewWithoutSession) result.conditional = decision.reason === 'unauthenticated';
      const needsSession = reviewWithoutSession && result.conditional;
      if (!needsSession && decision.effect !== 'allow' && decision.effect !== 'challenge') return { ...result, decision };
      if (resource.ownerId) {
        const subject = this.memberships.member(scope, resource.ownerId);
        if (!subject?.active || subject.householdId !== scope) {
          return { ...result, conditional: false, decision: makeDecision('deny', 'foreign_resource', policy.revision) };
        }
        result.subject = subject;
      }

      if (needsSession) return { ...result, decision };

      if (decision.effect === 'challenge' && input.approvalId && operationId) {
        const proof = await this.approvals.inspect({ ...input, ctx: working, action: action.id, policyRevision: policy.revision });
        if (proof && working.availableProofs.includes(proof.kind)) {
          working.evidence = [...working.evidence, proof];
          result.approverId = proof.approverId;
          result.requiredApproval = true;
          decision = this.#decide(working, action, resource, policy, selected, grants);
        }
      }
      if (decision.effect === 'allow' && this.strongSignIn && !this.harness?.runFor(working)?.strong) {
        const reason = await this.strongSignIn(working, action);
        if (reason) return { ...result, decision: makeDecision('deny', reason, policy.revision) };
      }
      const verdict = await checkPolicies({
        ...input, ctx: working, action, subject: result.subject ?? null, policy,
      }, decision, this.domains);
      return { ...result, decision: makeDecision(verdict.effect, verdict.reason, policy.revision), consumers: verdict.consumers, validUntil: verdict.validUntil };
    } catch (cause) {
      if (cause.name !== 'InfrastructureError') throw cause;
      return { ...result, decision: makeDecision('unavailable', 'store_unreadable', policy?.revision) };
    }
  }

  #audit(ctx, action, { resource, decision, approverId, capability, input }) {
    const run = this.harness?.runFor(ctx);
    const id = candidate => isAccessIdentifier(candidate) ? candidate : null;
    const data = {
      householdId: id(ctx.householdId), actorKind: id(ctx.actor?.kind), actorId: id(ctx.actor?.id),
      action: id(action), resourceType: id(resource?.type), resourceId: id(resource?.id),
      subjectPersonId: id(resource?.ownerId), approverId: id(approverId),
      effect: decision.effect, reason: decision.reason, policyRevision: decision.policyRevision,
      requestId: currentRequestContext()?.requestId,
    };
    const descriptor = this.catalog.action(action);
    const privileged = descriptor?.authority || descriptor?.scope === 'system' || (typeof action === 'string' && action.startsWith('admin.'));
    const permission = this.catalog.permissions?.().find(row => row.id === action);
    const readOnly = permission ? permission.effects.length > 0 && permission.effects.every(effect => effect === 'read')
      : action === 'admin.enter';
    const sensitiveMutation = permission?.sensitive && !readOnly;
    // A refused decision cannot execute a mutation. An absent audit adapter
    // must not replace its reason with audit failure.
    const required = decision.effect === 'allow' && !readOnly;
    if ((privileged || sensitiveMutation || run) && (this.audit || required)) {
      try {
        const receipt = this.audit?.({ ...data, realActor: run?.principalId ?? ctx.assumption?.realActor ?? data.actorId, effectiveActor: data.actorId,
          ...(run && { runId: run.runId, operation: input?.operationId, capability: capability
            ?? (run.persona ? 'incarnatioDei' : usedCapabilities(this.harness.grants(run, descriptor ?? { id: action }, [], ctx.actor).map(row => row.id))) }),
          membershipRevision: ctx.membership?.revision });
        if (receipt?.then) Promise.resolve(receipt).catch(() => {});
        if (receipt !== true && !(typeof receipt === 'string' && receipt.length)) throw Error('Missing receipt');
      } catch {
        const error = new ApplicationError('Audit unavailable', { code: 'policy_adapter_unavailable' });
        error.accessDecision = makeDecision('unavailable', 'audit_failed', decision.policyRevision);
        throw error;
      }
    }
  }

  #assertFresh(result) {
    const { ctx, action, resource, scope, decision, subject, validUntil } = result;
    const now = this.clock();
    const policy = this.policies.readForDecision ? this.policies.readForDecision(scope) : this.policies.read(scope);
    if (policy.revision !== decision.policyRevision || (validUntil !== null && validUntil !== undefined && validUntil <= now)) {
      throw new ApplicationError('Access decision changed', { code: 'stale_revision' });
    }
    let membership = null;
    let installationRoles = [];
    if (ctx.actor.kind === 'account') {
      if (scope !== null) membership = this.memberships.forAccount(scope, ctx.actor.id);
      else installationRoles = this.installationAuthority?.rolesFor(ctx.actor.id) ?? [];
    }
    if (action.relationship === 'device-owner' && ctx.actor.kind === 'device') {
      membership = this.memberships.forAccount(scope, ctx.deviceOwner?.accountId);
    }
    const currentSubject = subject && this.memberships.member(scope, resource.ownerId);
    if (ctx.membership?.revision !== membership?.revision || (subject && subject.revision !== currentSubject?.revision)) {
      throw new ApplicationError('Access decision changed', { code: 'stale_revision' });
    }
    const fresh = { ...ctx, now, membership, installationRoles };
    requireAllowed(result.fenced ? this.#decideFenced(fresh, action, resource, policy)?.decision ?? makeDecision('deny', 'forbidden')
      : this.#decide(fresh, action, resource, policy));
  }

  async authorize(ctx, action, resource) {
    const trace = this.telemetry.start();
    return trace.run(async () => {
      const evaluated = await this.#evaluate(ctx, action, resource);
      this.#audit(ctx, action, evaluated);
      trace.record(evaluated.decision);
      return evaluated.decision;
    });
  }

  /** Runs a read-only review. Its explanations share lookups, and the request's own record covers them in the log. */
  review(fn) { return runReview(fn); }

  /** Read-only explanation for server-resolved context and an optional internally validated policy. */
  async explain({ ctx, action, resource, policy, roleId = null, operationId = null, telemetryTrace = null }) {
    const trace = telemetryTrace ?? this.telemetry.start({ mode: 'simulation' });
    const explain = async () => {
      const result = await this.#evaluate(ctx ?? {}, action, resource, operationId, { policy, roleId });
      const sources = Object.freeze([...(result.matchedGrants?.sources ?? [])]);
      const matchedGrants = result.matchedGrants ? Object.freeze({ ...result.matchedGrants, sources }) : null;
      const conditional = result.conditional ?? (!resource || !ctx?.actor?.id || !ctx.householdId && resource.householdId !== null);
      const unmetConditions = [];
      const baseProof = { account: 'session', device: 'device', service: 'service' }[ctx?.actor?.kind];
      if (conditional && baseProof && !result.ctx?.evidence?.some(proof => proof.kind === baseProof && proof.expiresAt > result.ctx.now)) {
        unmetConditions.push(baseProof);
      }
      if (result.decision.reason === 'approval_required') unmetConditions.push('approval');
      if (result.decision.reason === 'strong_sign_in_required') unmetConditions.push('strong_sign_in');
      if (conditional && result.decision.reason === 'foreign_resource') unmetConditions.push('verified_resource');
      if (telemetryTrace || !currentReview()) trace.record(result.decision);
      return Object.freeze({
        ...result.decision,
        sources,
        conditional,
        roleSources: Object.freeze([...(matchedGrants?.roleSources ?? [])]),
        exceptions: Object.freeze([...(matchedGrants?.exceptions ?? [])]),
        mandatoryLimits: Object.freeze([...(matchedGrants?.mandatoryLimits ?? [])]),
        unmetConditions: Object.freeze(unmetConditions),
        matchedGrants,
      });
    };
    return telemetryTrace || currentReview() ? explain() : trace.run(explain);
  }

  async resolveDataContext(ctx, action, resource, projectionId, revalidate = null) {
    const trace = this.telemetry.start();
    return trace.run(async () => {
      const projection = this.catalog.projection(action, projectionId);
      if (!projection) {
        const decision = makeDecision('deny', 'unregistered_projection');
        this.#audit(ctx, action, { decision });
        requireAllowed(decision);
      }

      const result = await this.#evaluate(ctx, action, resource);
      if (result.decision.effect === 'allow' && projection.permits
        && !await projection.permits({ ctx: result.ctx, resource: result.resource, subject: result.subject ?? null })) {
        result.decision = makeDecision('deny', 'forbidden', result.decision.policyRevision);
      }
      this.#audit(ctx, action, result);
      trace.record(result.decision);
      requireAllowed(result.decision);
      if (revalidate && !await revalidate()) requireAllowed(makeDecision('deny', 'unauthenticated'));
      this.#assertFresh(result);
      return Object.freeze({
        householdId: result.scope, actor: Object.freeze({ kind: ctx.actor.kind, id: ctx.actor.id }),
        subjectPersonId: result.resource.ownerId, resource: result.resource, audience: audienceFor(projection, result.ctx),
        projectionId: projection.id, policyRevision: result.decision.policyRevision,
      });
    });
  }

  async runAuthorized({ ctx, action, resource, operationId = null, revalidate = null, telemetryTrace = null }, effect) {
    const trace = telemetryTrace ?? this.telemetry.start();
    const run = async () => {
      const result = await this.#evaluate(ctx, action, resource, operationId);
      this.#audit(ctx, action, result);
      trace.record(result.decision);
      requireAllowed(result.decision);
      if (revalidate && !await revalidate()) requireAllowed(makeDecision('deny', 'unauthenticated'));
      this.#assertFresh(result);
      if (result.requiredApproval) {
        const proof = await this.approvals.consume({
          ...result.input, ctx: result.ctx, action, policyRevision: result.decision.policyRevision,
        });
        if (revalidate && !await revalidate()) requireAllowed(makeDecision('deny', 'unauthenticated'));
        this.#assertFresh(result);
        if (proof?.status === 'replay') return proof.result;
        if (proof?.status !== 'consumed') requireAllowed(makeDecision('challenge', 'approval_required', result.decision.policyRevision));
      }
      // Consume one-shot policy grants synchronously at the effect boundary.
      for (const consume of result.consumers ?? []) {
        if (consume() !== true) requireAllowed(makeDecision('deny', 'stale_revision'));
      }
      return effect({ ctx: result.ctx, resource: result.resource, decision: result.decision });
    };
    return telemetryTrace ? run() : trace.run(run);
  }
}
