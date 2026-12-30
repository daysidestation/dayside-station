/**
 * Fitness's achievement evidence for the economy's gem rules
 * (`IAchievementEvidence` provider: activity-contest / milestone / activity-variety kinds).
 *
 *   race            contest   — the week's featured cycle course ladder
 *   race-pb         milestone — a new personal best on a featured course
 *   glider-act      milestone — first completion of a Skyline Glider act
 *   glider-bells    milestone — first run that collected every bell in an act
 *   ring-improved   contest   — the largest percentage gain over the rider's own rings last week
 *   reflex-streak   contest   — the week's longest Reflex Ball streak
 *   glider-score    contest   — the week's best completed Skyline Glider flight (bells plus targets)
 *   invaders-score  contest   — the week's best passed Skyline Invaders round
 *   rings-lifetime  milestone — cumulative rings crossing 1k/5k/10k/25k/50k
 *   game-variety    played    — each of `FITNESS_GAMES` played to a result, win or lose, per study day
 *
 * Read-only. Each run log is read once per call; one that throws makes only
 * the activities read from it unavailable (`game-variety` is read from all of
 * them, and still names the games it could read). A race that is listed but
 * whose own file will not say when it began is unknown for its riders alone
 * (`learners[id].unavailable`); a run file that will not open does not say
 * whose it is, so it is unknown for everybody. A milestone is dated by the household study day
 * it happened on and keyed so that re-reading history gives the same key and
 * day forever — the economy pays it in exactly one week.
 *
 * A contest's `settled` is false while evidence for it can still change, or,
 * for at most `SETTLE_LIMIT_MS` after it closes, while a record file of its
 * week cannot be read, is not a whole record, or was there before and has gone.
 * It is also false for the hour after its log is first read, however late that
 * is (a restart forgets what was there before). The economy does not decide it
 * until then. `game-variety` is unavailable for as long as `SETTLE_LIMIT_MS`
 * while a run file it needs will not open; after that it goes by the runs that
 * do. `race-pb`, like `glider-act`, has no such limit: a race that will not
 * open may have set the bar.
 *
 * Learner ids are fitness participant ids; `ghost:` riders never count.
 */
import { isoWeekOf } from '../../domain/services/cycleLadder.mjs';
import { raceEpochMs } from '../activities/CycleGameProvider.mjs';
import { evaluateRecapReadiness } from '../sessionConsolidationPolicy.mjs';
import { SETTLE_LIMIT_MS } from './fitnessRingsProvider.mjs';

export const FITNESS_ACHIEVEMENT_ACTIVITIES = Object.freeze(['race', 'race-pb', 'glider-act', 'glider-bells', 'ring-improved', 'reflex-streak', 'glider-score', 'invaders-score', 'rings-lifetime', 'game-variety']);
/** The canonical ids of the games this provider reports as `played`. */
export const FITNESS_GAMES = Object.freeze(['cycle-race', 'skyline-glider', 'skyline-invaders', 'reflex-ball']);
// Early marks for a new rider, then one every 10,000 rings: the household's
// kids are already past 50,000, so a fixed ladder would never fire again.
export const LIFETIME_RING_MARKS = Object.freeze([1000, 5000]);
export const LIFETIME_RING_STEP = 10_000;

/** Every mark in (before, total]: the early ones, then each multiple of the step. */
export function ringMarksCrossed(before, total) {
  const marks = LIFETIME_RING_MARKS.filter((m) => before < m && total >= m);
  for (let m = (Math.floor(before / LIFETIME_RING_STEP) + 1) * LIFETIME_RING_STEP; m <= total; m += LIFETIME_RING_STEP) marks.push(m);
  return marks;
}

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

const isGhost = (id) => String(id).startsWith('ghost:');
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const inWeek = (day, week) => typeof day === 'string' && day >= week.from && day <= week.to;
const toMs = (v) => (typeof v === 'number' ? v : Date.parse(v ?? ''));
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const isOver = ({ today, week }) => today != null && today > week.to;
/** The study day a Skyline run ended on; null when it says no time. */
const endDay = (r, studyDay) => (Number.isFinite(toMs(r?.run?.ended_at)) ? studyDay(toMs(r.run.ended_at)) : null);
/** One read shared by every source of a `week()` call. */
const once = (read) => { let got; return () => (got ??= read()); };
// A race id starts with its local time (YYYYMMDDHH…). From this hour on, the
// folder's calendar day is the study day; before it, the race's own time decides.
const MORNING_HOUR = 6;

/** 'YYYY-MM-DD' (a Monday) → the ISO week param the ladder takes, 'YYYY-Www'. */
export function isoWeekParam(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const { year, week } = isoWeekOf(new Date(y, m - 1, d));
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Ladder value → contest score, higher is better: 1e6/seconds for a distance course, metres for a time course. */
export function ladderScore(course, bestValue) {
  if (!Number.isFinite(bestValue) || bestValue <= 0) return null;
  return course?.win_condition === 'distance' ? 1e6 / bestValue : bestValue;
}

/** Small stable string hash (djb2, base36) — fingerprints an act's bell set. */
function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** The bell ids of a resolved act (its collectible-path segments). */
export function actBells(act) {
  return (act?.segments ?? [])
    .filter((s) => s?.type === 'collectible-path')
    .flatMap((s) => s.collectibles ?? [])
    .map((c) => c?.id)
    .filter(Boolean);
}

/**
 * Personal bests from race index rows. Rows are grouped per course definition
 * (id + win condition + goal), walked in raceId (start-time) order; a rider's
 * strictly better result than their prior best on that course is a PB. Their
 * first ever valid result sets the bar and is not a PB. Lobby races
 * (course_id null), ghosts and races a rider ended early (`incomplete`) never
 * count — an incomplete ride neither is a PB nor sets the bar.
 * @returns {Array<{learnerId, courseId, raceId, date}>}
 */
export function findPersonalBests(entries, learnerIds) {
  const wanted = new Set(learnerIds);
  const rows = (entries ?? []).filter((e) => e?.id && e.course_id && !e.incomplete).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const best = new Map();
  const out = [];
  for (const e of rows) {
    const lowerBetter = e.win_condition === 'distance';
    const course = `${e.course_id}|${e.win_condition}|${e.goal_m ?? ''}|${e.time_cap_s ?? ''}`;
    for (const p of e.participants ?? []) {
      if (!p || p.isGhost || isGhost(p.userId) || !wanted.has(p.userId)) continue;
      const v = lowerBetter ? p.final_time_s : p.final_distance_m;
      if (!Number.isFinite(v) || v <= 0) continue;
      const k = `${course}|${p.userId}`;
      const prior = best.get(k);
      if (prior == null) { best.set(k, v); continue; }
      if (lowerBetter ? v < prior : v > prior) {
        best.set(k, v);
        out.push({ learnerId: p.userId, courseId: e.course_id, raceId: String(e.id), date: e.date ?? null });
      }
    }
  }
  return out;
}

/**
 * @param {object} deps
 * @param {{getLadder: Function, listIndexEntries: Function, listUnread: Function, get: Function}} deps.races  CycleRaceService
 * @param {() => object} deps.cycleGameConfig  the household's `cycle_game` config (featured courses)
 * @param {{readAll: Function}} deps.gliderRuns  SkylineGliderRunService
 * @param {{list: Function}} deps.gliderActs  SkylineGliderCourseCatalog (resolved acts)
 * @param {{readAll: Function}} deps.invadersRuns  SkylineInvadersRunService
 * @param {{standings: Function}} deps.fitnessRings  fitnessRingsProvider
 * @param {{readPeriod: Function}} deps.reflexBallRuns  ReflexBallRunService
 * @param {{listSessionsInRange: Function}} deps.sessions  SessionService (index-backed summaries)
 * @param {string} [deps.householdId]
 * @param {object} [deps.logger]
 * @param {() => number} [deps.now]
 */
export function createFitnessAchievementProvider({
  races, cycleGameConfig = () => ({}), gliderRuns, gliderActs, invadersRuns, fitnessRings, reflexBallRuns, sessions,
  householdId = null, logger = null, now = () => Date.now(),
} = {}) {
  for (const [name, dep, fn] of [['races', races, 'getLadder'], ['races', races, 'listIndexEntries'], ['races', races, 'listUnread'], ['gliderRuns', gliderRuns, 'readAll'],
    ['gliderActs', gliderActs, 'list'], ['invadersRuns', invadersRuns, 'readAll'], ['fitnessRings', fitnessRings, 'standings'], ['reflexBallRuns', reflexBallRuns, 'readPeriod'], ['sessions', sessions, 'listSessionsInRange']]) {
    if (typeof dep?.[fn] !== 'function') throw new Error(`fitnessAchievementProvider requires ${name}.${fn}()`);
  }

  const courseLabel = (courseId) => {
    const featured = cycleGameConfig()?.featured_courses;
    const list = Array.isArray(featured) ? featured : [];
    return list.find((c) => c?.id === courseId)?.label || courseId;
  };

  /** Whether a school-week contest is settled: its log has been read for an hour, and no record file of its week is unread or the wait for one is over. */
  const waitIsOver = (endMs) => now() >= endMs + SETTLE_LIMIT_MS;
  const isSettled = (endMs, { unread, fresh }) => !fresh && (unread.length === 0 || waitIsOver(endMs));
  /** For the games played: a file that will not open makes them unavailable, until the wait is over. */
  const mustOpen = (endMs, ids) => {
    if (ids.length && !waitIsOver(endMs)) throw new Error(`unreadable run files: ${ids.join(', ')}`);
  };

  /**
   * The run logs more than one source reads, each read once per call. What a
   * log could not see comes from the same pass as its runs, so no file can go
   * or be mended between the two.
   */
  function sharedReads({ schoolMs, week }) {
    const raceRows = once(async () => await races.listIndexEntries(householdId) ?? []);
    // Skyline runs are filed by the UTC date they started and count by their end.
    const skylineLog = (service) => once(async () => {
      const got = await service.readAll({ from: utcDay(schoolMs.fromMs - DAY_MS), to: utcDay(schoolMs.toMs) }, householdId);
      return { ...got, settled: isSettled(schoolMs.toMs, got) };
    });
    return {
      glider: skylineLog(gliderRuns),
      invaders: skylineLog(invadersRuns),
      reflex: once(async () => {
        const got = await reflexBallRuns.readPeriod(schoolMs, householdId);
        return { unreadable: [], ...got, settled: isSettled(schoolMs.toMs, got) };
      }),
      raceRows,
      // Held against the very rows the ladder is made from.
      raceFiles: once(async () => {
        const got = await races.listUnread({ from: week.from, to: week.to, householdId, entries: await raceRows() });
        return { ...got, settled: isSettled(schoolMs.toMs, got) };
      }),
    };
  }

  /** A race's own start time. Throws when its file will not open. */
  const raceStart = async (raceId) => raceEpochMs(await races.get(raceId, householdId));

  /** race (contest) */
  async function raceContest({ learnerIds, week, today, reads }) {
    const rows = await reads.raceRows();
    const ladder = await races.getLadder({ cycleGameConfig: cycleGameConfig() || {}, week: isoWeekParam(week.from), householdId, rows });
    const { settled } = await reads.raceFiles();
    const wanted = new Set(learnerIds);
    const standings = (ladder?.standings ?? [])
      .filter((s) => wanted.has(s.userId) && !isGhost(s.userId))
      .map((s) => ({
        learnerId: s.userId, score: ladderScore(ladder.course, s.bestValue),
        // What the score was made from, for display: a distance course is raced against the clock.
        value: s.bestValue, unit: ladder.course?.win_condition === 'distance' ? 'seconds' : 'metres',
      }))
      .filter((s) => s.score != null);
    const course = ladder?.course ? (ladder.course.label || courseLabel(ladder.course.id)) : null;
    return { race: { standings, course, closed: isOver({ today, week }), settled } };
  }

  /** race-pb (milestone). A race of any date that will not open may have set the bar, so there is no limit to the wait for it. */
  async function racePbs({ learnerIds, week, studyDay, reads, unknownFor }) {
    const { unreadable } = await reads.raceFiles();
    if (unreadable.length) throw new Error(`unreadable run files: ${unreadable.join(', ')}`);
    const pbs = findPersonalBests(await reads.raceRows(), learnerIds)
      // Folder dates are local calendar days; the study day can be one earlier.
      .filter((pb) => pb.date && pb.date >= addDays(week.from, -1) && pb.date <= addDays(week.to, 1));
    const out = {};
    for (const pb of pbs) {
      let ms = null;
      if (typeof races.get === 'function') {
        try { ms = await raceStart(pb.raceId); } catch (err) { unknownFor(pb.learnerId, err); continue; }
      }
      const day = Number.isFinite(ms) ? studyDay(ms) : pb.date;
      if (!inWeek(day, week)) continue;
      (out[pb.learnerId] ??= []).push({ key: `${pb.courseId}:${pb.raceId}`, day, label: `New best on ${courseLabel(pb.courseId)}` });
    }
    return out;
  }

  /**
   * glider-act + glider-bells (milestones), from the run log. The progress
   * file's `completed.<act>.at` is NOT used: it moves to the best-bells run,
   * so it is not the first completion and would re-date the milestone. For the
   * same reason a run of any date that will not open makes both unavailable:
   * it may be the first, and a later one would then be paid in its place.
   */
  async function glider({ learnerIds, week, studyDay, reads }) {
    const wanted = new Set(learnerIds);
    const acts = new Map((gliderActs.list(householdId) ?? []).map((a) => [a.id, a]));
    const { runs: all, unreadable } = await reads.glider();
    if (unreadable.length) throw new Error(`unreadable run files: ${unreadable.join(', ')}`);
    const runs = all
      .filter((r) => wanted.has(r?.rider?.user_id) && r?.run?.course_id && Number.isFinite(toMs(r.run.ended_at)))
      .sort((a, b) => toMs(a.run.ended_at) - toMs(b.run.ended_at) || String(a.run.id).localeCompare(String(b.run.id)));
    const firstAct = new Map();
    const firstBells = new Map();
    const bellSets = new Map();
    for (const [id, act] of acts) {
      const bells = [...new Set(actBells(act))].sort();
      if (bells.length) bellSets.set(id, { bells, key: `${id}:${hash(bells.join(','))}` });
    }
    for (const r of runs) {
      const rider = r.rider.user_id;
      const actId = r.run.course_id;
      const k = `${rider}|${actId}`;
      if (r.run.status === 'completed' && !firstAct.has(k)) firstAct.set(k, r);
      const set = bellSets.get(actId);
      if (set && !firstBells.has(k)) {
        const got = new Set(r.collectibles ?? []);
        if (set.bells.every((b) => got.has(b))) firstBells.set(k, r);
      }
    }
    const firstActs = {};
    const bells = {};
    const name = (actId) => acts.get(actId)?.name || actId;
    for (const r of firstAct.values()) {
      const day = studyDay(toMs(r.run.ended_at));
      if (inWeek(day, week)) (firstActs[r.rider.user_id] ??= []).push({ key: r.run.course_id, day, label: `Finished ${name(r.run.course_id)}` });
    }
    for (const r of firstBells.values()) {
      const day = studyDay(toMs(r.run.ended_at));
      if (inWeek(day, week)) (bells[r.rider.user_id] ??= []).push({ key: bellSets.get(r.run.course_id).key, day, label: `Every bell in ${name(r.run.course_id)}` });
    }
    return { 'glider-act': firstActs, 'glider-bells': bells };
  }

  /**
   * ring-improved (contest): this award week's rings against the learner's own
   * rings last award week, as a percentage. Only a gain can win (a score of 0
   * or less never leads), so a week in which nobody improved has no winner.
   * Nobody is compared without a baseline: no rings last week, no standing.
   * A low week before is a fair baseline, by the owner's choice. Not `settled`
   * while a workout of this week can still grow.
   */
  async function ringImproved({ learnerIds, ringMs, contestClosed }) {
    const [current, before] = await Promise.all([0, WEEK_MS].map((back) => fitnessRings.standings({ learnerIds, fromMs: ringMs.fromMs - back, toMs: ringMs.toMs - back })));
    const ringsOf = (rows, id) => rows.find((r) => r.learnerId === id)?.rings ?? 0;
    const standings = [];
    for (const id of learnerIds) {
      const baseline = ringsOf(before, id);
      if (baseline <= 0) continue;
      const score = (ringsOf(current, id) - baseline) / baseline * 100;
      standings.push({ learnerId: id, score, value: Math.round(score * 10) / 10, unit: 'percent-vs-last-week' });
    }
    return { 'ring-improved': { standings, closed: contestClosed === true, settled: current.every((r) => r.settled !== false) } };
  }

  /**
   * reflex-streak (contest): each learner's longest Reflex Ball streak of the
   * school week, open until the week is over. One holder: whoever reached the
   * top streak first keeps it until someone beats it, so a later equal streak
   * scores half a punch less.
   */
  async function reflexStreak({ learnerIds, week, today, reads }) {
    const waiting = new Set(learnerIds);
    const { settled, runs } = await reads.reflex();
    const rows = runs.filter((r) => waiting.delete(r.user_id)); // best first: each learner's first row
    const standings = rows.map((r, i) => ({
      learnerId: r.user_id, score: i > 0 && r.streak === rows[0].streak ? r.streak - 0.5 : r.streak, value: r.streak, unit: 'in-a-row',
    }));
    return { 'reflex-streak': { standings, closed: isOver({ today, week }), settled } };
  }

  /** glider-score, invaders-score (contests): each rider's best completed run of the school week, by the study day it ended. Never the partner's. */
  const bestScore = (activity, log, scoreOf) => async ({ learnerIds, week, today, studyDay, reads }) => {
    const { settled, runs } = await reads[log]();
    const best = new Map();
    for (const r of runs) {
      const score = scoreOf(r);
      if (r?.run?.status !== 'completed' || !Number.isFinite(score) || score <= 0 || !inWeek(endDay(r, studyDay), week)) continue;
      best.set(r.rider?.user_id, Math.max(score, best.get(r.rider?.user_id) ?? 0));
    }
    const standings = learnerIds.filter((id) => best.has(id)).map((id) => ({ learnerId: id, score: best.get(id), value: best.get(id), unit: 'points' }));
    return { [activity]: { standings, closed: isOver({ today, week }), settled } };
  };

  /** Skyline runs played to their end: a failed Invaders round counts, an abandoned run does not. */
  const skylinePlays = (log) => async ({ schoolMs, studyDay, reads }) => {
    const { runs, unread, unreadable } = await reads[log]();
    mustOpen(schoolMs.toMs, unreadable.filter((id) => unread.includes(id))); // of this week
    return runs.filter((r) => r?.run?.status && r.run.status !== 'abandoned').map((r) => [r.rider?.user_id, endDay(r, studyDay)]);
  };

  /** Races run to their finish. A race ended early does not count, nor does a rider parked before finishing. */
  async function racePlays({ learnerIds, week, schoolMs, studyDay, reads, unknownFor }) {
    const { unread, unreadable } = await reads.raceFiles();
    mustOpen(schoolMs.toMs, unreadable.filter((id) => unread.includes(id)));
    const wanted = new Set(learnerIds);
    const out = [];
    for (const e of await reads.raceRows()) {
      if (e.incomplete || !(e.date >= week.from && e.date <= addDays(week.to, 1))) continue;
      const riders = (e.participants ?? []).filter((p) => wanted.has(p?.userId) && p.final_distance_m > 0 && !(p.stopped && p.final_time_s == null));
      if (!riders.length) continue;
      let ms = null; // a race that will not open goes by its folder once the wait is over
      if (Number(String(e.id).slice(8, 10)) < MORNING_HOUR) {
        try { ms = await raceStart(e.id); } catch (err) {
          if (!waitIsOver(schoolMs.toMs)) { for (const p of riders) unknownFor(p.userId, err); continue; }
        }
      }
      const day = Number.isFinite(ms) ? studyDay(ms) : e.date;
      for (const p of riders) out.push([p.userId, day]);
    }
    return out;
  }

  const PLAYS = {
    'cycle-race': racePlays,
    'skyline-glider': skylinePlays('glider'),
    'skyline-invaders': skylinePlays('invaders'),
    'reflex-ball': async ({ schoolMs, studyDay, reads }) => {
      const { runs, unreadable } = await reads.reflex();
      mustOpen(schoolMs.toMs, unreadable);
      return runs.map((r) => [r.user_id, studyDay(toMs(r.started_at))]);
    },
  };

  /** Every game each learner played, once per study day. A game that cannot be read is named in `failed`; the others still count. */
  async function gamesPlayed(a) {
    const played = Object.fromEntries(a.learnerIds.map((id) => [id, []]));
    const failed = [];
    await Promise.all(FITNESS_GAMES.map(async (game) => {
      try {
        const seen = new Set();
        for (const [id, day] of await PLAYS[game](a)) {
          if (!played[id] || !inWeek(day, a.week) || seen.has(`${id}|${day}`)) continue;
          seen.add(`${id}|${day}`);
          played[id].push({ game, day });
        }
      } catch (err) {
        logger?.warn?.('fitness.achievements.played-failed', { game, error: err?.message ?? String(err) });
        failed.push(game);
      }
    }));
    return { played, failed };
  }

  /**
   * rings-lifetime (milestone). Walks every session summary (the month index,
   * not session YAML) oldest first. A crossing counts only once its session is
   * settled, the same "final" rule ring-days pays on, so a workout that could
   * still be merged never dates a mark.
   */
  async function ringsLifetime({ learnerIds, week, studyDay }) {
    const all = await sessions.listSessionsInRange('1900-01-01', week.to, householdId) ?? [];
    const rows = all.map((s) => ({ s, start: toMs(s.startTime) })).filter((x) => Number.isFinite(x.start)).sort((a, b) => a.start - b.start);
    const at = now();
    const out = {};
    for (const id of learnerIds) {
      let total = 0;
      for (const { s, start } of rows) {
        const rings = s.participants?.[id]?.rings;
        if (!Number.isFinite(rings) || rings <= 0) continue;
        const before = total;
        total += rings;
        const crossed = ringMarksCrossed(before, total);
        if (!crossed.length) continue;
        const day = studyDay(start);
        if (!inWeek(day, week)) continue;
        const endMs = Number.isFinite(toMs(s.endTime)) ? toMs(s.endTime) : (Number.isFinite(s.durationMs) ? start + s.durationMs : null);
        if (!evaluateRecapReadiness({ finalized: s.finalized === true, endTime: endMs, now: at }).settled) continue;
        for (const m of crossed) (out[id] ??= []).push({ key: String(m), day, label: `${m.toLocaleString('en-US')} lifetime rings` });
      }
    }
    return out;
  }

  const SOURCES = [
    { activities: ['race'], kind: 'contest', read: raceContest },
    { activities: ['race-pb'], kind: 'milestone', read: async (a) => ({ 'race-pb': await racePbs(a) }) },
    { activities: ['glider-act', 'glider-bells'], kind: 'milestone', read: glider },
    { activities: ['ring-improved'], kind: 'contest', read: ringImproved },
    { activities: ['reflex-streak'], kind: 'contest', read: reflexStreak },
    { activities: ['glider-score'], kind: 'contest', read: bestScore('glider-score', 'glider', (r) => r?.result?.outcome?.score) },
    { activities: ['invaders-score'], kind: 'contest', read: bestScore('invaders-score', 'invaders', (r) => r?.run?.score) },
    { activities: ['rings-lifetime'], kind: 'milestone', read: async (a) => ({ 'rings-lifetime': await ringsLifetime(a) }) },
    { activities: ['game-variety'], kind: 'played', read: gamesPlayed },
  ];

  return {
    name: 'fitness',
    activities: [...FITNESS_ACHIEVEMENT_ACTIVITIES],

    async week(args) {
      const learnerIds = (args?.learnerIds ?? []).filter((id) => id && !isGhost(id));
      const a = { ...args, learnerIds, reads: sharedReads(args) };
      const learners = Object.fromEntries(learnerIds.map((id) => [id, { days: {}, milestones: {} }]));
      const contests = {};
      const unavailable = [];
      const t0 = Date.now();
      await Promise.all(SOURCES.map(async (src) => {
        const unknown = new Set(); // the learners this source could not be read for
        const unknownFor = (learnerId, err) => {
          unknown.add(learnerId);
          logger?.warn?.('fitness.achievements.source-failed', { activities: src.activities, learnerId, error: err?.message ?? String(err) });
        };
        try {
          const got = await src.read({ ...a, unknownFor });
          for (const id of unknown) (learners[id].unavailable ??= []).push(...src.activities);
          if (src.kind === 'contest') { Object.assign(contests, got); return; }
          if (src.kind === 'played') {
            for (const id of learnerIds) learners[id].played = got.played[id];
            if (got.failed.length) unavailable.push(...src.activities);
            return;
          }
          for (const activity of src.activities) {
            // Left out where unknown: an empty list would say they did nothing.
            for (const id of learnerIds) if (!unknown.has(id)) learners[id].milestones[activity] = got[activity]?.[id] ?? [];
          }
        } catch (err) {
          logger?.warn?.('fitness.achievements.source-failed', { activities: src.activities, error: err?.message ?? String(err) });
          unavailable.push(...src.activities);
        }
      }));
      logger?.debug?.('fitness.achievements.week', { from: args?.week?.from, to: args?.week?.to, learners: learnerIds.length, unavailable, ms: Date.now() - t0 });
      return { learners, contests, unavailable };
    },
  };
}

export default createFitnessAchievementProvider;
