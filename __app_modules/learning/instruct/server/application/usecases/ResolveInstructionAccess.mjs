import { boundAdministrator, boundInstructor, boundParticipant, conversationScope, instructionScope } from '../../domain/InstructionScope.mjs';

const deny = Object.freeze({ effect: 'deny' });
// No standing authority for person records, controls, media or native writes.
// Grade eligibility discloses no submissions and cannot dispatch a grade.
const mediaActions = ['invite', 'call', 'dropIn', 'listen', 'watch', 'present'];
const operations = new Map([
  ...mediaActions.map(action => [action, 'instruct.media.write']),
  ...['identify', 'enrollment', 'schedule', 'progress'].map(action => [action, 'instruct.assigned.read']),
  ['direct', 'instruct.guidance.write'], ['activity', 'instruct.activity.read'], ['grade', 'instruct.assessment.read'],
]);

export class ResolveInstructionAccess {
  constructor({ iam, relationships, householdId, clock, oversight, designatedEnabled = false }) {
    Object.assign(this, { iam, relationships, householdId, clock, oversight, designatedEnabled });
  }

  // A signed browser with an explicit media grant is still only a possible
  // endpoint. A separate relationship check and local acceptance must follow.
  async mediaEndpoint(identity) {
    const { householdId, iam, designatedEnabled } = this;
    const { membership, actor } = identity;
    const permissions = ['instruct.media.read', 'instruct.media.write'];
    if ((typeof designatedEnabled === 'function' ? designatedEnabled() : designatedEnabled) !== true
        || !permissions.every(action => iam.grants(householdId)?.some(row =>
          row.grantee.kind === 'account' && row.grantee.id === actor.id && row.action === action
          && row.effect === 'allow' && row.scope === 'household' && !row.resource))) return false;
    const revision = iam.revision(householdId);
    const members = iam.members(householdId);
    if (membership.roles.includes('instruct-only')) {
      if (!boundInstructor(identity, householdId, members, this.clock()) || !await this.enter(identity)) return false;
    } else if (membership.roles.some(role => ['admin', 'owner'].includes(role))) {
      if (!boundAdministrator(identity, householdId, members, this.clock())) return false;
    } else if (!await this.participant(identity, true)) return false;
    for (const action of permissions) {
      const result = await iam.accessService.authorize({ ...identity, surface: 'browser' }, action,
        { type: 'router', id: 'instruct', householdId });
      if (result.effect !== 'allow' || !Number.isSafeInteger(revision) || result.policyRevision !== revision) return false;
    }
    return await iam.current(identity) === true && iam.revision(householdId) === revision;
  }

  async mediaScope(identity, target, session) {
    const read = ['identify', 'enrollment', 'activity'];
    if (identity.membership.roles.includes('instruct-only')) {
      const decision = await this.resolveInstructionAccess(identity, [...read, 'invite', 'call'], target, session);
      return decision.conversation;
    }
    // Administrative entry never implies permission to call.
    const { grants } = await this.relationships.read();
    const now = this.clock();
    return instructionScope(identity, grants, read, target, now) && conversationScope(identity, grants, target, now);
  }

  participantCurrent(identity, write = false) {
    const { iam, householdId, designatedEnabled } = this;
    const granted = action => iam.grants(householdId).some(row => row.grantee.kind === 'account'
      && row.grantee.id === identity.actor.id && row.action === action && row.effect === 'allow'
      && row.scope === 'household' && !row.resource);
    return (typeof designatedEnabled === 'function' ? designatedEnabled() : designatedEnabled) === true
      && boundParticipant(identity, householdId, iam?.members?.(householdId), this.clock())
      && granted('instruct.participant.read')
      && (!write || granted('instruct.participant.write'));
  }

  async participant(identity, write = false) {
    if (!this.participantCurrent(identity, write)) return false;
    const { householdId, iam } = this;
    const revision = iam.revision(householdId);
    const actions = ['instruct.participant.read', ...(write ? ['instruct.participant.write'] : [])];
    for (const action of actions) {
      const result = await iam.accessService.authorize({ ...identity, surface: 'browser' }, action,
        { type: 'router', id: 'instruct', householdId });
      if (result.effect !== 'allow' || !Number.isSafeInteger(revision) || result.policyRevision !== revision) return false;
    }
    return await iam.current(identity) === true && iam.revision(householdId) === revision
      && this.participantCurrent(identity, write);
  }

  // A possible invitation is never an approval. Check the full direction
  // grant, independent course visibility and any matching denials first.
  async offersDirection(row, grants) {
    const required = ['identify', 'enrollment', 'activity', 'direct'];
    const reviewed = await this.review(row);
    if (!required.every(action => reviewed.includes(action))) return false;
    const actor = { householdId: row.householdId, actor: { id: row.accountId }, membership: { personId: row.personId } };
    const now = this.clock();
    return instructionScope(actor, grants, ['identify', 'enrollment'], row, now)
      && instructionScope(actor, grants.filter(item => item === row || item.effect === 'deny'),
        required, row, now, new Set([row.id]))
      && (row.condition !== 'per-action' || instructionScope(actor, grants, required.slice(0, 3), row, now));
  }

  async #current(identity) {
    return this.iam && (typeof this.designatedEnabled === 'function' ? this.designatedEnabled() : this.designatedEnabled) === true
      && boundInstructor(identity, this.householdId, this.iam.members?.(this.householdId), this.clock())
      && await this.iam.current(identity) === true;
  }

  async #snapshot(identity, permissions) {
    if (!await this.#current(identity)) return null;
    const ctx = { ...identity, surface: 'browser' };
    const { householdId } = this;
    let policyRevision;
    // AccessService.authorize invokes IAM checkPolicies and re-resolves the account.
    for (const action of new Set(['instruct.enter', ...permissions])) {
      const decision = await this.iam.accessService.authorize(ctx, action, action === 'instruct.enter'
        ? { type: 'app', id: 'instruct', householdId } : { type: 'router', id: 'instruct', householdId });
      if (decision.effect !== 'allow' || !Number.isSafeInteger(decision.policyRevision)
          || (policyRevision !== undefined && decision.policyRevision !== policyRevision)) return null;
      policyRevision = decision.policyRevision;
    }
    const { grants, revision } = await this.relationships.read();
    if (!await this.#current(identity) || (this.iam.revision && this.iam.revision(householdId) !== policyRevision)) return null;
    return { grants, revision, policyRevision };
  }

  // An IAM policy review is conditional on the tutor signing in. It can
  // describe available permissions but never serves as a session or grant.
  async review(row) {
    const { householdId, iam } = this;
    const members = iam.members?.(householdId) ?? [];
    const bindings = members.filter(item => item.active && (item.accountId === row.accountId || item.personId === row.personId));
    const member = bindings[0];
    if (bindings.length !== 1 || member.accountId !== row.accountId || member.personId !== row.personId
        || member.roles.length !== 1 || member.roles[0] !== 'instruct-only' || member.ageClass !== 'adult'
        || member.groups?.length || member.householdId !== householdId || !iam.accessService.explain) return [];
    const ctx = { householdId, actor: { kind: 'account', id: row.accountId }, surface: 'browser' };
    const granted = new Set();
    const checks = ['instruct.enter', 'instruct.assigned.read', ...row.actions.map(name => operations.get(name)).filter(Boolean)];
    for (const action of new Set(checks)) {
      const resource = action === 'instruct.enter' ? { type: 'app', id: 'instruct', householdId }
        : { type: 'router', id: 'instruct', householdId };
      const result = await iam.accessService.explain({ ctx, action, resource });
      if (result.matchedGrants?.effect === 'allow' && result.conditional && result.reason === 'unauthenticated') granted.add(action);
    }
    if (!granted.has('instruct.enter') || !granted.has('instruct.assigned.read')) return [];
    return row.actions.filter(name => granted.has(operations.get(name)));
  }

  async enter(identity, expectedPolicy) {
    const snapshot = await this.#snapshot(identity, ['instruct.assigned.read']);
    if (!snapshot || (expectedPolicy !== undefined && snapshot.policyRevision !== expectedPolicy)) return false;
    const now = this.clock();
    return snapshot.grants.some(row => instructionScope(identity, snapshot.grants, ['identify', 'enrollment'], row, now));
  }

  async mayCheckGrade(identity, participantId, resourceId) {
    const snapshot = await this.#snapshot(identity, ['instruct.assessment.read']);
    const now = this.clock();
    return snapshot?.grants.some(row => row.participantId === participantId && row.resourceId === resourceId
      && instructionScope(identity, snapshot.grants, ['grade'], row, now)) === true;
  }

  // The guardian summary uses the same complete operation and condition
  // proofs as delivery. A lesson approval never authorizes a course field.
  async effective(row, grants, session) {
    const permissions = await this.review(row);
    const actor = { householdId: row.householdId, actor: { id: row.accountId }, membership: { personId: row.personId } };
    const candidates = grants.filter(item => item === row || item.effect === 'deny');
    return permissions.filter(action => {
      if (action === 'dropIn') return instructionScope(actor, candidates, [action], row, this.clock());
      if (mediaActions.includes(action)) return false; // Call eligibility is endpoint-specific.
      const required = action === 'grade' ? ['grade'] : ['identify', 'enrollment', action];
      if (action === 'direct') {
        if (!session || session.mode === 'independent'
            || !session.plan.activities.every(item => item.provider === 'instruct.prompt')) return false;
        required.push('activity');
      }
      return required.every(name => permissions.includes(name))
        && this.#permits(actor, candidates, required, row, session, grants);
    });
  }

  #permits(identity, grants, required, target, session, all = grants) {
    const now = this.clock();
    const id = session?.sessionId ?? target.sessionId;
    if (required.includes('direct')) {
      // A one-time command cannot be a standing source of status frames.
      const read = ['identify', 'enrollment', 'activity'];
      if (!session || !read.every(action => required.includes(action))
          || !instructionScope(identity, all, read, target, now, this.#approvals(all, read, id, session))) return false;
    }
    return instructionScope(identity, grants, required, target, now, this.#approvals(grants, required, id, session));
  }

  #approvals(grants, required, sessionId, session) {
    if (!sessionId || !required.includes('activity')
        || required.some(action => !['identify', 'enrollment', 'activity', 'direct'].includes(action))) return undefined;
    const writing = required.includes('direct');
    return new Set(grants.filter(row => (writing || row.condition !== 'per-action')
      && this.oversight?.proof(row, sessionId, writing, session)).map(row => row.id));
  }

  async assigned(identity) {
    const observation = await this.#snapshot(identity, ['instruct.assigned.read', 'instruct.activity.read']);
    const initial = observation ?? await this.#snapshot(identity, ['instruct.assigned.read']);
    if (!initial) return null;
    const now = this.clock();
    if (!initial.grants.some(row => instructionScope(identity, initial.grants, ['identify', 'enrollment'], row, now))) return null;
    const checks = [];
    const permits = (grants, required, target) => this.#permits(identity, grants, required, target);
    return {
      mayObserve: Boolean(observation),
      permits: (required, target) => {
        if ((!observation && required.includes('activity')) || !permits(initial.grants, required, target)) return false;
        checks.push({ required, target });
        return true;
      },
      current: async () => {
        const latest = await this.#snapshot(identity, ['instruct.assigned.read', ...(observation ? ['instruct.activity.read'] : [])]);
        const end = this.clock();
        return latest?.policyRevision === initial.policyRevision && latest.revision === initial.revision
          && latest.grants.some(row => instructionScope(identity, latest.grants, ['identify', 'enrollment'], row, end))
          && checks.every(({ required, target }) => permits(latest.grants, required, target));
      },
    };
  }

  async resolveInstructionAccess(identity, action, target, session) {
    const required = Array.isArray(action) ? [...action] : [action];
    if (!required.length || !required.every(name => operations.has(name)) || target?.householdId !== this.householdId) return deny;
    const media = required.filter(name => mediaActions.includes(name));
    if (media.length && (!['identify', 'enrollment', 'activity', 'invite', 'call'].every(name => required.includes(name))
        || !await this.mediaEndpoint(identity))) return deny;
    const snapshot = await this.#snapshot(identity, required.map(name => operations.get(name)));
    const read = required.filter(name => !mediaActions.includes(name));
    if (!snapshot || !this.#permits(identity, snapshot.grants, read, target, session)) return deny;
    const conversation = media.length && conversationScope(identity, snapshot.grants, target, this.clock());
    if (media.length && (!conversation || media.some(name => name !== 'invite' && name !== 'call' && conversation[name] !== true))) return deny;
    return { effect: 'allow', policyRevision: snapshot.policyRevision, revision: snapshot.revision,
      ...(conversation && { conversation }) };
  }
}
