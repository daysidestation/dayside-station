import { sha256Text } from '#system/utils/sha256.mjs';
import { awardType, goalFromLine, rewardContexts } from '../domain/earnings/rewards.mjs';

const collection = 'reward-reviews';
const idOf = key => 'result-' + sha256Text(key);
const refuse = (code, message) => { throw Object.assign(new Error(message), { code }); };

export function reviewDecisions(store, week) {
  const records = Object.values(store.readState(collection));
  return Object.fromEntries(records.filter(row => row.week === week).map(row => [row.key, row]));
}

// Waiting is a view of fresh evidence. Reading it never creates a request.
export function resultReviews({ store, terms, preview, isParent, clock, changed }) {
  const stale = () => refuse('STALE_PREVIEW', 'This result is no longer waiting.');

  async function pending(context) {
    const calendar = terms();
    if (!calendar || !preview()) return [];
    const week = calendar.currentWeek();
    if (clock() >= calendar.closeMs(week)) return [];
    const { rules } = await calendar.earningsFor(week);
    if (!rules.rules.some(rule => rule.requiresApproval)) return [];
    const { learners } = await preview().roster({ week, fresh: true });
    const records = store.readState(collection);
    const rows = [];
    for (const line of learners.flatMap(learner => learner.lines)) {
      const review = line.review;
      if (!review || review.week !== week || !['pending', 'disputed'].includes(review.state)) continue;
      const id = idOf(review.key);
      const decision = records[id];
      if ((decision?.state ?? 'pending') !== review.state) continue;
      const rule = rules.rules.find(item => item.id === review.ruleId);
      const activity = line.match?.activity ?? rule?.match?.activity
        ?? (['ring-contest', 'ring-days'].includes(line.kind) ? 'rings' : line.kind);
      if (context !== undefined && context !== 'earnings' && !rewardContexts(activity, rule?.award?.group).includes(context)) continue;
      const gem = awardType(line) === 'gem';
      const unit = gem ? review.unit ?? (activity === 'rings' ? 'rings' : line.evidence?.find(item => Number.isFinite(item.score))?.unit ?? 'points')
        : goalFromLine(line, rule).unit;
      rows.push({ ...review, id, kind: 'result', activity: review.title || activity, unit,
        ...(decision && { reviewer: decision.reviewer, ...(gem && { participants: [review.person, decision.reviewer] }) }) });
    }
    return rows;
  }

  async function record(row, { actor, person, state, note, peer = false }) {
    const { id } = row;
    await store.updateState(collection, current => {
      const now = clock();
      const previous = current[id];
      if ((previous?.state ?? 'pending') !== row.state || now >= terms().closeMs(row.week)) stale();
      // A concurrent deadlock can remove this result through a different review ID.
      if (Object.values(current).some(other => other.state === 'disqualified'
          && other.week === row.week && other.ruleId === row.ruleId && other.participants.includes(row.person))) stale();
      const decision = { state, actor, reviewer: person, decidedAt: new Date(now).toISOString() };
      const peerDecision = peer ? decision : previous?.peerDecision;
      return { ...current, [id]: { ...row, ...decision, ...(peerDecision && { peerDecision }),
        note: typeof note === 'string' ? note.trim() : null } };
    });
    changed?.('result-review');
    return { state };
  }

  return {
    async waiting() {
      return (await pending()).map(({ key, ...item }) => item);
    },
    async forPeer({ actor, person, context }) {
      if (!actor || !person || !context) return [];
      return (await pending(context))
        .filter(row => row.state === 'pending' && ![actor, person].includes(row.person))
        .map(({ id, activity, person: learner, score, unit }) => ({ id, activity, learner, score, unit }));
    },
    async peer(id, { actor, person, action, context }) {
      if (!actor || !person || !context) refuse('FORBIDDEN', 'A signed-in household member must review.');
      if (!['vouch', 'challenge'].includes(action)) refuse('BAD_REQUEST', 'Choose vouch or challenge.');
      const row = (await pending(context)).find(item => item.id === id && item.state === 'pending');
      if (!row) stale();
      if ([actor, person].includes(row.person)) refuse('FORBIDDEN', 'Someone else must decide.');
      return record(row, { actor, person, state: action === 'vouch' ? 'approved' : 'disputed', peer: true });
    },
    async deadlock(id, { actor, person, participants, note }) {
      if (!actor || !person || !isParent(person)) refuse('NOT_PARENT', 'A signed-in parent must decide.');
      const row = (await pending()).find(item => item.id === id && item.state === 'disputed' && item.participants);
      if (!row) stale();
      if (row.participants.some(id => id === actor || id === person)) refuse('NOT_PARENT', 'Someone else must decide.');
      if (!Array.isArray(participants) || participants.length !== row.participants.length
          || !row.participants.every(id => participants.includes(id))) {
        refuse('BAD_REQUEST', 'Confirm both participants in this dispute.');
      }
      return record(row, { actor, person, state: 'disqualified', note });
    },
    async decide(id, { actor, person, approve, note }) {
      if (!actor || !person || !isParent(person)) refuse('NOT_PARENT', 'A signed-in parent must decide.');
      if (typeof approve !== 'boolean') refuse('BAD_REQUEST', 'Choose approve or decline.');
      const row = (await pending()).find(item => item.id === id);
      if (!row) stale();
      if ([actor, person].includes(row.person)) refuse('NOT_PARENT', 'Someone else must decide.');
      return record(row, { actor, person, state: approve ? 'approved' : 'declined', note });
    },
  };
}
