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
  const privateAssets = createArtwork(join(rootDir, '.private-assets'));
  const released = createArtwork(join(rootDir, '.released-assets'));
  function protectedFiles(directory) {
    const files = createArtwork(join(rootDir, directory));
    return {
      ...files,
      async store(bytes) {
        const id = await files.store(bytes);
        await privateAssets.mark(id);
        return id;
      },
    };
  }
  const lessons = createLessonService({
    release: async (publication) => {
      for (const b of publication.beats)
        for (const src of [b.narration, b.with?.src]) {
          const id = /^\/api\/v1\/learning\/images\/(?:voice\/)?([a-f0-9]{40})$/.exec(src)?.[1];
          if (id) await released.mark(id);
        }
    },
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
    images: imageRouter(artwork, cards, async (req, id, use) => {
      if (!/^[a-f0-9]{40}$/.test(id)) return false;
      const actor = actorFor(req);
      if ((await released.load(id)) || !(await privateAssets.load(id))) return 'public';
      if (canPublish(actor)) return 'private';
      if (!actor?.id || actor.foreign || !req.query.draft) return false;
      const src = '/api/v1/learning/images/' + (use === 'voice' ? 'voice/' : '') + id;
      return (await lessons.workflow.canReadAsset(req.query.draft, actor, use, src)) ? 'private' : null;
    }),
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
