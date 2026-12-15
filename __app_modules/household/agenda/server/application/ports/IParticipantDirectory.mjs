/**
 * Port: the household's people, as participant references. A reference the
 * directory cannot resolve to an active person is missing from `display`'s map:
 * the agenda drops it with a warning rather than failing the launch.
 *
 * @typedef {Object} IParticipantDirectory
 * @property {(input: {householdId: string, refs: string[]}) => Promise<Map<string, {name: string, avatar: unknown}>>} display
 *   Display for each active person among `refs` (canonical reference strings).
 */

/** Whether `value` implements IParticipantDirectory. */
export function isParticipantDirectory(value) {
  return typeof value?.display === 'function';
}
