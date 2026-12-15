/**
 * The device console's piano power drill (`drill-piano-power`): `deviceId => result`.
 * The piano bridge supervisor owns the piano's plug, so it runs the drill; it is read at
 * each call because the console is built before the supervisor, and only the prod
 * container has one. Without it the drill is refused.
 */
import { getPianoBridgeSupervisor } from './bridge-supervisor.mjs';

export function createPianoPowerDrill({ getSupervisor = getPianoBridgeSupervisor } = {}) {
  return async function drillPianoPower(deviceId) {
    const supervisor = getSupervisor();
    if (typeof supervisor?.drillPianoPower !== 'function') {
      return { ok: false, code: 'DRILL_UNAVAILABLE', message: 'The drill was refused: the piano supervisor is not running here.' };
    }
    return supervisor.drillPianoPower(deviceId);
  };
}

export default createPianoPowerDrill;
