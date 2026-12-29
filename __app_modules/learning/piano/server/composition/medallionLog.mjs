import { join } from 'node:path';
import { YamlPianoMedallionLogStore } from '../adapters/persistence/YamlPianoMedallionLogStore.mjs';
import { PianoMedallionLog } from '../application/PianoMedallionLog.mjs';

/**
 * The dated medallion log (`users/{id}/apps/piano/medallion-log.yml`). Share ONE between
 * the coach service (writer) and the achievement provider (reader): it
 * remembers which logs it has seen, so one that goes missing is noticed.
 */
export function createPianoMedallionLog({ configService, logger = null, onEvidenceChanged = null, now = () => Date.now() }) {
  return new PianoMedallionLog({
    store: new YamlPianoMedallionLogStore({ usersDir: join(configService.getDataDir(), 'users'), now }),
    logger: logger?.child?.({ component: 'piano-medallion-log' }) ?? logger,
    onEvidenceChanged,
  });
}

export default createPianoMedallionLog;
