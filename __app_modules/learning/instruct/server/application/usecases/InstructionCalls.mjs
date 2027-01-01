import { targetFor } from './ReadAssigned.mjs';

function channels(scope, participantVideo, overlay) {
  const directions = [scope.listen ? 'sendrecv' : 'sendonly'];
  const receive = participantVideo && scope.watch;
  if (overlay && (receive || scope.present)) {
    const video = receive && scope.present ? 'sendrecv' : receive ? 'recvonly' : 'sendonly';
    directions.push(video, video);
  }
  return directions;
}

const opposite = { sendrecv: 'sendrecv', sendonly: 'recvonly', recvonly: 'sendonly' };

// A ticket exists only while its parent assignment/lesson connection is
// authorized. It locates an endpoint, never authorizes a call by itself.
export class InstructionCalls {
  tickets = new Map();

  constructor(deps) { Object.assign(this, deps); }

  async eligible(ctx, session, role) {
    const { identity } = ctx;
    if (!ctx.current() || !session?.assignmentId || session.householdId !== this.householdId
        || session.state === 'completed' || session.mode === 'independent'
        || !await this.access.mediaEndpoint(identity)) return false;
    const run = await this.store.read(session.assignmentId.split(':')[0]);
    if (!run || run.participantId !== session.participantId || !run.frozen[session.assignmentId]
        || run.completedKeys.includes(session.assignmentId)) return false;
    const target = targetFor(this.householdId, run);
    if (!target || !session.plan.activities.every(activity => activity.provider.split('.')[0] === target.discipline)) return false;
    if (ctx.native) {
      if (role !== 'participant' || !(await this.school.learners(this.householdId)).some(row => row.id === session.participantId)
          || !await this.participant.available(identity, session.plan, run.frozen[session.assignmentId])) return false;
    } else if (!await this.sessions.authorize(ctx, session)) return false;
    if (role === 'participant') {
      return session.participantId === (identity.membership.storageKey ?? identity.membership.personId)
        && !identity.membership.roles.includes('instruct-only');
    }
    return !ctx.native && this.access.mediaScope(identity, target, session);
  }

  async project(ctx, session) {
    const { membership } = ctx.identity;
    const role = ctx.native || (!ctx.observationOnly && session.participantId === (membership.storageKey ?? membership.personId))
      ? 'participant' : 'instructor';
    // A failed optional service cannot fail a lesson snapshot.
    try {
      if (!await this.eligible(ctx, session, role) || !ctx.current()) return {};
      const { sessionId, assignmentId, participantId } = session;
      const participantVideo = session.plan.activities.every(item => this.activities.get(item.provider)?.participantVideo !== false);
      const ticket = [...this.tickets.values()].find(item => item.ctx === ctx && item.sessionId === sessionId);
      if (ticket) return { media: ticket.token };
      const token = this.newId();
      this.tickets.set(token, { token, ctx, sessionId, role, assignmentId, participantId, participantVideo });
      return { media: token };
    } catch { return {}; }
  }

  async current(endpoint) {
    const ticket = endpoint.ticket;
    if (!ticket || ticket.endpoint !== endpoint || !endpoint.current() || !ticket.ctx.current()) return false;
    const session = await this.sessions.store.read(ticket.sessionId);
    if (session?.assignmentId !== ticket.assignmentId || session.participantId !== ticket.participantId) return false;
    const scope = await this.eligible(ticket.ctx, session, ticket.role);
    if (!scope || !this.bound(endpoint)) return false;
    if (ticket.role === 'instructor') {
      const { call } = endpoint;
      if (call) {
        const current = channels(scope, call.participant.ticket.participantVideo, call.overlay);
        // A changed authorization must never expand or silently keep an
        // existing peer connection. Renegotiation requires fresh consent.
        if ((call.dropIn && !scope.dropIn) || current.join() !== endpoint.directions.join()) return false;
      }
      endpoint.scope = scope;
    }
    return true;
  }

  bound(endpoint) {
    const ticket = endpoint.ticket;
    return ticket && this.tickets.get(ticket.token) === ticket && ticket.endpoint === endpoint
      && endpoint.current() && ticket.ctx.current();
  }

  async join(endpoint, token, overlay) {
    const ticket = this.tickets.get(token);
    const identity = ticket?.ctx.identity;
    // A screen without a sign-in is known only by the ticket its own assignment connection received.
    const same = identity && (identity.house || (identity.actor.id === endpoint.identity.actor.id
      && identity.session.id === endpoint.identity.session.id && identity.membership.personId === endpoint.identity.membership.personId));
    if (!same || ticket.endpoint || identity.householdId !== endpoint.identity.householdId) return endpoint.deny();
    endpoint.identity = identity;
    endpoint.overlay = overlay;
    endpoint.ticket = ticket;
    ticket.endpoint = endpoint;
    if (!await this.current(endpoint)) return this.reject(endpoint);
    endpoint.ready = true;
    this.heartbeat(endpoint);
    endpoint.send({ type: 'ready', role: ticket.role });
  }

  heartbeat(endpoint) {
    endpoint.expire?.();
    endpoint.expire = this.schedule(() => this.reject(endpoint), 8000);
  }

  async invite(endpoint) {
    const { sessionId, role, ctx } = endpoint.ticket;
    if (role !== 'instructor' || endpoint.call || !await this.current(endpoint)) return this.reject(endpoint);
    const members = () => [...this.tickets.values()].filter(item =>
      item.role === 'participant' && item.sessionId === sessionId && item.endpoint?.ready && this.bound(item.endpoint));
    const [member] = members();
    const participant = member?.endpoint;
    const { membership } = ctx.identity;
    const name = await this.instructorName?.(membership.storageKey ?? membership.personId) || membership.personId;
    if (!participant || !await this.current(participant)) return endpoint.send({ type: 'unavailable' });
    if (!await this.current(endpoint) || !this.bound(participant)) return this.reject(endpoint);
    const busy = [...this.tickets.values()].some(item => item.endpoint?.call &&
      [participant.identity.actor.id, endpoint.identity.actor.id].includes(item.ctx.identity.actor.id));
    if (busy || members().length !== 1 || participant.identity.actor.id === endpoint.identity.actor.id) return endpoint.send({ type: 'unavailable' });
    const callId = this.newId();
    const call = { callId, instructor: endpoint, participant, phase: 'ringing', dropIn: endpoint.scope.dropIn === true,
      overlay: endpoint.overlay && participant.overlay };
    endpoint.directions = channels(endpoint.scope, participant.ticket.participantVideo, call.overlay);
    participant.directions = endpoint.directions.map(direction => opposite[direction]);
    endpoint.call = participant.call = call;
    call.cancel = this.schedule(() => this.end(call), 30000);
    endpoint.send({ type: 'ringing', callId });
    participant.send({ type: 'incoming', callId, name });
    this.audit(call, 'invite');
    if (call.dropIn) this.connect(call);
  }

  connect(call) {
    call.phase = 'accepted';
    call.cancel();
    for (const endpoint of [call.participant, call.instructor]) {
      endpoint.send({ type: 'accepted', callId: call.callId, overlay: call.overlay, directions: endpoint.directions });
    }
    this.audit(call, call.dropIn ? 'drop-in' : 'accept');
  }

  async exchange(endpoint, message) {
    const { type, callId } = message;
    const call = endpoint.call;
    if (!call || call.callId !== callId) return this.reject(endpoint);
    const instructor = call.instructor === endpoint;
    const peer = instructor ? call.participant : call.instructor;
    if (type === 'leave' || (type === 'decline' && !instructor && call.phase === 'ringing')) return this.end(call, type);
    if (!await this.current(endpoint) || !await this.current(peer)) return this.reject(endpoint);
    if (call !== endpoint.call || !this.bound(endpoint) || !this.bound(peer)) return;
    if (type === 'accept' && !instructor && call.phase === 'ringing') {
      return this.connect(call);
    }
    if (type === 'offer' && instructor && call.phase === 'accepted') call.phase = 'offered';
    else if (type === 'answer' && !instructor && call.phase === 'offered') call.phase = 'answered';
    else if (type === 'ice' && (call.phase === 'answered' || instructor && call.phase === 'offered')) {
      // Candidates follow the sender's description.
    } else if (type !== 'tracks' || call.phase !== 'answered'
        || [message.voice, message.camera, message.screen].some((on, i) =>
          on && !['sendrecv', 'sendonly'].includes(endpoint.directions[i]))) {
      return this.reject(endpoint);
    }
    peer.send(message);
  }

  audit(call, decision) {
    const { sessionId, participantId, ctx } = call.instructor.ticket;
    this.logger?.info?.('instruct.call', { sessionId, participantId, instructor: ctx.identity.actor.id,
      participant: call.participant.identity.actor.id, decision });
  }

  end(call, reason = 'ended') {
    if (!call || call.instructor.call !== call) return;
    call.cancel();
    this.audit(call, reason);
    for (const endpoint of [call.instructor, call.participant]) {
      endpoint.call = null;
      endpoint.directions = null;
      if (this.bound(endpoint)) endpoint.send({ type: 'ended', callId: call.callId, reason });
    }
  }

  close(endpoint) {
    endpoint.expire?.();
    this.end(endpoint.call);
    if (endpoint.ticket?.endpoint === endpoint) endpoint.ticket.endpoint = null;
  }

  reject(endpoint) {
    const call = endpoint.call;
    for (const item of call ? [call.instructor, call.participant] : [endpoint]) item.deny();
    this.close(endpoint);
  }

  retire(matches) {
    for (const [token, ticket] of this.tickets) if (matches(ticket)) {
      this.tickets.delete(token);
      if (ticket.endpoint) this.reject(ticket.endpoint);
    }
  }

  present(grant, sessionId) {
    return [...this.tickets.values()].some(ticket => ticket.sessionId === sessionId
      && ticket.ctx.identity.actor.id === grant.accountId && ticket.ctx.identity.membership.personId === grant.personId
      && ticket.endpoint?.call && this.bound(ticket.endpoint)
      && (grant.actions.includes('call') || ticket.endpoint.call.dropIn));
  }

  stop(grant) {
    this.retire(ticket => ticket.ctx.identity.actor.id === grant.accountId && ticket.participantId === grant.participantId);
  }

  disconnect(endpointId) { this.retire(ticket => ticket.ctx.endpointId === endpointId); }
  finish(sessionId) { this.retire(ticket => ticket.sessionId === sessionId); }
}
