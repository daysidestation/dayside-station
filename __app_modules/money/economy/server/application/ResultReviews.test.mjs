// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { resultReviews, reviewDecisions } from './ResultReviews.mjs';

const week = '2026-12-28';
const peer = { actor: 'account-m', person: 'peer', context: 'fitness', action: 'vouch' };
const parent = { actor: 'account-p', person: 'parent', approve: false, note: ' checked ' };

function setup() {
  let records = {};
  const store = {
    readState: () => records,
    async updateState(name, fn) { records = fn(records); },
  };
  const changed = vi.fn();
  const rule = { id: 'reflex', requiresApproval: true };
  const calendar = { currentWeek: () => week, closeMs: () => 100,
    earningsFor: async () => ({ rules: { rules: [rule] } }) };
  const fixture = { score: 17, now: 10 };
  const roster = async () => {
    const key = JSON.stringify([week, rule.id, 'learner-a', fixture.score]);
    const review = { key, person: 'learner-a', week, ruleId: rule.id, score: fixture.score, unit: 'hits',
      state: reviewDecisions(store, week)[key]?.state ?? 'pending' };
    const line = { review, kind: 'activity-contest', match: { activity: 'reflex-streak' },
      evidence: [] };
    const learners = [{ learnerId: 'learner-a', lines: [line] }];
    if (fixture.second) {
      const secondKey = JSON.stringify([week, rule.id, 'peer', 12]);
      learners.push({ learnerId: 'peer', lines: [{ ...line, review: { ...review, person: 'peer',
        key: secondKey, score: 12, state: reviewDecisions(store, week)[secondKey]?.state ?? 'pending' } }] });
    }
    return { learners };
  };
  const reviews = resultReviews({ store, terms: () => calendar, preview: () => ({ roster }),
    isParent: person => person === 'parent', clock: () => fixture.now, changed });
  return { reviews, fixture, changed, read: id => records[id] };
}

it('lets a competitor vouch without a witness flag and requires fresh approval for a changed score', async () => {
  const { reviews, read, changed, fixture } = setup();
  const [{ id }] = await reviews.waiting();
  expect(await reviews.forPeer(peer)).toEqual([{ id, learner: 'learner-a', activity: 'reflex-streak', score: 17, unit: 'hits' }]);
  expect(await reviews.peer(id, peer)).toEqual({ state: 'approved' });
  expect(read(id)).toMatchObject({ reviewer: 'peer', actor: peer.actor, decidedAt: new Date(10).toISOString() });
  expect(changed).toHaveBeenCalledWith('result-review');
  expect(await reviews.waiting()).toEqual([]);
  fixture.score++;
  const [next] = await reviews.forPeer(peer);
  expect(next.id).not.toBe(id);
  await expect(reviews.peer(id, peer)).rejects.toMatchObject({ code: 'STALE_PREVIEW' });
  fixture.now = 100;
  await expect(reviews.peer(next.id, peer)).rejects.toMatchObject({ code: 'STALE_PREVIEW' });
});

it('hides and refuses self-review and unrelated contexts', async () => {
  const { reviews } = setup();
  const [{ id }] = await reviews.waiting();
  for (const who of [{ person: 'learner-a' }, { actor: 'learner-a' }, { context: 'piano' }]) {
    const input = { ...peer, ...who };
    expect(await reviews.forPeer(input)).toEqual([]);
    await expect(reviews.peer(id, input)).rejects.toMatchObject({ code: who.context ? 'STALE_PREVIEW' : 'FORBIDDEN' });
  }
});

it('locks a challenge until a parent resolves it and retains both decisions', async () => {
  const { reviews, read } = setup();
  const [{ id }] = await reviews.waiting();
  await reviews.peer(id, { ...peer, action: 'challenge' });
  expect(await reviews.forPeer(peer)).toEqual([]);
  await expect(reviews.peer(id, peer)).rejects.toMatchObject({ code: 'STALE_PREVIEW' });
  expect(await reviews.waiting()).toMatchObject([{ state: 'disputed', reviewer: 'peer', participants: ['learner-a', 'peer'] }]);
  await reviews.decide(id, parent);
  expect(read(id)).toMatchObject({ state: 'declined', reviewer: 'parent', note: 'checked',
    peerDecision: { state: 'disputed', reviewer: 'peer', actor: peer.actor, decidedAt: new Date(10).toISOString() } });
});

it('accepts only the first of two concurrent peer decisions', async () => {
  const { reviews, changed } = setup();
  const [{ id }] = await reviews.waiting();
  const results = await Promise.allSettled([reviews.peer(id, { ...peer, action: 'challenge' }), reviews.peer(id, peer)]);
  expect(results).toMatchObject([{ status: 'fulfilled' }, { status: 'rejected', reason: { code: 'STALE_PREVIEW' } }]);
  expect(changed).toHaveBeenCalledTimes(1);
});

it('requires a parent to confirm both parties to a disputed contest exactly once', async () => {
  const { reviews, read } = setup();
  const [{ id }] = await reviews.waiting();
  const input = { ...parent, participants: ['peer', 'learner-a'] };
  await expect(reviews.deadlock(id, input)).rejects.toMatchObject({ code: 'STALE_PREVIEW' });
  await reviews.peer(id, { ...peer, action: 'challenge' });
  for (const participants of [undefined, ['peer'], ['learner-a', 'learner-a'], ['learner-a', 'other'], ['learner-a', 'peer', 'other']]) {
    await expect(reviews.deadlock(id, { ...parent, participants })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  }
  for (const who of [{ person: 'other' }, { actor: 'learner-a' }, { actor: 'peer' }]) {
    await expect(reviews.deadlock(id, { ...input, ...who })).rejects.toMatchObject({ code: 'NOT_PARENT' });
  }
  const results = await Promise.allSettled([reviews.deadlock(id, input), reviews.decide(id, parent)]);
  expect(results).toMatchObject([{ status: 'fulfilled', value: { state: 'disqualified' } },
    { status: 'rejected', reason: { code: 'STALE_PREVIEW' } }]);
  expect(read(id)).toMatchObject({ week, ruleId: 'reflex', participants: ['learner-a', 'peer'], reviewer: 'parent',
    state: 'disqualified', note: 'checked', peerDecision: { state: 'disputed', reviewer: 'peer' } });
});

it('rejects deadlocks after a score change or cutoff', async () => {
  const { reviews, fixture } = setup();
  const [{ id }] = await reviews.waiting();
  await reviews.peer(id, { ...peer, action: 'challenge' });
  const input = { ...parent, participants: ['learner-a', 'peer'] };
  fixture.score++;
  await expect(reviews.deadlock(id, input)).rejects.toMatchObject({ code: 'STALE_PREVIEW' });
  fixture.score--;
  fixture.now = 100;
  await expect(reviews.deadlock(id, input)).rejects.toMatchObject({ code: 'STALE_PREVIEW' });
});

it('rejects a concurrent decision on a different result already excluded by deadlock', async () => {
  const { reviews, fixture } = setup();
  fixture.second = true;
  const [first, second] = await reviews.waiting();
  await reviews.peer(first.id, { ...peer, action: 'challenge' });
  await reviews.peer(second.id, { ...peer, actor: 'account-a', person: 'learner-c', action: 'challenge' });
  const results = await Promise.allSettled([
    reviews.deadlock(first.id, { ...parent, participants: ['learner-a', 'peer'] }),
    reviews.deadlock(second.id, { ...parent, participants: ['peer', 'learner-c'] }),
  ]);
  expect(results).toMatchObject([{ status: 'fulfilled' }, { status: 'rejected', reason: { code: 'STALE_PREVIEW' } }]);
});
