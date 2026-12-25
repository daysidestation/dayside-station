/**
 * The named moments a retake can start from, as written in content/moments.yml,
 * and what has to be true in the household before one of them is used.
 *
 * Every story below is already told by the ordinary demo. Its check reads the
 * household that was just made and says in facts where the story stands.
 */
import fs from 'node:fs';
import path from 'node:path';
import { reduceSession } from '../../../__app_modules/learning/school/server/domain/sessions/sessionEvents.mjs';
import { choreRef } from '../../../__app_modules/money/economy/server/domain/market/chores.mjs';
import { practiceKeyOfScore } from '../../../__app_modules/learning/piano/portable/music/practiceKey.mjs';
import { readContent } from './content.mjs';
import { PEOPLE } from './household/people.mjs';
import { shiftDate } from './random.mjs';
import { COURSES, onScreen } from './school-courses.mjs';
import { readYaml } from './retakeFolder.mjs';

const listOf = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder, { recursive: true }).map((name) => path.join(folder, name)).filter((file) => file.endsWith('.yml')) : []);
const weekdayOf = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function ride({ dataDir, today }) {
  const { mainRider: { user } } = readContent('fitness/people');
  const monday = shiftDate(today, -((weekdayOf(today) + 6) % 7));
  const days = Array.from({ length: 7 }, (_, index) => shiftDate(monday, index));
  const rides = days.flatMap((day) => listOf(path.join(dataDir, 'household/fitness/log', day))).filter((file) => readYaml(file).participants?.[user]);
  return {
    facts: { ridesThisWeek: rides.length }, ready: rides.length === 2,
    otherwise: 'Popeye\'s first two rides of the week are on Monday morning. On a Monday, this works from a quarter to nine.',
  };
}

function piano({ dataDir }) {
  const { practice } = readContent('piano/practice');
  const { nextLesson, piece } = practice.find((entry) => entry.nextLesson);
  const { main } = readContent('piano/players');
  const [score] = listOf(path.join(dataDir, 'users', main, 'apps/piano/practice')).filter((file) => file.includes(practiceKeyOfScore(piece)));
  const coach = score && readYaml(score).learnCoach.summary;
  const facts = coach && { learned: coach.passages.filter(({ silver }) => silver).map(({ id }) => id), next: coach.nextPassageId };
  return { facts, ready: same(facts, { learned: ['passage-1', 'passage-2'], next: nextLesson }), otherwise: 'The Minuet in G did not come out half learned today.' };
}

function quiz({ dataDir }) {
  const { learners } = readContent('school/people');
  const { id, person, returnedScreenQuiz } = learners.find((learner) => learner.returnedScreenQuiz);
  const course = COURSES.find((entry) => entry.id === returnedScreenQuiz.course);
  const inCourse = ({ unitId }) => course.lessons.some((lesson) => lesson.unitId === unitId);
  const sessions = listOf(path.join(dataDir, 'household/school/records/sessions')).map((file) => reduceSession(readYaml(file).events)).filter((session) => session.learnerId === person && inCourse(session));
  const tried = new Set(sessions.map(({ remediationOf }) => remediationOf));
  const returned = sessions.filter((session) => session.outcome?.result === 'needs_remediation' && !tried.has(session.sessionId));
  const missed = returned[0]?.missedItemIds;
  const code = readContent('school/codes').find(({ learner }) => learner === id).codes[course.subject];
  return {
    facts: { returned: returned.length, missed }, ready: returned.length === 1 && same(missed, returnedScreenQuiz.missed) && Boolean(code),
    hint: `The code is ${code}.`, otherwise: 'No quiz is waiting for another try.',
  };
}

/** Mickey has a lesson to print today. Which one, and so its code, depends on the weekday. */
function worksheet({ dataDir, today }) {
  const { learners } = readContent('school/people');
  const { id, person } = learners.find((learner) => learner.unreadableAnswer);
  const { codes } = readContent('school/codes').find(({ learner }) => learner === id);
  const sessions = listOf(path.join(dataDir, 'household/school/records/sessions')).map((file) => reduceSession(readYaml(file).events)).filter((session) => session.learnerId === person);
  const free = COURSES.filter((course) => {
    const mine = sessions.filter(({ unitId }) => course.lessons.some((lesson) => lesson.unitId === unitId));
    return !onScreen(course) && mine.length && !mine.some((session) => session.studyDay === today || !session.outcome);
  });
  const code = codes[free[0]?.subject];
  return { facts: { toPrint: free.length }, ready: Boolean(code), hint: `The code is ${code}.`, otherwise: 'Mickey has no worksheet to print today.' };
}

function episode({ dataDir, mediaDir }) {
  const episodes = readContent('media/episodes');
  const memory = path.join(dataDir, 'household/media/memory/files.yml');
  const places = fs.existsSync(memory) ? readYaml(memory) : {};
  const facts = episodes.map(({ file }) => {
    const place = places[`files:${file}`];
    if (!fs.existsSync(path.join(mediaDir, file))) return 'missing';
    if (!place) return 'new';
    return place.completedAt ? 'finished' : 'paused';
  });
  return { facts, ready: same(facts, ['finished', 'paused', 'new']), otherwise: 'Slow Seasons could not be made, so there is nothing to go on with.' };
}

/** Robin's daily job is still to do, and one job of somebody else already waits. */
function jobs({ dataDir, today }) {
  const read = (relative) => { const file = path.join(dataDir, 'household', relative); return fs.existsSync(file) ? readYaml(file) : null; };
  const chore = read('economy/config.yml')?.market.chores?.find(({ id, days }) => id === 'wash-pots' && !days);
  const records = Object.values(read('apps/economy/market/state/approvals.yml') ?? {});
  const facts = {
    job: chore?.title, state: records.find(({ id }) => id === choreRef('wash-pots', PEOPLE.giver, today))?.state ?? 'to-do',
    waiting: records.filter(({ state }) => state === 'pending').map(({ title }) => title),
  };
  return { facts, ready: Boolean(facts.job) && facts.state === 'to-do' && facts.waiting.length === 1, otherwise: 'Today\'s jobs could not be made.' };
}

const nothingToCheck = () => ({ facts: {}, ready: true });
const STARTS = { 'new-household': nothingToCheck, established: nothingToCheck, ride, piano, quiz, worksheet, episode, jobs };

/** Every moment, checked for mistakes in the file. */
export function readMoments(moments = readContent('moments')) {
  const people = Object.values(PEOPLE);
  const ids = new Set();
  for (const { id, title, who, open, next, start, needs = [] } of moments) {
    const wrong = !/^[a-z][a-z0-9-]*$/.test(id) || ids.has(id) ? 'id' : !title ? 'title' : !people.includes(who) ? 'who' : !/^\/\S+$/.test(open) ? 'open'
      : !next ? 'next' : !Object.hasOwn(STARTS, start) ? 'start' : !needs.every((name) => name === 'ffmpeg') ? 'needs' : null;
    if (wrong) throw new Error(`moments.yml: "${id}" has a wrong ${wrong}.`);
    ids.add(id);
  }
  return moments;
}

/** Where the moment's story stands in a household: `{ facts, ready, hint, otherwise }`. */
export const storyOf = ({ start }, household) => STARTS[start](household);
