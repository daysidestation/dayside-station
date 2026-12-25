/** The main rider is one ride short of his week. He takes it. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { TODAY, ZONE, at, copyOf, openHousehold, quiet, runGenerator, seedHouseholdAt } from '../../../_lib/demoStories.mjs';
import { readContent } from '../../../../tools/config/demo/content.mjs';
import { createInstalledWeeklyMeasures } from '../../../../__backend/src/5_composition/modules/weeklyMeasures.mjs';
import { EventBusImpl } from '../../../../__backend/src/0_system/eventbus/index.mjs';
import { PersistenceManager } from '../../../../__app_modules/wellness/fitness/browser/hooks/fitness/PersistenceManager.js';
import { createFitnessApiRouter } from '../../../../__app_modules/wellness/fitness/server/composition/fitnessApi.mjs';
import { createRecordedWorkoutSaver } from '../../../../__app_modules/wellness/fitness/server/composition/recordedWorkout.mjs';
import { createFitnessServices } from '../../../../__app_modules/wellness/fitness/server/composition/runtime.mjs';
import { createSchoolLearnerDirectory } from '../../../../__app_modules/learning/school/server/composition/learner-directory.mjs';
import { isInWindow, studyDayFor } from '../../../../__app_modules/learning/school/server/study-calendar.mjs';
import { createEconomyEarningsRuntime, startEconomyPayouts } from '../../../../__app_modules/money/economy/server/composition/earnings.mjs';
import { createEconomyApi } from '../../../../__app_modules/money/economy/server/composition/economyApi.mjs';
import { installWeeklyReview } from '../../../../__app_modules/personal/weekly-review/server/composition.mjs';

const MONDAY = '2026-12-21';
const WEEKLY_RIDES = 3;
const { mainRider, secondRider, gamer } = readContent('fitness/people');
const RIDER = mainRider.user;
const OTHER = secondRider.user;

/** The Fitness, coins and weekly review services over one household, joined by the station's own event bus. */
export async function openFitness(house, { haGateway = null, ...ports } = {}) {
  const { configService, householdId, userService, dataService } = house;
  const eventBus = new EventBusImpl();
  const loadFitnessConfig = () => configService.getHouseholdAppConfig(householdId, 'fitness');
  const fitnessServices = createFitnessServices({
    configService, mediaRoot: house.mediaDir, defaultHouseholdId: householdId, haGateway, loadFitnessConfig, logger: quiet,
  });
  const learners = createSchoolLearnerDirectory({ userService, configService, householdId, logger: quiet });
  const fitness = createFitnessApiRouter({
    fitnessServices, userService, configService, fitnessConfig: loadFitnessConfig(), eventBus, logger: quiet,
    createSchoolLearnerDirectory: () => learners, ...ports,
  });
  const economyApi = createEconomyApi({ configService, timezone: ZONE, processTimezone: null, eventBus, logger: quiet });
  economyApi.market.bind({ userService, listUsers: () => configService.getHouseholdUsers(householdId) });
  const measures = await createInstalledWeeklyMeasures({
    configService, householdId, fitnessServices, schoolLearnerDirectory: learners, rootLogger: quiet, studyDayFor, isInWindow,
  });
  const earnings = await createEconomyEarningsRuntime({
    economyApi, eventBus, schoolLearnerDirectory: learners, rootLogger: quiet,
    fitnessRings: measures.fitnessRings, measuresTimezone: measures.measuresTimezone,
    sessionParticipants: async (id) => Object.keys((await fitnessServices.sessionService.getSession(id, householdId, { decodeTimeline: false }))?.participants ?? {}),
  });
  startEconomyPayouts({ payoutService: earnings.payoutService, config: economyApi.configProjection, eventBus, logger: quiet });
  const v1Routers = {};
  await installWeeklyReview({
    configService, dataService, householdId, fitnessServices, v1Routers, immichConfig: null, sharedAiGateway: null, rootLogger: quiet,
    dataBasePath: house.dataDir, mediaBasePath: house.mediaDir,
  });
  const app = express().use(express.json({ limit: '20mb' }))
    .use('/api/v1/fitness', fitness).use('/api/v1/economy', economyApi.router).use('/api/v1/earnings', earnings.router).use('/review', v1Routers['weekly-review']);
  const get = async (url) => {
    const { status, body } = await request(app).get(url);
    expect(status, url + ' ' + JSON.stringify(body)).toBe(200);
    return body;
  };
  return {
    app, get, eventBus, ledger: economyApi.market.ledger, coins: person => economyApi.economyService.getHistory(person),
    settle: learnerId => earnings.payoutService.settle({ learnerId, week: null, fresh: true }),
    saveRecordedWorkout: createRecordedWorkoutSaver({ fitnessRouter: fitness, fitnessServices, configService, loadFitnessConfig, householdId }),
    /** This week's rides, as the Fitness home screen lists them. */
    rides: async (person) => (await get('/api/v1/fitness/sessions?since=14d&limit=200')).sessions
      .filter((session) => session.date >= MONDAY && session.participants[person]),
    recap: async (day = TODAY) => (await get('/review/bootstrap')).days.find((each) => each.date === day).fitness,
    balance: async (person) => (await get(`/api/v1/economy/market/people/${person}/bank`)).balances,
  };
}

/** What the browser holds when somebody presses "End session" after twenty minutes on a bike. */
function finishedRide(person, start) {
  const ticks = 240;
  const hr = Array.from({ length: ticks }, (_, tick) => Math.round(80 + Math.min(60, tick * 1.5)));
  let rings = 0;
  const total = hr.map((bpm) => { rings += bpm >= 120 ? 2 : 0; return rings; });
  const stamp = `${TODAY.replaceAll('-', '')}${start.replace(':', '')}00`;
  const began = at(start).getTime();
  return {
    sessionId: `fs_${stamp}`, startTime: began, endTime: began + ticks * 5000, finalized: true,
    roster: [{ name: person, profileId: person, hrDeviceId: mainRider.heartSensor, isPrimary: true }],
    deviceAssignments: [{ deviceId: mainRider.heartSensor, occupantId: person, occupantName: person }],
    timeline: {
      timebase: { intervalMs: 5000, tickCount: ticks }, events: [],
      series: { [`user:${person}:heart_rate`]: hr, [`user:${person}:zone_id`]: hr.map((bpm) => (bpm >= 120 ? 'warm' : 'cool')), [`user:${person}:rings_total`]: total },
    },
    treasureBox: { ringTimeUnitMs: 5000, totalRings: rings, buckets: { yellow: rings } },
  };
}

/** Saves it the way the browser does. */
async function send(app, session) {
  const answers = [];
  const manager = new PersistenceManager({
    persistApi: async (url, body, method) => {
      const answer = await request(app)[method.toLowerCase()](`/${url}`).set('user-agent', 'Firefox').send(body);
      if (url.endsWith('save_session')) answers.push(answer);
      return answer.body;
    },
  });
  expect(manager.persistSession(structuredClone(session), { force: true })).toBe(true);
  await manager.whenLastSaveSettled();
  expect(answers.map((answer) => answer.status)).toEqual([200]);
}

export function workoutStory(story) {
  let house;
  let station;
  beforeAll(async () => {
    vi.useFakeTimers({ now: at('17:21'), toFake: ['Date'] });
    house = await copyOf(story.home);
    station = await openFitness(house);
  }, 60_000);
  afterAll(() => vi.useRealTimers());

  it('one finished ride completes the week, once, in every place that shows it', async () => {
    const before = { rides: await station.rides(RIDER), recap: await station.recap(), others: await station.rides(OTHER), balance: await station.balance(OTHER), entries: station.ledger.transactions().length };
    expect(before.rides).toHaveLength(WEEKLY_RIDES - 1);

    const ride = finishedRide(RIDER, '17:00');
    const id = ride.sessionId.slice(3);
    for (const _ of ['finished', 'the same again']) {
      await send(station.app, ride);
      const rides = await station.rides(RIDER);
      expect(rides).toHaveLength(WEEKLY_RIDES);
      const [saved] = rides.filter((session) => session.sessionId === id);
      expect(saved.totalRings).toBe(ride.treasureBox.totalRings);
      expect(Object.keys(saved.participants)).toEqual([RIDER]);
      const recap = await station.recap();
      expect(recap).toHaveLength(before.recap.length + 1);
      expect(recap.find((session) => session.sessionId === id)).toMatchObject({ totalRings: saved.totalRings, durationMs: 20 * 60_000 });
    }

    // Nobody else is in it, and nobody is paid for it: grown-ups hold no coins here.
    expect(await station.rides(OTHER)).toEqual(before.others);
    expect(await station.get(`/api/v1/earnings/workout/${id}`)).toMatchObject({ learners: [] });
    expect(await station.get(`/api/v1/earnings/workout/${id}/paid`)).toMatchObject({ learners: [] });
    expect(await station.balance(OTHER)).toEqual(before.balance);
    expect(station.ledger.transactions()).toHaveLength(before.entries);
  });

  it('prices a child\'s ride once however often it is sent, and credits only that child', async () => {
    const mine = await copyOf(story.home);
    const { app, get } = await openFitness(mine);
    const rings = async (person) => (await get(`/api/v1/earnings/preview/${person}`)).lines.find((line) => line.kind === 'ring-threshold')?.count ?? 0;
    const [before, saver] = [await rings(OTHER), await rings(gamer.user)];
    const ride = finishedRide(OTHER, '17:00');
    const worth = [];
    for (const _ of ['finished', 'the same again']) {
      await send(app, ride);
      worth.push((await get(`/api/v1/earnings/workout/${ride.sessionId}`)).learners);
      expect(await rings(OTHER)).toBe(before + ride.treasureBox.totalRings);
    }
    expect(worth[0]).toMatchObject([{ learnerId: OTHER, rings: ride.treasureBox.totalRings }]);
    expect(worth[0][0].gained.silver).toBeGreaterThan(0);
    expect(worth[1]).toEqual(worth[0]);
    expect(await rings(gamer.user)).toBe(saver);
  });

  it('keeps the ride when the demo refreshes, and starts a fresh folder one ride short', async () => {
    runGenerator(house, at('17:25'), ['--areas', 'fitness']);
    expect(await station.rides(RIDER)).toHaveLength(WEEKLY_RIDES);
    const fresh = seedHouseholdAt(at('17:21'), { more: ['--areas', 'fitness'] });
    try {
      expect(await (await openFitness(await openHousehold(fresh))).rides(RIDER)).toHaveLength(WEEKLY_RIDES - 1);
    } finally { fresh.dispose(); }
  }, 240_000);
}
