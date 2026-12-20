import { createLearning, scriptureProvider, plexProvider, wikipediaProvider }
  from '../../../__capabilities/learning/server/composition.mjs';

export function installLearning({ dataService, householdId, contentRegistry, encyclopedia }) {
  return createLearning({
    rootDir: dataService.content.resolveDir('learning/' + encodeURIComponent(householdId)),
    actorFor: req => {
      const user = req.user;
      if (!user?.sub) return null;
      return { id: user.sub, roles: user.hid === householdId ? user.roles : [] };
    },
    providers: {
      SC: scriptureProvider(contentRegistry.get('readalong')),
      PX: plexProvider(contentRegistry.get('plex')),
      WP: wikipediaProvider(encyclopedia),
    },
  });
}
