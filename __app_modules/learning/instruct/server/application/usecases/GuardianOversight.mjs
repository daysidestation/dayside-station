import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { mayAccess } from '../access.mjs';
import { checkId } from '../../domain/Program.mjs';
import { validNow } from '../../domain/InstructionScope.mjs';

const deny = () => { throw new ApplicationError('Access denied', { code: 'instruct_denied' }); };
const profile = identity => identity.membership.storageKey ?? identity.membership.personId;
const key = (grant, sessionId) => grant.id + ':' + sessionId;
const localActions = ['instruct.observe.read', 'instruct.direct.write', 'instruct.consent.write'];
const unsupported = row => row.condition === 'per-action' && row.actions.includes('activity') && !row.actions.includes('direct');
const guidance = { ready: 'start', active: 'hold', paused: 'resume' };
const matches = (row, session) => session?.householdId === row.householdId && session.state !== 'completed'
  && session.participantId === row.participantId && session.assignmentId?.split(':')[0] === row.resourceId
  && session.plan.activities.every(activity => activity.provider.split('.')[0] === row.discipline);

export class GuardianOversight {
  // An approval lives only on the accepting participant's authenticated
  // connection. Neither a reconnect nor a stored classroom profile restores it.
  attendance = new Map();
  approvals = new Map();
  connections = new Set();

  constructor(deps) { Object.assign(this, deps); }

  async permit({ identity, householdId }, actions = []) {
    return householdId === this.householdId && mayAccess(this.iam, identity,
      ['instruct.people.read', 'instruct.relationships.read', ...actions], { householdId, now: this.clock() });
  }

  bind(ctx) {
    return {
      list: participantId => this.list(ctx, participantId),
      consent: input => this.consent(ctx, input),
      revoke: id => this.revoke.revokeInstructionAccess(ctx, id),
    };
  }

  async list(ctx, participantId) {
    if (!await this.permit(ctx)) deny();
    checkId(participantId);
    const policyRevision = this.iam.revision?.(this.householdId);
    const { grants, revision } = await this.relationships.read();
    const rows = grants.filter(row => row.householdId === this.householdId && row.participantId === participantId
      && row.revokedAt === undefined);
    const sessions = rows.length ? await this.sessions.store.list() : [];
    const canRevoke = await this.permit(ctx, ['instruct.revoke.write', 'grants.change']);
    const canStop = await this.permit(ctx, ['instruct.consent.write']);
    const runs = rows.length && await this.permit(ctx, ['instruct.enrollments.read']) ? await this.store.list() : [];
    const local = participantId === profile(ctx.identity) && await this.permit(ctx, localActions);
    const canObserve = await this.permit(ctx, ['instruct.sessions.read', 'instruct.observe.read']);
    const relationships = await Promise.all(rows.map(async row => {
      const { id, personId, resourceId, discipline, condition, actions, effect } = row;
      const now = this.clock();
      const startsAt = row.window?.startsAt ?? row.startsAt;
      const expiresAt = row.window?.expiresAt ?? row.expiresAt;
      const candidates = sessions.filter(item => matches(row, item));
      const inCall = canObserve && effect === 'allow' && (actions.includes('call') || actions.includes('dropIn'))
        && candidates.find(item => this.sessions.calls?.present(row, item.sessionId));
      const session = inCall || candidates[0];
      const member = this.iam.members?.(this.householdId)?.find(item => item.active && item.personId === personId
        && item.accountId === row.accountId);
      const name = member && (await this.instructorName?.(member.storageKey) || undefined);
      const title = runs.find(item => item.runId === resourceId && item.participantId === participantId)?.program.title;
      const active = validNow(row, now);
      const sessionId = canObserve && session?.sessionId || undefined;
      const effective = await this.access.effective(row, grants, sessionId ? session : undefined);
      const observationApproved = Boolean(sessionId && this.proof(row, sessionId, false, session));
      const directionApproved = Boolean(sessionId && actions.includes('direct') && this.proof(row, sessionId, true, session));
      const approved = observationApproved || directionApproved;
      const directorPresent = directionApproved && effective.includes('direct') && this.present(row, sessionId);
      const calling = Boolean(active && inCall && this.sessions.calls?.present(row, sessionId));
      const unsupportedObservation = unsupported(row);
      const canAccept = Boolean(!unsupportedObservation && local && active && sessionId && effect === 'allow' && row.accountId !== ctx.identity.actor.id
        && actions.includes('activity') && (actions.includes('direct')
          ? row.discipline === 'instruct' && session.mode !== 'independent' : !['standing', 'scheduled'].includes(condition)));
      return { id, personId, instructorId: member?.storageKey ?? member?.personId, name, title, resourceId, discipline, condition, actions, effect, startsAt, expiresAt, active, approved, canStop,
        observationApproved, directionApproved, directorPresent, calling, unsupportedObservation,
        effective, sessionId, canAccept, canRevoke: canRevoke && effect === 'allow',
        state: sessionId ? session.state : undefined };
    }));
    if (!await this.permit(ctx) || (await this.relationships.read()).revision !== revision
        || policyRevision !== this.iam.revision?.(this.householdId)) deny();
    return relationships;
  }

  async attend(ctx, sessionId, grantId, send) {
    if (!await this.permit(ctx, localActions)) deny();
    const session = await this.sessions.store.read(sessionId);
    const { grants } = await this.relationships.read();
    const row = grants.find(item => item.id === grantId && item.effect === 'allow' && item.householdId === ctx.householdId);
    if (!row || unsupported(row) || !matches(row, session) || !validNow(row, this.clock()) || !row.actions.includes('activity')
        || session.participantId !== profile(ctx.identity) || !await this.permit(ctx, localActions) || !ctx.current()) deny();
    let attendee = this.attendance.get(ctx.endpointId);
    if (attendee && (attendee.sessionId !== sessionId || attendee.grantId !== grantId)) deny();
    if (!attendee) {
      attendee = { ctx, sessionId, grantId, send };
      this.attendance.set(ctx.endpointId, attendee);
    }
    if (attendee.revision !== session.revision) {
      attendee.revision = session.revision;
      attendee.token = this.newId();
    }
    const notify = row.condition === 'notify' && !attendee.withdrawn;
    send({ type: 'attending', sessionId, token: attendee.token, state: session.state,
      notices: notify ? [row.personId] : [] });
    // Publish the notice to a present participant before admitting observation.
    if (notify && !this.approvals.has(key(row, sessionId))) this.approve(row, attendee, 'notify');
  }

  acceptParticipant(ctx, row, session) {
    // Native attendees have no administrative permissions. They use the same
    // short-lived approval, presence, expiry and disconnect path as People.
    const attendee = { sessionId: session.sessionId, grantId: row.id, send: ctx.refresh, native: true,
      ctx: { identity: ctx.identity, endpointId: ctx.endpointId,
        current: () => ctx.current() && this.access.participantCurrent(ctx.identity, true) } };
    if (!attendee.ctx.current()) deny();
    this.approve(row, attendee, row.condition === 'participant-initiated' ? 'initiate' : 'accept', session);
  }

  approvalId(row, sessionId) {
    return this.approvals.get(key(row, sessionId))?.id;
  }

  withdrawParticipant(row, sessionId, approvalId, endpointId) {
    const permit = this.approvals.get(key(row, sessionId));
    if (!permit || permit.id !== approvalId || !this.proof(row, sessionId, true)) return false;
    this.endParticipant(permit, endpointId);
    return true;
  }

  endParticipant(permit, endpointId) {
    const { attendee, row } = permit;
    this.approvals.delete(key(row, attendee.sessionId));
    permit.cancel();
    if (attendee.ctx.endpointId !== endpointId) this.notify(attendee, { type: 'withdrawn' });
    this.sessions.withdrawDirection(row, attendee.sessionId);
  }

  notify(attendee, update) {
    // A participant closing the socket cannot interrupt withdrawal.
    try {
      if (attendee.ctx.current()) attendee.send({ sessionId: attendee.sessionId, ...update });
    } catch {
      this.logger?.warn?.('instruct.presence.failed', { sessionId: attendee.sessionId });
    }
  }

  present(row, sessionId) {
    return [...this.sessions.observers].some(observer => observer.sessionId === sessionId && observer.guidance
      && observer.ctx.identity.actor.id === row.accountId && observer.ctx.current());
  }

  // Only an accepted director triggers a presence update. Never announce an
  // idle course viewer or a silent observer to the participant.
  presenceChanged(sessionId, accountId) {
    for (const permit of this.approvals.values()) {
      const { row, attendee } = permit;
      if (attendee.sessionId !== sessionId || row.accountId !== accountId || !row.actions.includes('direct')
          || !attendee.ctx.current()) continue;
      const directorPresent = !permit.consumed && permit.decision !== 'notify' && permit.until > this.clock()
        && this.present(row, sessionId);
      if (directorPresent === Boolean(permit.present)) continue;
      permit.present = directorPresent;
      this.notify(attendee, { type: 'presence', directorPresent });
    }
  }

  // A second grant can never leave a second direction approval behind
  // when a participant stops this instructor. Notice alone is not direction.
  directorPermits(row, session) {
    return [...this.approvals.values()].filter(permit => permit.row.accountId === row.accountId
      && permit.row.householdId === row.householdId && permit.attendee.sessionId === session.sessionId
      && permit.row.actions.includes('direct') && permit.decision !== 'notify');
  }

  directorApproval(row, session) {
    return this.directorPermits(row, session).find(permit =>
      this.proof(permit.row, session.sessionId, true, session))?.row.id;
  }

  approve(row, attendee, decision, session) {
    if (decision !== 'notify' && row.actions.includes('direct')) {
      const active = this.directorApproval(row, session);
      if (active && active !== row.id) deny();
      // Retire the old endpoint association and expiry timer before a new
      // grant takes over. Neither may later disconnect the new director.
      for (const prior of this.directorPermits(row, session)) {
        prior.cancel();
        this.approvals.delete(key(prior.row, session.sessionId));
      }
    }
    const { sessionId } = attendee;
    const id = key(row, sessionId);
    const until = Math.min(this.clock() + 120000, row.window?.expiresAt ?? row.expiresAt);
    this.approvals.get(id)?.cancel();
    const approval = { id: this.newId(), row, attendee, decision, until,
      action: row.condition === 'per-action' && guidance[session.state], revision: session?.revision,
      cancel: this.schedule(() => {
        if (this.approvals.get(id) === approval) this.sessions.invalidate(row);
      }, until - this.clock()) };
    this.approvals.set(id, approval);
  }

  proof(row, sessionId, writing, session) {
    const permit = this.approvals.get(key(row, sessionId));
    if (!permit || permit.consumed || permit.until <= this.clock() || !permit.attendee.ctx.current()
        || JSON.stringify(permit.row) !== JSON.stringify(row)) return false;
    if (!writing && row.condition === 'per-action') return false;
    if (writing && permit.decision === 'notify') return false;
    if (writing && row.condition === 'per-action' && session
        && (permit.revision !== session.revision || permit.action !== guidance[session.state])) return false;
    return true;
  }

  async consent(ctx, { grantId, sessionId, decision, token }) {
    if (!await this.permit(ctx, ['instruct.consent.write'])) deny();
    const snapshot = await this.relationships.read();
    const row = snapshot.grants.find(item => item.id === grantId && item.householdId === this.householdId && item.effect === 'allow');
    const session = await this.sessions.store.read(sessionId);
    if (!row || !matches(row, session) || !validNow(row, this.clock())) deny();
    if (decision === 'stop') {
      if (!await this.permit(ctx, ['instruct.consent.write'])) deny();
      this.sessions.invalidate(row);
    } else {
      const attendee = [...this.attendance.values()].find(item => item.token === token && item.sessionId === sessionId && item.grantId === grantId);
      if (unsupported(row) || !attendee || (row.condition === 'per-action' && attendee.revision !== session.revision)
          || attendee.ctx.identity.actor.id !== ctx.identity.actor.id
          || attendee.ctx.identity.session.id !== ctx.identity.session.id || profile(ctx.identity) !== row.participantId
          || row.accountId === ctx.identity.actor.id || !row.actions.includes('activity')
          || decision !== (row.condition === 'participant-initiated' ? 'initiate' : 'accept')
          || !await this.permit(ctx, localActions) || (await this.relationships.read()).revision !== snapshot.revision
          || !attendee.ctx.current() || !validNow(row, this.clock())) deny();
      if (attendee.token !== token || this.attendance.get(attendee.ctx.endpointId) !== attendee) deny();
      attendee.token = this.newId();
      this.approve(row, attendee, decision, session);
      await this.sessions.publish(session);
    }
    this.logger?.info?.('instruct.consent.changed', { actorId: ctx.identity.actor.id, grantId, sessionId, decision });
    return { grantId, decision };
  }

  advanced(session) {
    for (const approval of this.approvals.values()) {
      if (approval.attendee.sessionId === session.sessionId && approval.row.condition === 'per-action'
          && approval.revision !== session.revision) {
        // Preserve the endpoint association for withdrawal or disconnect,
        // but a used approval can never authorize another read or command.
        approval.consumed = true;
      }
    }
  }

  retire(grant) {
    for (const attendee of this.attendance.values()) if (attendee.grantId === grant.id) {
      attendee.token = this.newId();
      attendee.withdrawn = true;
    }
    for (const [id, approval] of this.approvals) if (approval.row.accountId === grant.accountId) {
      this.notify(approval.attendee, { type: 'withdrawn' });
      approval.cancel();
      this.approvals.delete(id);
    }
    for (const ctx of this.connections) if (ctx.identity.actor.id === grant.accountId) {
      this.connections.delete(ctx);
      ctx.cancel?.();
      ctx.deny();
    }
  }

  connect(ctx) {
    this.connections.add(ctx);
  }

  disconnect(endpointId) {
    this.attendance.delete(endpointId);
    for (const permit of this.approvals.values()) {
      if (permit.attendee.ctx.endpointId !== endpointId) continue;
      if (permit.attendee.native) this.endParticipant(permit, endpointId);
      else this.sessions.invalidate(permit.row);
    }
    for (const ctx of this.connections) if (ctx.endpointId === endpointId) {
      ctx.cancel?.();
      this.connections.delete(ctx);
    }
  }

  endSession(sessionId) {
    for (const { row, attendee } of this.approvals.values()) {
      if (attendee.sessionId === sessionId) this.sessions.invalidate(row);
    }
  }

  // Keep even an idle Courses view on the revocation path. A changed
  // relationship, proof expiry or IAM revision retires the cached projection.
  async watch(ctx) {
    const { identity } = ctx;
    const admission = await this.access.assigned(identity);
    const { grants } = await this.relationships.read();
    const now = this.clock();
    const own = grants.filter(row => row.householdId === this.householdId && row.accountId === identity.actor.id
      && row.personId === identity.membership.personId && row.revokedAt === undefined);
    const rows = own.filter(row => validNow(row, now));
    const version = JSON.stringify(rows);
    if (!rows.length || !admission || !await admission.current() || !ctx.current() || !this.connections.has(ctx)
        || (ctx.version && ctx.version !== version)) deny();
    ctx.version = version;
    const proof = identity.evidence.find(item => item.kind === 'session' && item.ref === identity.session.id);
    const next = rows.reduce((a, b) => (a.window?.expiresAt ?? a.expiresAt) < (b.window?.expiresAt ?? b.expiresAt) ? a : b);
    let until = Math.min(proof.expiresAt, next.window?.expiresAt ?? next.expiresAt);
    for (const row of own) {
      const start = row.window?.startsAt ?? row.startsAt;
      if (row.effect === 'deny' && start > now) until = Math.min(until, start);
    }
    ctx.cancel?.();
    ctx.cancel = this.schedule(() => this.sessions.invalidate(next), Math.min(2147483647, until - this.clock()));
  }
}
