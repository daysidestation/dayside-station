import { teachingChange, teachingView } from '../domain/Teaching.mjs';
import { ReconcileSession } from './usecases/ReconcileSession.mjs';
import { awaitReceipt } from './ports/IResultReceipts.mjs';
import { ResumeAssignment } from './usecases/ResumeAssignment.mjs';
import { cueView, presentClip, currentPresentation, releaseClip } from './presentation.mjs';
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
const profileOf = ctx => ctx.identity.membership?.storageKey ?? ctx.identity.membership?.personId;
const current = ctx => !ctx.current || ctx.current();
const description = ({ sessionId, mode, state, plan, participantId, assignmentId }) =>
  ({ sessionId, mode, state, title: plan.title, participantId, assignmentId });

// The same frozen source identifies a provider on first direction, observation
// and receipt recovery. Neither the native handle nor command arguments persist.
function source(session, ctx) {
  const { cursor, plan, sessionId, assignmentId, mode, participantId } = session;
  const { cues, ...activity } = plan.activities[cursor.activity];
  return [{ ...structuredClone(activity), ...session.runs[cursor.activity],
    activityRevision: plan.revision, sessionId, assignmentId, mode, cursor: { ...cursor } },
  { participantId, profileId: profileOf(ctx), actorId: ctx.identity.actor.id, endpointId: ctx.endpointId }];
}

export class Sessions {
  recovery = new ReconcileSession(this, source);
  writing = new Set();
  handoffs = new ResumeAssignment(this);
  leases = new Map();
  observers = new Set();
  lanes = new Map();

  constructor(deps) {
    Object.assign(this, deps);
  }

  bind(ctx) {
    return {
      assignments: (participantId, head, host) => this.enrollment.bind(ctx).assignments(
        participantId, head, host, async assignments => {
          const own = new Map(assignments.map(entry => [entry.assignmentId, entry]));
          for (const session of await this.store.list()) {
            const entry = own.get(session.assignmentId);
            if (!entry || session.participantId !== profileOf(ctx) || session.householdId !== ctx.householdId
              || session.state === 'completed') continue;
            entry.continuation = {
              sessionId: session.sessionId, state: session.state,
              provider: session.plan.activities[session.cursor.activity].provider,
              handoff: Boolean(this.handoffs.active(session)),
            };
          }
        }),
      list: async head => {
        if (!await this.authorize(ctx)) refuse();
        const sessions = [];
        if (!head) for (const session of await this.store.list()) {
          if (session.state === 'completed') continue;
          const access = await this.authorize(ctx, session);
          if (access) sessions.push({ ...description(session), name: access.name,
            ...(session.assignmentId && { provider: session.plan.activities[session.cursor.activity].provider,
              handoff: Boolean(this.handoffs.active(session)) }) });
        }
        if (!await this.authorize(ctx)) refuse();
        return sessions;
      },
      openSession: source => this.openSession(ctx, source),
    };
  }

  offerAssignment(ctx, input) { return this.handoffs.offer(ctx, input); }

  resumeAssignment(ctx, token, sessionId) {
    // Each private connection observes exactly one lesson.
    const observed = [...this.observers].find(item => item.ctx === ctx);
    if (!observed || (sessionId !== undefined && observed.sessionId !== sessionId)) return { status: 403 };
    return this.handoffs.redeem(ctx, token, observed.sessionId);
  }

  async openSession(ctx, source) {
    const { mode, instructions, assignmentId, expectedRevision } = source;
    if (source.participant !== undefined) {
      if (source.participant !== true || mode !== 'supervised' || typeof assignmentId !== 'string' || !assignmentId) invalid();
      ctx = { ...ctx, assignmentId };
    }
    if (!await this.authorize(ctx, null, true)) refuse();
    if (typeof mode !== 'string' || !Object.hasOwn(modes, mode)) invalid();
    let plan, participantId = ctx.identity.membership.personId, launchRevision, enrolled, steps;
    if (assignmentId !== undefined) {
      fields(source, ['mode', 'assignmentId', 'expectedRevision', 'participant']);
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
    if (!participantId || (mode === 'independent' && participantId !== ctx.identity.membership.personId)
      || (ctx.assignmentId && participantId !== profileOf(ctx))) refuse();
    for (const activity of plan.activities) {
      const provider = this.providers.get(activity.provider);
      if (provider?.safe && !provider.safe()) refuse();
      if (provider?.permitted && !await provider.permitted(ctx.identity, true, activity.config, participantId)) refuse();
      if (await provider?.validate(activity.config, mode) !== true
          || (provider.validateCues && !provider.validateCues(activity.config, activity.cues))) {
        throw new ApplicationError('This activity cannot run here. Try a local prompt instead.', { code: 'material_unavailable' });
      }
    }
    if (assignmentId) {
      const frozen = await enrolled.launch(assignmentId, ctx.identity.actor, expectedRevision);
      launchRevision = Math.max(frozen.launchRevision, expectedRevision);
      // launch() is deliberately idempotent. An adjustment racing preflight
      // must not silently bind a stale selection to that frozen occurrence.
      const latest = await enrolled.prepare(assignmentId, launchRevision);
      steps = latest.steps;
      if (latest.participantId !== participantId || canonical(resolvePlan(latest.plan, { mode })) !== canonical(plan)) {
        throw new ApplicationError('Lesson changed. Refresh the schedule.', { code: 'enrollment_conflict' });
      }
    }
    const session = {
      sessionId: this.newId(), householdId: ctx.householdId, ownerId: ctx.identity.actor.id, participantId,
      ...(assignmentId && { assignmentId, launchRevision }), mode, plan, state: 'ready', revision: 1,
      cursor: { activity: 0, cue: 0 }, runs: plan.activities.map(({ slotId }) =>
        steps?.find(step => step.slotId === slotId) ?? { slotId }),
      attempts: [], evidence: [], decisions: [], pending: null,
    };
    if (!await this.authorize(ctx, session, true)) refuse();
    await this.store.save(session);
    return description(session);
  }

  async observe(ctx, sessionId, stream) {
    const session = await this.store.read(sessionId);
    if (!session || !await this.authorize(ctx, session) || !current(ctx)) refuse();
    const observer = { ctx, sessionId, stream, participantId: session.participantId, assignmentId: session.assignmentId };
    this.observers.add(observer);
    await this.deliver(observer, await this.store.read(sessionId));
    return () => this.removeObserver(observer);
  }

  // Presence belongs to a live connection, never to the saved lesson.
  guardianPresent(sessionId, viewer) {
    for (const observer of this.observers) {
      const { ctx } = observer;
      if (ctx === viewer || observer.sessionId !== sessionId || ctx.assignmentId || ctx.observationOnly) continue;
      if (ctx.identity.membership?.roles?.some(role => role === 'owner' || role === 'admin') && current(ctx)) return true;
    }
    return false;
  }

  removeObserver(observer) {
    if (this.observers.delete(observer) && observer.guidance) {
      this.oversight?.presenceChanged(observer.sessionId, observer.ctx.identity.actor.id);
    }
  }

  async deliver(observer, session) {
    const { ctx, stream, sessionId } = observer;
    if (ctx.observationOnly && (session?.sessionId !== sessionId || observer.participantId !== session.participantId
        || observer.assignmentId !== session.assignmentId)) {
      this.disconnect(ctx.endpointId);
      ctx.deny?.();
      return;
    }
    const media = this.calls && session?.assignmentId ? await this.calls.project(ctx, session) : {};
    // A write grant includes all read checks. Fall back to observation
    // independently, even when this endpoint previously held direction.
    const direction = canDirect(session, ctx.identity) && await this.authorize(ctx, session, true);
    const access = direction || await this.authorize(ctx, session);
    // This protocol never projects native views, cues, handoffs, lease credentials or telemetry.
    if (access?.observationOnly && current(ctx)) {
      if (!observer.started) {
        this.logger?.info?.('instruct.activity.observed', { actorId: ctx.identity.actor.id, sessionId, participantId: session.participantId });
        observer.started = true;
      }
      if (!this.observers.has(observer) || session.revision < observer.revision) return;
      observer.revision = session.revision;
      observer.guidance = Boolean(direction);
      this.oversight?.presenceChanged(sessionId, ctx.identity.actor.id);
      return stream({ ...media, ...(this.guardianPresent(sessionId, ctx) && { guardianPresent: true }), sessionId, state: session.state, revision: session.revision,
        activity: session.cursor.activity + 1, total: session.plan.activities.length,
        ...(direction && { guidance: true }) });
    }
    const provider = this.providers.get(session.plan.activities[session.cursor.activity].provider);
    const resume = session.runs[session.cursor.activity].resumeRef;
    const native = access && current(ctx) && resume && !session.pending && session.state !== 'completed'
      ? await provider?.project?.(...source(session, ctx)) : undefined;
    if (!access || !current(ctx) || (native && (!await this.authorize(ctx, session, Boolean(direction)) || !current(ctx)))) {
      this.disconnect(ctx.endpointId);
      ctx.deny?.();
      return;
    }
    if (!this.observers.has(observer) || session.revision < observer.revision) return;
    observer.revision = session.revision;
    const { cursor, plan, revision } = session;
    const activity = plan.activities[cursor.activity];
    const next = nextCursor(session);
    let lease = this.leases.get(sessionId)?.lease;
    if (!direction && lease?.endpointId === ctx.endpointId) {
      this.release(sessionId, true);
      lease = null;
    }
    const mine = holds(lease, ctx, lease?.generation, this.clock());
    const owner = this.leases.get(sessionId);
    const live = owner?.presentation;
    const view = session.state === 'active' && !session.pending && lease?.expiresAt > this.clock()
      ? await cueView(this, ctx, activity, owner, mine && !ctx.assignmentId) : {};
    if (media.media && view.presentation?.args) {
      const resource = view.presentation.args.resource;
      view.captureDisabled = !await this.clips.mayCapture(ctx.identity, resource).catch(() => false);
    }
    if (activity.cues?.length) {
      if (!await this.authorize(ctx, session, mine) || !current(ctx)) {
        this.disconnect(ctx.endpointId);
        ctx.deny?.();
        return;
      }
      if (this.leases.get(sessionId) !== owner || owner?.presentation !== live || !this.observers.has(observer)
          || revision < observer.revision || (owner && owner.lease.expiresAt <= this.clock())) return;
    }
    if (provider?.contribution && native && session.state === 'active' && owner && owner.lease.expiresAt > this.clock()) {
      const shared = owner.contribution;
      if (native.participant) {
        // Correlation only. Never disclose the director's lease generation.
        owner.contributionToken ??= this.newId();
        native.contributionToken = owner.contributionToken;
        native.canShare = true;
      }
      if (shared && (mine || ctx === shared.ctx)) {
        const consent = shared.slotId === activity.slotId && current(shared.ctx)
          && await this.authorize(shared.ctx, session, true);
        if (!await this.authorize(ctx, session, mine) || !current(ctx)) {
          this.disconnect(ctx.endpointId);
          ctx.deny?.();
          return;
        }
        if (owner.contribution !== shared || this.leases.get(sessionId) !== owner || owner.lease.expiresAt <= this.clock()
            || owner.presentation !== live || !this.observers.has(observer) || revision < observer.revision) return;
        if (consent && current(shared.ctx)) {
          if (mine) native.reading = shared.view;
          if (ctx === shared.ctx) native.sharing = true;
        }
      }
    }
    const handoff = direction && this.handoffs.projection(ctx, session);
    await stream({ ...media, ...(this.guardianPresent(sessionId, ctx) && { guardianPresent: true }),
      ...description(session), ...(handoff && { handoff }), ...view, name: access.name, revision, cursor, instructions: activity.config.instructions,
      cue: cueText(activity, cursor.cue), next: next && cueText(plan.activities[next.activity], next.cue),
      ...(provider?.project && { provider: activity.provider, activity: native, started: Boolean(resume) }),
      ...(native && session.state === 'active' && native.kind !== 'unavailable' &&
        teachingView(provider, activity, lease?.expiresAt > this.clock() ? owner : null, profileOf(ctx) === session.participantId)),
      slotId: activity.slotId, pending: Boolean(session.pending),
      control: mine ? 'mine' : lease ? 'busy' : 'available',
      canDirect: Boolean(direction), local: local(session, ctx.identity) });
  }

  // Participant input is transient and never enters the command journal,
  // snapshots on disk, general observers or the next direction lease.
  async contribute(ctx, { sessionId, slotId, input, contributionToken }) {
    const owner = this.leases.get(sessionId);
    const valid = () => Boolean(owner && contributionToken && owner.contributionToken === contributionToken
      && current(ctx) && this.leases.get(sessionId) === owner && owner.lease.expiresAt > this.clock());
    if (!valid()) return denied;
    const session = await this.store.read(sessionId);
    const activity = session?.plan.activities[session.cursor.activity];
    if (!valid() || !session || session.state !== 'active' || session.pending || activity.slotId !== slotId
        || session.participantId !== profileOf(ctx) || !await this.authorize(ctx, session, true) || !valid()) return denied;
    const view = this.providers.get(activity.provider)?.contribution?.(input);
    if (view === undefined || (owner.contribution && owner.contribution.ctx !== ctx)
        || ![...this.observers].some(item => item.ctx === ctx && item.sessionId === sessionId)) return denied;
    if (!view) owner.contributionToken = null;
    owner.contribution = view && { view, ctx, slotId };
    await this.publish(session);
    return accepted;
  }

  async refresh(ctx, sessionId, generation) {
    const observer = [...this.observers].find(item => item.ctx === ctx && item.sessionId === sessionId);
    if (!observer) refuse();
    if (generation !== undefined) {
      if (!current(ctx) || !holds(this.leases.get(sessionId)?.lease, ctx, generation, this.clock())) return denied;
      await this.reconcileSession(ctx, sessionId, generation);
    }
    await this.deliver(observer, await this.store.read(sessionId));
    return accepted;
  }

  async publish(session) {
    for (const observer of [...this.observers]) if (observer.sessionId === session.sessionId) {
      try { await this.deliver(observer, session); } catch { this.snapshotFailed(session.sessionId, observer); }
    }
  }

  snapshotFailed(sessionId, affected) {
    this.logger?.warn?.('instruct.snapshot.failed', { sessionId, endpointId: affected?.ctx.endpointId });
    for (const observer of this.observers) {
      if (observer.sessionId !== sessionId || (affected && observer !== affected)) continue;
      this.removeObserver(observer);
      const { retry, deny } = observer.ctx;
      (retry ?? deny)?.();
    }
  }

  // Local withdrawal cannot interrupt another participant of the same guest.
  withdrawDirection(grant, sessionId) {
    for (const observer of [...this.observers]) {
      const { ctx } = observer;
      if (observer.sessionId !== sessionId || ctx.identity.actor.id !== grant.accountId || !ctx.observationOnly) continue;
      this.disconnect(ctx.endpointId);
      ctx.deny?.();
    }
    if (this.leases.get(sessionId)?.lease.actorId === grant.accountId) this.release(sessionId, true);
  }

  invalidate(grant) {
    // Fence the actor's whole projection. Other, independently authorized
    // targets can be reacquired only through a new admission.
    this.calls?.stop(grant);
    this.oversight?.retire(grant);
    for (const { ctx } of [...this.observers]) {
      if (ctx.householdId !== grant.householdId || ctx.identity.actor.id !== grant.accountId) continue;
      this.disconnect(ctx.endpointId);
      ctx.deny?.();
    }
    for (const [id, owner] of this.leases) if (owner.lease.actorId === grant.accountId) this.release(id, true);
    try {
      const stopped = this.media?.stop(grant);
      stopped?.catch?.(() => this.logger?.warn?.('instruct.media.stop.failed', { grantId: grant.id }));
    } catch {
      this.logger?.warn?.('instruct.media.stop.failed', { grantId: grant.id });
    }
  }

  disconnect(endpointId) {
    this.calls?.disconnect(endpointId);
    this.oversight?.disconnect(endpointId);
    for (const observer of this.observers) if (observer.ctx.endpointId === endpointId) {
      this.removeObserver(observer);
    }
    for (const [id, owner] of this.leases) {
      if (owner.lease.endpointId === endpointId) this.release(id, true);
      else if (owner.contribution?.ctx.endpointId === endpointId) {
        owner.contribution = null;
        owner.contributionToken = null;
        void this.store.read(id).then(session => this.publish(session)).catch(() => this.snapshotFailed(id));
      }
    }
  }

  // Server-side only. Wire commands carry the direction generation, never
  // the live target handle. Presentation cannot change the provider cursor.
  async acquireTarget(ctx, input) {
    return this.inOrder(input.sessionId, () => this.claimTarget(ctx, input));
  }

  // Called only inside the session lane. Takeover and expiry still bypass it.
  async claimTarget(ctx, { sessionId, generation, target, slot, mode = 'exclusive' }, permitted = async () => true) {
    if (!ctx?.identity?.actor?.id || !this.presentation || !['screen', 'piano'].includes(target?.kind) || typeof target.device !== 'string') return denied;
    const valid = () => current(ctx) && holds(this.leases.get(sessionId)?.lease, ctx, generation, this.clock())
      && (!this.iam || this.iam.current(ctx.identity) === true);
    const authorized = async () => {
      if (!valid()) return false;
      const session = await this.store.read(sessionId);
      return Boolean(session && canDirect(session, ctx.identity) && session.plan.activities[session.cursor.activity].slotId === slot
        && await permitted() && await this.authorize(ctx, session, true) && valid());
    };
    if (!valid()) return denied;
    const surface = { device: target.device, kind: target.kind, label: target.kind === 'piano' ? 'Piano' : 'Screen' };
    if (!await authorized() || !valid()) return denied;
    const lease = this.leases.get(sessionId);
    if (this.presentation.owns(lease.target)) return { status: 'busy' };
    const handle = this.presentation.acquire({ owner: sessionId, actor: ctx.identity.actor.id, current: valid, authorized },
      surface, slot, mode);
    if (handle.generation) lease.target = handle;
    return handle;
  }

  present(handle, cue) { return this.presentation.present(handle, cue); }
  observeTarget(handle) { return this.presentation.observe(handle); }
  releaseTarget(handle) { return this.presentation.release(handle); }

  release(id, notify = false) {
    const owner = this.leases.get(id);
    if (!owner) return;
    if (owner.target) this.presentation.release(owner.target, { leave: false });
    this.leases.delete(id);
    this.logger?.info?.('instruct.direction.released', { actorId: owner.lease.actorId, sessionId: id, endpointId: owner.lease.endpointId });
    owner.cancel();
    owner.offer?.cancel();
    delete owner.offer;
    this.retireHandle(owner);
    if (notify) void this.store.read(id).then(value => this.publish(value)).catch(() => this.snapshotFailed(id));
  }

  retireHandle(owner) {
    if (!owner?.handle) return;
    const opened = owner.handle;
    owner.handle = null;
    void this.close(opened);
  }

  async close({ provider, handle, dispose }) {
    try { dispose?.(); } catch { this.logger?.warn?.('instruct.observation.close.failed'); }
    try { await provider.close(handle); } catch { this.logger?.warn?.('instruct.close.failed'); }
  }

  arm(id, lease, owner = { taps: new Map() }) {
    const cancel = this.schedule(() => {
      if (this.leases.get(id)?.cancel === cancel) this.release(id, true);
    }, lifetime);
    this.leases.set(id, Object.assign(owner, { lease, cancel }));
  }

  // This selector handles prompt transport only. No generic provider input,
  // takeover, handoff, scoring, presentation or lease credential crosses it.
  async guide(ctx, { sessionId, action, revision, id }) {
    if (!ctx.observationOnly || !['start', 'hold', 'resume'].includes(action)
        || ![...this.observers].some(item => item.ctx === ctx && item.sessionId === sessionId)) return denied;
    checkId(id);
    return this.inOrder(sessionId, async () => {
      const session = await this.store.read(sessionId);
      if (!session || !await this.authorize(ctx, session, true) || !current(ctx)) return denied;
      if (session.revision !== revision || session.pending || !transition(session, action)
          || this.leases.get(sessionId)?.lease.expiresAt > this.clock()) return conflict;
      this.release(sessionId);
      const lease = leaseFor(ctx, this.newId(), sessionId, this.clock());
      this.arm(sessionId, lease);
      try {
        const result = await this.execute(ctx, { sessionId, id, action, generation: lease.generation, sequence: 1, revision });
        this.logger?.info?.('instruct.guidance', { actorId: ctx.identity.actor.id, sessionId, action, status: result.status });
        return result;
      } finally {
        if (this.leases.get(sessionId)?.lease.generation === lease.generation) this.release(sessionId, true);
      }
    });
  }

  async acquire(ctx, id, takeover = false) {
    if (ctx.observationOnly) return denied;
    const session = await this.store.read(id);
    if (!ctx.endpointId || !session || !canDirect(session, ctx.identity) || !await this.authorize(ctx, session, true)
        || !current(ctx) || (takeover && !local(session, ctx.identity))) return denied;
    const prior = this.leases.get(id);
    if (prior && prior.lease.expiresAt > this.clock() && !takeover) return conflict;
    if (takeover) this.oversight?.endSession(id);
    this.release(id);
    const lease = leaseFor(ctx, this.newId(), id, this.clock());
    this.arm(id, lease);
    this.logger?.info?.('instruct.direction.acquired', { actorId: lease.actorId, sessionId: id, endpointId: ctx.endpointId, takeover });
    const busy = this.lanes.has(id);
    if (busy || session.pending) {
      // Never block a takeover on the old direction. Check its receipt
      // after dispatch settles, even when the acknowledgement was lost.
      const recovery = this.reconcileSession(ctx, id, lease.generation);
      if (busy) void recovery.catch(() => {
        if (this.leases.get(id)?.lease.generation === lease.generation) this.snapshotFailed(id);
      });
      else await recovery;
    }
    const latest = await this.store.read(id);
    await this.publish(latest);
    if (latest.state === 'completed') return accepted;
    if (!current(ctx) || !holds(this.leases.get(id)?.lease, ctx, lease.generation, this.clock())) return denied;
    return { ...accepted, generation: lease.generation };
  }

  async renew(ctx, id, generation) {
    const owner = this.leases.get(id);
    const valid = () => this.leases.get(id) === owner && holds(owner?.lease, ctx, generation, this.clock());
    if (!valid()) return denied;
    const session = await this.store.read(id);
    if (!session || !canDirect(session, ctx.identity) || !await this.authorize(ctx, session, true) || !current(ctx)) {
      if (valid()) this.release(id, true);
      return denied;
    }
    if (!valid()) return denied;
    const shared = owner.contribution;
    if (shared && (!current(shared.ctx) || !await this.authorize(shared.ctx, session, true))
        && valid() && owner.contribution === shared) {
      owner.contribution = null;
      owner.contributionToken = null;
      await this.publish(session);
    }
    if (!valid() || !current(ctx)) return denied;
    owner.cancel();
    this.arm(id, { ...owner.lease, expiresAt: this.clock() + lifetime }, owner);
    // Renewal bypasses a slow TV wake. A late check cannot replace a newer
    // presentation, undo dismissal or revive a former director.
    const live = owner.presentation;
    if (live && live.status !== 'failed') {
      const permitted = await currentPresentation(this, ctx, session, owner, live);
      if (!valid() || !current(ctx)) return denied;
      if (owner.presentation === live && !permitted) {
        releaseClip(this, owner);
        owner.presentation = { status: 'failed', code: 'UNAVAILABLE' };
        await this.publish(session);
      }
    }
    return accepted;
  }

  // Provider commands and target acquisition share the session cursor.
  async direct(ctx, input) {
    if (ctx.observationOnly) return denied;
    const command = structuredClone(input);
    const { sessionId } = command;
    if (!current(ctx) || !holds(this.leases.get(sessionId)?.lease, ctx, command.generation, this.clock())) return denied;
    // A pending wake owns the lane. Stop can revoke that exact claim
    // without waiting on the device, with the usual authority and tap checks.
    if (command.action === 'dismiss' && this.leases.get(sessionId).presentation?.status === 'pending') {
      return this.execute(ctx, command);
    }
    return this.inOrder(sessionId, () => this.execute(ctx, command));
  }

  async inOrder(sessionId, operation) {
    const prior = this.lanes.get(sessionId);
    const task = Promise.resolve(prior).then(operation, operation);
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
    fields(command, ['sessionId', 'generation', 'id', 'sequence', 'revision', 'action',
      ...(['activity', 'present'].includes(action) ? ['input'] : [])]);
    const owner = this.leases.get(sessionId);
    if (owner.taps.has(id)) return owner.taps.get(id) === hash ? { ...accepted, revision } : conflict;
    if (session.pending || revision !== session.revision || sequence !== owner.lease.sequence + 1) return conflict;
    if (action === 'present' || action === 'dismiss') {
      if (ctx.assignmentId) return denied;
      if (session.state !== 'active' || !canDirect(session, ctx.identity)) return conflict;
      if (action === 'present') {
        if (owner.presentation && owner.presentation.status !== 'failed') return conflict;
        let live, pending;
        try {
          live = await presentClip(this, ctx, session, command, valid, async (handle, view) => {
            owner.clipTarget = handle;
            pending = owner.presentation = view;
            owner.taps.set(id, hash);
            owner.lease = { ...owner.lease, sequence };
            await this.publish(session);
          });
        } catch (error) {
          if (error.code === 'invalid_program') throw error;
          live = { status: 'failed', code: 'UNAVAILABLE' };
        }
        // A selection that is not a clip cue changes nothing: direction stays.
        if (!live && await allowed() && valid()) return conflict;
        if (!live || !await allowed() || !valid()) {
          if (valid()) this.release(sessionId, true);
          return denied;
        }
        if (pending && owner.presentation !== pending) return { ...accepted, revision };
        if (live.status === 'failed') releaseClip(this, owner);
        owner.presentation = live;
      } else {
        releaseClip(this, owner, owner.presentation?.status !== 'pending');
        owner.presentation = null;
      }
      owner.taps.set(id, hash);
      owner.lease = { ...owner.lease, sequence };
      await this.publish(session);
      return { ...accepted, revision };
    }
    if (owner.offer && !this.handoffs.active(session)) {
      owner.offer.cancel();
      delete owner.offer;
    }
    if (owner.presentation || !transition(session, action)) return conflict;
    const index = session.cursor.activity;
    const activity = session.plan.activities[index];
    const run = session.runs[index];
    const provider = this.providers.get(activity.provider);
    const turn = owner.teaching?.turn ?? 'learner';
    if (turn === 'demonstrator' && action !== 'activity') return conflict;
    if (action === 'activity' && (command.input?.type === 'teaching' || command.input?.type === 'preview' || turn === 'demonstrator')) {
      if (!provider || !run.resumeRef || session.state !== 'active' || ctx.observationOnly) return denied;
      const overlay = teachingChange(provider, activity, owner.teaching, command.input);
      if (!overlay || !await allowed() || !valid()) return denied;
      // A handoff discards the example but cannot make this problem fresh.
      // Persist only its revision, never the demonstration or a receipt.
      if (command.input?.move === 'demonstrate' && Number.isSafeInteger(run.providerRevision)
          && run.demonstratedRevision !== run.providerRevision) {
        const marked = structuredClone(session);
        marked.runs[index].demonstratedRevision = run.providerRevision;
        if (await this.store.save(marked, session, async () => await allowed() && valid()) === false || !valid()) return denied;
      }
      // When a learner has a separate screen, let them acquire direction
      // normally. A shared screen stays connected to its existing driver.
      if (command.input?.move === 'your-turn' && profileOf(ctx) !== session.participantId) {
        const learner = [...this.observers].find(o => o.sessionId === sessionId && !o.ctx.observationOnly
          && profileOf(o.ctx) === session.participantId && current(o.ctx));
        if (learner && await this.authorize(learner.ctx, session, true) && current(learner.ctx) && valid()) {
          this.release(sessionId);
          await this.publish(session);
          return { ...accepted, revision };
        }
        if (!valid()) return denied;
      }
      owner.teaching = overlay;
      // A stream of notes should not grow the tap journal. A repeated note
      // with an old sequence is already rejected by the direction lease.
      if (command.input.type === 'teaching') owner.taps.set(id, hash);
      owner.lease = { ...owner.lease, sequence };
      await this.publish(session);
      return { ...accepted, revision };
    }
    if (!provider || (action === 'activity' && (!run.resumeRef || !provider.accepts?.(command.input)))) return denied;
    const clip = provider.requiredClip?.(activity.config, activity.cues, command.input);
    if (clip && (!await this.clips.verify(ctx.identity, clip, 'overlay') || !valid())) return denied;
    if (!owner.handle) {
      const handle = await provider.open(...source(session, ctx));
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
    const opened = live.handle;
    const activeHandle = () => valid() && live.handle === opened;
    this.writing.add(pending.key);
    const dispatch = async () => {
      try {
        return await provider.dispatch(opened.handle, {
          actorId: ctx.identity.actor.id, turn: 'learner',
          demonstrated: Number.isSafeInteger(run.providerRevision) && run.demonstratedRevision === run.providerRevision,
          action, input: command.input, ...(clip && { resource: clip.resource }), idempotencyKey: pending.key,
          expectedRevision: run.providerRevision, cursor: session.cursor, current: activeHandle, authorized: allowed,
          leaving: transition(session, action).cursor.activity !== index || action === 'finish',
        });
      } finally { this.writing.delete(pending.key); }
    };
    let receipt;
    try {
      receipt = await awaitReceipt(this.schedule, dispatch());
    } catch (error) {
      this.retireHandle(live);
      throw error;
    }
    if (!ctx.observationOnly && !valid()) return denied;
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
    // Guest guidance only drives local prompts. It has no external receipt
    // requiring reconciliation, so a lost lease must cancel even a staged tap.
    return this.commit(ctx, staged, receipt, async () => await allowed() && valid());
  }

  async reconcileSession(ctx, id, generation = this.leases.get(id)?.lease.generation) {
    return this.recovery.execute(ctx, id, generation);
  }

  async commit(ctx, staged, receipt = {}, permitted) {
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
      const expected = { key: staged.assignmentId, slotId: run.slotId, stepKey: run.stepKey,
        activityRevision: plan.revision, attemptId: receipt.attemptId };
      await this.recordOutcome({ ...ctx, participantId: staged.participantId, expected, permitted }, reference, staged.launchRevision);
      if (!next.evidence.some(row => row.provider === reference.provider && row.receiptId === reference.receiptId)) next.evidence.push(reference);
    }
    next.decisions.push({ ...pending, revision });
    if (await this.store.save(next, staged, permitted) === false) {
      if (!ctx.observationOnly) return denied;
      const restored = { ...staged, pending: null };
      await this.store.save(restored, staged);
      await this.publish(restored);
      return denied;
    }
    this.oversight?.advanced(next);
    const lease = this.leases.get(sessionId);
    if (lease) delete lease.teaching;
    if (lease && (next.state !== 'active' || next.cursor.activity !== cursor.activity)) {
      lease.contribution = null;
      lease.contributionToken = null;
    }
    if (lease?.offer) {
      lease.offer.cancel();
      delete lease.offer;
    }
    if (next.state === 'completed') {
      this.calls?.finish(sessionId);
      this.oversight?.endSession(sessionId);
      this.release(sessionId);
    } else if (next.cursor.activity !== cursor.activity) {
      const owner = this.leases.get(sessionId);
      if (owner?.target?.slot === activity.slotId) this.presentation.release(owner.target, { leave: false });
      this.retireHandle(owner);
    }
    await this.publish(next);
    return { ...accepted, revision };
  }
}
