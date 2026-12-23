/** Life: plans, daily and weekly check-ins, where time went, and life reviews. */
import fs from 'node:fs';
import path from 'node:path';
import { saveYamlToPathAtomic } from '../../../__backend/src/0_system/utils/FileIO.mjs';
import { createHarvestedLifelogAggregator } from '../../../__capabilities/lifelog/server/composition.mjs';
import { YamlLifePlanStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlLifePlanStore.mjs';
import { YamlCeremonyRecordStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlCeremonyRecordStore.mjs';
import { YamlLifeplanMetricsStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlLifeplanMetricsStore.mjs';
import { YamlReviewStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlReviewStore.mjs';
import { DriftService } from '../../../__app_modules/personal/life/server/application/services/DriftService.mjs';
import { CadenceService } from '../../../__app_modules/personal/life/server/domain/services/CadenceService.mjs';
import { LifePlan } from '../../../__app_modules/personal/life/server/domain/entities/LifePlan.mjs';
import { Goal } from '../../../__app_modules/personal/life/server/domain/entities/Goal.mjs';
import { Belief } from '../../../__app_modules/personal/life/server/domain/entities/Belief.mjs';
import { applySave, completeFollowUp, newReview, recordLoad, sealReview } from '../../../__app_modules/personal/life/server/domain/review/reviewRules.mjs';
import { candidatesFromDays, coverageOf } from '../../../__app_modules/personal/life/server/domain/review/reviewCandidates.mjs';
import { bySlice, pickMoments } from '../../../__app_modules/personal/life/server/domain/review/reviewSelection.mjs';
import { dateOf, dayOffset, readContent } from './content.mjs';
import { SEED_MARK, hexId, isoAt, noLogger, sameContent, writeChanged } from './personal-files.mjs';
import { makeRandom, pick, shiftDate } from './random.mjs';

/** Each person's plan, check-ins and reviews, and the texts they share. */
const STORIES = Object.fromEntries(['organizer', 'rider', 'archer'].map((role) => [role, readContent(`personal/life/${role}`)]));
const SHARED = readContent('personal/life/shared');
const DATE_FIELDS = new Set(['adopted', 'last_reviewed', 'deadline', 'completed_date', 'target_date', 'achieved_date', 'expected_date', 'actual_date', 'date']);

/** A copy of a written plan with real dates. */
function dated(value, day, field) {
  if (Array.isArray(value)) return value.map((item) => dated(item, day));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, dated(item, day, key)]));
  return DATE_FIELDS.has(field) ? dateOf(value, day) : value;
}

/** A goal walked through its real states. */
function goalFrom({ steps, ...rest }, day) {
  const goal = new Goal({ ...rest, state: 'dream' });
  for (const [state, when] of Object.entries(steps)) goal.transition(state, SHARED.goal_step_reason, `${dateOf(when, day)}T18:00:00.000Z`);
  return goal;
}

function beliefFrom({ evidence, ...rest }) {
  const belief = new Belief(rest);
  for (const item of evidence) belief.addEvidence(item);
  belief.evidence_quality = { sample_size: evidence.length, ...SHARED.evidence_quality };
  return belief;
}

function planFrom(written, day, timeZone) {
  const { calendar_values: values, ceremonies, ...plan } = dated(written, day);
  return new LifePlan({
    ...plan,
    goals: plan.goals.map((goal) => goalFrom(goal, day)),
    beliefs: plan.beliefs.map(beliefFrom),
    qualities: plan.qualities.map((quality) => ({ ...quality, rules: quality.rules.map(({ id, trigger, action, ...times }) => ({ id, trigger, action, state: 'tested', ...times })) })),
    feedback: plan.feedback.map((row) => ({ ...row, date: isoAt(row.date, '20:00', timeZone) })),
    value_mapping: { calendar_rules: Object.entries(values).map(([calendarName, value]) => ({ match: { calendarName }, value })), extractor_overrides: {} },
    ceremonies: Object.fromEntries(ceremonies.map((name) => [name, { enabled: true }])),
  });
}

function checkIns(role, { today, seed, timeZone, happened }, plan) {
  const { plan: { ceremonies }, check_ins: bank } = STORIES[role];
  const cadence = new CadenceService({ timezone: timeZone });
  const records = [];
  const push = (type, date, time, level, responses) => {
    const completedAt = isoAt(date, time, timeZone);
    if (happened(completedAt)) records.push({ type, periodId: cadence.resolve(plan.cadence, date)[level].periodId, completedAt, responses, seed: SEED_MARK });
  };
  for (let offset = -89; offset <= 0; offset += 1) {
    const date = shiftDate(today, offset);
    const random = makeRandom(`${seed}:check-in:${role}:${date}`);
    if (random() < bank.morning_chance) push('unit_intention', date, '07:20', 'unit', { intentions: pick(random, bank.intentions), energy: pick(random, ['low', 'medium', 'high']) });
    if (random() < bank.evening_chance) push('unit_capture', date, '20:40', 'unit', { observations: pick(random, bank.observations), mood: pick(random, ['neutral', 'satisfied', 'energized']) });
    const here = cadence.resolve(plan.cadence, date);
    const next = cadence.resolve(plan.cadence, shiftDate(date, 1));
    if (here.cycle.periodId !== next.cycle.periodId) {
      push('cycle_retro', date, '20:50', 'cycle', { ...pick(random, SHARED.weekly_reviews) });
    }
    if (here.phase.periodId !== next.phase.periodId && ceremonies.includes('phase_review')) {
      push('phase_review', date, '21:00', 'phase', { ...SHARED.phase_review });
    }
  }
  return records;
}

/**
 * One measurement per week, taken by the app's own drift service at the end of that week,
 * or up to yesterday for the week in progress. Weeks already measured are reused.
 */
async function timeSpent({ today, timeZone, username, planStore, plan, aggregator, history }) {
  const cadenceService = new CadenceService({ timezone: timeZone });
  const start = cadenceService.resolve(plan.cadence, today).cycle.startDate.toISOString().slice(0, 10);
  const yesterday = shiftDate(today, -1);
  const snapshots = [];
  for (let week = 12; week >= 0; week -= 1) {
    const last = shiftDate(start, 6 - week * 7);
    const date = last < today ? last : yesterday;
    if (date < shiftDate(last, -6)) continue;
    const measured = history.find((row) => row.date === date && row.seed === SEED_MARK);
    if (measured) { snapshots.push(measured); continue; }
    const clock = { today: () => date, now: () => new Date(isoAt(date, '21:30', timeZone)) };
    await new DriftService({ lifePlanStore: planStore, metricsStore: { saveSnapshot: (_, row) => snapshots.push({ ...row, seed: SEED_MARK }) }, aggregator, cadenceService, clock }).computeAndSave(username);
  }
  return snapshots;
}

async function buildReview(spec, { username, storyDay, seed, timeZone, aggregator }) {
  const at = (days, time = '20:15') => isoAt(shiftDate(storyDay, days), time, timeZone);
  const written = spec.sealed ? dayOffset(spec.sealed) : -1;
  const period = { start: dateOf(spec.from, storyDay), end: dateOf(spec.to, storyDay), zone: timeZone };
  const doc = newReview({ id: hexId(`review:${username}:${spec.id}`), ownerKey: username, question: spec.question, period, now: at(written, '19:30') });
  applySave(doc, { memory: spec.memory }, { now: at(written, '19:40') });
  const range = await aggregator.aggregateRange(username, period.start, shiftDate(period.end, -1));
  const candidates = candidatesFromDays(range.days);
  const picked = pickMoments({ slices: bySlice(candidates, period), ranks: null, shownSources: [], random: makeRandom(`${seed}:review:${spec.id}`) });
  recordLoad(doc, {
    shown: picked.map(({ candidate, pickedBy }) => ({ ref: candidate.ref, label: candidate.caption, pickedBy })),
    coverage: coverageOf([...new Set(candidates.map((candidate) => candidate.source))], candidates), load: { ranking: 'fallback' },
  }, { now: at(written, '19:45') });
  if (!spec.sealed) return doc;
  applySave(doc, {
    materials: doc.materials.map((material, index) => ({ ref: material.ref, kept: index % 3 === 2 ? 'no' : 'yes' })),
    evidence: [{ text: spec.evidence, materialRef: doc.materials[0]?.ref }], added: [spec.added],
    decisions: spec.decisions, letter: { text: spec.letter }, cursor: 4,
  }, { now: at(written, '20:05') });
  sealReview(doc, { now: at(written) });
  if (spec.follow_up) completeFollowUp(doc, spec.follow_up, { now: at(written + 32) });
  return doc;
}

/** Write each review once per story. One a visitor has since changed or deleted stays that way. */
async function saveReviews(specs, context) {
  const { username, storyDay, ledger, dataDir } = context;
  const written = (ledger.facts.reviews ??= {});
  const store = new YamlReviewStore({ basePath: path.join(dataDir, 'users'), ownerKey: username });
  for (const spec of specs) {
    const key = `${username}/${spec.id}`;
    const last = written[key];
    if (last?.storyDay === storyDay) continue;
    const doc = await buildReview(spec, context);
    const stored = () => store.list().find((row) => row.id === doc.id);
    const existing = stored();
    const untouched = existing ? existing.revision === last?.revision : !last;
    if (untouched && !existing) store.create(doc);
    else if (untouched) {
      store.update(doc.id, existing.revision, (row) => {
        for (const field of Object.keys(row)) delete row[field];
        Object.assign(row, doc);
      });
    }
    written[key] = { storyDay, revision: untouched ? stored().revision : last?.revision ?? null };
  }
}

const PLAN_LISTS = ['goals', 'beliefs', 'values', 'qualities', 'life_events', 'anti_goals'];
const PLAN_FIELDS = ['purpose', 'cadence', 'ceremonies', 'value_mapping'];

/** Our plan, plus whatever a person added, changed or removed. */
function mergePlan(ledger, username, before, plan) {
  const old = before && JSON.parse(JSON.stringify(before));
  const fresh = JSON.parse(JSON.stringify(plan));
  const key = (part) => `${username}/lifeplan/${part}`;
  const merged = { ...fresh, ...old };
  for (const list of PLAN_LISTS) merged[list] = ledger.merge(key(list), old?.[list], fresh[list]);
  merged.feedback = ledger.merge(key('feedback'), old?.feedback, fresh.feedback, (row) => row.content);
  const fields = (source) => source && PLAN_FIELDS.filter((id) => source[id] != null).map((id) => ({ id, value: source[id] }));
  for (const { id, value } of ledger.merge(key('fields'), fields(old), fields(fresh))) merged[id] = value;
  return new LifePlan(merged);
}

export async function seedLife(context) {
  const { data, dataDir, storyDay, timeZone, people, ledger, dryRun } = context;
  const basePath = path.join(dataDir, 'users');
  const counts = { lifePlans: 0, checkIns: 0, lifeReviews: 0 };
  const planStore = new YamlLifePlanStore({ basePath });
  const recordStore = new YamlCeremonyRecordStore({ basePath });
  const metricsStore = new YamlLifeplanMetricsStore({ basePath });
  for (const [role, story] of Object.entries(STORIES)) {
    const username = people[role];
    if (!username) continue;
    const plan = planFrom(story.plan, storyDay, timeZone);
    const records = checkIns(role, context, plan);
    const reviews = story.reviews ?? [];
    counts.lifePlans += 1;
    counts.checkIns += records.length;
    counts.lifeReviews += reviews.length;
    if (dryRun) continue;

    const before = planStore.load(username);
    const merged = mergePlan(ledger, username, before, plan);
    if (!before || !sameContent(before, merged)) planStore.save(username, merged);

    const update = (file, rows, generated, idOf, when) => {
      const target = path.join(basePath, username, file);
      const existing = fs.existsSync(target) ? rows : null;
      const next = ledger.merge(`${username}/${file}`, existing, generated, idOf).sort((a, b) => String(a[when]).localeCompare(String(b[when])));
      writeChanged(existing, next, (value) => saveYamlToPathAtomic(target, value, { preserveMode: true }));
    };
    update('ceremony-records.yml', recordStore.getRecords(username), records, (row) => `${row.type}:${row.periodId}`, 'completedAt');
    const aggregator = createHarvestedLifelogAggregator({ dataService: data, logger: noLogger, userTimezone: () => timeZone });
    const history = metricsStore.getHistory(username);
    const snapshots = await timeSpent({ ...context, username, planStore, plan, aggregator, history });
    update('lifeplan-metrics.yml', history, snapshots, (row) => row.timestamp, 'timestamp');
    await saveReviews(reviews, { ...context, username, aggregator });
  }
  return counts;
}
