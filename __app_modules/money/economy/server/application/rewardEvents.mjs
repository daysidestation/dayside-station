import { sha256Text } from '#system/utils/sha256.mjs';
import { uuid } from '#system/utils/id.mjs';
import { ACTIVITIES, RULE_KINDS } from '../domain/earnings/ruleset.mjs';
import { rewardContexts } from '../domain/earnings/rewards.mjs';

// No durable delivery log. A cursor names an immutable, bounded comparison
// point over committed evidence. Restart, eviction and expiry start silently.
const DAY = 86_400_000;
const MAX_CURSORS = 512;
const digest = (...parts) => sha256Text(JSON.stringify(parts));
const refuse = status => { throw Object.assign(new Error('Reward events unavailable'), { status }); };
const sorted = values => [...new Set(values)].sort();

// Only committed metadata can classify historical payments and results.
// A rule ID may already have been reused for a different activity.
function activityContexts({ kind, activity, match } = {}) {
  if (!RULE_KINDS.includes(kind)) return [];
  if (Object.hasOwn(ACTIVITIES, kind)) {
    const name = activity ?? match?.activity;
    return ACTIVITIES[kind].includes(name) ? rewardContexts(name) : [];
  }
  return kind.startsWith('ring-') ? ['fitness'] : ['school'];
}

function contestContexts(contest) {
  if (contest === 'ring-contest') return ['fitness'];
  const activity = /^activity-contest:([a-z0-9-]+)$/.exec(contest)?.[1];
  return activityContexts({ kind: 'activity-contest', activity });
}

function payments(entries, learnerId, week, add, privateGold, personal) {
  for (const entry of entries) {
    const { id, delta, at, currency, meta, source, kind } = entry;
    if (!id || !(delta > 0) || !Number.isFinite(Date.parse(at))) continue;
    const links = meta?.market?.links;
    const close = source === 'week-close' && kind === 'convert' && meta?.weekId;
    const payout = source === 'payout' && ['earn','prize'].includes(kind);
    const direct = kind === 'earn' && !['market', 'pass'].includes(source);
    const ruleId = entry.ruleId ?? links?.ruleId ?? entry.action ?? source;
    const contexts = activityContexts(meta ?? {});
    const base = { subjects: [learnerId], ruleId, week: meta?.earnedWeek ?? meta?.weeklyAward?.week ?? meta?.weekId ?? links?.week ?? week,
      occurredAt: at, transactionRef: id, amount: delta };
    if (currency === 'silver' && (payout || direct)) {
      add({ ...base, contexts, type: 'silver.earned', id });
    } else if (currency === 'pearls' && personal && payout) {
      add({ ...base, contexts, type: 'pearl.earned', id });
    } else if (currency === 'gold' && privateGold && (close || payout || links?.award)) {
      // A journal posting can credit two wallet owners under the same id.
      add({ ...base, contexts, type: 'gold.received', id: digest(id, learnerId) });
      if (close) add({ ...base, contexts: [], type: 'week.settled', id: digest('close', id, learnerId) });
    }
  }
}

async function snapshot({ data, economy, contestResults, scope, now, previous }) {
  const { week, learners, details, at } = data;
  const personal = scope.fields.includes('rewards');
  const allowed = new Set(learners.filter(l => scope.subjects.includes(l.learnerId)).map(l => l.learnerId));
  const certificationSources = new Set(previous?.week === week ? previous.certificationSources : []);
  const events = new Map();
  const counts = new Map(previous?.week === week ? previous.counts : []);
  const add = event => {
    if (!event.subjects.length || !event.subjects.every(id => allowed.has(id))) return;
    const contexts = ['earnings', ...event.contexts].filter(c => scope.contexts.includes(c));
    if (contexts.length) events.set(event.id, { ...event, contexts });
  };
  function result(type, subjects, ruleId, contexts, key, value = { amount: 1 }, day = week, occurredAt = new Date(at).toISOString()) {
    const resultRef = digest(day, subjects, ruleId, key);
    add({ id: digest(type, resultRef), type, subjects, contexts, ruleId, week: day, occurredAt, resultRef, ...value });
  }
  for (const learner of learners) {
    const id = learner.learnerId;
    if (!allowed.has(id)) continue;
    for (const line of learner.lines ?? []) {
      if (!personal || line.kind !== 'milestone' || line.status !== 'earned' || line.priced?.reward?.pearls) continue;
      for (const item of line.evidence ?? []) {
        if (item.state === 'paid' && item.key != null) {
          result('trophy.unlocked', [id], line.ruleId, activityContexts(line), item.key);
        }
      }
    }
    if (personal) {
      // A readable empty set establishes a baseline. An unavailable source
      // leaves the previous baseline intact until the first reliable read.
      if (Array.isArray(learner.certifications)) certificationSources.add(id);
      for (const item of learner.certifications ?? []) {
        if (item.key && item.day) result('medallion.earned', [id], 'medallions-' + item.level, ['piano'], item.key);
      }
      for (const goal of details.goals.get(id) ?? []) {
        if (!Number.isFinite(goal.progress) || goal.state === 'indeterminate') continue;
        const key = digest(id, goal.ruleId);
        const delta = goal.progress - (counts.get(key) ?? goal.progress);
        counts.set(key, goal.progress);
        if (delta > 0) result('pearl.progressed', [id], goal.ruleId, goal.contexts, goal.progress, { delta });
      }
    }
    if (economy.hasUser?.(id) === false) continue;
    const entries = await economy.getHistory(id, { since: new Date(now - DAY * 2).toISOString() });
    payments(entries, id, week, add, scope.fields.includes('gold'), personal);
  }
  if (personal || scope.fields.includes('standings')) {
    // Sunday closes can arrive after Monday's study boundary.
    for (const day of [week, new Date(Date.parse(week) - DAY * 7).toISOString().slice(0, 10)]) {
      const records = await contestResults.week(day);
      for (const [ruleId, row] of Object.entries(records)) {
        if (!row.contest || !row.winners?.length || !Number.isFinite(Date.parse(row.at))) continue;
        const subjects = sorted(row.winners);
        const contexts = contestContexts(row.contest);
        result(subjects.length > 1 ? 'gem.shared' : 'gem.won', subjects, ruleId, contexts, row.contest, { amount: 1 }, day, row.at);
      }
      if (day !== week) continue;
      for (const contest of details.contests) {
        if (contest.status !== 'pending' || records[contest.ruleId]) continue;
        const subjects = sorted(contest.leaderIds);
        result('gem.leading', subjects, contest.ruleId, contest.contexts, contest.contestId);
      }
    }
  }
  return { events, counts, certificationSources, week };
}

export function createRewardEvents({ economy, config, board, contestResults, clock = () => new Date(), onChanged }) {
  const watermarks = new Map();
  function notify() {
    if (config.catalog().mode === 'live') onChanged?.();
  }
  async function read({ scope, after }) {
    if (after !== undefined && (typeof after !== 'string' || !after || after.length > 128)) refuse(400);
    const now = clock().getTime();
    const binding = digest(scope.household, scope.actor?.id, scope.screen, sorted(scope.subjects), sorted(scope.contexts), scope.actions);
    const old = watermarks.get(after);
    if (old && old.binding !== binding) refuse(403);
    const live = config.catalog().mode === 'live';
    const previous = live && old?.live && old.expires > now && old.revision === scope.revision ? old : null;
    const data = live && await board.eventEvidence();
    if (live && !data?.week) refuse(503);
    const current = live ? await snapshot({ data, economy, contestResults, scope, now, previous }) : null;
    // Never mutate a prior watermark. Repeating the same request is safe
    // even when a response is lost, and missing evidence cannot replay ids.
    const seen = new Map(previous?.seen);
    const events = [];
    for (const [id, event] of current?.events ?? []) {
      const baseline = event.type === 'medallion.earned' &&
        (previous?.week !== current.week || !previous.certificationSources.has(event.subjects[0]));
      if (previous && !baseline && !seen.has(id)) events.push(event);
      // A cursor can stay live while a provider is offline for days.
      seen.set(id, now + (event.transactionRef ? DAY : 7 * DAY));
    }
    for (const [id, expires] of seen) if (expires < now) seen.delete(id);
    const cursor = uuid();
    if (watermarks.size >= MAX_CURSORS) watermarks.delete(watermarks.keys().next().value);
    watermarks.set(cursor, { binding, live, expires: now + DAY, revision: scope.revision,
      seen, week: current?.week, counts: current?.counts, certificationSources: current?.certificationSources });
    // A valid but changed grant may still allow this read. Tell mounted
    // consumers to retire deliveries authorized under the old baseline.
    return { reset: after !== undefined && !previous, events: events.sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || a.id.localeCompare(b.id)), cursor };
  }
  function contestDecided() {
    board?.invalidate('contest-decided');
    notify();
  }
  return { read, notify, contestDecided };
}
