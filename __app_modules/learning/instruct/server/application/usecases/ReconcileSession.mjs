import { ApplicationError } from '#apps/common/errors/ApplicationError.mjs';
import { canDirect, holds } from '../../domain/ControlLease.mjs';
import { awaitReceipt, resultReceipts } from '../ports/IResultReceipts.mjs';

function denied() {
  throw new ApplicationError('Access denied', { code: 'instruct_denied' });
}

// Only the current director can resolve a pending write. Observation alone
// never transfers control, opens a device or replays a previous command.
export class ReconcileSession {
  constructor(sessions, source) {
    this.sessions = sessions;
    this.source = source;
  }

  execute(ctx, id, generation) {
    const service = this.sessions;
    const current = () => !ctx.current || ctx.current();
    const valid = () => current() && holds(service.leases.get(id)?.lease, ctx, generation, service.clock());
    if (ctx.observationOnly || !valid()) denied();
    return service.inOrder(id, async () => {
      const session = await service.store.read(id);
      const permitted = async () => valid() && await service.authorize(ctx, session, true) && valid();
      if (!session || !canDirect(session, ctx.identity) || !await permitted()) denied();
      if (session.pending) {
        const { key } = session.pending;
        const activity = session.plan.activities[session.cursor.activity];
        const provider = service.providers.get(activity.provider);
        const receipts = resultReceipts(provider, ...this.source(session, ctx), valid);
        // Even a surviving connection must reopen from the confirmed cursor.
        service.retireHandle(service.leases.get(id));
        const outstanding = service.writing.has(key);
        const receipt = await awaitReceipt(service.schedule, receipts.lookup(key)).catch(() => {
          service.logger?.warn?.('instruct.receipt.unavailable', { sessionId: id, actorId: ctx.identity.actor.id });
          return null;
        });
        if (!await permitted()) denied();
        if (receipt?.cancelled === true) {
          // A timed-out write could still land after a negative lookup.
          if (!outstanding) {
            const restored = { ...session, pending: null };
            if (await service.store.save(restored, session, permitted) === false) denied();
            await service.publish(restored);
          }
        } else if (receipt) {
          const result = await service.commit(ctx, session, receipt, permitted);
          if (result.status !== 'accepted') denied();
          service.writing.delete(key);
        }
      }
      const latest = await service.store.read(id);
      if (!latest || !await service.authorize(ctx, latest) || !current()
          || (latest.state !== 'completed' && !valid())) denied();
      const { sessionId, state, revision, cursor, pending, evidence } = latest;
      if (session.pending) service.logger?.info?.('instruct.receipt.checked', {
        sessionId, actorId: ctx.identity.actor.id, endpointId: ctx.endpointId, revision, pending: Boolean(pending),
      });
      return { snapshot: { sessionId, state, revision, cursor },
        pending: pending ? [{ id: pending.id, action: pending.action }] : [],
        confirmed: evidence.map(({ provider, receiptId }) => ({ provider, receiptId })) };
    });
  }
}
