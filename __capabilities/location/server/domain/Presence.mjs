/**
 * Presence: whether a household user is home, away, or not known.
 * Entity shape only; the rule that moves it lands with presence publishing.
 *
 * @module location/domain/Presence
 */

export const PRESENCE_STATES = Object.freeze(['home', 'away', 'unknown']);

/**
 * @param {{user: string, state: 'home'|'away'|'unknown', since: string|null, lastPointAt?: string|null}} input
 */
export function createPresence({ user, state, since, lastPointAt = null }) {
  if (!PRESENCE_STATES.includes(state)) throw new RangeError(`Unknown presence state: ${state}`);
  return Object.freeze({ user, state, since, lastPointAt });
}

/**
 * The household's supervisors: the people whose presence lets supervised
 * activities open. Config shape `{supervisors: [{id, tracker}]}`, where
 * `tracker` names the presence source an adapter reads for that person.
 * Malformed entries are returned by index so the caller can report them.
 * @param {unknown} config
 * @returns {{supervisors: Array<{id: string, tracker: string}>, invalid: number[]}}
 */
export function parseSupervisors(config) {
  const list = Array.isArray(config?.supervisors) ? config.supervisors : [];
  const supervisors = [];
  const invalid = [];
  list.forEach((entry, index) => {
    const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
    const tracker = typeof entry?.tracker === 'string' ? entry.tracker.trim() : '';
    if (id && tracker) supervisors.push(Object.freeze({ id, tracker }));
    else invalid.push(index);
  });
  return { supervisors, invalid };
}

/**
 * Whether a supervisor is home: any one reading `home` is enough; `away` and
 * `unknown` both count as not home, so an unreadable source keeps supervised
 * activities closed.
 * @param {Array<'home'|'away'|'unknown'>} states
 */
export function anySupervisorHome(states) {
  return states.some(state => state === 'home');
}
