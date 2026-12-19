import path from 'node:path';
import { readTextFromPath, fileExists, resolveRealPathStrict } from '../../../../__backend/src/0_system/utils/FileIO.mjs';
import { createHash } from 'node:crypto';
import { load, JSON_SCHEMA } from 'js-yaml';
import { fileURLToPath } from 'node:url';
import { loadCourse, safePath } from '../server/domain/guidedLesson/course.mjs';
import { withJudgeProfiles } from '../server/domain/guidedLesson/judgeProfile.mjs';

const SEED_PROFILES = fileURLToPath(new URL('../seeds/judge-profiles/', import.meta.url));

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
/** A judge profile the module ships (seeds/judge-profiles), or null. */
export function readSeedJudgeProfile(id) {
  const seed = path.join(SEED_PROFILES, safePath(id) + '.yml');
  return fileExists(seed) ? read(seed) : null;
}
/** A judge profile: the data tree's own, else the one the module ships. */
export function readJudgeProfile(root, id) {
  const own = path.join(catalog(root), 'judge-profiles', safePath(id) + '.yml');
  return fileExists(own) ? read(fileAt(root, 'judge-profiles', id)) : readSeedJudgeProfile(id);
}
export function readCourse(root, key) {
  const course = resolve(root, read(fileAt(root, 'guided-courses', key)));
  if (course.id !== key || course.structuralOnly) throw new Error('Course unavailable');
  return withJudgeProfiles(course, (id) => readJudgeProfile(root, id));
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
