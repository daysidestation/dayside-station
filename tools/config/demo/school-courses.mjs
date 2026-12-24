/**
 * The demo School's courses, read from __docs/configuration/demo/content/school.
 * Course and lesson files there are already in the app's own school.course/v2
 * format, so they are written to the household as they are.
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readContent } from './content.mjs';

const FOLDER = fileURLToPath(new URL('../../../__docs/configuration/demo/content/school/courses/', import.meta.url));
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const COURSES = readContent('school/courses').map(({ folder, posterColor, meets, startsAt }) => {
  const read = file => readContent(`school/courses/${folder}/${file}`);
  const index = read('_index');
  return {
    id: index.work, subject: index.subject, title: index.title, passPercent: index.grading.pass_percent,
    folder, index, posterColor, startsAt, meets: meets.map(day => WEEKDAYS.indexOf(day) + 1),
    lessons: fs.readdirSync(`${FOLDER}${folder}`).filter(name => /^\d.*\.yml$/.test(name)).sort().map((name) => {
      const file = name.slice(0, -'.yml'.length);
      const bank = read(file);
      return { file, bank, bankId: bank.id, unitId: bank.lesson.unitId, title: bank.title, items: bank.items };
    }),
  };
});

/** A course whose questions list their choices is answered on the screen; one with decoys is printed. */
export const onScreen = course => course.lessons[0].items.every(item => item.choices);
