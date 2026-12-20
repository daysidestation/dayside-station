import { createHash } from 'node:crypto';
import { LessonRepository } from './adapters/LessonRepository.mjs';
import { createLessonService, canPublish } from './application/PublishLesson.mjs';
import { lessonRouter } from './api/lessons.mjs';

export function createLearning({ rootDir, providers, snapshotPolicy, reportFailure, actorFor = () => null }) {
  const lessons = createLessonService({
    repository: new LessonRepository(rootDir),
    fingerprint: value => createHash('sha256').update(JSON.stringify(value)).digest('hex'),
    providers, snapshotPolicy, reportFailure,
  });
  return { lessons, router: lessonRouter({ lessons, actorFor, canPublish }) };
}

export { scriptureProvider, plexProvider, wikipediaProvider } from './adapters/ReferenceProviders.mjs';
