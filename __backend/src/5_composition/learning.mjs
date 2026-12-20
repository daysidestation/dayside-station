import {lessonSheets} from '../../../__capabilities/printable-sheets/server/composition.mjs';
import { createLearning, scriptureProvider, plexProvider, wikipediaProvider }
  from '../../../__capabilities/learning/server/composition.mjs';

export function installLearning({ dataService, peopleDirectory, householdId, contentRegistry, encyclopedia, ai, snapshotPolicy, logger }) {
  return createLearning({
    rootDir: dataService.content.resolveDir('learning/' + encodeURIComponent(householdId)),
    snapshotPolicy, ai, lessonSheets,
    people: () => peopleDirectory.list({ householdId, query:'', includeArchived:false }),
    log:(event,data)=>logger?.info?.(event,data),
    reportFailure: code => logger?.warn?.('learning.reference.failed', { code }),
    actorFor: req => {
      const user = req.user;
      if (!user?.sub) return null;
      return { id: user.sub, foreign:user.hid!==householdId, roles: user.hid === householdId ? user.roles : [] };
    },
    providers: {
      SC: scriptureProvider(contentRegistry.get('readalong')),
      PX: plexProvider(contentRegistry.get('plex')),
      WP: wikipediaProvider(encyclopedia),
    },
  });
}
