import path from 'node:path';
import { load, JSON_SCHEMA } from 'js-yaml';
import {
  readDirectory,
  readTextFromPath,
  resolveRealPathStrict,
  fileExists,
  readBinary,
} from '#system/utils/FileIO.mjs';
import { fileURLToPath } from 'node:url';
import { loadCourse, safePath } from '../../domain/guidedLesson/course.mjs';
import { withJudgeConfig } from '../../domain/guidedLesson/judgeProfile.mjs';

// The judge profiles and topic words the module ships, used when the content
// tree has none by that name.
const SEEDS = fileURLToPath(new URL('../../../seeds/', import.meta.url));

export function guidedCatalog(dataDir) {
  const base = path.join(dataDir, 'content/school/learning-catalog');
  function file(folder, id, ext) {
    const root = path.join(resolveRealPathStrict(base), folder);
    const location = resolveRealPathStrict(path.join(root, safePath(id) + ext));
    if (!location.startsWith(root + path.sep)) throw Error('Invalid course location');
    return location;
  }
  const yaml = (folder, id) => load(readTextFromPath(file(folder, id, '.yml')), { schema: JSON_SCHEMA });
  return {
    listCourseIds() {
      try {
        return readDirectory(path.join(base, 'guided-courses')).filter(name => /^[a-zA-Z0-9_-]+\.yml$/.test(name))
          .map(name => name.slice(0, -4));
      } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
      }
    },
    readCourse(id) {
      const course = yaml('guided-courses', id);
      if (course.id !== id) throw Error('Invalid course');
      const result = loadCourse({
        course,
        lessons: course.lessons.map(({ lessonId }) => yaml('guided-lessons', lessonId)),
      });
      if (result.structuralOnly) throw Error('Course unavailable');
      const config = (folder) => (name) => {
        const own = path.join(base, folder, safePath(name) + '.yml');
        if (fileExists(own)) return yaml(folder, name);
        const seed = path.join(SEEDS, folder, safePath(name) + '.yml');
        return fileExists(seed) ? load(readTextFromPath(seed), { schema: JSON_SCHEMA }) : null;
      };
      return withJudgeConfig(result, { profile: config('judge-profiles'), topic: config('guided-topics') });
    },
    media(course) {
      return [...new Set(course.journey.map((t) => t.media).filter(Boolean))].filter(
        (id) =>
          fileExists(path.join(base, 'guided-media', safePath(id) + '.mp3')) &&
          fileExists(file('guided-media', id, '.mp3')),
      );
    },
    track: (id) => readBinary(file('guided-media', id, '.mp3')),
  };
}
