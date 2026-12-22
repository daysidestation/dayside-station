/**
 * School for the demo household: four short courses, who is enrolled in them,
 * four weeks of quizzes and reading, one quiz sent back for another try and
 * one answer waiting for a teacher.
 *
 * It follows the clock. A date always gets the same lesson, answers and pages
 * (see `script.mjs`), and only what has happened by `now` is written, so
 * running it again adds the rest of the day. `runtime/demo-seed.json` records
 * what this file wrote; anything a visitor changed, added or removed no longer
 * matches that record and is left alone.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlPrintDocumentRepository } from '../../../__app_modules/learning/school/server/adapters/documents/YamlPrintDocumentRepository.mjs';
import { YamlAcademicPeriodStore } from '../../../__app_modules/learning/school/server/adapters/persistence/YamlAcademicPeriodStore.mjs';
import { YamlAssignmentStore } from '../../../__app_modules/learning/school/server/adapters/persistence/YamlAssignmentStore.mjs';
import { YamlIssuedArtifactStore } from '../../../__app_modules/learning/school/server/adapters/persistence/YamlIssuedArtifactStore.mjs';
import { createAttempt } from '../../../__app_modules/learning/school/server/domain/attempt.mjs';
import { validateBookLogEnrollment } from '../../../__app_modules/learning/school/server/domain/bookLog.mjs';
import { createCourseEnrollment } from '../../../__app_modules/learning/school/server/domain/curriculum/enrollment.mjs';
import { publishDocument } from '../../../__app_modules/learning/school/server/domain/documents/documentSource.mjs';
import { createWorksheetInstance, worksheetInstanceDocument } from '../../../__app_modules/learning/school/server/domain/questionBankV2.mjs';
import { evaluateOutcome, outcomeIdFor } from '../../../__app_modules/learning/school/server/domain/sessions/outcome.mjs';
import { createEvent, reduceSession, transitionViolation } from '../../../__app_modules/learning/school/server/domain/sessions/sessionEvents.mjs';
import { validateStoryTimeEnrollment } from '../../../__app_modules/learning/school/server/domain/storyTime.mjs';
import { MANUAL_SOURCE, createBookRecord } from '../../../__capabilities/book-catalog/server/domain/BookRecord.mjs';
import { localStamp, localToIso } from './localTime.mjs';
import { makeRandom, shiftDate } from './random.mjs';
import { COURSES, PASS_PERCENT, courseIndexFile, lessonFile } from './school-courses.mjs';
import { SCRIPT_DAYS, dDay, historyDates, scriptDay } from './script.mjs';

// The only place School names people. To rename someone, change it here.
export const PEOPLE = {
  teacher1: 'olive',
  teacher2: 'popeye',
  learner1: 'robin-hood',
  learner2: 'mickey',
  preschooler1: 'winnie',
};

const [MATH, SCIENCE, DRAMA, FRENCH] = COURSES.map(course => course.id);
// Two books a cycle, two weeks each. `retries`: script days when the first try
// falls short and a second one the same day passes.
const LEARNERS = {
  learner1: { courses: [MATH, SCIENCE, DRAMA, FRENCH], pages: 15, books: ['island', 'willows'], readsAt: 14 * 60, retries: [9] },
  learner2: { courses: [MATH, SCIENCE, FRENCH], pages: 10, books: ['jungle', 'oz'], readsAt: 16 * 60 + 30, retries: [2, 22] },
};
const MEETS = { [MATH]: [1, 3], [SCIENCE]: [2], [DRAMA]: [4], [FRENCH]: [5] };
const START_MINUTE = { [MATH]: 9 * 60, [SCIENCE]: 9 * 60 + 40, [DRAMA]: 10 * 60 + 15, [FRENCH]: 10 * 60 + 50 };
// Two Saturdays in four, nobody opens a book and there is only one story.
const LAZY_DAYS = [12, 26];

// Public-domain books. 979-0 numbers belong to printed music, so none of
// these can be mistaken for a real edition. Page counts are invented.
const BOOKS = {
  island: ['Treasure Island', 'Robert Louis Stevenson', 1883, 292],
  willows: ['The Wind in the Willows', 'Kenneth Grahame', 1908, 256],
  jungle: ['The Jungle Book', 'Rudyard Kipling', 1894, 277],
  oz: ['The Wonderful Wizard of Oz', 'L. Frank Baum', 1900, 259],
};
const STORIES = ['The Three Bears', 'The Tortoise and the Hare', 'The Little Red Hen', 'The Gingerbread Man',
  'The Lion and the Mouse', 'The Three Little Pigs', 'The Fox and the Grapes', 'The Elves and the Shoemaker',
  'Chicken Little', 'The Ugly Duckling', 'The Crow and the Pitcher', 'Jack and the Beanstalk'];
// role, script day, note
const NOTES = [
  ['learner1', 1, 'Careful reading this week. The bow and arrow can wait until after the quiz.'],
  ['learner2', 4, 'Very neat work. You knew more than you thought.'],
  ['learner1', 10, 'Your answers are better when you look at the question twice.'],
  ['learner2', 15, 'Good French accent. Whistling the answers does not count, but I enjoyed it.'],
  ['learner1', 22, 'Thank you for helping with the plant drawings.'],
];

const TERM_ID = 'demo-term';
const PROFILE = 'upper-5';
const TERM_WEEKS = 12;
const CREDIT = 5;
const DEMO = 'demo-';

const noLogs = { info() {}, warn() {}, error() {}, debug() {} };
const weekday = day => new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
const dump = value => yaml.dump(value, { indent: 2, lineWidth: -1, noRefs: true });
const hash = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex').slice(0, 16);
const fileOf = course => COURSES.find(entry => entry.id === course);

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
const readYaml = file => yaml.load(readText(file) ?? '') ?? null;

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const partial = `${file}.demo-partial`;
  fs.writeFileSync(partial, text);
  fs.renameSync(partial, file);
}

function listFiles(folder) {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { recursive: true }).map(name => path.join(folder, name)).filter(file => fs.statSync(file).isFile());
}

function isbnOf(key) {
  const body = `9790${String(Object.keys(BOOKS).indexOf(key) + 1).padStart(8, '0')}`;
  const sum = [...body].reduce((total, digit, at) => total + Number(digit) * (at % 2 ? 3 : 1), 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

function event(fields) {
  const { errors, event: made } = createEvent(fields);
  if (errors.length) throw new Error(`School demo event: ${errors.join('; ')}`);
  return made;
}

/**
 * What this seeder wrote last time, by key. A key it wrote that is now missing
 * was removed by a visitor; one that differs was changed by a visitor.
 */
class Ledger {
  constructor(file, root) {
    this.file = file;
    this.root = root;
    this.text = readText(file);
    // Demo entries from before this record existed are all ours.
    this.adopt = this.text === null;
    this.before = this.adopt ? {} : JSON.parse(this.text);
    this.after = {};
    this.writes = 0;
  }

  carry(key) { this.after[key] = this.before[key] ?? 'visitor'; }

  /** True when what is there now is still exactly what we wrote. */
  untouched(key, value) { return this.before[key] === undefined ? this.adopt : this.before[key] === hash(value); }

  /** Write one whole file unless a visitor changed or removed it. */
  put(relative, text) {
    const key = `file:${relative}`;
    const file = path.join(this.root, relative);
    const current = readText(file);
    if (current === null ? this.before[key] !== undefined : current !== text && !this.untouched(key, current)) {
      this.carry(key);
      return false;
    }
    if (current !== text) {
      writeText(file, text);
      this.writes += 1;
    }
    this.after[key] = hash(text);
    return true;
  }

  /** Do something the first time only; a visitor may then change it freely. */
  async once(key, exists, write) {
    if (this.before[key] === undefined && !exists()) {
      await write();
      this.writes += 1;
    }
    this.after[key] = 1;
  }

  /** Our rows brought up to date inside a list that visitors also write to. */
  rows(kind, existing, planned, { idOf = row => row.id, keep = () => false } = {}) {
    const found = new Set(existing.map(idOf));
    const stays = existing.filter((row) => {
      const id = String(idOf(row) ?? '');
      if (!id.startsWith(DEMO)) return true;
      const key = `${kind}:${id}`;
      if (!keep(row) && this.untouched(key, row)) return false;
      this.carry(key);
      return true;
    });
    const held = new Set(stays.map(idOf));
    const fresh = planned.filter((row) => {
      const key = `${kind}:${idOf(row)}`;
      if (held.has(idOf(row)) || keep(row)) return false;
      if (!found.has(idOf(row)) && this.before[key] !== undefined) { this.carry(key); return false; }
      this.after[key] = hash(row);
      return true;
    });
    return [...stays, ...fresh];
  }

  /** Save a list file when it changed; an emptied one goes away. */
  list(file, rows, value) {
    const current = readText(file);
    if (!rows.length) {
      if (current !== null) { fs.unlinkSync(file); this.writes += 1; }
      return;
    }
    const text = dump(value);
    if (current === text || (current !== null && JSON.stringify(yaml.load(current)) === JSON.stringify(value))) return;
    writeText(file, text);
    this.writes += 1;
  }

  /** Remove files we wrote that are no longer part of the plan. */
  prune(folder, frozen) {
    for (const key of Object.keys(this.before)) {
      if (!key.startsWith(`file:${folder}`) || this.after[key] !== undefined) continue;
      const file = path.join(this.root, key.slice(5));
      const current = readText(file);
      if (current === null) continue;
      if (!this.untouched(key, current) || [...frozen].some(id => key.includes(id))) { this.carry(key); continue; }
      fs.unlinkSync(file);
      this.writes += 1;
    }
  }

  save() {
    const text = `${JSON.stringify(Object.fromEntries(Object.entries(this.after).sort(([a], [b]) => (a < b ? -1 : 1))), null, 1)}\n`;
    if (text !== this.text) writeText(this.file, text);
  }
}

/** The lesson a course reaches on a date: its first meeting of the cycle is lesson 1. */
function lessonOn(course, date) {
  const day = scriptDay(date);
  let meeting = -1;
  for (let at = 0; at <= day; at += 1) if (MEETS[course.id].includes((at % 7) + 1)) meeting += 1;
  return course.lessons[meeting];
}

/** Every quiz one learner takes in the window, whether or not it has happened yet. */
function planLearner({ role, days, today, seed }) {
  const { courses, retries } = LEARNERS[role];
  const meets = (id, day) => MEETS[id].includes(weekday(day));
  const last = ids => [...days].reverse().find(day => day < today && ids.some(id => meets(id, day)));
  const due = courses.filter(id => meets(id, today));
  // The returned quiz is from a course that meets today, if any, so its retry
  // is due today. The waiting answer is from a course that does not.
  const returned = role === 'learner1' ? last(due.length ? due : courses) : null;
  const waiting = role === 'learner2' ? last(courses.filter(id => !due.includes(id))) : null;
  const work = [];
  for (const day of days) {
    for (const course of courses.filter(id => meets(id, day)).map(fileOf)) {
      if (role === 'learner1' && day === today) continue; // Held up by the returned quiz.
      const script = scriptDay(day);
      const random = makeRandom(`${seed}:school:${role}:${course.id}:${script}`);
      const lesson = lessonOn(course, day);
      const first = {
        role, day, course, lesson, minute: START_MINUTE[course.id] + Math.floor(random() * 12), spent: 9 + Math.floor(random() * 13),
        sessionId: `${DEMO}${day}-${lesson.unitId}-${role}`,
        wrongPick: lesson.items.map(() => random()),
        missed: random() < 0.45 ? [lesson.items[Math.floor(random() * 5)].id] : [],
      };
      work.push(first);
      if (day === returned) {
        first.missed = [lesson.items[3].id, lesson.items[4].id];
        first.returned = true;
      } else if (day === waiting) {
        first.needsReview = true;
      } else if (retries.includes(script)) {
        first.missed = [lesson.items[1].id, lesson.items[3].id];
        first.next = { ...first, sessionId: `${first.sessionId}-2`, minute: first.minute + 60, missed: [], retryOf: first, variant: 1 };
        work.push(first.next);
      }
    }
  }
  return work;
}

/** Save the worksheet itself, so it opens and reprints from the teacher's screen. */
async function writeSheet({ entry, learnerId, name, artifactId, at, stores }) {
  const { sessionId, course, lesson } = entry;
  const instance = createWorksheetInstance({
    id: `${course.subject}/${course.id}/ws-${sessionId}`, sessionId, bank: lessonFile(course, lesson, course.lessons.indexOf(lesson)),
    learnerId, enrollmentId: `enr-${learnerId}-${course.id}`, lessonId: lesson.unitId, profile: PROFILE,
    seed: sessionId, issuedAt: at, itemIds: entry.retryOf?.missed ?? null,
  });
  const { published, bank, rev, errors } = publishDocument(worksheetInstanceDocument(instance, {
    title: lesson.title, subjectIcon: course.subject, subjectName: course.title, passPercent: PASS_PERCENT,
  }));
  if (errors) throw new Error(`School demo worksheet: ${errors.join('; ')}`);
  await stores.documents.writePublished({ document: published, bank, rev });
  await stores.artifacts.put({
    artifactId, issuedAt: at, sessionId, learnerId, unitId: lesson.unitId, worksheetInstanceId: instance.id,
    document: { id: published.id, rev, title: lesson.title }, sourceDocument: published,
    renderContext: { learnerId, learnerName: name, date: entry.day },
  });
}

/** One quiz from start to finish, as far as it has got by `now`. */
function tellWork({ entry, learnerId, stamp, now }) {
  const { sessionId, course, lesson, day, minute, spent, retryOf } = entry;
  const at = offset => stamp(day, minute + offset);
  const story = [
    {
      type: 'created', at: at(0), learnerId, unitId: lesson.unitId, studyDay: day,
      ...(retryOf ? { remediationOf: retryOf.sessionId, variant: entry.variant, remediationItemIds: retryOf.missed } : {}),
    },
    { type: 'issued', at: at(1), artifactId: `${sessionId}-sheet` },
    { type: 'submitted', at: at(spent), transport: 'paper' },
  ];
  const unclear = entry.needsReview ? lesson.items[1].id : null;
  const attempts = lesson.items.flatMap((item, index) => (item.id === unclear || (retryOf && !retryOf.missed.includes(item.id)) ? [] : [createAttempt({
    id: `${sessionId}-${item.id}`, at: at(spent), studyDay: day, sessionId, bankId: lesson.bankId, itemId: item.id,
    itemType: 'multiple_choice', mode: 'quiz', correct: !entry.missed.includes(item.id),
    given: entry.missed.includes(item.id) ? item.decoys[Math.floor(entry.wrongPick[index] * item.decoys.length)] : item.answer,
    attributedTo: learnerId, transport: 'paper',
  })]));
  let review = null;
  if (unclear) {
    // The other answers are already marked, so settling this one finishes the quiz.
    review = lesson.items.map((item, index) => {
      const attempt = attempts.find(row => row.itemId === item.id);
      return {
        verdict: attempt ? (attempt.correct ? 'correct' : 'incorrect') : null,
        gradedBy: attempt ? 'engine' : null, gradedAt: attempt ? at(spent) : null, note: null, internalNote: null,
        sessionId, itemId: item.id, learnerId, unitId: lesson.unitId, reason: attempt ? 'machine' : 'ambiguous',
        given: attempt?.given ?? null, prompt: item.prompt, questionNumber: index + 1, rubric: null, enqueuedAt: at(spent),
        ...(attempt ? { attemptId: attempt.id } : {}),
      };
    });
  } else {
    const correctCount = attempts.length - entry.missed.length;
    const percent = Math.round(correctCount * 100 / attempts.length);
    const outcome = evaluateOutcome({ gradedPercent: percent, passingPercent: PASS_PERCENT });
    story.push({
      type: 'graded', at: at(spent), attemptIds: attempts.map(attempt => attempt.id), percent, passingPercent: PASS_PERCENT,
      correctCount, totalCount: attempts.length, missedItemIds: entry.missed,
    }, {
      type: 'outcome_recorded', at: at(spent), outcomeId: outcomeIdFor(sessionId), result: outcome.result,
      reason: outcome.reason, passingPercent: PASS_PERCENT,
    });
    if (outcome.result === 'passed') {
      story.push({ type: 'rewarded', at: at(spent + 1), txnId: `${DEMO}credit-${sessionId}`, amount: CREDIT, paidTo: learnerId });
    } else if (entry.next) {
      story.push({ type: 'remediation_opened', at: stamp(day, entry.next.minute), newSessionId: entry.next.sessionId, variant: entry.next.variant });
    }
  }
  const events = [];
  for (const fields of story.filter(step => step.at <= now)) {
    const refused = transitionViolation(reduceSession(events).state, fields.type);
    if (refused) throw new Error(`School demo session ${sessionId}: ${refused}`);
    events.push({ ...event({ sessionId, ...fields }), sessionId, seq: events.length + 1 });
  }
  const handedIn = at(spent) <= now;
  return { events, attempts: handedIn ? attempts : [], review: handedIn ? review : null };
}

/** Two weeks to a book, a few pages every day but the lazy ones. */
function planReading({ role, learnerId, days, stamp, now }) {
  const { books, readsAt } = LEARNERS[role];
  const half = SCRIPT_DAYS / 2;
  const starts = [...new Set(days.map(day => shiftDate(day, -(scriptDay(day) % half))))];
  return starts.map((start) => {
    const book = books[Math.floor(scriptDay(start) / half)];
    const pageCount = BOOKS[book][3];
    const readingDays = Array.from({ length: half }, (_, at) => shiftDate(start, at)).filter(day => !LAZY_DAYS.includes(scriptDay(day)));
    const entries = readingDays.map((day, index) => {
      const when = stamp(day, readsAt + (scriptDay(day) * 7) % 25);
      const finished = index === readingDays.length - 1;
      return {
        id: `${DEMO}ent-${role}-${day}`, on: day, at: when, recordedAt: when, kind: finished ? 'finished' : 'progress',
        page: Math.round(pageCount * (index + 1) / readingDays.length), source: 'panel', idempotencyKey: `${DEMO}read-${role}-${day}`,
      };
    }).filter(entry => entry.at <= now);
    const finished = entries.at(-1)?.kind === 'finished';
    return {
      id: `${DEMO}rdg-${role}-${start}`, learnerId, book: { isbn: isbnOf(book), pageCount }, progressMode: 'page',
      status: finished ? 'finished' : 'reading', openedOn: start, openedRecordedAt: entries[0]?.at ?? null,
      finishedOn: finished ? entries.at(-1).on : null, idempotencyKey: `${DEMO}open-${role}-${start}`, entries, revisions: [],
    };
  }).filter(reading => reading.entries.length);
}

/** A visitor logged pages in one of our books: keep theirs and read on from there. */
function readOn({ shelf, planned, ledger }) {
  for (const reading of planned) {
    const saved = shelf.find(row => row.id === reading.id);
    for (const [index, entry] of reading.entries.entries()) {
      const key = `entry:${entry.id}`;
      const known = ledger.before[key] !== undefined;
      ledger.after[key] = 1;
      if (known || ledger.adopt || !saved || saved.status !== 'reading' || saved.entries.some(row => row.id === entry.id)) continue;
      const step = entry.page - (reading.entries[index - 1]?.page ?? 0);
      const page = Math.min(saved.book.pageCount, Math.max(0, ...saved.entries.map(row => row.page ?? 0)) + step);
      const finished = page === saved.book.pageCount;
      saved.entries.push({ ...entry, page, kind: finished ? 'finished' : 'progress' });
      if (finished) Object.assign(saved, { status: 'finished', finishedOn: entry.on });
    }
  }
}

/** Plain colored covers, drawn here so no picture has to be supplied. */
async function writePosters(mediaDir) {
  const { createCanvas } = await import('canvas');
  let written = 0;
  for (const course of COURSES) {
    const file = path.join(mediaDir, 'school', course.subject, course.id, 'poster.jpg');
    if (fs.existsSync(file)) continue;
    const canvas = createCanvas(400, 600);
    const ink = canvas.getContext('2d');
    ink.fillStyle = course.color;
    ink.fillRect(0, 0, 400, 600);
    ink.fillStyle = 'rgba(255,255,255,0.12)';
    for (let ring = 0; ring < 5; ring += 1) {
      ink.beginPath();
      ink.arc(300, 440, 40 + ring * 45, 0, Math.PI * 2);
      ink.fill();
    }
    ink.fillStyle = '#ffffff';
    ink.font = 'bold 46px "Roboto Condensed", sans-serif';
    let line = '';
    let y = 90;
    for (const word of course.title.split(' ')) {
      if (line && ink.measureText(`${line} ${word}`).width > 330) { ink.fillText(line, 34, y); y += 54; line = word; } else line = line ? `${line} ${word}` : word;
    }
    ink.fillText(line, 34, y);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, canvas.toBuffer('image/jpeg', { quality: 0.85 }));
    written += 1;
  }
  return written;
}

function writeSettings(file, { teachers, learners }) {
  writeText(file, `# School settings for the demo household.\n${dump({
    teachers,
    learners,
    // No printer is needed: each print is saved under school/artifacts/captures.
    virtualDevices: true,
    selfService: { enabled: true },
    lifecycle: { enabled: true, economy: { enabled: true, action: 'school-unit-complete' } },
  })}`);
}

/** The term covers whole weeks of the history and the weeks ahead. A visitor's own term wins. */
async function writeTerm({ periodStore, ledger, termStart, stamp }) {
  const term = {
    schema: 'school.academic-period/v1', periodId: TERM_ID, kind: 'term', label: 'This term',
    startsAt: stamp(termStart, 0), endsAt: stamp(shiftDate(termStart, TERM_WEEKS * 7), 0),
  };
  const periods = periodStore.listPeriods() ?? [];
  const others = periods.filter(period => period.periodId !== TERM_ID);
  const mine = periods.find(period => period.periodId === TERM_ID);
  const changed = mine ? !ledger.untouched('term', mine) : ledger.before.term !== undefined;
  if (changed || others.some(period => period.kind === 'term' && period.startsAt < term.endsAt && term.startsAt < period.endsAt)) {
    if (ledger.before.term !== undefined || mine) ledger.carry('term');
    return;
  }
  ledger.after.term = hash(term);
  if (mine && hash(mine) === hash(term)) return;
  await periodStore.replacePeriods([...others, term], { editedBy: PEOPLE.teacher1, at: stamp(termStart, 0) });
  ledger.writes += 1;
}

/** What a learner studies. */
async function writePlan({ role, assignments, start, stamp }) {
  const learnerId = PEOPLE[role];
  const enrolledAt = stamp(start, 5 * 60);
  const courses = (LEARNERS[role]?.courses ?? []).map((courseId) => {
    const course = COURSES.find(entry => entry.id === courseId);
    const { modules, progression } = courseIndexFile(course);
    return {
      courseId, profile: PROFILE, syllabusId: courseId, passing: PASS_PERCENT, enrolledAt,
      enrollment: createCourseEnrollment({
        enrollmentId: `enr-${learnerId}-${courseId}`, courseId, profile: PROFILE, modules, policy: progression,
        units: course.lessons.map((lesson, index) => lessonFile(course, lesson, index).lesson),
        display: { title: course.title }, schedule: { daysOfWeek: MEETS[courseId] }, today: start,
      }),
    };
  });
  const program = LEARNERS[role]
    ? validateBookLogEnrollment({ programId: 'book-log', subject: 'english', title: 'Reading', obligation: { metric: 'pages', quantity: LEARNERS[role].pages, per: 'day' } })
    : validateStoryTimeEnrollment({ programId: 'story-time', target: 2, subject: 'english', title: 'Story time' });
  if (program.errors.length) throw new Error(`School demo plan: ${program.errors.join('; ')}`);
  await assignments.put({ learnerId, courses, units: [], programs: [program.enrollment], assignedBy: PEOPLE.teacher1, updatedAt: enrolledAt });
}

/** Bring a folder of one-list-per-day files up to date. */
function writeDays({ folder, planned, ledger, kind, idOf, keep, read = rows => rows, write = (_day, rows) => rows }) {
  const dates = new Set([...planned.keys(), ...listFiles(folder).filter(file => file.endsWith('.yml')).map(file => path.basename(file, '.yml'))]);
  for (const day of [...dates].sort()) {
    const file = path.join(folder, `${day}.yml`);
    const rows = ledger.rows(kind, read(readYaml(file)) ?? [], planned.get(day) ?? [], { idOf, keep });
    ledger.list(file, rows, write(day, rows));
  }
}

/** Units a learner already has a session for that this seeder did not write. */
function visitorUnits(folder) {
  const units = new Set();
  for (const file of listFiles(folder)) {
    if (!file.endsWith('.yml') || path.basename(file).startsWith(DEMO)) continue;
    const created = readYaml(file)?.events?.[0];
    if (created) units.add(`${created.learnerId}:${created.unitId}`);
  }
  return units;
}

export async function seedSchool({ dataDir, mediaDir, today, now, seed = 'demo', timeZone = 'UTC', users = [], dryRun = false }) {
  const household = (...parts) => path.join(dataDir, 'household', ...parts);
  const names = new Map(users.map(user => [user.id, user.name]));
  const present = role => !users.length || names.has(PEOPLE[role]);
  const roles = Object.keys(LEARNERS).filter(present);
  const preschoolers = ['preschooler1'].filter(present);
  const everyone = [...roles, ...preschoolers];
  const stamp = (day, minute) => localToIso(localStamp(day, minute), timeZone);
  const until = now ? new Date(now).toISOString() : stamp(today, 21 * 60);

  const days = historyDates(today);
  const start = days[0];
  const termStart = days.find(day => weekday(day) === 1);

  const work = Object.fromEntries(roles.map(role => [role, planLearner({ role, days, today, seed })
    .map(entry => ({ entry, ...tellWork({ entry, learnerId: PEOPLE[role], stamp, now: until }) }))
    .filter(({ events }) => events.length)]));
  const allWork = Object.values(work).flat();
  const counts = {
    courses: COURSES.length,
    lessons: COURSES.reduce((total, course) => total + course.lessons.length, 0),
    learners: everyone.length,
    sessions: allWork.length,
    returned: allWork.filter(({ entry }) => entry.returned).length,
    waitingForReview: allWork.filter(({ review }) => review).length,
    attempts: allWork.reduce((total, { attempts }) => total + attempts.length, 0),
  };
  if (dryRun) return counts;

  const ledger = new Ledger(household('school', 'runtime', 'demo-seed.json'), dataDir);
  const options = { configService: { getHouseholdPath: relative => household(relative) }, logger: noLogs };
  const stores = {
    artifacts: new YamlIssuedArtifactStore(options),
    documents: new YamlPrintDocumentRepository({ directory: household('school', 'artifacts', 'print') }),
  };
  const assignments = new YamlAssignmentStore(options);
  const onceFile = (file, write) => ledger.once(`once:${path.relative(dataDir, file)}`, () => fs.existsSync(file), () => write(file));

  await onceFile(household('school', 'school.yml'), file => writeSettings(file, {
    teachers: ['teacher1', 'teacher2'].filter(present).map(role => PEOPLE[role]), learners: everyone.map(role => PEOPLE[role]),
  }));
  for (const course of COURSES) {
    const folder = `content/school/${course.subject}/${course.id}`;
    ledger.put(`${folder}/_index.yml`, dump(courseIndexFile(course)));
    course.lessons.forEach((lesson, index) => ledger.put(`${folder}/${lesson.file}.yml`, dump(lessonFile(course, lesson, index))));
    await onceFile(household('school', 'plans', 'syllabi', `${course.id}.yml`), file => writeText(file, dump({
      schema: 'school.syllabus/v1', syllabusId: course.id, title: course.title, courseId: course.id,
      profile: PROFILE, passing: PASS_PERCENT, schedule: { daysOfWeek: MEETS[course.id] },
    })));
  }
  if (mediaDir) counts.posters = await writePosters(mediaDir);
  await writeTerm({ periodStore: new YamlAcademicPeriodStore(options), ledger, termStart, stamp });
  for (const role of everyone) {
    await onceFile(household('school', 'plans', 'learners', `${PEOPLE[role]}.yml`), () => writePlan({ role, assignments, start, stamp }));
  }
  for (const [key, [title, author, publishedYear, pageCount]] of Object.entries(BOOKS)) {
    await onceFile(household('books', `${isbnOf(key)}.yml`), (file) => {
      const book = createBookRecord({ source: MANUAL_SOURCE, isbn13: isbnOf(key), title, authors: [author], publishedYear, pageCount, language: 'en' });
      writeText(file, dump({ ...structuredClone(book), cachedAt: stamp(start, 5 * 60) }));
    });
  }

  // Quizzes. `frozen` holds the ones a visitor has taken further or removed.
  const taken = visitorUnits(household('school', 'records', 'sessions'));
  const frozen = new Set();
  const sessionFolder = 'household/school/records/sessions';
  const reviewFolder = 'household/school/runtime/review';
  const settledDay = dDay(today, 1); // School always works out today and yesterday afresh.
  const recount = new Set();
  const sessionBefore = new Map(Object.entries(ledger.before).filter(([key]) => key.startsWith(`file:${sessionFolder}`)));
  for (const role of roles) {
    const learnerId = PEOPLE[role];
    const byDay = new Map();
    for (const { entry, events, attempts, review } of work[role]) {
      const { sessionId } = entry;
      const relative = `${sessionFolder}/${events[0].at.slice(0, 7)}/${sessionId}.yml`;
      // A visitor did this lesson first, so ours never happens.
      if (!sessionBefore.has(`file:${relative}`) && taken.has(`${learnerId}:${entry.lesson.unitId}`)) continue;
      const text = dump({ schema: 'school.work-session/v1', sessionId, startedAt: events[0].at, events });
      const reviewFile = `${reviewFolder}/${sessionId}.yml`;
      const settled = ledger.before[`file:${reviewFile}`] !== undefined
        && !ledger.untouched(`file:${reviewFile}`, readText(path.join(dataDir, reviewFile)) ?? '');
      if (settled) ledger.carry(`file:${relative}`);
      if (settled || !ledger.put(relative, text)) {
        frozen.add(sessionId);
        continue;
      }
      if (review) ledger.put(reviewFile, dump(review));
      for (const attempt of attempts) {
        const day = attempt.at.slice(0, 10); // School files answers by UTC day.
        byDay.set(day, [...(byDay.get(day) ?? []), attempt]);
      }
      const sheet = `sheet:${sessionId}`;
      ledger.after[sheet] = 1;
      if (events.length > 1 && ledger.before[sheet] === undefined) {
        const artifactId = `${sessionId}-sheet`;
        if (!await stores.artifacts.get(artifactId)) await writeSheet({ entry, learnerId, name: names.get(learnerId) ?? learnerId, artifactId, at: events[1].at, stores });
      } else if (events.length < 2) delete ledger.after[sheet];
    }
    writeDays({
      folder: path.join(dataDir, 'users', learnerId, 'apps', 'school', 'attempts'), planned: byDay, ledger, kind: `attempt-${role}`,
      keep: row => frozen.has(row.sessionId),
    });

    const shelf = household('school', 'records', 'books', `${learnerId}.yml`);
    const readings = planReading({ role, learnerId, days, stamp, now: until });
    const rows = ledger.rows(`reading-${role}`, readYaml(shelf)?.readings ?? [], readings);
    readOn({ shelf: rows, planned: readings, ledger });
    ledger.list(shelf, rows, { schema: 'school.book-log/v2', readings: rows });
  }
  ledger.prune(sessionFolder, frozen);
  ledger.prune(reviewFolder, frozen);

  // Worksheets of quizzes that have left the window.
  const gone = Object.keys(ledger.before).filter(key => key.startsWith('sheet:') && ledger.after[key] === undefined).map(key => key.slice(6));
  const leaving = gone.filter(id => !frozen.has(id) && !Object.keys(ledger.after).some(key => key.startsWith('file:') && key.endsWith(`/${id}.yml`)));
  for (const id of gone.filter(entry => !leaving.includes(entry))) ledger.carry(`sheet:${id}`);
  if (leaving.length) {
    const parts = new Set(leaving.flatMap(id => [`${id}-sheet.yml`, `ws-${id}`]));
    for (const folder of ['issued', 'print/documents']) {
      const root = household('school', 'artifacts', folder);
      for (const file of listFiles(root)) if (path.relative(root, file).split(path.sep).some(part => parts.has(part))) fs.unlinkSync(file);
    }
  }

  // School keeps a summary of older days. Drop it when one of them changed; it is worked out again when asked for.
  for (const key of new Set([...sessionBefore.keys(), ...Object.keys(ledger.after).filter(name => name.startsWith(`file:${sessionFolder}`))])) {
    const [, day, role] = /demo-(\d{4}-\d{2}-\d{2})-.*-(learner\d)(?:-2)?\.yml$/.exec(key) ?? [];
    if (day >= termStart && day < settledDay && sessionBefore.get(key) !== ledger.after[key]) recount.add(role);
  }
  for (const role of recount) {
    const summary = household('school', 'records', 'verdicts', PEOPLE[role], `${TERM_ID}.yml`);
    if (fs.existsSync(summary)) fs.unlinkSync(summary);
  }

  for (const role of preschoolers) {
    const planned = new Map(days.map((day) => {
      const script = scriptDay(day);
      return [day, [8 * 60, 19 * 60].slice(0, LAZY_DAYS.includes(script) ? 1 : 2).map((minute, at) => {
        const story = (script * 2 + at) % STORIES.length;
        return {
          at: stamp(day, minute + (script * 5) % 20), contentId: `story:${DEMO}${story + 1}`, title: STORIES[story],
          tagUid: null, location: null, pickId: `${DEMO}story-${role}-${day}-${at + 1}`,
        };
      }).filter(read => read.at <= until)];
    }));
    writeDays({
      folder: household('school', 'records', 'reading', PEOPLE[role]), planned, ledger, kind: 'story', idOf: read => read?.pickId,
      read: file => file?.reads, write: (studyDay, reads) => ({ learnerId: PEOPLE[role], studyDay, reads }),
    });
  }

  const notesFile = household('school', 'records', 'teacher-notes.yml');
  const notes = days.flatMap(day => NOTES.filter(([role, script]) => roles.includes(role) && script === scriptDay(day)).map(([role, , note]) => ({
    id: `${DEMO}note-${day}`, at: stamp(day, 15 * 60 + 30), from: PEOPLE.teacher1, learnerId: PEOPLE[role], note,
  }))).filter(note => note.at <= until);
  const entries = ledger.rows('note', readYaml(notesFile)?.entries ?? [], notes);
  ledger.list(notesFile, entries, { entries });

  // One goal each: the first new lesson of the main course, by the end of next week.
  const goalsFile = household('school', 'plans', 'milestones.yml');
  const goals = readYaml(goalsFile) ?? {};
  const milestones = ledger.rows('goal', goals.milestones ?? [], roles.map((role) => {
    const course = fileOf(LEARNERS[role].courses[0]);
    const goal = course.lessons[MEETS[course.id].length * SCRIPT_DAYS / 7];
    return { id: `${DEMO}goal-${role}`, learnerId: PEOPLE[role], courseId: course.id, unitId: goal.unitId, dueBy: shiftDate(today, 12 - weekday(today)), label: `Reach "${goal.title}"` };
  }));
  ledger.list(goalsFile, milestones, { ...goals, milestones, history: goals.history ?? [] });

  ledger.save();
  counts.written = ledger.writes;
  return counts;
}
