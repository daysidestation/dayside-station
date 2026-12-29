import { candidate } from '../../portable/term.mjs';
import { rolloverDate } from '../../../../../__capabilities/series-planning/portable/planner.mjs';
import { checkId, plansOf } from './Program.mjs';
import { activeRow, adjust, expectRevision, invariant } from './Occurrence.mjs';

const accepts = {
  completion: ['completed', 'passed'],
  attendance: ['attended'],
  mastery: ['passed'],
  instructor: ['advance'],
  calendar: ['elapsed'],
};

// A retry is the only automatic branch in a published activity. A held
// historical result can still satisfy the assignment that produced it.
export function decide(policy, facts, cursor) {
  const { status, retry, attempts, cursorRevision, reviewed, substitute, supersedes } = facts;
  const hold = (reason, action = 'hold') => ({ action, reason, credit: false, satisfied: false });
  if (!status) return hold('missing', 'review');
  if (status === 'hold') return hold('held');
  if (supersedes && !reviewed) return hold('regrade', 'review');
  if (['disputed', 'missing'].includes(status)) return hold(status, 'review');
  if (status === 'failed' && retry) {
    return attempts < retry.maxAttempts ? hold('retry', 'branch') : hold('limit', 'review');
  }
  if (!accepts[policy]?.includes(status)) return hold('waiting');
  if (substitute && !reviewed) return hold('substitute', 'review');
  const current = cursorRevision === cursor.revision;
  return {
    action: current ? 'advance' : 'hold', reason: current ? policy : 'earlier',
    credit: !facts.credited && !['instructor', 'calendar'].includes(policy), satisfied: true,
  };
}

function target(run, key, slotId, stepKey) {
  const snapshot = run.frozen[key];
  const missed = !snapshot && run.missed[key];
  const original = (snapshot || missed)?.rows?.find(value => value.slotId === slotId);
  invariant(original, 'No matching activity.');
  const planId = snapshot?.planId ?? original.cursorKey.split(':')[0];
  const plan = plansOf(run.program).find(value => value.id === planId);
  const activity = plan.activities.find(value => value.slotId === slotId);
  const policy = activity.progression ?? 'completion';
  const active = activeRow(run, key, original);
  const historical = active.stepKey !== original.stepKey && stepKey === original.stepKey;
  const row = historical ? original : active;
  const history = (run.decisions ?? []).filter(item =>
    item.key === key && item.slotId === slotId && item.stepKey === row.stepKey);
  const effectiveDate = snapshot?.effectiveDate ?? missed?.effectiveDate ??
    (run.term.calendar.kind === 'on-demand' ? null : run.term.exceptions.find(item => item.key === key)?.move ?? key.split(':')[1]);
  return { row, policy, activity, history, snapshot, effectiveDate, historical };
}

// Later evidence can answer a missing result, but must not silently
// acknowledge a disputed or corrected judgment on completed work.
function outstanding(history) {
  const reviewed = new Set(history.map(item => item.reviewed));
  const superseded = new Set(history.map(item => item.supersedes).filter(Boolean));
  const lastSuccess = history.findLast(item => item.satisfied)?.revision ?? 0;
  return history.findLast(item => item.action === 'review' && !reviewed.has(item.revision)
    && !superseded.has(item.receiptId)
    && (['disputed', 'regrade'].includes(item.reason) || item.revision > lastSuccess));
}

function options(target, manual, today) {
  const { row, activity, policy, history, effectiveDate, snapshot } = target;
  const review = outstanding(history);
  const done = target.historical || history.some(item => item.satisfied);
  if (!row.config || (!snapshot && policy !== 'calendar')) return null;
  if (review) {
    const actions = [done ? 'acknowledge' : 'hold'];
    if (!done && accepts[policy].includes(review.status)) actions.unshift('accept');
    return { actions, reason: review.reason };
  }
  if (done) return null;
  if (policy === 'calendar') {
    return effectiveDate && effectiveDate < today ? { actions: ['elapsed'], reason: 'elapsed' } : null;
  }
  const actions = [];
  if (manual.has(activity.provider)) {
    if (policy === 'completion') actions.push('complete');
    if (policy === 'attendance') actions.push('attended');
  }
  if (policy === 'instructor') actions.push('advance');
  actions.push('missing');
  return { actions, reason: history.at(-1)?.reason ?? 'waiting' };
}

export function pendingReviews(run, manual, now) {
  const today = rolloverDate({ calendar: run.term.calendar, now });
  const items = [];
  for (const [key, entry] of Object.entries({ ...run.missed, ...run.frozen })) {
    const rows = entry.rows.flatMap(original => {
      const active = activeRow(run, key, original);
      return active.stepKey === original.stepKey ? [active] : [active, original];
    });
    for (const { slotId, stepKey } of rows) {
      const state = target(run, key, slotId, stepKey);
      const pending = options(state, manual, today);
      if (!pending) continue;
      const { policy, row, activity, snapshot, effectiveDate } = state;
      items.push({ runId: run.runId, revision: run.revision, participantId: run.participantId, key, slotId, stepKey,
        title: snapshot?.title ?? run.program.title, activity: row.config.instructions || activity.section || row.config.material?.id,
        effectiveDate, position: snapshot?.position, makeup: snapshot?.makeup ?? false, policy, ...pending });
    }
  }
  return items;
}

export function verifiedResult(run, result, expected) {
  const { provider, receiptId, attemptId, participantId, activityRevision, key, slotId, stepKey, status, supersedes } = result;
  checkId(attemptId);
  checkId(receiptId);
  if (supersedes !== undefined) checkId(supersedes);
  const { activity, row, snapshot } = target(run, key, slotId, stepKey);
  invariant(snapshot && row.config && stepKey === row.stepKey && snapshot.participantId === participantId
    && activityRevision === snapshot.revision && provider === activity.provider && result.source === 'participant'
    && result.eligible === true && Number.isSafeInteger(expected) && expected >= (row.adjustmentRevision ?? snapshot.launchRevision) && expected <= run.revision,
  'Outcome does not match an eligible participant attempt.');
  invariant(['passed', 'completed', 'attended', 'failed', 'missing', 'disputed'].includes(status), 'Invalid outcome.');
  const facts = { source: 'participant', provider, receiptId, attemptId, key, slotId, stepKey, status,
    ...(supersedes && { supersedes }) };
  const prior = (run.decisions ?? []).filter(item => item.source === 'participant' && item.provider === provider);
  const duplicate = prior.find(item => item.receiptId === receiptId);
  if (duplicate) {
    invariant(duplicate.supersedes === supersedes && Object.keys(facts).every(field => facts[field] === duplicate[field]), 'Receipt changed.');
    return { duplicate };
  }
  const last = prior.findLast(item => item.attemptId === attemptId);
  invariant(last ? last.receiptId === supersedes && last.key === key && last.slotId === slotId
    && last.stepKey === stepKey : supersedes === undefined, 'Check the previous judgment.');
  return { facts };
}

export function humanDecision(run, input, actorId, manual, now) {
  const { key, slotId, stepKey, action, expectedRevision } = input;
  const state = target(run, key, slotId, stepKey);
  invariant(state.row.stepKey === stepKey, 'The activity changed.');
  const duplicate = state.history.find(item => item.revision === expectedRevision + 1 && item.actorId === actorId
    && item.command === action && item.source === 'instructor');
  if (duplicate) return { duplicate };
  expectRevision(run, expectedRevision);
  const pending = options(state, manual, rolloverDate({ calendar: run.term.calendar, now }));
  invariant(pending?.actions.includes(action), 'That decision is unavailable. Refresh the review queue.');
  const review = outstanding(state.history);
  const status = action === 'accept' ? review.status : action === 'complete' ? 'completed' : action === 'acknowledge' ? 'hold' : action;
  return { facts: { key, slotId, stepKey, source: 'instructor', provider: state.activity.provider, command: action, status,
    ...(review && { reviewed: review.revision }) } };
}

export function applyDecision(run, facts, actorId, now) {
  const { key, slotId, stepKey } = facts;
  const { row, policy, snapshot, activity } = target(run, key, slotId, stepKey);
  const { cursorKey, cursorRevision, selection } = row;
  const cursor = run.cursors[cursorKey] ?? { revision: 0 };
  const history = run.decisions ?? [];
  const attempts = new Set(history.filter(item => item.stepKey === stepKey && item.source === 'participant')
    .map(item => item.attemptId));
  if (facts.attemptId) attempts.add(facts.attemptId);
  const decision = decide(policy, {
    ...facts, cursorRevision, attempts: attempts.size, retry: activity.retry,
    credited: history.some(item => item.stepKey === stepKey && item.credit),
    substitute: row.reason === 'once' && activity.selection !== 'pick',
  }, cursor);
  const revision = run.revision + 1;
  const advance = decision.action === 'advance';
  const position = (cursor.position ?? cursor.revision) + Number(advance);
  const receipt = { ...facts, ...decision, runId: run.runId, participantId: run.participantId, activityRevision: run.program.revision,
    actorId, policy, at: now, expectedRevision: run.revision, cursorRevision, position, revision };
  const next = { ...run, revision, decisions: [...history, receipt] };
  if (advance) {
    // Equivalence satisfies the original item, retaining the pinned order.
    const last = row.reason === 'once' && activity.selection !== 'pick'
      ? candidate(activity, cursor).selection ?? cursor.last : selection;
    const after = { ...cursor, revision: cursor.revision + 1, position, last };
    if (row.reason === 'carry') after.carried = selection;
    next.cursors = { ...run.cursors, [cursorKey]: after };
  }
  if (snapshot && !run.completedKeys.includes(key) && snapshot.rows.every(value =>
    ['omit', 'elapsed', 'exhausted'].includes(value.reason) ||
    next.decisions.some(item => item.key === key && item.stepKey === activeRow(run, key, value).stepKey && item.satisfied))) {
    next.completedKeys = [...run.completedKeys, key];
    if (!run.completedPlans.includes(snapshot.planId)) next.completedPlans = [...run.completedPlans, snapshot.planId];
  }
  return { next, receipt };
}

// Check stored judgments against immutable launches. Use the recorded time
// and facts, never a fresh native lookup, clock or current provider policy.
export function replay(run) {
  invariant(Array.isArray(run.decisions), 'Invalid decision history.');
  const adjustments = run.adjustments.filter(item => item.revision === undefined);
  let state = { ...run, revision: 1, decisions: [], cursors: {}, completedKeys: [], completedPlans: [], adjustments };
  const changes = [...run.decisions, ...run.adjustments.filter(item => item.revision !== undefined)]
    .sort((a, b) => a.revision - b.revision);
  for (const entry of changes) {
    if (entry.input !== undefined) {
      invariant(entry.revision > state.revision, 'Invalid adjustment revision.');
      state = adjust({ ...state, frozen: run.frozen, revision: entry.revision - 1 }, entry, entry.actorId, entry.at);
      // Replaying an unresolved Pick can fill it, but cannot assign it a
      // successor step. Verify the whole generated entry before continuing.
      const generated = state.adjustments.at(-1);
      invariant(Object.keys(entry).length === Object.keys(generated).length && Object.entries(generated)
        .every(([field, value]) => JSON.stringify(value) === JSON.stringify(entry[field])), 'Inconsistent adjustment history.');
      state.revision = entry.revision;
      continue;
    }
    const { key, actorId, at, expectedRevision, source, provider, command } = entry;
    invariant(typeof actorId === 'string' && actorId && Number.isFinite(at)
      && Number.isSafeInteger(expectedRevision) && expectedRevision >= state.revision
      && expectedRevision < run.revision, 'Invalid decision revision.');
    const launch = run.frozen[key];
    const beforeLaunch = launch && launch.launchRevision > expectedRevision;
    state.frozen = beforeLaunch ? { ...run.frozen, [key]: undefined } : run.frozen;
    state.revision = expectedRevision;
    const { facts } = source === 'participant'
      ? verifiedResult(state, { ...entry, eligible: true }, expectedRevision)
      : humanDecision(state, { ...entry, action: command }, actorId, new Set([provider]), at);
    invariant(facts, 'Duplicate outcome.');
    state = applyDecision(state, facts, actorId, at).next;
  }
  return state;
}

export function uniqueEvidence(runs) {
  const attempts = new Map();
  const receipts = new Set();
  for (const run of runs) {
    for (const item of run.decisions ?? []) {
      if (item.source !== 'participant') continue;
      const receipt = JSON.stringify([item.provider, item.receiptId]);
      const attempt = JSON.stringify([item.provider, item.attemptId]);
      invariant(!receipts.has(receipt) && (!attempts.has(attempt) || attempts.get(attempt) === run.runId),
        'Evidence already belongs to an assignment.');
      receipts.add(receipt);
      attempts.set(attempt, run.runId);
    }
  }
}
