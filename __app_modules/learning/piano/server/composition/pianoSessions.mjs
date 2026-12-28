import { YamlPianoSessionStore } from '../adapters/persistence/YamlPianoSessionStore.mjs';
import { PianoSessions } from '../application/PianoSessions.mjs';

/** Sittings at the piano. The store reads its files on every call, so the routes and the Lifelog may each build their own. */
export function createPianoSessions({ configService, householdId = null, logger = null }) {
  return new PianoSessions({
    store: new YamlPianoSessionStore({ root: configService.getHouseholdPath('history/piano-sessions', householdId) }),
    logger: logger?.child?.({ module: 'piano-sessions' }) ?? logger,
  });
}

export default createPianoSessions;
