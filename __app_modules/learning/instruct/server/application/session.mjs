import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { canonical, fingerprint } from '#system/utils/canonicalJson.mjs';
import { checkId, fields, resolvePlan, validateDefinition } from '../domain/Program.mjs';
import { canDirect, holds, leaseFor, lifetime, local, nextCursor, transition } from '../domain/ControlLease.mjs';
import { cueText, modes } from '../../portable/activity.mjs';

const denied = { status: 'denied' };
const conflict = { status: 'conflict' };
const accepted = { status: 'accepted' };
const refuse = () => { throw new ApplicationError('Access denied', { code: 'instruct_denied' }); };
const invalid = () => { throw new ApplicationError('Check the lesson and mode.', { code: 'invalid_program' }); };
const current = ctx => !ctx.current || ctx.current();
const description = ({ sessionId, mode, state, plan, participantId, assignmentId }) =>
  ({ sessionId, mode, state, title: plan.title, participantId, assignmentId });

export class Sessions {
  leases = new Map();
  observers = new Set();
  lanes = new Map();

  constructor(deps) {
    Object.assign(this, deps);
  }

  bind(ctx) {
    return {
      list: async head => {
        if (!await this.authorize(ctx)) refuse();
        const sessions = [];
        if (!head) for (const session of await this.store.list()) {
          if (session.state === 'completed') continue;
          const access = await this.authorize(ctx, session);
          if (access) sessions.push({ ...description(session), name: access.name });
        }
        if (!await this.authorize(ctx)) refuse();
        return sessions;
      },
      openSession: source => this.openSession(ctx, source),
    };
  }

  async openSession(ctx, source) {
    if (!await this.authorize(ctx, null, true)) refuse();
    const { mode, instructions, assignmentId, expectedRevision } = source;
    if (typeof mode !== 'string' || !Object.hasOwn(modes, mode)) invalid();
    let plan, participantId = ctx.identity.membership.personId, launchRevision, enrolled;
    if (assignmentId !== undefined) {
      fields(source, ['mode', 'assignmentId', 'expectedRevision']);
      if (typeof assignmentId !== 'string' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) invalid();
      enrolled = this.enrollment.bind(ctx);
      const prepared = await enrolled.prepare(assignmentId, expectedRevision);
      participantId = prepared.participantId;
      plan = resolvePlan(prepared.plan, { mode });
    } else {
      fields(source, ['mode', 'instructions']);
      plan = { id: 'manual', title: 'Local lesson', activities: [
        { slotId: 'prompt', provider: 'instruct.prompt', config: { instructions } },
      ] };
      validateDefinition(plan);
    }
    if (!participantId || (mode === 'independent' && participantId !== ctx.identity.membership.personId)) refuse();
    for (const activity of plan.activities) {
      if (await this.providers.get(activity.provider)?.validate(activity.config, mode) !== true) {
        throw new ApplicationError('This activity cannot run here. Try a local prompt instead.', { code: 'material_unavailable' });
      }
    }
    if (assignmentId) {
      const frozen = await enrolled.launch(assignmentId, ctx.identity.actor, expectedRevision);
      launchRevision = Math.max(frozen.launchRevision, expectedRevision);
      // launch() is deliberately idempotent. An adjustment racing preflight
      // must not silently bind a stale selection to that frozen occurrence.
      const latest = await enrolled.prepare(assignmentId, launchRevision);
      if (latest.participantId !== participantId || canonical(resolvePlan(latest.plan, { mode })) !== canonical(plan)) {
        throw new ApplicationError('Lesson changed. Refresh the schedule.', { code: 'enrollment_conflict' });
      }
    }
    const session = {
      sessionId: this.newId(), householdId: ctx.householdId, ownerId: ctx.identity.actor.id, participantId,
      ...(assignmentId && { assignmentId, launchRevision }), mode, plan, state: 'ready', revision: 1,
      cursor: { activity: 0, cue: 0 }, runs: plan.activities.map(({ slotId }) => ({ slotId })),
      attempts: [], evidence: [], decisions: [], pending: null,
    };
    if (!await this.authorize(ctx, session, true)) refuse();
    await this.store.save(session);
    return description(session);
  }

  async observe(ctx, sessionId, stream) {
    const session = await this.store.read(sessionId);
    if (!session || !await this.authorize(ctx, session) || !current(ctx)) refuse();
    const observer = { ctx, sessionId, stream };
    this.observers.add(observer);
    await this.deliver(observer, await this.store.read(sessionId));
    return () => this.observers.delete(observer);
  }

  async deliver(observer, session) {
    const { ctx, stream, sessionId } = observer;
    const access = await this.authorize(ctx, session);
    if (!access || !current(ctx)) {
      this.observers.delete(observer);
      this.disconnect(ctx.endpointId);
      ctx.deny?.();
      return;
    }
    if (!this.observers.has(observer) || session.revision < observer.revision) return;
    observer.revision = session.revision;
    const { cursor, plan, revision } = session;
    const activity = plan.activities[cursor.activity];
    const next = nextCursor(session);
    const lease = this.leases.get(sessionId)?.lease;
    const mine = holds(lease, ctx, lease?.generation, this.clock());
    stream({ ...description(session), name: access.name, revision, cursor, instructions: activity.config.instructions,
      cue: cueText(activity, cursor.cue), next: next && cueText(plan.activities[next.activity], next.cue),
      slotId: activity.slotId, pending: Boolean(session.pending),
      control: mine ? 'mine' : lease ? 'busy' : 'available',
      canDirect: canDirect(session, ctx.identity), local: local(session, ctx.identity) });
  }

  async refresh(ctx, sessionId) {
    const observer = [...this.observers].find(item => item.ctx === ctx && item.sessionId === sessionId);
    if (!observer) refuse();
    await this.deliver(observer, await this.store.read(sessionId));
  }

  async publish(session) {
    for (const observer of [...this.observers]) if (observer.sessionId === session.sessionId) {
      try { await this.deliver(observer, session); } catch { observer.ctx.deny?.(); }
    }
  }

  disconnect(endpointId) {
    for (const observer of this.observers) if (observer.ctx.endpointId === endpointId) this.observers.delete(observer);
    for (const [id, { lease }] of this.leases) if (lease.endpointId === endpointId) this.release(id, true);
  }

  release(id, notify = false) {
    const owner = this.leases.get(id);
    if (!owner) return;
    this.leases.delete(id);
    this.logger?.info?.('instruct.direction.released', { actorId: owner.lease.actorId, sessionId: id, endpointId: owner.lease.endpointId });
    owner.cancel();
    if (owner.handle) this.close(owner.handle);
    if (notify) void this.store.read(id).then(value => this.publish(value)).catch(() => {});
  }

  async close({ provider, handle, dispose }) {
    try { dispose?.(); } catch { this.logger?.warn?.('instruct.observation.close.failed'); }
    try { await provider.close(handle); } catch { this.logger?.warn?.('instruct.close.failed'); }
  }

  arm(id, lease, handle) {
    const cancel = this.schedule(() => {
      if (this.leases.get(id)?.cancel === cancel) this.release(id, true);
    }, lifetime);
    this.leases.set(id, { lease, cancel, handle });
  }

  async acquire(ctx, id, takeover = false) {
    const session = await this.store.read(id);
    if (!ctx.endpointId || !session || !canDirect(session, ctx.identity) || !await this.authorize(ctx, session, true)
        || !current(ctx) || (takeover && !local(session, ctx.identity))) return denied;
    const prior = this.leases.get(id);
    if (prior && prior.lease.expiresAt > this.clock() && !takeover) return conflict;
    this.release(id);
    const lease = leaseFor(ctx, this.newId(), id, this.clock());
    this.arm(id, lease);
    this.logger?.info?.('instruct.direction.acquired', { actorId: lease.actorId, sessionId: id, endpointId: ctx.endpointId, takeover });
    if (session.pending && !this.lanes.has(id)) await this.reconcile(ctx, session);
    await this.publish(await this.store.read(id));
    return { ...accepted, generation: lease.generation };
  }

  async renew(ctx, id, generation) {
    const session = await this.store.read(id);
    if (!session || !canDirect(session, ctx.identity) || !await this.authorize(ctx, session, true) || !current(ctx)) return denied;
    const owner = this.leases.get(id);
    if (!holds(owner?.lease, ctx, generation, this.clock())) return denied;
    owner.cancel();
    this.arm(id, { ...owner.lease, expiresAt: this.clock() + lifetime }, owner.handle);
    return accepted;
  }

  // Only provider commands wait in line. Lease loss and local takeover never queue.
  async direct(ctx, input) {
    const command = structuredClone(input);
    const { sessionId } = command;
    if (!current(ctx) || !holds(this.leases.get(sessionId)?.lease, ctx, command.generation, this.clock())) return denied;
    const task = Promise.resolve(this.lanes.get(sessionId)).catch(() => {}).then(() => this.execute(ctx, command));
    this.lanes.set(sessionId, task);
    try { return await task; } finally {
      if (this.lanes.get(sessionId) === task) this.lanes.delete(sessionId);
    }
  }

  async execute(ctx, command) {
    const { sessionId, generation, id, sequence, revision, action } = command;
    checkId(id);
    const session = await this.store.read(sessionId);
    const valid = () => current(ctx) && holds(this.leases.get(sessionId)?.lease, ctx, generation, this.clock());
    const allowed = () => this.authorize(ctx, session, true);
    if (!session || !await allowed() || !valid()) return denied;
    const hash = fingerprint(command);
    const prior = session.decisions.find(row => row.id === id);
    if (prior) return prior.fingerprint === hash ? { ...accepted, revision: prior.revision } : conflict;
    fields(command, ['sessionId', 'generation', 'id', 'sequence', 'revision', 'action']);
    const owner = this.leases.get(sessionId);
    if (session.pending || revision !== session.revision || sequence !== owner.lease.sequence + 1
        || !transition(session, action)) return conflict;
    const index = session.cursor.activity;
    const activity = session.plan.activities[index];
    const run = session.runs[index];
    const provider = this.providers.get(activity.provider);
    if (!provider) return denied;
    if (!owner.handle) {
      const handle = await provider.open({ ...structuredClone(activity), ...run, sessionId,
        mode: session.mode, cursor: session.cursor, assignmentId: session.assignmentId },
      { participantId: session.participantId, actorId: ctx.identity.actor.id, endpointId: ctx.endpointId });
      if (!await allowed() || !valid()) { this.close({ provider, handle }); return denied; }
      const opened = { provider, handle };
      this.leases.get(sessionId).handle = opened;
      opened.dispose = await provider.observe?.(ctx, handle, async () => {
        if (this.leases.get(sessionId)?.handle === opened && await allowed() && valid()) await this.publish(await this.store.read(sessionId));
      });
      if (!await allowed() || !valid()) { opened.dispose?.(); return denied; }
    }
    const pending = { key: sessionId + ':' + id, id, action, actorId: ctx.identity.actor.id,
      endpointId: ctx.endpointId, at: this.clock(), fingerprint: hash };
    const staged = { ...session, pending };
    await this.store.save(staged, session);
    if (!await allowed() || !valid()) {
      await this.store.save(session, staged);
      await this.publish(session);
      return denied;
    }
    const live = this.leases.get(sessionId);
    const receipt = await provider.dispatch(live.handle.handle, {
      action, idempotencyKey: pending.key, expectedRevision: run.providerRevision, cursor: session.cursor,
    });
    if (receipt?.status === 'conflict' || receipt?.status === 'denied') {
      await this.store.save(session, staged);
      await this.publish(session);
      return { status: receipt.status };
    }
    if (!receipt || (receipt.status && receipt.status !== 'accepted')) {
      await this.publish(staged);
      return conflict;
    }
    const active = this.leases.get(sessionId);
    if (active?.lease.generation === generation) active.lease = { ...active.lease, sequence };
    return this.commit(ctx, staged, receipt);
  }

  async reconcile(ctx, session) {
    const activity = session.plan.activities[session.cursor.activity];
    const receipt = await this.providers.get(activity.provider)?.lookup?.(session.pending.key);
    if (receipt?.cancelled) await this.store.save({ ...session, pending: null }, session);
    else if (receipt && (!receipt.status || receipt.status === 'accepted')) await this.commit(ctx, session, receipt);
  }

  async commit(ctx, staged, receipt = {}) {
    const { sessionId, pending, cursor, plan } = staged;
    const revision = staged.revision + 1;
    const activity = plan.activities[cursor.activity];
    const next = { ...structuredClone(staged), ...transition(staged, pending.action), revision, pending: null };
    const run = next.runs[cursor.activity];
    if (typeof receipt.resumeRef === 'string') run.resumeRef = receipt.resumeRef;
    if (Number.isSafeInteger(receipt.revision)) run.providerRevision = receipt.revision;
    if (typeof receipt.attemptId === 'string' && !next.attempts.some(row => row.slotId === run.slotId && row.id === receipt.attemptId)) {
      next.attempts.push({ slotId: run.slotId, id: receipt.attemptId });
    }
    if (staged.assignmentId && receipt.receiptId) {
      const reference = { provider: activity.provider, receiptId: receipt.receiptId };
      await this.recordOutcome(ctx, reference, staged.launchRevision);
      next.evidence.push(reference);
    }
    next.decisions.push({ ...pending, revision });
    await this.store.save(next, staged);
    if (next.state === 'completed') this.release(sessionId);
    else if (next.cursor.activity !== cursor.activity) {
      const owner = this.leases.get(sessionId);
      if (owner?.handle) { this.close(owner.handle); owner.handle = null; }
    }
    await this.publish(next);
    return { ...accepted, revision };
  }
}
