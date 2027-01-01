import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { canonical } from '#system/utils/canonicalJson.mjs';
import { schedule, selectedPlan } from '../../domain/Occurrence.mjs';
import { resolvePlan } from '../../domain/Program.mjs';
import { validNow } from '../../domain/InstructionScope.mjs';
import { hostActivities } from '../enrollment.mjs';
import { targetFor } from './ReadAssigned.mjs';

const deny = () => { throw new ApplicationError('Access denied', { code: 'instruct_denied' }); };

// A local endpoint can see released work and accept a specific prompt.
// It never gets a live handle, a lease or an instructor's preparation.
export class ParticipantAssignments {
  constructor(deps) { Object.assign(this, deps); }

  disconnect(endpointId) {
    this.sessions.calls?.disconnect(endpointId);
    this.oversight.disconnect(endpointId);
  }

  async available(identity, plan, entry) {
    const participant = identity.membership.storageKey;
    for (const activity of plan.activities) {
      const { provider, config, slotId } = activity;
      const port = this.activities.get(provider);
      // A picked profile has no account to ask about. The instructor chose this work and the screen is at home.
      const asks = !identity.house;
      if (!port || (asks && port.materialAction) || (port.safe && !port.safe())
          || !await port.validate(config, 'supervised')) return false;
      if (asks && (port.permitsAssignment ? !await port.permitsAssignment(identity, participant)
        : port.permitted && !await port.permitted(identity, false, config, participant))) return false;
      if (port.preflight) {
        const prepared = await port.preflight(config, participant);
        if (!prepared || (entry.state === 'launched'
            && prepared.nativeRevision !== entry.rows.find(item => item.slotId === slotId)?.nativeRevision)) return false;
      }
      if (port.safe && !port.safe()) return false;
    }
    return true;
  }

  async read(ctx, host, checking) {
    const version = ctx.version;
    const { householdId, access, oversight, clock } = this;
    const { identity } = ctx;
    if (!['school', 'piano', 'fitness'].includes(host) || !await access.participant(identity)) deny();
    const participantId = identity.membership.storageKey;
    if (!(await this.school.learners(householdId)).some(row => row.id === participantId)) deny();
    const canWrite = await access.participant(identity, true);
    const { revision, grants } = canWrite ? await this.relationships.read() : { grants: [] };
    const sessions = (await this.sessions.store.list()).filter(row => row.householdId === householdId
      && row.participantId === participantId && row.state !== 'completed');
    const assignments = [], offers = new Map();
    for (const run of await this.store.list()) {
      if (run.participantId !== participantId) continue;
      for (const entry of schedule(run, clock())) {
        if (!entry.assignmentId || !['ready', 'launched'].includes(entry.state)) continue;
        const plan = selectedPlan(run, entry);
        const compatible = hostActivities(plan, host);
        if (!compatible.length || !await this.available(identity, plan, entry)) continue;
        const { assignmentId, title, position, effectiveDate } = entry;
        const live = sessions.filter(item => item.assignmentId === assignmentId);
        const [session] = live;
        if (session && (live.length !== 1 || entry.state !== 'launched'
            || canonical(resolvePlan(plan, { mode: session.mode })) !== canonical(session.plan))) continue;
        const activity = plan.activities[session?.cursor.activity ?? 0];
        const guidance = [];
        const state = session?.state ?? entry.state;
        const prompt = host === 'school' && activity.provider === 'instruct.prompt';
        const media = session && canWrite && !checking && await this.sessions.calls?.project(ctx, session);
        assignments.push({ ...media, ...(session && this.sessions.guardianPresent?.(session.sessionId) && { guardianPresent: true }),
          assignmentId, title, position, effectiveDate, state, guidance,
          ...(prompt && { instructions: activity.config.instructions }) });
        if (!prompt || !session || session.mode === 'independent' || targetFor(householdId, run)?.discipline !== 'instruct'
            || !plan.activities.every(item => item.provider === 'instruct.prompt')) continue;
        for (const row of grants) {
          if (row.participantId !== participantId || row.householdId !== householdId || row.resourceId !== run.runId
              || row.discipline !== 'instruct' || row.effect !== 'allow' || !row.actions.includes('direct')
              || !validNow(row, clock()) || !await access.offersDirection(row, grants)) continue;
          const active = oversight.directorApproval(row, session);
          if (active && active !== row.id) continue;
          const member = this.iam.members(householdId).find(item => item.active && item.accountId === row.accountId);
          if (!member) continue;
          const instructor = await this.instructorName?.(member.storageKey) || row.personId;
          const approved = oversight.proof(row, session.sessionId, true, session);
          const approvalId = approved && oversight.approvalId(row, session.sessionId);
          const signature = canonical([row, assignmentId, session.sessionId,
            approvalId || [revision, run.revision, session.revision]]);
          const token = ctx.offers.get(signature)?.token ?? this.newId();
          offers.set(signature, { token, row, session, approved, approvalId });
          guidance.push({ token, instructor, instructorId: member.storageKey ?? member.personId, condition: row.condition, approved,
            directorPresent: approved && oversight.present(row, session.sessionId) });
        }
      }
    }
    if (!await access.participant(identity, canWrite) || !ctx.current()
        || (canWrite && (await this.relationships.read()).revision !== revision)
        || [...offers.values()].some(({ row }) => !validNow(row, clock()))) deny();
    // Rechecking acceptance must not replace the last offers actually sent
    // to the browser. A concurrent withdrawal invalidates any earlier view.
    if (checking) return offers.get(checking)?.token;
    if (version !== ctx.version) return null;
    ctx.offers = offers;
    return assignments;
  }

  async decide(ctx, host, action, token) {
    const previous = [...ctx.offers.entries()].find(([, value]) => value.token === token);
    if (!await this.access.participant(ctx.identity, true) || !ctx.current()) deny();
    if (!previous && action === 'stop') return 'stale';
    if (!previous) deny();
    const [signature, { row, session, approved, approvalId }] = previous;
    // A stop remains usable across a transport transition. Only a fresh
    // offer on this exact endpoint can authorize a positive decision.
    if (action === 'accept') {
      if (approved || session.pending) deny();
      if (await this.read(ctx, host, signature) !== token) deny();
      const latest = await this.sessions.store.read(session.sessionId);
      if (ctx.offers.get(signature)?.token !== token || !ctx.current() || latest?.revision !== session.revision
          || latest.pending || latest.assignmentId !== session.assignmentId || latest.participantId !== row.participantId
          || latest.householdId !== this.householdId || !validNow(row, this.clock())) deny();
      ctx.offers.delete(signature);
      this.oversight.acceptParticipant(ctx, row, session);
      await this.sessions.publish(session);
    } else {
      if (!ctx.current() || (action === 'stop') !== approved) deny();
      ctx.offers.delete(signature);
      if (approved && !this.oversight.withdrawParticipant(row, session.sessionId, approvalId, ctx.endpointId)) return 'stale';
    }
    this.logger?.info?.('instruct.participant.decision', { actorId: ctx.identity.actor.id, sessionId: session.sessionId,
      grantId: row.id, decision: action });
    return action;
  }
}
