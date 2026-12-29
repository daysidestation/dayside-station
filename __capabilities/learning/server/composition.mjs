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
import { createAssetVisibility } from './application/AssetVisibility.mjs';
import { createArtworkService } from './application/Artwork.mjs';
import { preparationRouter, imageRouter, lessonRouter } from './api/lessons.mjs';

export function createLearning({
  rootDir,
  lessonSheets,
  ai,
  providers,
  snapshotPolicy,
  reportFailure,
  people,
  log,
  actorFor = () => null,
}) {
  const grants = createArtwork(join(rootDir, '.asset-owners'));
  const grantId = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  const assets = createAssetVisibility({
    released: createArtwork(join(rootDir, '.released-assets')),
    legacyPublic: createArtwork(join(rootDir, '.legacy-public-assets')),
    privateAssets: createArtwork(join(rootDir, '.private-assets')),
  });
  const protectedFiles = (directory) =>
    createArtwork(join(rootDir, directory), { beforeStore: assets.reserve });
  const lessons = createLessonService({
    release: assets.release,
    people,
    owns: async (...parts) => !!(await grants.load(grantId(...parts))),
    grant: (...parts) => grants.mark(grantId(...parts)),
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
  const artwork = createArtworkService(protectedFiles('.images'));
  const cards = createImportCards({
    wave,
    voiceFiles: protectedFiles('.voice'),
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
    preparation: preparationRouter({ lessons, actorFor, artwork, cards, log }),
    images: imageRouter(artwork, cards, (req, id, use) =>
      assets.visibility({
        id,
        use,
        draft: req.query.draft,
        actor: actorFor(req),
        canReadDraftAsset: lessons.workflow.canReadAsset,
      }),
    ),
    router: lessonRouter({ cards, artwork, lessons, actorFor, canPublish, log }),
  };
}

export { scriptureProvider, plexProvider, wikipediaProvider } from './adapters/ReferenceProviders.mjs';

export function installRooms({ learning, actorFor, logger, ...ports }) {
  const rooms = createLessonLaunch({
    ...ports,
    log: (event, data) => logger?.info?.(event, data),
    lessons: learning.lessons,
    storage: new RoomRepository(learning.rootDir),
    digest: (value) => createHash('sha256').update(value).digest('hex'),
    secret: randomUUID,
    now: () => Date.now(),
  });
  return { ...rooms, router: roomRouter({ rooms, actorFor, logger }) };
}

export { learningAssetBinding } from './api/lessons.mjs';
