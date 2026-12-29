// No profile, participant, assignment or grant selector from the browser.
// Offers bind each decision to this signed endpoint and a server-side row.
export function participantConnection(participant) {
  return ({ identity, endpointId, current, send, deny, retry }) => {
    let host, closed = false, pending = Promise.resolve();
    const ctx = { native: true, identity, endpointId, version: 0, offers: new Map(), current: () => !closed && current(),
      refresh: () => enqueue(() => project()) };
    function failed(error) {
      closed = true;
      if (error.code === 'instruct_denied') deny();
      else retry();
    }
    function enqueue(task) {
      pending = pending.then(() => !closed && task()).catch(failed);
      return pending;
    }
    async function project(decision) {
      const assignments = await participant.read(ctx, host);
      if (assignments && ctx.current()) send({ type: 'assignments', assignments, decision });
      else if (decision && ctx.current()) return project(decision);
    }
    async function withdraw(token) {
      // Stop cannot wait for a queued provider read, name lookup or decision.
      const decision = await participant.decide(ctx, host, 'stop', token);
      if (!ctx.current()) return;
      ctx.version++;
      send({ type: 'withdrawal', decision, token });
      ctx.refresh();
    }
    return {
      receive(message) {
        if (!message || typeof message !== 'object' || Array.isArray(message) || Object.keys(message).length !== 2) return deny();
        if (message.type === 'assignments' && typeof message.host === 'string' && (!host || host === message.host)) {
          host = message.host;
          return ctx.refresh();
        }
        if (!host || !['accept', 'decline', 'stop'].includes(message.type) || typeof message.token !== 'string') return deny();
        if (message.type === 'stop') return withdraw(message.token).catch(failed);
        return enqueue(async () => {
          const decision = await participant.decide(ctx, host, message.type, message.token);
          return project(decision);
        });
      },
      close() {
        closed = true;
        ctx.offers.clear();
        participant.disconnect(endpointId);
      },
    };
  };
}
