import { join } from 'node:path';
import { YamlPianoCoinLogStore } from '../adapters/persistence/YamlPianoCoinLogStore.mjs';
import { PianoCoinLog } from '../application/PianoCoinLog.mjs';

/**
 * The dated coin log (`users/{id}/apps/piano/coin-log.yml`). Share ONE between
 * the coach service (writer) and the achievement provider (reader): it
 * remembers which logs it has seen, so one that goes missing is noticed.
 */
export function createPianoCoinLog({ configService, logger = null, onEvidenceChanged = null, now = () => Date.now() }) {
  return new PianoCoinLog({
    store: new YamlPianoCoinLogStore({ usersDir: join(configService.getDataDir(), 'users'), now }),
    logger: logger?.child?.({ component: 'piano-coin-log' }) ?? logger,
    onEvidenceChanged,
  });
}

export default createPianoCoinLog;
