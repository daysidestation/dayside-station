/**
 * The household's idle rule for the piano tablet, for the device console's idle-only
 * actions (the kiosk-loss drill): `deviceId => { gameOnScreen, childActive } | null`.
 * Null for every device but the piano's; for the piano, the same answer as the ops
 * script `piano-kiosk-idle.sh`, read from the log store the server ships its events to.
 */
import { createLogStoreQuery, logStoreBaseFromSinkUrl } from '#adapters/logging/logStoreQuery.mjs';
import { createPianoKioskIdleCheck } from '../adapters/kiosk/PianoKioskIdleCheck.mjs';

/** The tablet the piano's own services name; read at each call, so a config edit applies. */
function pianoDeviceId(configService, householdId) {
  const piano = configService?.getHouseholdAppConfig?.(householdId, 'piano') ?? {};
  return piano.midi_wake?.device_id || piano.bridge_supervisor?.device_id || piano.screen_power_sync?.device_id || null;
}

export function createPianoKioskIdleCheckForDevices({ configService, householdId = null, queryFactory = createLogStoreQuery } = {}) {
  const sink = configService?.get?.('logging.remoteSink');
  const baseUrl = sink?.enabled ? logStoreBaseFromSinkUrl(sink.url) : null;
  // Short: an operator is waiting on the answer, and a slow store is treated as unknown.
  const check = baseUrl ? createPianoKioskIdleCheck({ queryLogs: queryFactory({ baseUrl, timeoutMs: 5_000, limit: 1 }) }) : null;
  return async function checkDeviceIdle(deviceId) {
    const piano = pianoDeviceId(configService, householdId);
    if (!piano || deviceId !== piano) return null;
    if (!check) throw new Error('no log store to read whether anyone is at the piano');
    return check();
  };
}

export default createPianoKioskIdleCheckForDevices;
