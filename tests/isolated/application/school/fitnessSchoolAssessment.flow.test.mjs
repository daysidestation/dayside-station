// J15-A2: from the garage submission to one closed lesson and one payment, over
// the real stores, bridge, close-out and economy in a temporary directory. A
// "crash" lets one stored write land and then fails; the next start must finish.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FitnessSchoolCourseService } from '../../../../__app_modules/wellness/fitness/server/application/FitnessSchoolCourseService.mjs';
import { YamlFitnessSchoolAttemptStore } from '../../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlFitnessSchoolAttemptStore.mjs';
import { FitnessSchoolPublications } from '../../../../__app_modules/wellness/fitness/server/adapters/eventbus/FitnessSchoolPublications.mjs';
import { FitnessSchoolAssessmentBridge } from '../../../../__app_modules/learning/school/server/application/FitnessSchoolAssessmentBridge.mjs';
import { CloseSessionOutcome } from '../../../../__app_modules/learning/school/server/application/usecases/CloseSessionOutcome.mjs';
import { EventBusSchoolRealtimeAdapter } from '../../../../__app_modules/learning/school/server/adapters/eventbus/EventBusSchoolRealtimeAdapter.mjs';
import { YamlWorkSessionDatastore } from '../../../../__app_modules/learning/school/server/adapters/persistence/YamlWorkSessionDatastore.mjs';
import { YamlLearningEvidenceRepository } from '../../../../__app_modules/learning/school/server/adapters/progress/YamlLearningEvidenceRepository.mjs';
import { createEvent, reduceSession } from '../../../../__app_modules/learning/school/server/domain/sessions/sessionEvents.mjs';
import { EconomyService } from '../../../../__app_modules/money/economy/server/application/EconomyService.mjs';
import { YamlEconomyDatastore } from '../../../../__app_modules/money/economy/server/adapters/persistence/YamlEconomyDatastore.mjs';

const SID = 'ses_course_1';
const LEARNER = 'learner-a';
const roots = [];
const mute = { info() {}, warn() {}, error() {}, debug() {} };
afterEach(() => { while (roots.length) fs.rmSync(roots.pop(), { recursive: true, force: true }); });

const activity = (over = {}) => ({
  provider: 'fitness', courseRevision: 'course-1', policyRevision: 'policy-1',
  segments: [{ id: 'main', kind: 'plex-video', durationSeconds: 100 }],
  successPolicy: { all: [{ metric: 'media.completion_ratio', op: 'gte', value: 0.5 }] }, ...over,
});

/** `crash.after` names the write that still lands; nothing is stored after it. */
const crash = { after: null, dead: false, writes: [] };
function afterWrite(target, method, name) {
  const real = target[method].bind(target);
  target[method] = async (...args) => {
    if (crash.dead) throw new Error('the station is down');
    const out = await real(...args);
    crash.writes.push(name(args));
    if (name(args) === crash.after) { crash.dead = true; throw new Error(`crash after ${crash.after}`); }
    return out;
  };
  return target;
}
const recover = () => { crash.after = null; crash.dead = false; crash.writes = []; };

function household() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fitness-school-flow-'));
  roots.push(root);
  const home = {
    root, day: '2026-10-10', unitActivity: activity(), prints: vi.fn(async () => ({ printed: true })), timers: [],
    configService: {
      getHouseholdPath: (relative) => path.join(root, 'household', relative),
      getUserDir: (id) => path.join(root, 'users', id), getUserProfile: (id) => ({ id }),
      getDefaultHouseholdId: () => 'home', getDataDir: () => root,
    },
  };
  return home;
}

/** One run of the station: new objects over the same files. */
function boot(home) {
  const clock = () => new Date(`${home.day}T12:00:00.000Z`);
  const handlers = new Map();
  const eventBus = {
    subscribe: (topic, handler) => { handlers.set(topic, handler); return () => handlers.delete(topic); },
    pending: [], publish(topic, payload) { this.pending.push(handlers.get(topic)?.(payload)); }, broadcast() {},
  };
  const attempts = new FitnessSchoolCourseService({
    attemptStore: afterWrite(new YamlFitnessSchoolAttemptStore({ configService: home.configService, logger: mute }), 'put',
      ([record]) => `attempt:${record.publication?.status ?? record.status}`),
    sessionService: { getSession: async () => null }, publications: new FitnessSchoolPublications({ eventBus }),
    defaultHouseholdId: 'home', clock, logger: mute,
  });
  const sessions = afterWrite(new YamlWorkSessionDatastore({ configService: home.configService, logger: mute }), 'appendEvent', ([, event]) => event.type);
  const evidence = afterWrite(new YamlLearningEvidenceRepository({ configService: home.configService }), 'appendEvidence', () => 'evidence');
  const economy = afterWrite(new EconomyService({
    datastore: new YamlEconomyDatastore({ configService: home.configService, logger: mute }),
    configProjection: { policy: () => ({ earn: { 'school-unit-complete': { reward: 1 } } }), hasUser: () => true },
    clock, logger: mute,
  }), 'earn', () => 'payment');
  const unit = { unitId: 'bike.101', title: 'Bike 101', subject: 'skills', courseId: 'bike', module: 'one', reward: { amount: 5 }, activity: home.unitActivity };
  const curriculum = { getUnit: async () => unit, listWorks: async () => [] };
  const closeSessionOutcome = new CloseSessionOutcome({
    curriculum, sessions, tokens: { put: async () => {} }, assignments: { get: async () => ({}) }, grownUps: { assert() {} },
    economy, economyEnabled: true, receipts: { print: home.prints }, clock, logger: mute,
    planProjection: { project: async () => ({ plan: { entries: [], available: [] }, sections: [], projection: { assignment: {}, units: [unit], sessions: [], works: [], nowIso: clock().toISOString() } }) },
  });
  const bridge = new FitnessSchoolAssessmentBridge({
    realtime: new EventBusSchoolRealtimeAdapter({ eventBus }), sessions, curriculum, closeSessionOutcome,
    evidenceRepository: evidence, attempts, clock, logger: mute,
    setTimer: (fn, ms) => { home.timers.push({ fn, ms }); return home.timers.length; }, clearTimer() {},
  });
  return { attempts, sessions, evidence, economy, bridge, settled: () => Promise.all(eventBus.pending.splice(0)) };
}

async function open(run, home) {
  const { event } = createEvent({ type: 'created', at: `${home.day}T09:00:00.000Z`, sessionId: SID, learnerId: LEARNER, unitId: 'bike.101', studyDay: home.day });
  await run.sessions.appendEvent(SID, event);
  await run.attempts.prepare({ workSessionId: SID, learnerId: LEARNER, unitId: 'bike.101', activity: home.unitActivity });
  await run.attempts.accept({ workSessionId: SID, learnerId: LEARNER });
  await run.settled();
}
const submit = (run, completion_ratio = 0.9) => run.attempts.assess({
  workSessionId: SID, learnerId: LEARNER, clientObservations: { media: { completion_ratio, elapsed_seconds: 90 } },
});

async function facts(home) {
  recover();
  const run = boot(home);
  const events = await run.sessions.readEvents(SID);
  return {
    events: events.map((event) => event.type).filter((type) => type !== 'failed'), state: reduceSession(events),
    evidence: run.evidence.listEvidence({ learnerIds: [LEARNER] }).map((entry) => entry.evidenceId),
    pending: await run.attempts.pendingAssessments(),
    paid: run.economy.payment(LEARNER, reduceSession(events).outcome?.outcomeId ?? 'none'),
  };
}
const CLOSED = ['created', 'external_activity_dispatched', 'external_activity_assessed', 'outcome_recorded', 'rewarded'];
const WRITES = ['attempt:pending', 'external_activity_assessed', 'evidence', 'outcome_recorded', 'payment', 'rewarded', 'attempt:delivered'];

function expectOneClosedLesson(home, after) {
  expect(after.events).toEqual(CLOSED);
  expect(after.evidence).toEqual([`fitness-assessment:${SID}:policy-1`]);
  expect(after.state.outcome.result).toBe('passed');
  expect(after.pending).toEqual([]);
  expect(after.paid.delta).toBe(5);
  expect(after.state.rewardTxn).toBe(after.paid.id);
  expect(home.prints).not.toHaveBeenCalled();
}

describe('a course verdict closes one lesson and pays once (J15-A2)', () => {
  it('with no failure, every write happens once and in order', async () => {
    recover();
    const home = household();
    const run = boot(home);
    await run.bridge.start();
    await open(run, home);
    crash.writes = [];
    await submit(run);
    await run.settled();
    expect(crash.writes).toEqual(WRITES);
    await submit(run);
    await run.settled();
    expect(crash.writes).toEqual(WRITES);
    expectOneClosedLesson(home, await facts(home));
  });

  it.each(WRITES)('stopped right after "%s", the next start finishes it, on another day', async (write) => {
    recover();
    const home = household();
    const run = boot(home);
    await run.bridge.start();
    await open(run, home);
    crash.after = write;
    await submit(run).catch(() => {});
    await run.settled();
    expect(crash.dead).toBe(true);

    recover();
    home.day = '2026-10-11';
    const next = boot(home);
    await next.bridge.start();
    expectOneClosedLesson(home, await facts(home));
    // And a third start has nothing left to do.
    recover();
    await boot(home).bridge.start();
    expect(crash.writes).toEqual([]);
  });

  it('while the station keeps running, a failure is retried by itself', async () => {
    recover();
    const home = household();
    const run = boot(home);
    await run.bridge.start();
    await open(run, home);
    crash.after = 'external_activity_assessed';
    await submit(run);
    await run.settled();
    expect(home.timers.map((timer) => timer.ms)).toEqual([60_000]);
    recover();
    await home.timers[0].fn();
    expectOneClosedLesson(home, await facts(home));
    expect(home.timers).toHaveLength(1);
  });

  it('competing submissions close it once', async () => {
    recover();
    const home = household();
    const run = boot(home);
    await run.bridge.start();
    await open(run, home);
    const [one, two] = await Promise.all([submit(run, 0.9), submit(run, 0.1)]);
    await run.settled();
    expect(two).toEqual(one);
    expectOneClosedLesson(home, await facts(home));
  });

  it('a course edited after the ride began still closes under the revisions it was dispatched with', async () => {
    recover();
    const home = household();
    const run = boot(home);
    await run.bridge.start();
    await open(run, home);
    home.unitActivity = activity({ policyRevision: 'policy-2', courseRevision: 'course-2' });
    const edited = boot(home);
    await edited.bridge.start();
    await submit(edited);
    await edited.settled();
    expectOneClosedLesson(home, await facts(home));
  });

  it('a verdict from before publications were recorded is matched to its outcome, or left for a person', async () => {
    const strip = (home) => {
      const file = path.join(home.root, 'household/fitness/school-attempts', `${SID}.yml`);
      const text = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(file, text.slice(0, text.indexOf('publication:')));
    };
    recover();
    const closed = household();
    const run = boot(closed);
    await run.bridge.start();
    await open(run, closed);
    await submit(run);
    await run.settled();
    strip(closed);
    recover();
    await boot(closed).bridge.start();
    expect(crash.writes).toEqual(['attempt:delivered']);
    expectOneClosedLesson(closed, await facts(closed));

    const stranded = household();
    const other = boot(stranded);
    await other.bridge.start();
    await open(other, stranded);
    crash.after = 'external_activity_assessed';
    await submit(other);
    await other.settled();
    strip(stranded);
    recover();
    await boot(stranded).bridge.start();
    expect(crash.writes).toEqual([]);
    expect((await facts(stranded)).pending).toEqual([expect.objectContaining({ tracked: false })]);
  });
});
