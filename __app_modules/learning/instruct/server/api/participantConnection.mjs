// No profile, participant, assignment or grant selector from the browser.
// Offers bind each decision to this signed endpoint and a server-side row.
export function participantConnection(participant) {
  return ({ identity, endpointId, current, send, deny, retry }) => {
    let host, closed = false, pending = Promise.resolve();
    const ctx = { identity, endpointId, offers: new Map(), current: () => !closed && current(),
      refresh: () => enqueue(() => project()) };
    function enqueue(task) {
      pending = pending.then(async () => {
        if (!closed) await task();
      }).catch(error => {
        closed = true;
        if (error.code === 'instruct_denied') deny();
        else retry();
      });
      return pending;
    }
    async function project(decision) {
      const assignments = await participant.read(ctx, host);
      if (ctx.current()) send({ type: 'assignments', assignments, decision });
    }
    return {
      receive(message) {
        return enqueue(async () => {
          if (!message || typeof message !== 'object' || Array.isArray(message) || Object.keys(message).length !== 2) return deny();
          if (message.type === 'assignments' && typeof message.host === 'string' && (!host || host === message.host)) {
            host = message.host;
            return project();
          }
          if (!host || !['accept', 'decline', 'stop'].includes(message.type) || typeof message.token !== 'string') return deny();
          await participant.decide(ctx, host, message.type, message.token);
          return project(message.type);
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
