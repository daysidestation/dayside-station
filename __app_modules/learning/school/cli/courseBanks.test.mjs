import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dump } from 'js-yaml';
import { checkCourseBanks } from './courseBanks.mjs';
import { main } from './catalog.mjs';

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

const lesson = (overrides = {}) => ({
  schema: 'school.question-bank/v2',
  id: 'science/water-cycle/evaporation/quiz',
  title: 'Evaporation',
  lesson: {
    schema: 'school.unit/v1', unitId: 'water-cycle-evaporation', title: 'Evaporation', subject: 'science',
    courseId: 'water-cycle', sequence: 1, objectives: ['Explain evaporation'],
    bank: 'science/water-cycle/evaporation/quiz', provenance: { source: 'Notes', reviewState: 'draft' },
  },
  items: [{ id: 'q1', type: 'multiple_choice', prompt: 'What makes water evaporate?', answer: 'Heat from the sun', decoys: ['Wind over ice', 'Salt in water', 'Rain on lakes', 'Cold lake beds'] }],
  ...overrides,
});

function course(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'course-banks-'));
  roots.push(root);
  const dir = path.join(root, 'content/school/science/water-cycle');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '_index.yml'), dump({ schema: 'school.course/v2', work: 'water-cycle' }));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), dump(body));
  return { root, dir };
}

const ids = { subject: 'science', course: 'water-cycle' };

describe('checkCourseBanks', () => {
  it('passes a well-formed compact lesson and counts its questions', () => {
    const { dir } = course({ 'evaporation.yml': lesson() });
    expect(checkCourseBanks(dir, ids)).toEqual({ banks: 1, invalid: 0, questions: 1, errors: [] });
  });

  it('reports question errors that catalog validate does not open', () => {
    const bad = lesson();
    bad.items[0].decoys = ['Wind over ice'];
    const { dir } = course({ 'evaporation.yml': bad });
    const result = checkCourseBanks(dir, ids);
    expect(result.errors).toEqual(['evaporation.yml: items[0]: v2 answer pool must contain 5..10 total answers and decoys']);
    expect(result).toMatchObject({ banks: 1, invalid: 1, questions: 0 });
  });

  it('reports the lesson-to-bank seams', () => {
    const bad = lesson();
    Object.assign(bad.lesson, { bank: 'science/water-cycle/other/quiz', subject: 'math', courseId: 'other', unitId: 'a/b' });
    delete bad.lesson.provenance;
    const { dir } = course({ 'evaporation.yml': bad });
    const { errors } = checkCourseBanks(dir, ids);
    expect(errors).toEqual(expect.arrayContaining([
      expect.stringContaining('lesson.bank'), expect.stringContaining('lesson.subject'),
      expect.stringContaining('lesson.courseId'), expect.stringContaining('lesson.unitId'),
      expect.stringContaining('reviewState is missing'),
    ]));
  });

  it('reports duplicate bank ids, ids outside the course, and an empty course', () => {
    const { dir } = course({ 'a.yml': lesson(), 'b.yml': lesson({ id: 'math/other/x/quiz' }), 'c.yml': lesson() });
    const { errors } = checkCourseBanks(dir, ids);
    expect(errors.some((e) => e.startsWith('c.yml: id "science/water-cycle/evaporation/quiz" is also used by a.yml'))).toBe(true);
    expect(errors.some((e) => e.startsWith('b.yml: id "math/other/x/quiz" should start with science/water-cycle/'))).toBe(true);
    expect(checkCourseBanks(course({}).dir, ids).errors).toEqual(['no question banks found in the course folder']);
  });
});

it('rejects a shelf outside the nine subjects', () => {
  const { dir } = course({ 'evaporation.yml': lesson() });
  expect(checkCourseBanks(dir, { subject: 'sciense', course: 'water-cycle' }).errors[0]).toMatch(/"sciense" is not a subject shelf/);
});

describe('school.mjs catalog banks', () => {
  it('exits 0 on a clean course, 1 on errors and 2 on a bad target', async () => {
    const { root } = course({ 'evaporation.yml': lesson() });
    expect(await main(['banks', 'science/water-cycle', '--data-dir', root])).toBe(0);
    const bad = course({ 'evaporation.yml': lesson({ items: [] }) });
    expect(await main(['banks', 'science/water-cycle', '--data-dir', bad.root])).toBe(1);
    expect(await main(['banks', 'science', '--data-dir', root])).toBe(2);
  });
});
