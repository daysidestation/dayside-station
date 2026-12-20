import { createCardCapture, wave } from './adapters/CardCapture.mjs';
import { createImportCards } from './application/ImportCards.mjs';
import { join } from 'node:path';
import { createAssignedRooms } from './application/RunRoom.mjs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { RoomRepository } from './adapters/RoomRepository.mjs';
import { createLessonLaunch } from './application/LaunchLesson.mjs';
import { roomRouter } from './api/rooms.mjs';
import { LessonRepository } from './adapters/LessonRepository.mjs';
import { createLessonService, canPublish } from './application/PublishLesson.mjs';
import { createArtwork } from './adapters/Artwork.mjs';
import { createArtworkService } from './application/Artwork.mjs';
import { imageRouter, lessonRouter } from './api/lessons.mjs';

export function createLearning({
  rootDir,
  lessonSheets,
  ai,
  providers,
  snapshotPolicy,
  reportFailure,
  actorFor = () => null,
}) {
  const lessons = createLessonService({
    repository: new LessonRepository(rootDir),
    fingerprint: (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex'),
    providers,
    snapshotPolicy,
    reportFailure,
  });
  // Separate storage keeps assigned attempts unreachable through family or QR routes.
  const assignedRooms = (evidence) =>
    createAssignedRooms({
      evidence,
      openReference: lessons.openReference,
      repository: new RoomRepository(join(rootDir, '.assigned')),
      newId: () => 'la_' + randomBytes(20).toString('hex'),
      clock: Date.now,
    });
  const artwork = createArtworkService(createArtwork(join(rootDir, '.images')));
  const cards = createImportCards({
    wave,
    voiceFiles: createArtwork(join(rootDir, '.voice')),
    capture: createCardCapture(lessonSheets, ai),
    render: lessonSheets?.render,
    privateImages: createArtwork(join(rootDir, '.scans')),
    artwork,
    newId: randomUUID,
  });
  return {
    cards,
    artwork,
    lessons,
    rootDir,
    assignedRooms,
    images: imageRouter(artwork, cards),
    router: lessonRouter({ cards, artwork, lessons, actorFor, canPublish }),
  };
}

export {
  scriptureProvider,
  plexProvider,
  wikipediaProvider,
} from './adapters/ReferenceProviders.mjs';

export function installRooms({ learning, actorFor, logger, ...ports }) {
  const rooms = createLessonLaunch({
    ...ports,
    lessons: learning.lessons,
    storage: new RoomRepository(learning.rootDir),
    digest: (value) => createHash('sha256').update(value).digest('hex'),
    secret: randomUUID,
    now: () => Date.now(),
  });
  return { ...rooms, router: roomRouter({ rooms, actorFor, logger }) };
}
