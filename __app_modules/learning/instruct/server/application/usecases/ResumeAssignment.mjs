import { canDirect, holds, leaseFor } from '../../domain/ControlLease.mjs';

const refused = { status: 403 };
const current = ctx => !ctx.current || ctx.current();
const participant = ctx => ctx.identity.membership.storageKey ?? ctx.identity.membership.personId;

// An offer lives only on the source lease. Its opaque tokens are unique to
// each authorized observing connection. No token goes into a URL or store.
export class ResumeAssignment {
  constructor(sessions) { this.sessions = sessions; }

  active(session) {
    const { leases, clock } = this.sessions;
    const owner = leases.get(session.sessionId);
    const offer = owner?.offer;
    if (offer && offer.revision === session.revision && offer.assignmentId === session.assignmentId
      && offer.participantId === session.participantId && offer.expiresAt > clock()
      && session.state === 'paused' && !session.pending && current(offer.source)
      && holds(owner.lease, offer.source, offer.generation, clock())) return offer;
  }

  projection(ctx, session) {
    const offer = this.active(session);
    if (!offer) return;
    const { expiresAt } = offer;
    if (ctx.endpointId === offer.source.endpointId) return { expiresAt };
    if (!ctx.endpointId || participant(ctx) !== offer.participantId) return;
    if (!offer.tokens.has(ctx)) offer.tokens.set(ctx, this.sessions.newId());
    return { expiresAt, token: offer.tokens.get(ctx) };
  }

  async offer(ctx, { sessionId, generation, revision }) {
    const service = this.sessions;
    return service.inOrder(sessionId, async () => {
      const session = await service.store.read(sessionId);
      const owner = service.leases.get(sessionId);
      const valid = () => current(ctx) && holds(service.leases.get(sessionId)?.lease, ctx, generation, service.clock());
      if (!valid() || !session?.assignmentId || session.pending || session.state !== 'paused'
        || session.revision !== revision || !canDirect(session, ctx.identity)
        || !await service.authorize(ctx, session, true)) return refused;
      const runRevision = await service.enrollment.bind(ctx).continuation(session);
      if (!runRevision || !await service.authorize(ctx, session, true) || !valid()) return refused;
      if (this.active(session)) return { status: 'conflict' };
      const offer = { source: ctx, generation, revision, runRevision, assignmentId: session.assignmentId,
        participantId: session.participantId, tokens: new Map(), expiresAt: service.clock() + 60_000 };
      owner.offer = offer;
      offer.cancel = service.schedule(() => {
        if (owner.offer !== offer) return;
        delete owner.offer;
        void service.store.read(sessionId).then(value => service.publish(value)).catch(() => service.snapshotFailed(sessionId));
      }, 60_000);
      await service.publish(session);
      return { status: 'accepted' };
    });
  }

  async redeem(ctx, token, sessionId) {
    const service = this.sessions;
    return service.inOrder(sessionId, async () => {
      const session = await service.store.read(sessionId);
      const offer = session && this.active(session);
      const valid = () => current(ctx) && this.active(session) === offer && offer.tokens.get(ctx) === token
        && [...service.observers].some(observer => observer.ctx === ctx && observer.sessionId === sessionId);
      if (!offer || !token || !valid() || ctx.endpointId === offer.source.endpointId
        || participant(ctx) !== session.participantId || !canDirect(session, ctx.identity)
        || !await service.authorize(ctx, session, true)
        || await service.enrollment.bind(ctx).continuation(session) !== offer.runRevision
        || !await service.authorize(offer.source, session, true)
        || !await service.authorize(ctx, session, true) || !valid()) return refused;
      // The enrollment may change while permissions are checked. Keep its
      // writer lock through token consumption, never through network delivery.
      const lease = await service.enrollment.bind(ctx).withRevision(session.assignmentId, offer.runRevision, () => {
        if (!valid() || !current(offer.source)) return null;
        const replacement = leaseFor(ctx, service.newId(), sessionId, service.clock());
        service.release(sessionId);
        service.arm(sessionId, replacement);
        return replacement;
      });
      if (!lease) return refused;
      await service.publish(session);
      return { status: 'accepted', generation: lease.generation, revision: session.revision };
    });
  }
}
