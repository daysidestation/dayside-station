import path from 'node:path';
import { readTextFromPath, fileExists, resolveRealPathStrict } from '../../../../__backend/src/0_system/utils/FileIO.mjs';
import { createHash } from 'node:crypto';
import { load, JSON_SCHEMA } from 'js-yaml';
import { fileURLToPath } from 'node:url';
import { loadCourse, safePath } from '../server/domain/guidedLesson/course.mjs';
import { withJudgeConfig } from '../server/domain/guidedLesson/judgeProfile.mjs';

const SEEDS = fileURLToPath(new URL('../seeds/', import.meta.url));

const read = (file) => load(readTextFromPath(file), { schema: JSON_SCHEMA });
const catalog = (root) => path.resolve(root, 'content/school/learning-catalog');
function fileAt(root, folder, key) {
  const base = resolveRealPathStrict(catalog(root));
  const file = resolveRealPathStrict(path.join(base, folder, safePath(key) + '.yml'));
  if (!file.startsWith(path.join(base, folder) + path.sep)) throw new Error('Invalid course path');
  return file;
}
function resolve(root, data) {
  if (data.schema === 'school.guided-lesson/v1') {
    return loadCourse({
      course: {
        schema: 'school.guided-course/v1',
        id: 'standalone',
        title: data.title,
        lessons: [{ lessonId: data.id, opensOn: '1970-01-01' }],
      },
      lessons: [data],
    });
  }
  const lessons = data.lessons.map((ref) => read(fileAt(root, 'guided-lessons', ref.lessonId)));
  return loadCourse({ course: data, lessons });
}
/** A config file the module ships (seeds/<folder>/<name>.yml), or null. */
function readSeed(folder, name) {
  const seed = path.join(SEEDS, folder, safePath(name) + '.yml');
  return fileExists(seed) ? read(seed) : null;
}
/** A config file: the data tree's own, else the one the module ships. */
function readConfig(root, folder, name) {
  const own = path.join(catalog(root), folder, safePath(name) + '.yml');
  return fileExists(own) ? read(fileAt(root, folder, name)) : readSeed(folder, name);
}
export const readSeedJudgeProfile = (id) => readSeed('judge-profiles', id);
export const readJudgeProfile = (root, id) => readConfig(root, 'judge-profiles', id);
/** A topic's words: the data tree's guided-topics/<name>.yml, else the seed. */
export const readTopicText = (root, name) => readConfig(root, 'guided-topics', name);
/** The shipped judge profiles and topic words, as a course read from the catalog gets them. */
export const seedConfig = Object.freeze({
  profile: readSeedJudgeProfile,
  topic: (name) => readSeed('guided-topics', name),
});
export function readCourse(root, key) {
  const course = resolve(root, read(fileAt(root, 'guided-courses', key)));
  if (course.id !== key || course.structuralOnly) throw new Error('Course unavailable');
  return withJudgeConfig(course, {
    profile: (id) => readConfig(root, 'judge-profiles', id),
    topic: (name) => readConfig(root, 'guided-topics', name),
  });
}

export async function main([command, key, ...args], write = console.log) {
  if (!key || !['validate', 'preview', 'media'].includes(command)) {
    write(
      'guided-lesson validate|preview|media <file|course> [--data-dir DIR] [--skill ID] [--rung ID] [--seed N]',
    );
    return command === '--help' ? 0 : 2;
  }
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const root = option('--data-dir') ?? process.env.DAYLIGHT_DATA_PATH ?? '.';
  const file = key.endsWith('.yml')
    ? key
    : fileAt(root, key.includes('/') ? 'guided-lessons' : 'guided-courses', key);
  const course = resolve(root, read(file));
  const items = course.steps.flatMap((step) =>
    (step.items ?? []).map((item) => ({
      ...item,
      skill: step.id,
      hints: item.hints ?? [step.rule, item.ask ?? step.ask],
    })),
  );
  const tracks = [...new Set(course.journey.map((t) => t.media).filter(Boolean))];
  const pending = tracks.filter(
    (key) => !fileExists(path.join(catalog(root), 'guided-media', key + '.mp3')),
  );
  const pages = {};
  for (const { location: l } of course.journey) {
    const key = l.book + ' ' + l.page;
    pages[key] = (pages[key] ?? 0) + 1;
  }
  let result = {
    status: 'OK',
    structuralOnly: course.structuralOnly,
    skills: course.steps.length,
    items: items.length,
    targets: course.journey.length,
    pages,
    pending,
  };
  if (command === 'media') {
    // Author inventory only. Playback still requires a server grant.
    const texts = new Set(
      course.journey
        .flatMap((t) => [t.gloss, t.ask, ...t.prompt])
        .filter((v) => typeof v === 'string' && /[.!?]$/.test(v)),
    );
    const segments = [...texts]
      .filter((text) => !(/[가-힣]/.test(text) && /[a-z]/i.test(text)))
      .map((text) => ({ language: /[가-힣]/.test(text) ? 'ko' : 'en', text }));
    result = { tracks, pending, segments };
  }
  if (command === 'preview') {
    if (course.structuralOnly) throw new Error('Validation only');
    const seed = option('--seed') ?? '0',
      skill = option('--skill'),
      rung = option('--rung');
    const sortKey = (i) =>
      createHash('sha256')
        .update(JSON.stringify([seed, i.skill, i.id]))
        .digest('hex');
    result = items
      .filter(
        (i) =>
          (!skill || i.skill === skill) && (!['recognize', 'learn'].includes(rung) || i.decoys?.length),
      )
      .sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  }
  write(JSON.stringify(result));
  return 0;
}
