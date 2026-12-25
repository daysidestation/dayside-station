/**
 * Twelve weeks of made-up workouts: heart rate sessions, bike races, and runs of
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
import { YamlMediaProgressMemory } from '../../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs';
import { MediaProgress } from '../../../__capabilities/content-catalog/server/progress.mjs';
import { dDay } from './script.mjs';
import { readContent } from './content.mjs';
import { WORKOUT_SHOWS, makeClips } from './fitnessClips.mjs';
import { drawGym } from './equipmentPictures.mjs';
import { drawExercises } from './exercisePictures.mjs';

const TICK_S = 5;
// The home screen's calendar shows three months, longer than most apps look back.
const WEEKS = 12;
// A video watched longer ago than this counts as new again, so there is always a next one.
const WATCHED_DAYS = 21;
const PROGRAM_WEEKS = 4; // how long the family stays with one show before the next
const DEVICE = 'demo-fitness';
const LEFT_OFF_AT = 0.46; // how far into a Resumable show's latest video the family stopped
const PEOPLE = readContent('fitness/people');
const WEEK = readContent('fitness/week');
const { zones: ZONES, courses: COURSES } = readContent('fitness/rules');
const WORKOUTS = readContent('fitness/workouts').map(plan => ({ ...plan, author: PEOPLE[plan.author].user }));
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const weekday = date => new Date(date + 'T00:00:00.000Z').getUTCDay();
const mondayOf = date => shiftDate(date, -((weekday(date) + 6) % 7));
const weekNumber = date => Math.floor(Date.parse(mondayOf(date) + 'T00:00:00.000Z') / 604800000);
const zoneFor = hr => ZONES.find(zone => hr >= zone.from);
const round1 = value => Math.round(value * 10) / 10;

function heartRates(role, ticks, random) {
  const { resting, from, to } = PEOPLE[role].heartRate;
  const target = between(random, from, to);
  const wave = between(random, 20, 44);
  return Array.from({ length: ticks }, (_, tick) => {
    const warmUp = Math.min(1, tick / 42);
    const coolDown = Math.min(1, (ticks - tick) / 30);
    const effort = Math.min(warmUp, 0.45 + coolDown * 0.55);
    return Math.round(resting + (target - resting) * effort + Math.sin(tick / wave * Math.PI) * 7 * effort + between(random, -2, 2));
  });
}

/** The video a planned workout follows along with: a show for a few weeks, one video a week, then the next show. */
function videoFor(date, { videos }) {
  if (!videos) return null;
  // A show starts at its first video. Each weekday changes shows in its own week.
  const week = weekNumber(date) + weekday(date);
  const show = WORKOUT_SHOWS[videos[Math.floor(week / PROGRAM_WEEKS) % videos.length]];
  return { show, video: show.videos[week % PROGRAM_WEEKS] };
}

/** One planned workout, in memory only. */
function planSession(date, slot, { seed, timeZone, names }) {
  const { at: time, minutes, title, activity: type, people, includes, appearsNextDay } = slot;
  const random = makeRandom(`${seed}:fitness:${date}:${time}`);
  const ticks = Math.round(minutes * between(random, 0.9, 1.12)) * 60 / TICK_S;
  const start = moment.tz(`${date} ${time}`, 'YYYY-MM-DD HH:mm', timeZone).add(Math.floor(random() * 240), 'seconds');
  const riders = [];
  for (const [role, chance] of Object.entries(people)) {
    const own = makeRandom(`${seed}:fitness:${date}:${time}:${role}`);
    if (own() >= chance) continue;
    riders.push({ role, id: PEOPLE[role].user, random: own, hr: heartRates(role, ticks, own) });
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
    series[`${rider.id}:zone`] = zones.map(zone => zone.code);
    series[`${rider.id}:beats`] = rider.hr.map(hr => { beats += hr * TICK_S / 60; return round1(beats); });
    series[`${rider.id}:rings`] = zones.map((zone, tick) => {
      rings += zone.rings;
      buckets[zone.color] += zone.rings;
      everyone[tick] += rings;
      return rings;
    });
    const { bikeSensor } = PEOPLE[rider.role];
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
      data: { memoId: `demo-memo-${sessionId}`, transcript: pick(random, PEOPLE[speaker.role].memos), durationSeconds: 6 },
    });
  }
  const watching = videoFor(date, slot);
  if (watching) {
    const { show, video } = watching;
    const from = start.valueOf() + 30000;
    events.unshift({
      timestamp: from, type: 'media',
      data: {
        contentId: video.contentId, title: video.title, description: video.summary, contentType: 'episode',
        grandparentId: show.contentId, grandparentTitle: show.title, labels: show.labels,
        start: from, end: Math.min(end.valueOf(), from + video.minutes * 60000),
      },
    });
  }
  const participants = Object.fromEntries(riders.map((rider, index) => [rider.id, {
    display_name: names.get(rider.id) || rider.id, hr_device: PEOPLE[rider.role].heartSensor, is_primary: index === 0,
    // The hardest workouts come back as "Top effort". The number follows the rings.
    strava: { sufferScore: Math.round(series[`${rider.id}:rings`].at(-1) / 90) },
  }]));
  const treasureBox = { ringTimeUnitMs: TICK_S * 1000, totalRings: everyone.at(-1), buckets };
  const mean = riders.reduce((sum, rider) => sum + rider.hr.reduce((a, b) => a + b, 0) / ticks, 0) / riders.length;
  return {
    date, start, end, riders, includes, appearsNextDay, random,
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
    const { bike, raceSpeed } = PEOPLE[rider.role];
    const speed = between(random, raceSpeed.from, raceSpeed.to);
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
      userId: rider.id, displayName: rider.name, equipmentId: bike,
      cumulativeDistanceM: round1(meters), finishTimeS: finish, distanceSeries: distances,
      hrSeries: during(rider.hr), rpmSeries: during(rider.rpm), zoneSeries: during(rider.hr).map(hr => zoneFor(hr).id),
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
      fitness_session_id: payload.sessionId, equipment_id: PEOPLE.secondRider.bike,
    },
    rider: { user_id: PEOPLE.secondRider.user },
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
    rider: { user_id: PEOPLE.gamer.user },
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
    id: `demo-ball-${date}`, run: events[0].run, round: events[1].round, riderId: PEOPLE.secondRider.user,
    fitnessSessionId: payload.sessionId, equipmentId: 'honey_ball', hrSeries, config,
  });
}

/** What has been watched lately, in the app's own progress store. A video somebody using the demo has played is theirs. */
async function writeWatched(dataDir, { today, now, timeZone }) {
  const memory = new YamlMediaProgressMemory({ basePath: path.join(dataDir, 'household/media/memory') });
  const latest = new Map();
  for (let date = dDay(today, WEEKS * 7); date <= today; date = shiftDate(date, 1)) {
    for (const slot of WEEK[WEEKDAYS[weekday(date)]]) {
      const watching = videoFor(date, slot);
      const ended = moment.tz(`${date} ${slot.at}`, 'YYYY-MM-DD HH:mm', timeZone).add(slot.minutes, 'minutes');
      if (watching && ended.valueOf() < now) latest.set(watching.video.contentId, { ...watching, date, ended });
    }
  }
  for (const [contentId, { show, video, date, ended }] of latest) {
    const held = await memory.findProgress(contentId, 'files');
    if (held && held.lastDevice !== DEVICE) continue;
    const recent = date > dDay(today, WATCHED_DAYS);
    if (!recent && !held) continue;
    const newest = [...latest.values()].filter(each => each.show === show).every(each => each.date <= date);
    const share = !recent ? 0 : show.labels.includes('Resumable') && newest ? LEFT_OFF_AT : 1;
    const lastPlayed = ended.format('YYYY-MM-DD HH:mm:ss');
    if (held && held.lastPlayed === lastPlayed && held.percent === share * 100) continue;
    const duration = video.minutes * 60;
    const playhead = Math.round(duration * share);
    await memory.saveProgress(new MediaProgress({
      contentId, playhead, duration, percent: share * 100, playCount: 1, lastPlayed, watchTime: playhead,
      completedAt: share === 1 ? lastPlayed : null, lastDevice: DEVICE,
    }), 'files');
  }
}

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
  const days = WEEKS * 7 + (weekday(today) + 6) % 7;
  const open = openWindow('fitness', { dataDir, today, now, timeZone, days });

  const sessions = [];
  const invaderDates = [];
  // One day further back on a later run: Sunday's last ride is written on Monday.
  for (let date = open.first ? open.startDay : dDay(open.startDay, 1); date <= open.today; date = shiftDate(date, 1)) {
    for (const slot of WEEK[WEEKDAYS[weekday(date)]]) {
      const session = planSession(date, slot, context);
      if (!session) continue;
      const due = session.appearsNextDay ? [shiftDate(date, 1), 1] : [date, session.end.hours() * 60 + session.end.minutes() + 1];
      if (open.includes(...due)) sessions.push(session);
    }
    if (weekday(date) === 3 && open.includes(date, 16 * 60 + 30)) invaderDates.push(date);
  }
  for (const { riders } of sessions) for (const rider of riders) rider.name = names.get(rider.id) || rider.id;
  const races = sessions.filter(({ includes }) => includes === 'race').map(planRace).filter(Boolean);
  const gliderSessions = sessions.filter(({ includes }) => includes === 'glider');
  const acts = gliderSessions.length ? new SkylineGliderCourseCatalog({ configService, logger }).list() : [];
  const levels = invaderDates.length ? new SkylineInvadersLevelCatalog({ configService, logger }).list() : [];
  const gliderRuns = acts.length ? gliderSessions.map(session => planGliderRun(session, acts)) : [];
  const invaderRuns = levels.length ? invaderDates.map(date => planInvadersRun(date, context, levels)) : [];
  const ballRuns = sessions.filter(({ includes }) => includes === 'ball').map(planBallRun);
  const counts = {
    sessions: sessions.length, races: races.length, gliderRuns: gliderRuns.length,
    invaderRuns: invaderRuns.length, ballRuns: ballRuns.length, workouts: open.first ? WORKOUTS.length : 0,
    ...makeClips({ mediaDir, ffmpeg, dryRun }), exercisePictures: drawExercises({ mediaDir, dryRun }), equipmentPictures: drawGym({ mediaDir, dryRun }),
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
  await writeWatched(dataDir, { today: open.today, now: Number(now ?? new Date()), timeZone });
  open.close();
  return counts;
}
