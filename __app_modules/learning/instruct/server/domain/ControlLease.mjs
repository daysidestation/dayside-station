import { controls } from '../../portable/activity.mjs';

export const lifetime = 30_000;

export function leaseFor(ctx, generation, sessionId, now) {
  return Object.freeze({ generation, sessionId, sequence: 0, expiresAt: now + lifetime,
    actorId: ctx.identity.actor.id, principal: ctx.identity.session.id, endpointId: ctx.endpointId });
}

export function holds(lease, ctx, generation, now) {
  return Boolean(lease && lease.expiresAt > now && generation === lease.generation &&
    ctx.endpointId && ctx.endpointId === lease.endpointId && ctx.identity.actor.id === lease.actorId &&
    ctx.identity.session.id === lease.principal);
}

export function local(session, identity) {
  return identity.membership.personId === session.participantId || identity.actor.id === session.ownerId;
}

export function canDirect(session, identity) {
  return session.state !== 'completed' && (session.mode !== 'independent' || identity.membership.personId === session.participantId);
}

export function nextCursor(session) {
  const { activity, cue } = session.cursor;
  const activities = session.plan.activities;
  if (activities[activity].cues?.[cue + 1]) return { activity, cue: cue + 1 };
  return activities[activity + 1] ? { activity: activity + 1, cue: 0 } : null;
}

export function transition(session, action) {
  if (action === 'activity' && session.state === 'active') return { state: 'active', cursor: session.cursor };
  if (typeof action !== 'string' || !controls[session.state]?.includes(action)) return null;
  const cursor = action === 'next' ? nextCursor(session) : session.cursor;
  const state = action === 'hold' ? 'paused' : action === 'finish' ? 'completed' : 'active';
  return cursor && { state, cursor };
}
