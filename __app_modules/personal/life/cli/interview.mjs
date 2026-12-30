// A turn is derived entirely from the person's plan. Reading one never creates
// a plan or records a transcript. The interviewer decides when to ask a follow-up.
const topics = {
  purpose: {
    question: 'When you look back on this part of your life, what do you hope it will have been about?',
    followUp: 'What part of your purpose still feels true, and what would you change?',
    action: 'purpose', fields: ['statement'],
  },
  values: {
    question: 'What did you make time for recently, even when it was inconvenient?',
    followUp: 'What else matters enough to change how you spend your time?',
    action: 'value', fields: ['name', 'description'],
  },
  beliefs: {
    question: 'What do you believe would happen if you changed one of your habits?',
    followUp: 'What other assumption are you relying on that you could test?',
    action: 'belief', fields: ['if_hypothesis', 'then_outcome'],
  },
  goals: {
    question: 'What would you like to make progress on this week?',
    followUp: 'Which goal deserves your attention next?',
    action: 'goal', fields: ['name', 'why', 'milestone', 'tracking'],
  },
};
export const interviewTopics = Object.freeze(Object.keys(topics));

export function interviewTurn(plan, requested) {
  const current = {
    purpose: plan.purpose?.statement || '',
    values: (plan.values ?? []).map(({ id, name, description }) => ({ id, name, description })),
    beliefs: (plan.beliefs ?? []).map(({ id, if: condition, then }) => ({ id, if: condition, then })),
    goals: (plan.goals ?? []).map(({ id, name, state, why, tracking }) => ({ id, name, state, why, tracking })),
  };
  const topic = requested === 'next' ? interviewTopics.find(key => !current[key].length) : requested;
  if (!topic) return { complete: true, topics: interviewTopics, next: 'dscli life context briefing' };
  const spec = topics[topic];
  return {
    topic, current: current[topic], question: current[topic].length ? spec.followUp : spec.question,
    save: {
      command: 'dscli life plan ' + spec.action + ' --allow-write',
      effect: topic === 'purpose' ? 'set' : 'append',
      fields: spec.fields,
    },
    ...(topic === 'goals' && { trackingOptions: 'dscli life context sources' }),
  };
}
