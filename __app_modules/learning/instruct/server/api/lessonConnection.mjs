// One private endpoint, one session. There is no addressable public topic.
export function lessonConnection(sessions, observationOnly = false) {
  return ({ identity, endpointId, current, send, deny, retry }) => {
    const ctx = { observationOnly, identity, householdId: identity.householdId, endpointId, current, deny, retry };
    if (observationOnly) sessions.oversight.connect(ctx);
    let observed, attending, watching;
    return {
      async receive(message) {
        try { await this.process(message); } catch (error) {
          if (['instruct_denied', 'invalid_program'].includes(error.code)) return deny();
          throw error;
        }
      },
      async process(message) {
        if (!message || typeof message !== 'object' || Array.isArray(message)) return deny();
        const { type, ...input } = message;
        const { sessionId, generation } = input;
        if (observationOnly && type === 'watch' && !Object.keys(input).length && !observed) {
          watching = true;
          await sessions.oversight.watch(ctx);
          return;
        }
        if (watching) return deny();
        if (typeof sessionId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(sessionId)) return deny();
        if (!observationOnly && type === 'attend' && !observed && typeof input.grantId === 'string' && Object.keys(input).length === 2) {
          attending = true;
          return sessions.oversight.attend(ctx, sessionId, input.grantId, send);
        }
        if (attending) return deny();
        if (observationOnly && type === 'guide' && observed === sessionId && typeof input.id === 'string'
            && Number.isSafeInteger(input.revision) && typeof input.action === 'string' && Object.keys(input).length === 4) {
          const result = await sessions.guide(ctx, input);
          if (result.status === 'denied') return deny();
          if (current()) send({ type: 'guide', status: result.status });
          return;
        }
        if (observationOnly && (Object.keys(input).length !== 1 || !['observe', 'refresh'].includes(type))) return deny();
        if (type === 'observe' && !observed) {
          if (Object.keys(input).length !== 1) {
            if (Object.keys(input).length !== 2 || typeof input.assignmentId !== 'string' || !input.assignmentId) return deny();
            ctx.assignmentId = input.assignmentId;
          }
          observed = sessionId;
          if (observationOnly) await sessions.oversight.watch(ctx);
          await sessions.observe(ctx, sessionId, snapshot => send({ type: 'snapshot', ...snapshot }));
          return;
        }
        if (sessionId !== observed) return deny();
        if (type === 'refresh' && Object.keys(input).length === 1) {
          if (observationOnly) await sessions.oversight.watch(ctx);
          return sessions.refresh(ctx, sessionId);
        }
        let result;
        if (type === 'refresh' && typeof generation === 'string' && Object.keys(input).length === 2) {
          result = await sessions.refresh(ctx, sessionId, generation);
        } else if (type === 'contribute' && Object.keys(input).length === 4 && typeof input.contributionToken === 'string') {
          result = await sessions.contribute(ctx, input);
        } else if (type === 'offer' && typeof generation === 'string' && Number.isSafeInteger(input.revision)
            && Object.keys(input).length === 3) {
          result = await sessions.offerAssignment(ctx, input);
        } else if (type === 'redeem' && typeof input.token === 'string' && Object.keys(input).length === 2) {
          result = await sessions.resumeAssignment(ctx, input.token, sessionId);
        } else if (type === 'direct') result = await sessions.direct(ctx, input);
        else if (type === 'renew' && Object.keys(input).length === 2) result = await sessions.renew(ctx, sessionId, generation);
        else if (['acquire', 'takeover'].includes(type) && Object.keys(input).length === 1) {
          result = await sessions.acquire(ctx, sessionId, type === 'takeover');
        } else return deny();
        if (result.status === 'denied' || result.status === 403) return deny();
        send({ type, status: result.status, generation: result.generation, revision: result.revision });
      },
      close: () => sessions.disconnect(endpointId),
    };
  };
}
