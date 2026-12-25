/** The moments themselves, and that starting one twice starts from the same place. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_ID_FILE } from '../../../__backend/src/0_system/config/demoHousehold.mjs';
import { makeHousehold } from '../../../tools/config/demo-moments.mjs';
import { readMoments, storyOf } from '../../../tools/config/demo/moments.mjs';
import { snapshotTree } from '../../_lib/demoHousehold.mjs';
import { describeHousehold, unexplained } from '../../_lib/demoRetake.mjs';

const TEMPLATE = fileURLToPath(new URL('../../../__docs/configuration/demo/data', import.meta.url));
const ZONE = 'America/New_York';
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const moments = readMoments();
const named = (id) => moments.find((moment) => moment.id === id);
/** Winter time in New York. In 2027 so that all of the four weeks lie after the piano coach's first review day, 2026-12-08. */
const at = (time) => new Date(`${time}:00-05:00`);

let work; let homes; let firstMedia;
const PAPERS = 'newsreporter/';
const mediaFiles = () => Object.entries(snapshotTree(path.join(work, 'media'))).map(([name, bytes]) => [name, {
  print: createHash('sha256').update(bytes).digest('hex'), ...(name.startsWith(PAPERS) ? {} : { written: fs.statSync(path.join(work, 'media', name)).mtimeMs }),
}]);
const make = async (name, id, now) => {
  const folder = path.join(work, name);
  const story = await makeHousehold({ moment: named(id), folder, mediaDir: path.join(work, 'media'), template: TEMPLATE, now });
  return { folder, now, story };
};
const storyAt = (id, { folder, now }) => storyOf(named(id), {
  dataDir: folder, mediaDir: path.join(work, 'media'), today: new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE }).format(now),
});

beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-moments-'));
  homes = {};
  for (const [name, time] of Object.entries({
    first: '2027-02-16T17:12', again: '2027-02-16T17:12', later: '2027-02-16T17:20', // a Tuesday
    evening: '2027-02-16T23:50', night: '2027-02-17T00:10',
    saturday: '2027-02-20T10:00', sunday: '2027-02-21T23:50', monday: '2027-02-22T00:10', mondayMorning: '2027-02-22T08:50',
  })) {
    homes[name] = await make(name, 'ordinary-day', at(time));
    firstMedia ??= mediaFiles();
  }
}, 600_000);
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

describe('the list of moments', () => {
  it('has a new household, the ordinary demo and each story', () => {
    expect(moments.map(({ start }) => start)).toEqual(['new-household', 'established', 'ride', 'piano', 'quiz', 'worksheet', 'episode', 'jobs']);
  });
  it.each([
    ['id', { id: 'No Spaces' }], ['who', { who: 'nobody' }], ['open', { open: 'https://example.com' }], ['start', { start: 'constructor' }], ['next', { next: '' }], ['needs', { needs: ['sh'] }],
  ])('is refused with a wrong %s', (field, change) => {
    expect(() => readMoments([{ ...moments[0], ...change }])).toThrow(`wrong ${field}`);
    expect(() => readMoments([moments[0], moments[0]])).toThrow('wrong id');
  });
});

describe('what each moment starts from', () => {
  const expected = {
    'popeye-one-ride-short': { ridesThisWeek: 2 },
    'piano-passage-unfinished': { learned: ['passage-1', 'passage-2'], next: 'passage-3' },
    'quiz-sent-back': { returned: 1, missed: ['q2', 'q5'] },
    'saturday-jobs': { job: 'Wash the pots', state: 'to-do', waiting: ['Feed the cat'] },
  };
  it.each(Object.keys(expected))('%s is at the same point on every day, on both sides of midnight', (id) => {
    for (const [name, home] of Object.entries(homes)) {
      if (id === 'popeye-one-ride-short' && name === 'monday') continue; // see below
      expect(storyAt(id, home), name).toMatchObject({ ready: true, facts: expected[id] });
    }
  });
  it.runIf(hasFfmpeg)('episode-paused has one episode finished, one paused and one new', () => {
    for (const home of Object.values(homes)) expect(storyAt('episode-paused', home)).toMatchObject({ ready: true, facts: ['finished', 'paused', 'new'] });
  });
  it.each([['a Monday', '2027-02-22T20:00'], ['a Wednesday', '2027-02-17T12:00'], ['a Sunday', '2027-02-21T09:00']])('worksheet-to-print has one to print on %s', async (_day, time) => {
    const { story } = await make(`sheet-${time.slice(0, 10)}`, 'worksheet-to-print', at(time));
    expect(story).toMatchObject({ ready: true, hint: expect.stringMatching(/^The code is \d{6}\.$/) });
  }, 120_000);
  it('gives the code that opens the returned quiz', () => {
    for (const home of Object.values(homes)) expect(storyAt('quiz-sent-back', home).hint).toBe('The code is 100004.');
  });
  it('refuses a story that has not happened yet: the week\'s rides are on Monday morning', async () => {
    expect(storyAt('popeye-one-ride-short', homes.monday)).toMatchObject({ ready: false, facts: { ridesThisWeek: 0 } });
    await expect(make('too-early', 'popeye-one-ride-short', at('2027-02-22T07:00'))).rejects.toThrow(/cannot be started now.*Monday morning/);
  }, 60_000);
  it('starts a new household with its people and nothing they have done', async () => {
    const { folder } = await make('new', 'new-household', at('2027-02-16T17:12'));
    expect(fs.readdirSync(path.join(folder, 'users'))).toHaveLength(7);
    for (const gone of ['household/fitness/log', 'household/apps/economy', 'household/school/records', 'users/olive/lifelog']) expect(fs.existsSync(path.join(folder, gone)), gone).toBe(false);
  }, 60_000);
});

/** Files that may differ, and why. Anything else that differs fails the test. */
const RUNNING_CLOCK = [
  [/^system\/demo-seed\/household-id$/, 'every household has its own'],
  [/^household\/apps\/demo\/household-progress\.yml$/, 'how far the generator has got'],
  [/^household\/history\/demo-seed\/piano\.yml$/, 'how far the generator has got'],
  [/^users\/[^/]+\/apps\/health\/meal-templates\.yml$/, 'made at the moment of the start'],
  [/^users\/(olive|popeye)\/lifelog\/fitness\.yml$/, 'today\'s steps so far'],
  [/^household\/home\/saved-readings\.yml$/, 'the latest readings in the house'],
  [/^users\/mickey\/notes\/notebooks\.yml$|^system\/demo-seed\/personal\.json$/, 'a note Mickey writes at a quarter past five'],
];
const ANOTHER_DAY = [
  ...RUNNING_CLOCK,
  [/^system\/demo-seed\/|^household\/school\/runtime\/demo-seed\.json$/, 'fingerprints of what was written'],
  [/^household\/gaming\/log\/chess\/|\/apps\/(chess|checkers|connect-four)\/ladder\.yml$/, 'a ladder counted from the first of the four weeks'],
  [/^household\/apps\/economy\/market\/|^household\/history\/(menu_memory|media-occasions)\.yml$|^household\/media\/memory\/|\/nutrition\/(food_catalog|nutrilist|nutriday)\.yml$/, 'totals over the four weeks'],
  [/^users\/[^/]+\/(life\/reviews\/|lifeplan-metrics\.yml$)/, 'summaries of the four weeks'],
  [/^users\/[^/]+\/apps\/piano\/(practice|attempts\/<0>)\/|^users\/[^/]+\/apps\/piano\/video-progress\.yml$/, 'today\'s practice, not yet played after midnight'],
  [/^users\/[^/]+\/(current\/todoist|lifelog\/calendar)\.yml$|^household\/calendar\/calendar\.yml$/, 'what is still to come, by the day of the week'],
  [/^household\/school\/records\/|^household\/school\/(artifacts|runtime\/review)\/|\/apps\/school\/attempts\//, 'the returned quizzes are always from the last lesson'],
  [/^household\/agendas\/lantern-camp-awards\//, 'the camp awards, always held on the Sunday to come'],
  [/^household\/fitness\/log\/<-1>\//, 'Popeye\'s ride on Sunday evening, told once the week is over'],
  [/\/nutrition\/observations\.yml$/, 'this morning\'s weighing, which waits for its meal'],
  [/^household\/weather\/|^household\/newsreporter\/|^household\/feed\/articles\.yml$/, 'weather and news of that date'],
];
const surprises = (one, other, allowed) => {
  const [a, b] = [one, other].map(({ folder, now }) => describeHousehold(folder, now, ZONE));
  return [...unexplained(a, b), ...unexplained(b, a)].filter(({ file }) => !allowed.some(([pattern]) => pattern.test(file))).map(({ line }) => line.slice(0, 200));
};

it('reuses the pictures, films and sounds that are already there', () => {
  // The newspaper's pages are drawn again, and come out the same. A later day adds its own.
  const now = Object.fromEntries(mediaFiles());
  for (const [name, file] of firstMedia) expect(now[name], name).toEqual(file);
  expect(Object.keys(now).filter((name) => !name.startsWith(PAPERS))).toEqual(firstMedia.map(([name]) => name).filter((name) => !name.startsWith(PAPERS)));
});

describe('the same moment twice', () => {
  it('is the same household, byte for byte, at the same time of the same day, under another id', () => {
    const [first, again] = [homes.first, homes.again].map(({ folder }) => {
      const { [DEMO_ID_FILE]: id, ...rest } = snapshotTree(folder);
      return { id: Buffer.from(id ?? '', 'base64').toString(), rest };
    });
    expect(again.rest).toEqual(first.rest);
    for (const { id } of [first, again]) expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(again.id).not.toBe(first.id);
  });
  it('differs a few minutes later only in what the clock itself moves', () => {
    expect(surprises(homes.first, homes.later, RUNNING_CLOCK)).toEqual([]);
  }, 60_000);
  it.each([['evening', 'night'], ['sunday', 'monday']])('differs across midnight only in what a new day changes: %s, %s', (before, after) => {
    expect(surprises(homes[before], homes[after], ANOTHER_DAY)).toEqual([]);
  }, 60_000);
  it('would notice something else', () => {
    const changed = path.join(work, 'changed');
    fs.cpSync(homes.later.folder, changed, { recursive: true });
    fs.appendFileSync(path.join(changed, 'household/household.yml'), 'surprise: true\n');
    expect(surprises(homes.first, { ...homes.later, folder: changed }, RUNNING_CLOCK)).toEqual(['household/household.yml|/surprise=true']);
  }, 60_000);
});
