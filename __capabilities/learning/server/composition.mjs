import { createHash, randomUUID } from 'node:crypto';
import { RoomRepository } from './adapters/RoomRepository.mjs';
import { createLessonLaunch } from './application/LaunchLesson.mjs';
import { roomRouter } from './api/rooms.mjs';
import { LessonRepository } from './adapters/LessonRepository.mjs';
import { createLessonService, canPublish } from './application/PublishLesson.mjs';
import { lessonRouter } from './api/lessons.mjs';

export function createLearning({ rootDir, providers, snapshotPolicy, reportFailure, actorFor = () => null }) {
  const lessons = createLessonService({
    repository: new LessonRepository(rootDir),
    fingerprint: value => createHash('sha256').update(JSON.stringify(value)).digest('hex'),
    providers, snapshotPolicy, reportFailure,
  });
  return { lessons, rootDir, router: lessonRouter({ lessons, actorFor, canPublish }) };
}

export { scriptureProvider, plexProvider, wikipediaProvider } from './adapters/ReferenceProviders.mjs';

export function installRooms({learning,actorFor,logger,...ports}) {
  const rooms = createLessonLaunch({...ports,lessons:learning.lessons,storage:new RoomRepository(learning.rootDir),
    digest:value=>createHash('sha256').update(value).digest('hex'),secret:randomUUID,now:()=>Date.now()});
  return {...rooms,router:roomRouter({rooms,actorFor,logger})};
}
