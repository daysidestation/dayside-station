/**
 * Four weeks at the family piano: scores, Learn passages, practice,
 * exercises, recordings, tunes, board games and two half-finished video courses.
 * Who plays what, and when, is written in content/piano.
 *
 * Practice is played take by take through the app's own coach, so every
 * passage state and next lesson on screen is a real calculation.
 *
 * Everything is placed by days before today, so the story is always current,
 * and today's part appears as `now` reaches it. Each run leaves a note with a
 * fingerprint of every file it wrote: one that a visitor has changed or deleted
 * is theirs from then on, and so is the piece or game it belongs to. A run with
 * nothing new to add writes nothing.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { createCoachPlan, passageProgress, projectCoach } from '../../../shared/music/learnCoach.mjs';
import { OpponentLadder } from '../../../__app_modules/learning/piano/server/domain/game-platform/OpponentLadder.mjs';
import { YamlPianoAttemptStore } from '../../../__app_modules/learning/piano/server/adapters/persistence/YamlPianoAttemptStore.mjs';
import { YamlPianoLearningStore } from '../../../__app_modules/learning/piano/server/adapters/persistence/YamlPianoLearningStore.mjs';
import { YamlPianoStudioDatastore } from '../../../__app_modules/learning/piano/server/adapters/YamlPianoStudioDatastore.mjs';
import { PianoLearnCoachService } from '../../../__app_modules/learning/piano/server/application/PianoLearnCoachService.mjs';
import { PianoPieceLog } from '../../../__app_modules/learning/piano/server/application/PianoPieceLog.mjs';
import { practiceKeyOfScore } from '../../../__app_modules/learning/piano/portable/music/practiceKey.mjs';
import { HANON_PROGRAM_ID, SCALE_DRILL_PROGRAM_ID, hanonRequirement, scaleDrillRequirement } from '../../../__app_modules/learning/piano/portable/music/learningPrograms.mjs';
import { CHECKERS_OPPONENTS } from '../../../__app_modules/learning/piano/portable/game-opponents/checkers.mjs';
import { CONNECT_FOUR_OPPONENTS } from '../../../__app_modules/learning/piano/portable/game-opponents/connect-four.mjs';
import { localStamp, localToIso } from './localTime.mjs';
import { dayOffset, readContent } from './content.mjs';
import { minutesOf } from './household/files.mjs';
import { COURSES, WATCHED, courseId, lengthOf, lessonId, makePianoClips } from './pianoClips.mjs';
import { BANK, EXERCISES_PLAYED, PIECES, TUNES, hanonId, notesBetween, pieceBySlug, scoreIdOf } from './pianoMusic.mjs';
import { between, makeRandom } from './random.mjs';
import { HISTORY_DAYS, dDay } from './script.mjs';
import { isPartial, writeWhole } from './wholeFile.mjs';

/** Who plays: role → username. */
export const PLAYERS = readContent('piano/players');
/** Who practises, records and plays what, and when. */
const { practice: PRACTICE, recordings: RECORDINGS, games: GAMES } = readContent('piano/practice');

const MINE = 'demo-';
const NO_LOG = { info() {}, debug() {}, warn() {}, error: console.error };

/**
 * Two passages learned by four days ago, then only reviews, then each hand of
 * the third passage yesterday: half learned, and joining the hands is next.
 */
function thirdPassageHalfLearned({ segments }, back) {
  const [first, second, third] = ['passage-1', 'passage-2', 'passage-3'].map((id) => segments.find((segment) => segment.id === id));
  if (back > 1) return back < 4 || Boolean(first.certification.silver && second.certification.silver);
  return passageProgress(third).steps.done >= 2;
}
/** When somebody stops learning new things, by its name in practice.yml. */
const UNTIL = {
  'every-passage-learned': ({ piece }) => piece.polishReady,
  'whole-piece-learned': ({ piece }) => piece.pieceSilver,
  'third-passage-half-learned': thirdPassageHalfLearned,
};
/** Another run of luck is tried this often before a piece is left out. */
const LUCK_TRIES = 41;

const OPPONENTS = { checkers: CHECKERS_OPPONENTS, 'connect-four': CONNECT_FOUR_OPPONENTS };
const PROGRAMS = {
  hanon: { id: HANON_PROGRAM_ID, requirement: ({ study }) => hanonRequirement(hanonId(study)) },
  scale: { id: SCALE_DRILL_PROGRAM_ID, requirement: ({ scale, hand }) => scaleDrillRequirement({ root: scale, hand }) },
};

/** How many days back a written day is. */
const daysBack = (written) => -dayOffset(written);
/** The days back of a written list, or of a stretch such as `{ from: 9 days ago, to: yesterday, every: 2 }`. */
function daysOf(days) {
  if (Array.isArray(days)) return days.map(daysBack);
  const [from, to] = [daysBack(days.from), daysBack(days.to)];
  return Array.from({ length: Math.floor((from - to) / days.every) + 1 }, (_, index) => from - index * days.every);
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const readYaml = (file) => (fs.existsSync(file) ? YAML.parse(fs.readFileSync(file, 'utf8')) : null);
const listFolder = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder) : []);

const writeYaml = (file, value) => writeWhole(file, YAML.stringify(value, { aliasDuplicateObjects: false }));

const fingerprint = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

/** Replaces the seeder's own rows in an append-only log and keeps everybody else's, and its own that `keep` accepts. */
function writeLog(file, schema, rows, keep) {
  const before = readYaml(file)?.entries ?? [];
  const kept = before.filter((entry) => entry.source !== 'demo' || keep(entry));
  const entries = [...kept, ...rows.map((row) => ({ ...row, source: 'demo' }))].sort((a, b) => a.at.localeCompare(b.at));
  if (JSON.stringify(entries) !== JSON.stringify(before)) writeYaml(file, { schema, entries });
}

/**
 * What earlier runs wrote into `dataDir`, and whether it is still as they left it.
 * `pending` is what a run said it was about to write; if it was stopped, whatever got there is ours too.
 */
function ledger(dataDir, files, pending = {}) {
  const written = { ...files };
  const current = (name) => { const file = path.join(dataDir, name); return fs.existsSync(file) ? fingerprint(fs.readFileSync(file)) : null; };
  for (const [name, print] of Object.entries(pending)) if (current(name) === print) written[name] = print;
  return {
    written,
    touched: (name) => name in written && current(name) !== written[name],
    /** Hands files over to the visitor: they are never updated or tidied away again. */
    release(prefixes) {
      for (const name of Object.keys(written)) if (prefixes.some((prefix) => name.startsWith(prefix))) delete written[name];
    },
    /** Brings a freshly generated folder over, leaving every file that is not ours, and tidies away ours that it no longer holds. */
    bring(from, announce) {
      const fresh = new Map();
      for (const entry of fs.readdirSync(from, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const source = path.join(entry.parentPath, entry.name);
        fresh.set(path.relative(from, source), fingerprint(fs.readFileSync(source)));
      }
      announce(Object.fromEntries(fresh));
      for (const [name, next] of fresh) {
        const there = current(name);
        if (there !== next) {
          if (there !== (written[name] ?? null)) continue;
          writeWhole(path.join(dataDir, name), fs.readFileSync(path.join(from, name)));
        }
        written[name] = next;
      }
      for (const name of Object.keys(written)) {
        const there = current(name);
        if (fresh.has(name) || (there !== null && there !== written[name])) continue;
        if (there !== null) fs.unlinkSync(path.join(dataDir, name));
        delete written[name];
      }
    },
  };
}

const planFor = (piece, scoreId, contentSha256) => createCoachPlan({
  scoreId, fingerprint: contentSha256, keyFifths: piece.fifths, tempoMap: [{ onsetQuarter: 0, bpm: piece.bpm }],
  segments: piece.passages.map(({ from, to }, index) => ({ id: `passage-${index + 1}`, inMeasure: from - 1, outMeasure: to - 1, playableParts: ['rh', 'lh'] })),
});

/** What the grader reports for one take: clean, or a few wrong keys. */
function graded(expected, clean, timed, random) {
  const wrong = clean ? 0 : Math.max(1, Math.round(expected * between(random, 0.27, 0.4)));
  const criteria = { completeness: 1, cleanliness: Math.round((expected / (expected + wrong)) * 100) / 100 };
  if (timed) criteria.placement = Math.round(between(random, 0.92, 0.99) * 100) / 100;
  const values = Object.values(criteria);
  const score = Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000;
  return {
    status: 'completed', score, criteria,
    verdict: { score, passed: clean, failed_criteria: clean ? [] : ['cleanliness'], failed_gates: [] },
    diagnostics: { expected_notes: expected, matched_notes: expected, wrong_notes: wrong, missed_notes: 0 },
  };
}

/**
 * Plays one learner through one piece: each take is the step the coach asks for next.
 * Gives null when chance leaves the piece somewhere else than the demo needs it this morning.
 */
async function practise({ entry, today, until, random, timeZone }) {
  const { userId, piece, scoreKey } = entry;
  const scoreId = scoreIdOf(piece);
  const contentSha256 = sha256(piece.xml);
  const plan = planFor(piece, scoreId, contentSha256);
  const attempts = new Map();
  const pieceLog = [];
  let record = { fingerprint: { version: 2, measureCount: piece.bars, xmlBytes: piece.xml.length, contentSha256 } };
  let pending = null;
  let now;
  // The coach works in memory; the finished record is written once at the end.
  const coach = new PianoLearnCoachService({
    datastore: { getPractice: () => record, savePractice: (_user, _key, next) => { record = next; } },
    receiptStore: {
      loadPending: () => pending, savePending: (_user, _key, value) => { pending = value; }, clearPending: () => { pending = null; },
      getReceipt: () => null, saveReceipt() {},
    },
    attemptStore: { get: (_user, id) => ({ ...attempts.get(id), user_id: userId }) },
    clock: () => new Date(now), timezone: timeZone, logger: NO_LOG,
    pieceLog: new PianoPieceLog({ store: { list: () => pieceLog, append: (_user, row) => { pieceLog.push(row); } } }),
  });
  let slipped = false;
  let next = null;
  const sitting = async (back, takes, finished) => {
    const day = dDay(today, back);
    const { from, to } = entry.hours ?? { from: '15:30', to: '17:30' };
    let minute = Math.round(between(random, minutesOf(from), minutesOf(to)));
    for (let take = 0; take < takes; take += 1) {
      const view = projectCoach({ plan, state: record.learnCoach ?? null, legacy: record, dayKey: day });
      const task = view.recommended;
      if (!task || (finished(view, back) && !task.review)) break;
      const at = localToIso(localStamp(day, minute), timeZone);
      if (at > until) { next = at; break; }
      now = at;
      minute += 2;
      const clean = (slipped || random() >= entry.slips) && !(back === 0 && entry.todayIsHard);
      slipped = !clean;
      const id = `${MINE}${piece.slug}-${String(attempts.size + 1).padStart(3, '0')}`;
      const expected = notesBetween(piece, { from: task.range.start + 1, to: task.range.end + 1 }, task.parts).length;
      attempts.set(id, {
        attempt_id: id, activity_id: 'sheet-learn', purpose: 'practice', provider_version: 'exercise-runtime-v5-onsets',
        prompt: { exercise_id: scoreId }, mode: task.mode, at: now,
        context: { inputContractVersion: 'onsets-v1', learnCoachTask: task },
        ...graded(expected, clean, task.mode !== 'free', random),
        rubric: { id: 'learn-step', version: '1', criteria: task.criteria },
      });
      await coach.record(userId, scoreKey, { plan, event: { id, profileId: userId, type: 'outcome', task } });
    }
  };
  const learned = entry.until ? UNTIL[entry.until] : () => false;
  const catchUp = (entry.catchUp ?? []).map(daysBack);
  for (const back of daysOf(entry.days)) await sitting(back, catchUp.includes(back) ? 25 : entry.takes, learned);
  if (entry.nextLesson) {
    const { recommended } = projectCoach({ plan, state: record.learnCoach ?? null, legacy: record, dayKey: today });
    if (recommended?.passageId !== entry.nextLesson || recommended.review) return null;
  }
  if (entry.todayTakes) await sitting(0, entry.todayTakes, UNTIL['every-passage-learned']);
  return { userId, piece, scoreKey, next, record: { ...record, updatedAt: now }, attempts: [...attempts.values()], pieceLog };
}

/** Challenge passes and near misses for the two exercise programs. */
function exerciseAttempts({ today, random, timeZone }) {
  const rows = [];
  const add = (who, name, back, requirement, clean, bpm = null) => {
    const number = rows.filter((row) => row.who === who && row.name === name).length + 1;
    const target = requirement.gates?.pace?.target_bpm;
    rows.push({ who, name, userId: PLAYERS[who], attempt: {
      attempt_id: `${MINE}${name}-${String(number).padStart(3, '0')}`, activity_id: 'exercise', challenge_id: `exercise:${name}`, purpose: 'challenge', mode: requirement.mode,
      provider_version: 'exercise-runtime-v5-onsets', prompt: { exercise_id: requirement.exercise_id },
      at: localToIso(localStamp(dDay(today, back), 930 + (number % 8) * 3), timeZone),
      context: { inputContractVersion: 'onsets-v1' },
      ...graded(requirement.mode === 'cued' ? 126 : 15, clean, requirement.mode === 'cued', random),
      rubric: requirement.rubric,
      ...(target ? { gates: { pace: { passed: true, actual: bpm ?? target, target } } } : {}),
    } });
  };
  for (const { who, program, tries } of EXERCISES_PLAYED) {
    for (const row of tries) add(who, program, daysBack(row.when), PROGRAMS[program].requirement(row), row.clean, row.bpm);
  }
  return rows;
}

/** A recording of a piece with a person's timing and touch. */
function recording({ who, piece: slug, when, unevenness, favorite }, index, { today, random, timeZone }) {
  const piece = pieceBySlug(slug);
  const beatMs = 60000 / (piece.bpm * 0.85);
  const events = notesBetween(piece).flatMap(({ midi, beat, beats }) => {
    const start = Math.round(Math.max(0, beat * beatMs + between(random, -unevenness, unevenness) * beatMs));
    const velocity = Math.round(between(random, 52, 84));
    return [{ t: start, type: 'note_on', note: midi, velocity }, { t: start + Math.round(beats * beatMs * 0.7), type: 'note_off', note: midi, velocity: 0 }];
  }).sort((a, b) => a.t - b.t);
  const id = `${MINE}take-${String(index + 1).padStart(2, '0')}`;
  return { userId: PLAYERS[who], id, data: {
    id, userId: PLAYERS[who], title: piece.title, v: 1,
    created: localToIso(localStamp(dDay(today, daysBack(when)), 1075), timeZone),
    durationMs: events.at(-1).t, events, favorite,
  } };
}

/** Lessons watched, as the kiosk's own progress records. `demo` repeats the time written here, so a real play afterwards shows. */
function lessonsWatched({ who, course, lessons }, { today, until, timeZone }) {
  const films = COURSES.find(({ folder }) => folder === course).lessons;
  const entries = {};
  let upcoming = null;
  for (const { lesson, when, percent } of lessons) {
    const at = localToIso(localStamp(dDay(today, daysBack(when)), 1020), timeZone);
    if (at > until) { upcoming = at; break; }
    const duration = Math.round(lengthOf(films.find(({ file }) => file === lesson).music));
    entries[`plex:${lessonId(course, lesson)}`] = {
      playhead: Math.round(duration * (percent / 100)), percent, duration, lastPlayed: at,
      engaged: true, completedAt: percent === 100 ? at : null, furthestPercent: percent, demo: at,
    };
  }
  return { userId: PLAYERS[who], course, entries, next: upcoming };
}

/** Today's records, plus everything the player has watched themselves. */
function writeLessons(file, rows) {
  const before = readYaml(file) ?? {};
  const theirs = Object.fromEntries(Object.entries(before).filter(([, entry]) => !entry?.demo || entry.demo !== entry.lastPlayed));
  const after = { ...Object.assign({}, ...rows.map((row) => row.entries)), ...theirs };
  if (JSON.stringify(after) !== JSON.stringify(before)) writeYaml(file, after);
}

/** Board games, with the ladder they add up to. */
function gamesFor({ game, players }, { today, until, random, timeZone }) {
  const opponents = OPPONENTS[game];
  return players.map(({ who, played, wins }) => {
    const userId = PLAYERS[who];
    let ladder = new OpponentLadder({ opponents, winsRequired: 3, seriesLength: 5 });
    const rungs = [];
    const records = [];
    let next = null;
    // Spread over the window; the last one is this evening.
    for (let index = 0; index < played; index += 1) {
      const day = dDay(today, Math.round((HISTORY_DAYS - 1) * (1 - index / (played - 1))));
      const minute = Math.round(between(random, 1080, 1170));
      const at = localToIso(localStamp(day, minute), timeZone);
      const level = ladder.unlockedThrough;
      const roll = random();
      const result = roll < wins ? 'win' : roll < 0.95 ? 'loss' : 'draw';
      if (at > until) { next ??= at; continue; }
      ladder = ladder.record(result, level);
      if (ladder.unlockedThrough > level) rungs.push({ at, game, ladder: 'match', from: level, to: ladder.unlockedThrough });
      const { id, name } = opponents[level - 1];
      records.push({
        game_id: `${MINE}${game}-${String(index + 1).padStart(2, '0')}`, user_id: userId, level, opponent: { id, name, level },
        result, completed: true, ended_by: 'board', played_on: day,
        created_at: localToIso(localStamp(day, minute - 12), timeZone), ended_at: at,
      });
    }
    return { userId, game, records, rungs, next, ladder: { unlocked_through: ladder.unlockedThrough, series: ladder.series } };
  });
}

/** Where a run leaves its note for the next one. */
export const NOTE = 'household/history/demo-seed/piano.yml';
const NOTE_VERSION = 1;

export async function seedPiano({
  dataDir, mediaDir, today, seed, timeZone = 'America/New_York', users = [], dryRun = false, ffmpeg = 'ffmpeg',
  now = new Date(localToIso(localStamp(today, 21 * 60), timeZone)),
}) {
  const until = now.toISOString();
  const here = new Set(users.map((user) => user.id));
  const plays = (role) => here.has(PLAYERS[role]);
  const { clips, clipsSkipped } = makePianoClips({ mediaDir, ffmpeg, dryRun });

  const noteFile = path.join(dataDir, NOTE);
  const read = readYaml(noteFile);
  const note = read?.version === NOTE_VERSION ? read : null;
  const about = { today, seed, timeZone, media: Boolean(mediaDir), clips, players: Object.values(PLAYERS).filter((id) => here.has(id)) };
  const sameDay = JSON.stringify(note?.about) === JSON.stringify(about);
  // Nothing has happened since the last run.
  if (sameDay && until >= note.upTo && until < note.next) return note.counts;

  const setting = (part) => ({ today, until, timeZone, random: makeRandom(`${seed}:piano:${part}`) });
  // When to look again: the first thing still to come today, or tomorrow.
  const upcoming = [localToIso(localStamp(dDay(today, -1), 0), timeZone)];
  const soFar = (rows, at) => rows.filter((row) => here.has(row.userId)).filter((row) => {
    if (at(row) > until) upcoming.push(at(row));
    return at(row) <= until;
  });
  const withNext = (rows) => { upcoming.push(...rows.map((row) => row.next).filter(Boolean)); return rows; };

  const practice = [];
  const luck = {};
  const learners = PRACTICE.filter(({ who }) => plays(who)).map((entry) => {
    const piece = pieceBySlug(entry.piece);
    return { ...entry, key: `${entry.who}:${entry.piece}`, userId: PLAYERS[entry.who], piece, scoreKey: practiceKeyOfScore(scoreIdOf(piece)) };
  });
  for (const entry of learners) {
    // A review can fall due this morning by chance; another run of luck moves it.
    let tries = sameDay ? note.luck[entry.key] : 0;
    let item = null;
    while (!item && tries < LUCK_TRIES) {
      item = await practise({ entry, ...setting(`${entry.key}:${tries}`) });
      if (!item) tries += 1;
    }
    luck[entry.key] = tries;
    // Without such luck the demo goes without this one piece today.
    if (item) practice.push(item);
  }
  withNext(practice);
  const exercises = soFar(exerciseAttempts(setting('exercises')), (row) => row.attempt.at);
  const takes = soFar(RECORDINGS.map((take, index) => recording(take, index, setting(`take:${index}`))), (row) => row.data.created);
  const games = withNext(GAMES.flatMap((game) => gamesFor(game, setting(game.game))).filter((row) => here.has(row.userId)));
  const tunes = TUNES.filter((tune) => plays(tune.who));
  // Nobody has watched a lesson that could not be made.
  const isThere = (course) => clips > 0 && (dryRun || fs.existsSync(path.join(mediaDir, courseId(course).slice('files:'.length))));
  const lessons = withNext(WATCHED.filter(({ who, course }) => plays(who) && isThere(course)).map((row) => lessonsWatched(row, setting('lessons'))));
  const counts = {
    scores: mediaDir ? PIECES.length : 0,
    practiceTakes: practice.reduce((sum, item) => sum + item.attempts.length, 0),
    exerciseAttempts: exercises.length, recordings: takes.length, tunes: tunes.length,
    games: games.reduce((sum, item) => sum + item.records.length, 0),
    lessonsWatched: lessons.reduce((sum, row) => sum + Object.keys(row.entries).length, 0), clips, clipsSkipped,
    ...(practice.length < learners.length ? { piecesLeftOut: learners.length - practice.length } : {}),
  };
  if (dryRun) return counts;

  for (const piece of mediaDir ? PIECES : []) {
    const file = path.join(mediaDir, scoreIdOf(piece).slice('files:'.length));
    if (!fs.existsSync(file)) writeWhole(file, piece.xml);
  }

  // A piece or game somebody has really played since the last run is theirs from then on.
  const files = ledger(dataDir, note?.files, note?.pending);
  const appFile = (userId, ...parts) => path.join('users', userId, 'apps', ...parts);
  const theirPieces = learners.filter((item) => files.touched(appFile(item.userId, 'piano', 'practice', `${item.scoreKey}.yml`)));
  const theirGames = games.filter((row) => files.touched(appFile(row.userId, row.game, 'ladder.yml'))
    || listFolder(path.join(dataDir, appFile(row.userId, row.game, 'games'))).some((name) => !isPartial(name) && !(appFile(row.userId, row.game, 'games', name) in files.written)));
  files.release([
    ...theirPieces.flatMap((item) => listFolder(path.join(dataDir, appFile(item.userId, 'piano', 'attempts')))
      .map((day) => appFile(item.userId, 'piano', 'attempts', day, `${MINE}${item.piece.slug}-`))),
    ...theirGames.map((row) => appFile(row.userId, row.game, 'games', MINE)),
  ]);
  const pieces = practice.filter((item) => !theirPieces.some(({ userId, piece }) => userId === item.userId && piece === item.piece));
  const matches = games.filter((row) => !theirGames.includes(row));

  const draft = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-piano-data-'));
  try {
    writeEverything(draft, { users, today, timeZone, pieces, exercises, takes, matches, tunes, plays });
    // The ladder stays with its games: a visitor's is neither replaced nor tidied away.
    for (const row of theirGames) files.release([appFile(row.userId, row.game, 'ladder.yml')]);
    files.bring(draft, (pending) => writeYaml(noteFile, { version: NOTE_VERSION, ...note, files: files.written, pending }));
  } finally {
    fs.rmSync(draft, { recursive: true, force: true });
  }

  for (const userId of about.players) {
    const own = (row) => row.userId === userId;
    const log = (name) => path.join(dataDir, appFile(userId, 'piano', name));
    writeLog(log('piece-log.yml'), 'piano.piece-log/v1', pieces.filter(own).flatMap((item) => item.pieceLog),
      (entry) => theirPieces.some((item) => own(item) && scoreIdOf(item.piece) === entry.scoreId));
    writeLog(log('rung-log.yml'), 'piano.rung-log/v1', matches.filter(own).flatMap((row) => row.rungs),
      (entry) => theirGames.some((row) => own(row) && row.game === entry.game));
    if (lessons.some(own)) writeLessons(log('video-progress.yml'), lessons.filter(own));
  }
  writeYaml(noteFile, { version: NOTE_VERSION, upTo: until, next: upcoming.sort()[0], about, luck, counts, files: files.written });
  return counts;
}

/** The whole story through the app's own stores, into an empty folder shaped like the data folder. */
function writeEverything(dataDir, { users, today, timeZone, pieces, exercises, takes, matches, tunes, plays }) {
  const usersDir = path.join(dataDir, 'users');
  const appDir = (userId, ...parts) => path.join(usersDir, userId, 'apps', ...parts);
  const household = (...parts) => path.join(dataDir, 'household', ...parts);
  const at = (back, minute) => localToIso(localStamp(dDay(today, back), minute), timeZone);
  const studio = new YamlPianoStudioDatastore({ logger: NO_LOG, configService: {
    getUserProfile: (id) => users.find((user) => user.id === id) ?? null,
    getUserDir: (id) => path.join(usersDir, id),
    getHouseholdPath: (relative) => household(relative), getHouseholdAppConfig: () => null,
  } });
  for (const piece of PIECES) {
    const scoreId = scoreIdOf(piece);
    studio.saveSheetMusicLearn(scoreId, {
      version: 1, scoreId, contentSha256: sha256(piece.xml),
      segments: piece.passages.map(({ from, to }, index) => ({ id: `passage-${index + 1}`, start: from - 1, end: to - 1 })),
      approved: { at: at(HISTORY_DAYS + 1, 600) }, draft: null,
    });
  }
  for (const [id, value] of Object.entries(BANK)) writeYaml(path.join(dataDir, 'content', 'music', `${id}.yml`), value);

  let clock;
  const attemptStore = new YamlPianoAttemptStore({ usersDir, clock: () => new Date(clock) });
  const save = (userId, { at: moment, ...attempt }) => { clock = moment; attemptStore.save(userId, { ...attempt, trust_source: 'client-midi' }); };
  for (const item of pieces) {
    for (const attempt of item.attempts) save(item.userId, attempt);
    studio.savePractice(item.userId, item.scoreKey, item.record);
  }
  for (const row of exercises) save(row.userId, row.attempt);
  for (const take of takes) studio.saveStudioTake(take.userId, take.id, take.data);
  for (const { userId, game, records, ladder } of matches) {
    writeYaml(appDir(userId, game, 'ladder.yml'), ladder);
    for (const record of records) writeYaml(path.join(appDir(userId, game, 'games'), `${record.game_id}.yml`), record);
  }

  const learning = new YamlPianoLearningStore({
    usersDir, assignmentsDir: household('piano', 'program-assignments'), clock: () => new Date(at(HISTORY_DAYS, 900)),
  });
  for (const { who, program } of EXERCISES_PLAYED) if (plays(who)) learning.enroll(PLAYERS[who], PROGRAMS[program].id);
  for (const tune of tunes) {
    const id = `${MINE}${tune.slug}`;
    const file = path.join(appDir(PLAYERS[tune.who], 'piano', 'composer'), id);
    writeWhole(`${file}.musicxml`, tune.xml);
    writeYaml(`${file}.meta.yml`, { id, title: tune.title, tags: ['tune'], share: tune.share, revision: 1, createdAt: at(daysBack(tune.written), 1110), updatedAt: at(daysBack(tune.written), 1130) });
  }
}
