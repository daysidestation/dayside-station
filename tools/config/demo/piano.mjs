/**
 * Four weeks at the family piano: scores, Learn passages, practice,
 * exercises, recordings, tunes, board games and two half-finished video courses.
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
import { COURSES, courseId, lengthOf, lessonId, makePianoClips } from './pianoClips.mjs';
import { BANK, PIECES, TUNES, notesBetween, scoreIdOf, toMusicXml } from './pianoMusic.mjs';
import { between, makeRandom } from './random.mjs';
import { HISTORY_DAYS, dDay } from './script.mjs';

/** Who plays. Renaming somebody is an edit here and nowhere else. */
export const PLAYERS = { main: 'mickey', second: 'robin-hood', beginner: 'winnie', visitor: 'sherlock' };

const MINE = 'demo-';
const NO_LOG = { info() {}, debug() {}, warn() {}, error: console.error };

const everyPassage = ({ piece }) => piece.polishReady;
const wholePiece = ({ piece }) => piece.pieceSilver;
const never = () => false;
/**
 * Two passages learned by four days ago, then only reviews, then each hand of
 * the third passage yesterday: half learned, and joining the hands is next.
 */
const halfLearned = ({ segments }, back) => {
  const [first, second, third] = ['passage-1', 'passage-2', 'passage-3'].map((id) => segments.find((segment) => segment.id === id));
  if (back > 1) return back < 4 || Boolean(first.certification.silver && second.certification.silver);
  return passageProgress(third).steps.done >= 2;
};
const nextIsPassageThree = ({ recommended }) => recommended?.passageId === 'passage-3' && !recommended.review;
const spread = (from, to, step) => Array.from({ length: Math.floor((from - to) / step) + 1 }, (_, index) => from - index * step);

/**
 * One learner's work on one piece. `days` count back from today; new steps stop
 * once `until` holds, and a `catchUp` day keeps going until it does. `today` is
 * what the coach must say this morning, and `lately` how many takes today holds.
 * With `notYet` none of today's comes out clean, so the next lesson stays the same all day.
 */
const PRACTICE = [
  { who: 'main', piece: 'twinkle-twinkle', days: spread(28, 21, 1), takes: 9, slips: 0.12, until: everyPassage },
  { who: 'main', piece: 'ode-to-joy', days: spread(24, 9, 1), takes: 7, slips: 0.12, until: everyPassage },
  { who: 'main', piece: 'rainy-window-waltz', days: spread(17, 5, 1), takes: 7, slips: 0.14, until: wholePiece },
  { who: 'main', piece: 'minuet-in-g', days: [15, 13, 11, 9, 7, 5, 4, 3, 2, 1], takes: 4, catchUp: [4, 1], slips: 0.1, until: halfLearned, today: nextIsPassageThree, lately: 2, notYet: true },
  { who: 'second', piece: 'twinkle-twinkle', days: spread(27, 13, 2), takes: 5, slips: 0.15, until: wholePiece },
  { who: 'second', piece: 'paper-boats', days: [12, 9, 6, 3], takes: 4, slips: 0.15, until: never, lately: 3 },
  { who: 'beginner', piece: 'hot-cross-buns', days: [20, 15, 12, 5, 2], hours: [9.5, 11], takes: 2, slips: 0.25, until: never, lately: 1 },
  { who: 'visitor', piece: 'rainy-window-waltz', days: [25, 18, 11], takes: 5, slips: 0.05, until: never },
];

/** Recordings: who, which piece, days back, how uneven the timing is (0 is a metronome), and whether it is a favorite. */
const TAKES = [
  ['main', 'twinkle-twinkle', 26, 0.05, true], ['main', 'ode-to-joy', 21, 0.09, false], ['main', 'ode-to-joy', 16, 0.05, true],
  ['main', 'rainy-window-waltz', 12, 0.08, false], ['main', 'rainy-window-waltz', 6, 0.04, true], ['main', 'minuet-in-g', 2, 0.1, false],
  ['second', 'twinkle-twinkle', 14, 0.08, true], ['second', 'paper-boats', 3, 0.12, false],
  ['beginner', 'hot-cross-buns', 5, 0.2, true], ['visitor', 'rainy-window-waltz', 18, 0.03, false], ['main', 'minuet-in-g', 0, 0.08, false],
];

/** Video courses: one lesson finished on each `done` day (days back), and how far into the next one by which day. */
const COURSEWORK = [
  { who: 'main', course: 'first-tunes', done: [9, 6, 3], next: [[1, 0.45], [0, 0.8]] },
  { who: 'second', course: 'scales-and-chords', done: [4], next: [[2, 0.6]] },
];

/** Board games: who played, how many games, and how often they win. */
const GAMES = [
  { id: 'checkers', opponents: CHECKERS_OPPONENTS, who: [['main', 9, 0.5], ['second', 14, 0.65], ['visitor', 4, 0.95]] },
  { id: 'connect-four', opponents: CONNECT_FOUR_OPPONENTS, who: [['main', 10, 0.55], ['second', 8, 0.6], ['beginner', 6, 0.3]] },
];

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const pieceBySlug = (slug) => PIECES.find((piece) => piece.slug === slug);
const readYaml = (file) => (fs.existsSync(file) ? YAML.parse(fs.readFileSync(file, 'utf8')) : null);
const listFolder = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder) : []);

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const writeYaml = (file, value) => writeText(file, YAML.stringify(value, { aliasDuplicateObjects: false }));

const fingerprint = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

/** Replaces the seeder's own rows in an append-only log and keeps everybody else's, and its own that `keep` accepts. */
function writeLog(file, schema, rows, keep) {
  const before = readYaml(file)?.entries ?? [];
  const kept = before.filter((entry) => entry.source !== 'demo' || keep(entry));
  const entries = [...kept, ...rows.map((row) => ({ ...row, source: 'demo' }))].sort((a, b) => a.at.localeCompare(b.at));
  if (JSON.stringify(entries) !== JSON.stringify(before)) writeYaml(file, { schema, entries });
}

/** What earlier runs wrote into `dataDir`, and whether it is still as they left it. */
function ledger(dataDir, files) {
  const written = { ...files };
  const current = (name) => { const file = path.join(dataDir, name); return fs.existsSync(file) ? fingerprint(fs.readFileSync(file)) : null; };
  return {
    written,
    touched: (name) => name in written && current(name) !== written[name],
    /** Hands files over to the visitor: they are never updated or tidied away again. */
    release(prefixes) {
      for (const name of Object.keys(written)) if (prefixes.some((prefix) => name.startsWith(prefix))) delete written[name];
    },
    /** Brings a freshly generated folder over, leaving every file that is not ours, and tidies away ours that it no longer holds. */
    bring(from) {
      const fresh = new Set();
      for (const entry of fs.readdirSync(from, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const source = path.join(entry.parentPath, entry.name);
        const name = path.relative(from, source);
        fresh.add(name);
        const bytes = fs.readFileSync(source);
        const [next, there] = [fingerprint(bytes), current(name)];
        if (there !== next) {
          if (there !== (written[name] ?? null)) continue;
          writeText(path.join(dataDir, name), bytes);
        }
        written[name] = next;
      }
      for (const name of Object.keys(written)) {
        if (fresh.has(name) || current(name) !== written[name]) continue;
        fs.unlinkSync(path.join(dataDir, name));
        delete written[name];
      }
    },
  };
}

const planFor = (piece, scoreId, contentSha256) => createCoachPlan({
  scoreId, fingerprint: contentSha256, keyFifths: piece.fifths, tempoMap: [{ onsetQuarter: 0, bpm: piece.bpm }],
  segments: piece.passages.map(([start, end], index) => ({ id: `passage-${index + 1}`, inMeasure: start, outMeasure: end, playableParts: ['rh', 'lh'] })),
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

/** Plays one learner through one piece: each take is the step the coach asks for next. */
async function practise({ entry, today, until, random, timeZone, xml }) {
  const piece = pieceBySlug(entry.piece);
  const scoreId = scoreIdOf(piece);
  const scoreKey = practiceKeyOfScore(scoreId);
  const userId = PLAYERS[entry.who];
  const contentSha256 = sha256(xml);
  const plan = planFor(piece, scoreId, contentSha256);
  const attempts = new Map();
  const pieceLog = [];
  let record = { fingerprint: { version: 2, measureCount: piece.rh.length, xmlBytes: xml.length, contentSha256 } };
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
    const [open, close] = entry.hours ?? [15.5, 17.5];
    let minute = Math.round(between(random, open * 60, close * 60));
    for (let take = 0; take < takes; take += 1) {
      const view = projectCoach({ plan, state: record.learnCoach ?? null, legacy: record, dayKey: day });
      const task = view.recommended;
      if (!task || (finished(view, back) && !task.review)) break;
      const at = localToIso(localStamp(day, minute), timeZone);
      if (at > until) { next = at; break; }
      now = at;
      minute += 2;
      const clean = (slipped || random() >= entry.slips) && !(back === 0 && entry.notYet);
      slipped = !clean;
      const id = `${MINE}${piece.slug}-${String(attempts.size + 1).padStart(3, '0')}`;
      const expected = notesBetween(piece, task.range.start, task.range.end, task.parts).length;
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
  for (const back of entry.days) await sitting(back, entry.catchUp?.includes(back) ? 25 : entry.takes, entry.until);
  const morning = projectCoach({ plan, state: record.learnCoach ?? null, legacy: record, dayKey: today });
  if (entry.today && !entry.today(morning)) return null;
  if (entry.lately) await sitting(0, entry.lately, everyPassage);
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
  // Days back, study number, clean or not, and the speed when it was faster than asked.
  // Four studies done, two of them faster too; the fifth has not come out clean yet.
  [[27, 1, false], [26, 1, true], [24, 2, true], [22, 1, true, 84], [20, 3, false], [19, 3, true], [16, 4, false], [15, 4, true],
    [12, 1, true, 96], [10, 2, true, 72], [6, 5, false], [4, 5, false], [2, 5, false], [0, 5, false]]
    .forEach(([back, number, clean, bpm]) => add('main', 'hanon', back, hanonRequirement(`drills/hanon/${String(number).padStart(3, '0')}`), clean, bpm));
  const [g, d, a] = [{ root: 'G', hand: 'R' }, { root: 'D', hand: 'L' }, { root: 'A', hand: 'RL' }].map(scaleDrillRequirement);
  [[18, g], [17, g], [15, g], [12, d], [10, d], [8, d], [5, a], [2, a]].forEach(([back, step]) => add('main', 'scale', back, step, true));
  [[23, g, true], [20, g, false], [16, g, true], [12, g, true], [8, d, false], [4, d, true], [0, d, true]].forEach(([back, step, clean]) => add('second', 'scale', back, step, clean));
  return rows;
}

/** A recording of a piece with a person's timing and touch. */
function recording([who, slug, back, unevenness, favorite], index, { today, random, timeZone }) {
  const piece = pieceBySlug(slug);
  const beatMs = 60000 / (piece.bpm * 0.85);
  const events = notesBetween(piece, 0, piece.rh.length - 1).flatMap(({ midi, beat, beats }) => {
    const start = Math.round(Math.max(0, beat * beatMs + between(random, -unevenness, unevenness) * beatMs));
    const velocity = Math.round(between(random, 52, 84));
    return [{ t: start, type: 'note_on', note: midi, velocity }, { t: start + Math.round(beats * beatMs * 0.7), type: 'note_off', note: midi, velocity: 0 }];
  }).sort((a, b) => a.t - b.t);
  const id = `${MINE}take-${String(index + 1).padStart(2, '0')}`;
  return { userId: PLAYERS[who], id, data: {
    id, userId: PLAYERS[who], title: piece.title, v: 1,
    created: localToIso(localStamp(dDay(today, back), 1075), timeZone),
    durationMs: events.at(-1).t, events, favorite,
  } };
}

/** Lessons watched, as the kiosk's own progress records. `demo` repeats the time written here, so a real play afterwards shows. */
function lessonsWatched({ who, course, done, next }, { today, until, timeZone }) {
  const { lessons } = COURSES[course];
  const entries = {};
  let upcoming = null;
  for (const [index, back, share] of [...done.map((back, index) => [index, back, 1]), ...next.map(([back, share]) => [done.length, back, share])]) {
    const at = localToIso(localStamp(dDay(today, back), 1020), timeZone);
    if (at > until) { upcoming = at; break; }
    const [name, , music] = lessons[index];
    const duration = Math.round(lengthOf(music));
    entries[`plex:${lessonId(course, name)}`] = {
      playhead: Math.round(duration * share), percent: Math.round(share * 100), duration, lastPlayed: at,
      engaged: true, completedAt: share === 1 ? at : null, furthestPercent: Math.round(share * 100), demo: at,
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
function gamesFor({ id: game, opponents, who }, { today, until, random, timeZone }) {
  return who.map(([role, total, skill]) => {
    const userId = PLAYERS[role];
    let ladder = new OpponentLadder({ opponents, winsRequired: 3, seriesLength: 5 });
    const rungs = [];
    const records = [];
    let next = null;
    // Spread over the window; the last one is this evening.
    for (let index = 0; index < total; index += 1) {
      const day = dDay(today, Math.round((HISTORY_DAYS - 1) * (1 - index / (total - 1))));
      const minute = Math.round(between(random, 1080, 1170));
      const at = localToIso(localStamp(day, minute), timeZone);
      const level = ladder.unlockedThrough;
      const roll = random();
      const result = roll < skill ? 'win' : roll < 0.95 ? 'loss' : 'draw';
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
  const xmlOf = Object.fromEntries(PIECES.map((piece) => [piece.slug, toMusicXml(piece)]));
  // When to look again: the first thing still to come today, or tomorrow.
  const upcoming = [localToIso(localStamp(dDay(today, -1), 0), timeZone)];
  const soFar = (rows, at) => rows.filter((row) => here.has(row.userId)).filter((row) => {
    if (at(row) > until) upcoming.push(at(row));
    return at(row) <= until;
  });
  const withNext = (rows) => { upcoming.push(...rows.map((row) => row.next).filter(Boolean)); return rows; };

  const practice = [];
  const luck = {};
  for (const entry of PRACTICE.filter(({ who }) => plays(who))) {
    // A review can fall due this morning by chance; another run of luck moves it.
    const key = `${entry.who}:${entry.piece}`;
    let item = null;
    for (luck[key] = sameDay ? note.luck[key] : 0; !item; luck[key] += item ? 0 : 1) {
      if (luck[key] > 40) throw new Error(`No run of luck leaves ${key} where the demo needs it`);
      item = await practise({ entry, ...setting(`${key}:${luck[key]}`), xml: xmlOf[entry.piece] });
    }
    practice.push(item);
  }
  withNext(practice);
  const exercises = soFar(exerciseAttempts(setting('exercises')), (row) => row.attempt.at);
  const takes = soFar(TAKES.map((take, index) => recording(take, index, setting(`take:${index}`))), (row) => row.data.created);
  const games = withNext(GAMES.flatMap((game) => gamesFor(game, setting(game.id))).filter((row) => here.has(row.userId)));
  const tunes = TUNES.filter((tune) => plays(tune.who));
  // Nobody has watched a lesson that could not be made.
  const isThere = (course) => clips > 0 && (dryRun || fs.existsSync(path.join(mediaDir, courseId(course).slice('files:'.length))));
  const lessons = withNext(COURSEWORK.filter(({ who, course }) => plays(who) && isThere(course)).map((row) => lessonsWatched(row, setting('lessons'))));
  const counts = {
    scores: mediaDir ? PIECES.length : 0,
    practiceTakes: practice.reduce((sum, item) => sum + item.attempts.length, 0),
    exerciseAttempts: exercises.length, recordings: takes.length, tunes: tunes.length,
    games: games.reduce((sum, item) => sum + item.records.length, 0),
    lessonsWatched: lessons.reduce((sum, row) => sum + Object.keys(row.entries).length, 0), clips, clipsSkipped,
  };
  if (dryRun) return counts;

  for (const piece of mediaDir ? PIECES : []) {
    const file = path.join(mediaDir, scoreIdOf(piece).slice('files:'.length));
    if (!fs.existsSync(file)) writeText(file, xmlOf[piece.slug]);
  }

  // A piece or game somebody has really played since the last run is theirs from then on.
  const files = ledger(dataDir, note?.files);
  const appFile = (userId, ...parts) => path.join('users', userId, 'apps', ...parts);
  const theirPieces = practice.filter((item) => files.touched(appFile(item.userId, 'piano', 'practice', `${item.scoreKey}.yml`)));
  const theirGames = games.filter((row) => files.touched(appFile(row.userId, row.game, 'ladder.yml'))
    || listFolder(path.join(dataDir, appFile(row.userId, row.game, 'games'))).some((name) => !(appFile(row.userId, row.game, 'games', name) in files.written)));
  files.release([
    ...theirPieces.flatMap((item) => listFolder(path.join(dataDir, appFile(item.userId, 'piano', 'attempts')))
      .map((day) => appFile(item.userId, 'piano', 'attempts', day, `${MINE}${item.piece.slug}-`))),
    ...theirGames.map((row) => appFile(row.userId, row.game, 'games', MINE)),
  ]);
  const pieces = practice.filter((item) => !theirPieces.includes(item));
  const matches = games.filter((row) => !theirGames.includes(row));

  const draft = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-piano-data-'));
  try {
    writeEverything(draft, { users, today, timeZone, xmlOf, pieces, exercises, takes, matches, tunes, plays });
    // The ladder stays with its games: a visitor's is neither replaced nor tidied away.
    for (const row of theirGames) files.release([appFile(row.userId, row.game, 'ladder.yml')]);
    files.bring(draft);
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
function writeEverything(dataDir, { users, today, timeZone, xmlOf, pieces, exercises, takes, matches, tunes, plays }) {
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
      version: 1, scoreId, contentSha256: sha256(xmlOf[piece.slug]),
      segments: piece.passages.map(([start, end], index) => ({ id: `passage-${index + 1}`, start, end })),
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
  for (const [role, programs] of [['main', [HANON_PROGRAM_ID, SCALE_DRILL_PROGRAM_ID]], ['second', [SCALE_DRILL_PROGRAM_ID]]]) {
    if (plays(role)) for (const id of programs) learning.enroll(PLAYERS[role], id);
  }
  for (const tune of tunes) {
    const id = `${MINE}${tune.slug}`;
    const file = path.join(appDir(PLAYERS[tune.who], 'piano', 'composer'), id);
    writeText(`${file}.musicxml`, toMusicXml(tune));
    writeYaml(`${file}.meta.yml`, { id, title: tune.title, tags: ['tune'], share: tune.share, revision: 1, createdAt: at(tune.daysBack, 1110), updatedAt: at(tune.daysBack, 1130) });
  }
}
