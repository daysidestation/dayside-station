import { mayAccess } from './access.mjs';

export function liveAccess({ iam, clock, householdId, school, activities, assigned }) {
  return async (ctx, session, write) => {
    if (ctx.householdId !== householdId || (session && session.householdId !== householdId)) return false;
    if (ctx.observationOnly) {
      if (write || !ctx.endpointId || ctx.assignmentId || !await assigned.observation(ctx.identity, session)) return false;
      return { observationOnly: true };
    }
    const member = ctx.identity?.membership;
    if (ctx.assignmentId && session && (session.assignmentId !== ctx.assignmentId
      || session.participantId !== (member?.storageKey ?? member?.personId))) return false;
    const actions = [ctx.assignmentId ? 'instruct.assignments.read' : 'instruct.sessions.read'];
    if (write) actions.push('instruct.sessions.write');
    if (ctx.endpointId) {
      actions.push('instruct.observe.read');
      if (write) actions.push('instruct.direct.write');
    }
    let name = session?.participantId === ctx.identity?.membership?.personId ? 'You' : 'Household member';
    if (session?.assignmentId) {
      const activity = session.plan.activities[session.cursor.activity];
      const provider = activities?.get(activity.provider);
      const read = provider?.materialAction;
      if (read) actions.push(read);
      if (!ctx.assignmentId) {
        actions.push('instruct.enrollments.read', 'instruct.library.read', 'instruct.courses.read');
        if (write && ctx.endpointId) actions.push('instruct.reviews.read', 'instruct.resolve.write');
      }
      if (!await mayAccess(iam, ctx.identity, actions, { householdId, now: clock() })) return false;
      if ((provider?.safe && !provider.safe()) || (provider?.permitted && !await provider.permitted(ctx.identity, write, activity.config, session.participantId))) return false;
      const participant = (await school.learners(householdId)).find(row => row.id === session.participantId);
      if (!participant) return false;
      name = participant.name || 'Learner';
    }
    if (!await mayAccess(iam, ctx.identity, actions, { householdId, now: clock() })) return false;
    return { name };
  };
}
