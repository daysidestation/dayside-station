const FIELDS = { bpm: 'heartRate', rpm: 'cadence' };
const MAX_SECONDS = 4 * 60 * 60;

/**
 * The readings of the take being filmed, in memory only: at most one heart
 * rate and one cadence value for each second. `finish` hands them over once.
 */
export function createRecordingWorkout({ maxSeconds = MAX_SECONDS } = {}) {
  let current = null;

  return Object.freeze({
    begin(grant, startedAt, title) {
      current = { grantId: grant.id, participantId: grant.participantId, title, startedAt, heartRate: [], cadence: [] };
    },
    add(grant, { measuredAt, values }) {
      if (!current || current.grantId !== grant.id) return;
      const second = Math.floor((measuredAt - current.startedAt) / 1000);
      if (second < 0 || second >= maxSeconds) return;
      for (const [name, value] of Object.entries(values)) current[FIELDS[name]][second] = value;
    },
    /** Null when this take has no readings to give. */
    finish(grant, endedAt) {
      if (!current || current.grantId !== grant.id) return null;
      const { participantId, title, startedAt, heartRate, cadence } = current;
      current = null;
      if (!heartRate.length && !cadence.length) return null;
      const seconds = Math.min(maxSeconds, Math.floor((endedAt - startedAt) / 1000));
      const each = readings => Array.from({ length: seconds }, (_, second) => readings[second] ?? null);
      return {
        participantId, title, startedAt, endedAt: Math.min(endedAt, startedAt + maxSeconds * 1000),
        heartRate: each(heartRate), cadence: each(cadence),
      };
    },
    clear() { current = null; },
    /** The grant whose readings are held, or null. */
    holds: () => current?.grantId ?? null,
  });
}
