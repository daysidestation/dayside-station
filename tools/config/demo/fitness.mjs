/**
 * Four weeks of made-up workouts: heart rate sessions, bike races, and runs of
 * the Fitness games. A workout is written once it has ended, so later runs only
 * add. The app's own services total and save everything, so the rings,
 * summaries, ladders and boards are real calculations.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import moment from 'moment-timezone';
import { buildSessionSummary } from '../../../__app_modules/wellness/fitness/browser/hooks/fitness/buildSessionSummary.js';
import { SessionSerializerV3 } from '../../../__app_modules/wellness/fitness/browser/hooks/fitness/SessionSerializerV3.js';
import { buildRaceRecord } from '../../../__app_modules/wellness/fitness/browser/lib/cycleGame/raceRecord.js';
import { SkylineGliderCourseCatalog } from '../../../__app_modules/wellness/fitness/server/adapters/SkylineGliderCourseCatalog.mjs';
import { SkylineInvadersLevelCatalog } from '../../../__app_modules/wellness/fitness/server/adapters/SkylineInvadersLevelCatalog.mjs';
import { YamlWorkoutRepository } from '../../../__app_modules/wellness/fitness/server/adapters/YamlWorkoutRepository.mjs';
import { YamlCycleRaceDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlCycleRaceDatastore.mjs';
import { YamlReflexBallRunDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlReflexBallRunDatastore.mjs';
import { YamlSessionDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlSessionDatastore.mjs';
import { YamlSkylineGliderProgressDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlSkylineGliderProgressDatastore.mjs';
import { YamlSkylineGliderRunDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlSkylineGliderRunDatastore.mjs';
import { YamlSkylineInvadersProgressDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlSkylineInvadersProgressDatastore.mjs';
import { YamlSkylineInvadersRunDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlSkylineInvadersRunDatastore.mjs';
import { CycleRaceService } from '../../../__app_modules/wellness/fitness/server/application/services/CycleRaceService.mjs';
import { ReflexBallRunService } from '../../../__app_modules/wellness/fitness/server/application/services/ReflexBallRunService.mjs';
import { SessionService } from '../../../__app_modules/wellness/fitness/server/application/services/SessionService.mjs';
import { SkylineGliderProgressService } from '../../../__app_modules/wellness/fitness/server/application/services/SkylineGliderProgressService.mjs';
import { SkylineGliderRunService } from '../../../__app_modules/wellness/fitness/server/application/services/SkylineGliderRunService.mjs';
import { SkylineInvadersProgressService } from '../../../__app_modules/wellness/fitness/server/application/services/SkylineInvadersProgressService.mjs';
import { SkylineInvadersRunService } from '../../../__app_modules/wellness/fitness/server/application/services/SkylineInvadersRunService.mjs';
import { isoWeekOf, resolveFeaturedCourse } from '../../../__app_modules/wellness/fitness/server/domain/services/cycleLadder.mjs';
import { applyPunch, buildRunRecord, idleState, resolveReflexBallConfig, stopRun } from '../../../__app_modules/wellness/fitness/shared/reflexBall.mjs';
import { openWindow } from './household/progress.mjs';
import { between, makeRandom, pick, shiftDate } from './random.mjs';
import { HISTORY_DAYS, dDay } from './script.mjs';
import { makeClips } from './fitnessClips.mjs';

/** Who fills which part. To swap a person, change the username here (and in the settings template). */
export const PEOPLE = {
  mainRider: 'popeye',
  secondRider: 'robin-hood',
  walker: 'olive',
  gamer: 'mickey',
  guest: 'dorothy',
};
/**
 * The main rider's weekly goal. Two rides are done by a quarter to nine on Monday morning, and
 * the last one is written only after its week is over, so the goal stays one ride away.
 */
export const WEEKLY_RIDE_GOAL = 3;

const TICK_S = 5;
// Same as the settings template: id, saved code, lowest heart rate, ring color, rings per tick.
export const ZONES = [
  ['fire', 'fire', 160, 'red', 5],
  ['hot', 'h', 140, 'orange', 3],
  ['warm', 'w', 120, 'yellow', 2],
  ['active', 'a', 100, 'green', 1],
  ['cool', 'c', 0, 'blue', 0],
];
export const COURSES = [
  { id: 'spinach-sprint', win_condition: 'distance', goal_m: 3000 },
  { id: 'ten-minutes-through-the-forest', win_condition: 'time', time_cap_s: 600 },
];

// resting heart rate, working heart rate (low, high), sensor, bike, bike sensor
const BODIES = {
  mainRider: [62, 136, 156, '90001', 'spinach_cycle', '91001'],
  secondRider: [74, 138, 166, '90002', 'greenwood_bike', '91002'],
  walker: [66, 102, 118, '90003'],
  gamer: [80, 112, 138, '90004'],
  guest: [76, 118, 142, '90005'],
};

const MEMOS = {
  mainRider: ['I rides what I rides.', 'Legs felt strong. It was the spinach.', 'The left pedal squeaks. So do I.', 'One more like that and me week is done.'],
  secondRider: ['Outran the sheriff again. He was not here, but still.', 'Gave my rest break to somebody who needed it more.', 'Next time I do this with the bow.'],
  walker: ['A nice easy one between chores.', 'Finished the shopping list in my head.', 'Someone left a can of spinach on the step again.'],
  gamer: ['Whistled the whole way. Nobody asked me to stop.', 'Does this count as a game? I am counting it as a game.'],
  guest: ['Clicked my heels at the end. Still here.', 'My dog would have liked this one.'],
};

const AFTER_THE_WEEK = 'after the week';

// weekday (0 = Sunday): start, minutes, title, activity, [person, chance], what else happens in it
const WEEK = {
  0: [
    ['15:00', 32, 'Sunday Stroll', 'Walk', [['walker', 0.85], ['guest', 0.3]]],
    ['20:15', 34, 'One More Before Monday', 'Ride', [['mainRider', 1]], AFTER_THE_WEEK],
  ],
  1: [
    ['07:05', 34, 'Before-Breakfast Ride', 'Ride', [['mainRider', 1]]],
    // More than a quarter of an hour later, or the app shows both as one ride.
    ['08:05', 28, 'Race to the Breakfast Table', 'Ride', [['mainRider', 1], ['secondRider', 0.9]], 'race'],
  ],
  2: [['17:30', 22, 'Archery Arms', 'Workout', [['secondRider', 0.95], ['gamer', 0.35]]]],
  3: [['10:30', 24, 'Stretch and Step', 'Workout', [['walker', 0.9]]]],
  4: [['17:30', 24, 'Glider Ride', 'Ride', [['secondRider', 1], ['gamer', 0.4]], 'glider']],
  5: [['18:00', 26, 'Family Circuit', 'Workout', [['secondRider', 1], ['walker', 0.6], ['gamer', 0.6], ['guest', 0.4]], 'ball']],
  6: [['09:00', 42, 'Long Saturday Ride', 'Ride', [['secondRider', 1], ['guest', 0.3]], 'race']],
};

const weekday = date => new Date(date + 'T00:00:00.000Z').getUTCDay();
const mondayOf = date => shiftDate(date, -((weekday(date) + 6) % 7));
const weekNumber = date => Math.floor(Date.parse(mondayOf(date) + 'T00:00:00.000Z') / 604800000);
const zoneFor = hr => ZONES.find(([, , min]) => hr >= min);
const round1 = value => Math.round(value * 10) / 10;

function heartRates(role, ticks, random) {
  const [rest, low, high] = BODIES[role];
  const target = between(random, low, high);
  const wave = between(random, 20, 44);
  return Array.from({ length: ticks }, (_, tick) => {
    const warmUp = Math.min(1, tick / 42);
    const coolDown = Math.min(1, (ticks - tick) / 30);
    const effort = Math.min(warmUp, 0.45 + coolDown * 0.55);
    return Math.round(rest + (target - rest) * effort + Math.sin(tick / wave * Math.PI) * 7 * effort + between(random, -2, 2));
  });
}

/** One planned workout, in memory only. */
function planSession(date, slot, { seed, timeZone, names }) {
  const [time, minutes, title, type, cast, extra] = slot;
  const random = makeRandom(`${seed}:fitness:${date}:${time}`);
  const ticks = Math.round(minutes * between(random, 0.9, 1.12)) * 60 / TICK_S;
  const start = moment.tz(`${date} ${time}`, 'YYYY-MM-DD HH:mm', timeZone).add(Math.floor(random() * 240), 'seconds');
  const riders = [];
  for (const [role, chance] of cast) {
    const own = makeRandom(`${seed}:fitness:${date}:${time}:${role}`);
    if (own() >= chance) continue;
    riders.push({ role, id: PEOPLE[role], random: own, hr: heartRates(role, ticks, own) });
  }
  if (!riders.length) return null;

  const series = {};
  const buckets = { blue: 0, green: 0, yellow: 0, orange: 0, red: 0 };
  const everyone = new Array(ticks).fill(0);
  for (const rider of riders) {
    let rings = 0;
    let beats = 0;
    const zones = rider.hr.map(zoneFor);
    series[`${rider.id}:hr`] = rider.hr;
    series[`${rider.id}:zone`] = zones.map(([, code]) => code);
    series[`${rider.id}:beats`] = rider.hr.map(hr => { beats += hr * TICK_S / 60; return round1(beats); });
    series[`${rider.id}:rings`] = zones.map(([, , , color, earned], tick) => {
      rings += earned;
      buckets[color] += earned;
      everyone[tick] += rings;
      return rings;
    });
    const bikeSensor = BODIES[rider.role][5];
    if (type === 'Ride' && bikeSensor) {
      rider.rpm = rider.hr.map(hr => Math.round(38 + (hr - 60) * 0.42 + between(rider.random, -3, 3)));
      series[`bike:${bikeSensor}:rpm`] = rider.rpm;
    }
  }
  series['global:rings'] = everyone;

  const sessionId = start.format('YYYYMMDDHHmmss');
  const end = start.clone().add(ticks * TICK_S, 'seconds');
  const events = [];
  if (random() < 0.45) {
    const speaker = pick(random, riders);
    events.push({
      timestamp: end.valueOf() - 20000, type: 'voice_memo',
      data: { memoId: `demo-memo-${sessionId}`, transcript: pick(random, MEMOS[speaker.role]), durationSeconds: 6 },
    });
  }
  const participants = Object.fromEntries(riders.map((rider, index) => [rider.id, {
    display_name: names.get(rider.id) || rider.id, hr_device: BODIES[rider.role][3], is_primary: index === 0,
  }]));
  const treasureBox = { ringTimeUnitMs: TICK_S * 1000, totalRings: everyone.at(-1), buckets };
  const mean = riders.reduce((sum, rider) => sum + rider.hr.reduce((a, b) => a + b, 0) / ticks, 0) / riders.length;
  return {
    date, start, end, riders, extra, random,
    payload: {
      version: 3,
      sessionId,
      session: {
        id: sessionId, date, start: start.format('YYYY-MM-DD HH:mm:ss'), end: end.format('YYYY-MM-DD HH:mm:ss'),
        duration_seconds: ticks * TICK_S,
      },
      timezone: timeZone,
      participants,
      // A workout without a video keeps its title and activity in this field. No activity id: none exists.
      strava: { name: title, type, sportType: type, trainer: true, avgHeartrate: Math.round(mean) },
      timeline: {
        series: Object.fromEntries(Object.entries(series).map(([key, values]) => [key, SessionSerializerV3.encodeSeries(values)])),
        events, interval_seconds: TICK_S, tick_count: ticks, encoding: 'rle', pruned_ticks: 0,
      },
      treasureBox,
      summary: buildSessionSummary({ participants, series, events, treasureBox, intervalSeconds: TICK_S, startTimeMs: start.valueOf() }),
      finalized: true,
      metadata: { demo: true },
    },
  };
}

function planRace({ date, start, riders, random }) {
  const racers = riders.filter(rider => rider.rpm);
  if (!racers.length) return null;
  const [year, month, day] = date.split('-').map(Number);
  const course = resolveFeaturedCourse({ featured_courses: COURSES }, isoWeekOf(new Date(year, month - 1, day)).week);
  const firstTick = 96;
  const raceStart = start.clone().add(firstTick * TICK_S, 'seconds');
  const states = racers.map(rider => {
    const speed = between(random, rider.role === 'mainRider' ? 7.4 : 6.9, 8.5);
    const distances = [];
    let meters = 0;
    let finish = null;
    const limit = course.time_cap_s ? course.time_cap_s / TICK_S : 140;
    for (let tick = 0; tick < limit && finish === null; tick += 1) {
      const step = speed * TICK_S * between(random, 0.92, 1.08) * Math.min(1, (tick + 1) / 4);
      if (course.goal_m && meters + step >= course.goal_m) {
        finish = round1((tick + (course.goal_m - meters) / step) * TICK_S);
        meters = course.goal_m;
      } else meters += step;
      distances.push(round1(meters));
    }
    const during = values => values.slice(firstTick, firstTick + distances.length);
    return {
      userId: rider.id, displayName: rider.name, equipmentId: BODIES[rider.role][4],
      cumulativeDistanceM: round1(meters), finishTimeS: finish, distanceSeries: distances,
      hrSeries: during(rider.hr), rpmSeries: during(rider.rpm), zoneSeries: during(rider.hr).map(hr => zoneFor(hr)[0]),
    };
  });
  const order = [...states].sort((a, b) => (course.goal_m ? a.finishTimeS - b.finishTimeS : b.cumulativeDistanceM - a.cumulativeDistanceM));
  return buildRaceRecord(
    { riders: Object.fromEntries(states.map(state => [state.userId, state])), standings: order.map((state, index) => ({ userId: state.userId, placement: index + 1 })) },
    {
      raceId: raceStart.format('YYYYMMDDHHmmss'), date: raceStart.toISOString(), mode: 'simultaneous', winCondition: course.win_condition,
      goalM: course.goal_m, timeCapS: course.time_cap_s, intervalSeconds: TICK_S, courseId: course.id,
    },
  );
}

function planGliderRun({ date, start, payload, random }, acts) {
  const act = acts[weekNumber(date) % Math.min(3, acts.length)];
  const began = start.clone().add(6, 'minutes');
  const bells = act.segments.flatMap(segment => segment.collectibles || []).filter(() => random() < 0.6).map(bell => bell.id);
  return {
    schema: 'skyline-glider-run/v1',
    run: {
      id: `demo-glider-${date}`, course_id: act.id, course_version: act.version, status: 'completed', duration_s: act.duration_s,
      started_at: began.toISOString(), ended_at: began.clone().add(act.duration_s, 'seconds').toISOString(),
      collisions: Math.floor(random() * 5), restarts: Math.floor(random() * 2), reward_rings: Math.min(30, 10 + bells.length),
      targets: 0, shots_fired: 0, bombs_dropped: 0, missiles_fired: 0, boosts_used: 0,
      fitness_session_id: payload.sessionId, equipment_id: BODIES.secondRider[4],
    },
    rider: { user_id: PEOPLE.secondRider },
    collectibles: bells,
  };
}

function planInvadersRun(date, { seed, timeZone }, levels) {
  const random = makeRandom(`${seed}:invaders:${date}`);
  const level = levels[weekNumber(date) % Math.min(3, levels.length)];
  const began = moment.tz(`${date} 16:20`, 'YYYY-MM-DD HH:mm', timeZone);
  const stars = 1 + Math.floor(random() * 3);
  return {
    schema: 'skyline-invaders-run/v1',
    run: {
      id: `demo-invaders-${date}`, level_id: level.id, status: 'completed', duration_s: level.duration_s,
      started_at: began.toISOString(), ended_at: began.clone().add(level.duration_s, 'seconds').toISOString(),
      stars, score: (level.pass.kills + Math.floor(random() * 8)) * 100 + stars * 250,
    },
    rider: { user_id: PEOPLE.gamer },
  };
}

function planBallRun({ date, start, payload, random }) {
  const config = resolveReflexBallConfig({ equipment_id: 'honey_ball' });
  const began = start.valueOf() + 10 * 60000;
  let state = idleState();
  let at = began;
  const hits = 14 + Math.floor(random() * 34);
  for (let hit = 1; hit <= hits; hit += 1) {
    if (hit > 1) at += Math.round(between(random, 420, 1500));
    const force = Math.round(between(random, 22, 96));
    ({ state } = applyPunch(state, { at, mono: null, localAt: at, force, counter: hit, unseen: 0, seq: hit }, config));
  }
  const hrSeries = Array.from({ length: Math.ceil((at - began) / 5000) + 1 }, (_, index) => (
    { at: began + index * 5000, bpm: Math.round(118 + index * 4 + between(random, -1, 1)) }));
  const { events } = stopRun(state, at + 900);
  return buildRunRecord({
    id: `demo-ball-${date}`, run: events[0].run, round: events[1].round, riderId: PEOPLE.secondRider,
    fitnessSessionId: payload.sessionId, equipmentId: 'honey_ball', hrSeries, config,
  });
}

const WORKOUTS = [
  {
    id: 'demo-strong-to-the-finish', title: 'Strong to the Finish', author: PEOPLE.mainRider,
    groups: [
      { rounds: 3, exercises: [{ slug: 'forearm-curl', sets: 1, reps: 15, restSeconds: 20 }, { slug: 'wall-push-up', sets: 1, reps: 12, restSeconds: 30 }] },
      { rounds: 2, exercises: [{ slug: 'plank', sets: 1, seconds: 30, restSeconds: 30 }] },
    ],
  },
  {
    id: 'demo-round-the-forest', title: 'Once Round the Forest', author: PEOPLE.secondRider,
    groups: [{ rounds: 4, exercises: [{ slug: 'star-jump', sets: 1, reps: 20, restSeconds: 15 }, { slug: 'calf-raise', sets: 1, reps: 15, restSeconds: 20 }] }],
  },
  {
    id: 'demo-before-the-kettle-boils', title: 'Before the Kettle Boils', author: PEOPLE.walker,
    groups: [{ rounds: 1, exercises: [{ slug: 'air-squat', sets: 2, reps: 8, restSeconds: 45 }] }],
  },
];

/** A run already saved under this id stays as it is. */
async function saveOnce(service, record) {
  try { await service.save(record); } catch (error) { if (error.code !== 'RUN_CONFLICT') throw error; }
}

export async function seedFitness({ dataDir, mediaDir, today, now, seed, timeZone, users = [], dryRun = false, ffmpeg = 'ffmpeg' }) {
  const names = new Map(users.map(({ id, name }) => [id, name]));
  const configService = { getHouseholdPath: relative => path.join(dataDir, 'household', relative || '') };
  const logger = { debug() {}, info() {}, warn: console.warn, error: console.error };
  const context = { seed, timeZone, names };
  // Whole weeks, because the week charts start on Mondays.
  const days = HISTORY_DAYS + (weekday(today) + 6) % 7;
  const open = openWindow('fitness', { dataDir, today, now, timeZone, days });

  const sessions = [];
  const invaderDates = [];
  // One day further back on a later run: Sunday's last ride is written on Monday.
  for (let date = open.first ? open.startDay : dDay(open.startDay, 1); date <= open.today; date = shiftDate(date, 1)) {
    for (const slot of WEEK[weekday(date)]) {
      const session = planSession(date, slot, context);
      if (!session) continue;
      const due = session.extra === AFTER_THE_WEEK ? [shiftDate(date, 1), 1] : [date, session.end.hours() * 60 + session.end.minutes() + 1];
      if (open.includes(...due)) sessions.push(session);
    }
    if (weekday(date) === 3 && open.includes(date, 16 * 60 + 30)) invaderDates.push(date);
  }
  for (const { riders } of sessions) for (const rider of riders) rider.name = names.get(rider.id) || rider.id;
  const races = sessions.filter(({ extra }) => extra === 'race').map(planRace).filter(Boolean);
  const gliderSessions = sessions.filter(({ extra }) => extra === 'glider');
  const acts = gliderSessions.length ? new SkylineGliderCourseCatalog({ configService, logger }).list() : [];
  const levels = invaderDates.length ? new SkylineInvadersLevelCatalog({ configService, logger }).list() : [];
  const gliderRuns = acts.length ? gliderSessions.map(session => planGliderRun(session, acts)) : [];
  const invaderRuns = levels.length ? invaderDates.map(date => planInvadersRun(date, context, levels)) : [];
  const ballRuns = sessions.filter(({ extra }) => extra === 'ball').map(planBallRun);
  const counts = {
    sessions: sessions.length, races: races.length, gliderRuns: gliderRuns.length,
    invaderRuns: invaderRuns.length, ballRuns: ballRuns.length, workouts: open.first ? WORKOUTS.length : 0,
    ...makeClips({ mediaDir, ffmpeg, dryRun }),
  };
  if (dryRun) return counts;

  if (sessions.length) {
    // Saving a session also makes a folder for camera pictures. The demo has none, so that goes to a throwaway place.
    const pictures = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-fitness-'));
    try {
      const store = new YamlSessionDatastore({ configService, mediaRoot: pictures, logger });
      const service = new SessionService({ sessionStore: store, defaultHouseholdId: 'default', logger });
      for (const { payload } of sessions) if (!await store.findById(payload.sessionId)) await service.saveSession(payload, 'default');
    } finally {
      fs.rmSync(pictures, { recursive: true, force: true });
    }
  }

  const raceService = new CycleRaceService({ datastore: new YamlCycleRaceDatastore({ configService, logger }), logger });
  for (const record of races) if (!await raceService.get(record.race.id)) await raceService.save(record);

  const gliderStore = new YamlSkylineGliderRunDatastore({ configService });
  const glider = new SkylineGliderRunService({
    datastore: gliderStore, logger,
    progress: new SkylineGliderProgressService({ progressStore: new YamlSkylineGliderProgressDatastore({ configService }), runStore: gliderStore, logger }),
  });
  for (const record of gliderRuns) await saveOnce(glider, record);

  const invaderStore = new YamlSkylineInvadersRunDatastore({ configService });
  const invaders = new SkylineInvadersRunService({
    datastore: invaderStore, logger,
    progress: new SkylineInvadersProgressService({ progressStore: new YamlSkylineInvadersProgressDatastore({ configService }), runStore: invaderStore, logger }),
  });
  for (const record of invaderRuns) await saveOnce(invaders, record);

  const ball = new ReflexBallRunService({ datastore: new YamlReflexBallRunDatastore({ configService }), logger });
  for (const record of ballRuns) await saveOnce(ball, record);

  if (open.first) {
    const workouts = new YamlWorkoutRepository({ configService, logger, clock: () => new Date(`${open.startDay}T12:00:00.000Z`) });
    for (const workout of WORKOUTS) if (!workouts.exists(workout.id)) workouts.save(workout);
  }
  open.close();
  return counts;
}
