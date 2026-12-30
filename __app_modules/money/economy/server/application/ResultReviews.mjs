import { sha256Text } from '#system/utils/sha256.mjs';

const collection = 'reward-reviews';
const idOf = key => 'result-' + sha256Text(key);
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };

export function reviewDecisions(store, week) {
  const records = Object.values(store.readState(collection));
  return Object.fromEntries(records.filter(row => row.week === week).map(row => [row.key, row]));
}

// Waiting is a view of fresh evidence. Reading it never creates a request.
// Only final decisions need storage. An ID addresses exactly one submission.
export function resultReviews({ store, terms, preview, isParent, clock, changed }) {
  async function pending() {
    const calendar = terms();
    if (!calendar || !preview()) return [];
    const week = calendar.currentWeek();
    if (clock() >= calendar.closeMs(week)) return [];
    const { rules } = await calendar.earningsFor(week);
    if (!rules.rules.some(rule => rule.requiresApproval)) return [];
    const { learners } = await preview().roster({ week, fresh: true });
    return learners.flatMap(person => person.lines.map(line => line.review))
      .filter(row => row?.state === 'pending' && row.week === week)
      .map(row => ({ ...row, id: idOf(row.key), kind: 'result' }));
  }

  return {
    async waiting() {
      return (await pending()).map(({ key, ...item }) => item);
    },
    async decide(id, { actor, person, approve, note }) {
      if (!actor || !person || !isParent(person)) refuse('REVIEW_FORBIDDEN', 'A signed-in parent must decide.');
      if (typeof approve !== 'boolean') refuse('BAD_REQUEST', 'Choose approve or decline.');
      const row = (await pending()).find(item => item.id === id);
      if (!row) refuse('STALE_PREVIEW', 'This result is no longer waiting.');
      if ([actor, person].includes(row.person)) refuse('REVIEW_FORBIDDEN', 'Someone else must decide.');
      const state = approve ? 'approved' : 'declined';
      await store.updateState(collection, current => {
        const now = clock();
        if (current[id] || now >= terms().closeMs(row.week)) refuse('STALE_PREVIEW', 'This result is no longer waiting.');
        return { ...current, [id]: { ...row, state, actor, reviewer: person,
          decidedAt: new Date(now).toISOString(), note: typeof note === 'string' ? note.trim() : null } };
      });
      changed?.('result-review');
      return { state };
    },
  };
}
