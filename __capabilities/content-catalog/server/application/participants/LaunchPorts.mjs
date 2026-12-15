/**
 * The launch context's ports, in the ubiquitous language (Phase 9). The older participant names
 * in ParticipantPorts.mjs describe the same contracts and stay for one phase.
 *
 * ILaunchRepository: where Launch aggregates live (the runtime repository keeps them in the
 * container temp dir). A missing record means no launch.
 * @typedef {Object} ILaunchRepository
 * @property {<T>(scopeKey: string, fn: () => Promise<T>) => Promise<T>} withScope  serialises one scope's writes
 * @property {(scopeKey: string) => Promise<import('../../domain/launch/Launch.mjs').Launch[]>} inScope  attempts, oldest first
 * @property {(resumeKey: string) => Promise<import('../../domain/launch/Launch.mjs').Launch[]>} withResumeKey
 * @property {(occurrenceKey: string) => Promise<import('../../domain/launch/Launch.mjs').Launch[]>} withOccurrence
 * @property {(launchId: string) => Promise<import('../../domain/launch/Launch.mjs').Launch|null>} get
 * @property {(launch: import('../../domain/launch/Launch.mjs').Launch) => Promise<void>} save
 * @property {(launchId: string) => Promise<boolean>} remove
 * @property {() => Promise<import('../../domain/launch/Launch.mjs').Launch[]>} all
 *
 * ILaunchSource (was IParticipantContextProvider): a source of launchable items, such as the
 * agenda. `authorizeAccess(ref, {viewer, action})` returns the launch scope:
 * `{scope_key, occurrence_key?, resume_key?, resume_across?, verify_return_to?}`.
 *   - `scope_key` names one item and action of one occurrence; launch attempts count in it;
 *   - `occurrence_key` lets the source ask whether its occurrence has a launch in flight;
 *   - `resume_key` names the item across occurrences (H10: resume is by series and item), and
 *     `resume_across` says the source wants it resumed across occurrences;
 *   - `verify_return_to(target)` throws when a return target does not name the scope's own item.
 * `resolve(ref, {viewer})` returns the source (or a plain row), `itemLaunched(ref)` hears
 * ItemLaunched, and `launchLifetime(ref)` returns `{closedAt, nextRolloverAt,
 * resumeAcrossOccurrences}` (or null when the source cannot tell) for retention.
 * @typedef {Object} ILaunchSource
 * @property {string} id
 * @property {(ref: string, input: {viewer: unknown, action: string}) => Promise<object>} authorizeAccess
 * @property {(ref: string, input: {viewer: unknown}) => Promise<object>} resolve
 * @property {(ref: string) => Promise<void>} [itemLaunched]
 * @property {(ref: string) => Promise<{closedAt: Date|null, nextRolloverAt: Date|null, resumeAcrossOccurrences: boolean}|null>} [launchLifetime]
 *
 * IItemTypeRegistry (was the consumer registry): every installed item type, by id and version.
 * An item type is an ItemTypeDescriptor (`{id, version, targets, describe(target)}`) and an
 * ItemLauncher (`prepareSetup`, `begin({snapshot, executionKey, executionMetadata, viewer})`,
 * optional `findResumable` / `resume`). `begin` is idempotent per launch id: the launch context
 * hands it the same execution key for every begin of one launch.
 * @typedef {Object} IItemTypeRegistry
 * @property {(input: {action: string, target: object}) => object|null} resolve
 * @property {(ref: {id: string, version: number}) => object|null} get
 * @property {(input: {action: string, target: object}) => object|null} describe
 */

const METHODS = ['withScope', 'inScope', 'withResumeKey', 'withOccurrence', 'get', 'save', 'remove', 'all'];

/** Whether `value` implements ILaunchRepository. */
export function isLaunchRepository(value) {
  return METHODS.every((name) => typeof value?.[name] === 'function');
}

/** Whether `value` implements ILaunchSource. */
export function isLaunchSource(value) {
  return typeof value?.id === 'string' && typeof value.authorizeAccess === 'function' && typeof value.resolve === 'function';
}
