import path from 'node:path';
import { load, JSON_SCHEMA } from 'js-yaml';
import {
  readTextFromPath,
  resolveRealPathStrict,
  fileExists,
  readBinary,
} from '#system/utils/FileIO.mjs';
import { fileURLToPath } from 'node:url';
import { loadCourse, safePath } from '../../domain/guidedLesson/course.mjs';
import { withJudgeProfiles } from '../../domain/guidedLesson/judgeProfile.mjs';

// The judge profiles the module ships, used when the content tree has none by that id.
const SEED_PROFILES = fileURLToPath(new URL('../../../seeds/judge-profiles/', import.meta.url));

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
    readCourse(id) {
      const course = yaml('guided-courses', id);
      if (course.id !== id) throw Error('Invalid course');
      const result = loadCourse({
        course,
        lessons: course.lessons.map(({ lessonId }) => yaml('guided-lessons', lessonId)),
      });
      if (result.structuralOnly) throw Error('Course unavailable');
      return withJudgeProfiles(result, (profileId) => {
        const own = path.join(base, 'judge-profiles', safePath(profileId) + '.yml');
        if (fileExists(own)) return yaml('judge-profiles', profileId);
        const seed = path.join(SEED_PROFILES, safePath(profileId) + '.yml');
        return fileExists(seed) ? load(readTextFromPath(seed), { schema: JSON_SCHEMA }) : null;
      });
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
