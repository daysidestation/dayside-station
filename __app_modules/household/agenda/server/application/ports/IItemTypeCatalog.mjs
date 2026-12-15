/**
 * Port: what an item's target is, as an item type describes it. The agenda asks
 * this and never names a type. `describe` answers null for a plain item (no item
 * type claims the target): it plays as ordinary content.
 *
 * @typedef {import('../../../../../../__capabilities/content-catalog/server/application/participants/ParticipantPorts.mjs').ParameterSchema} ParameterSchema
 *
 * @typedef {Object} ItemTypeDescription
 * @property {string} id                  the item type's id (opaque to the agenda)
 * @property {number} version             the registered version a launch binds to
 * @property {number} schemaVersion       the version of its parameter schema
 * @property {ParameterSchema} parameterSchema
 * @property {{requirement: 'required'|'optional'|'none', min: number, max: number}} participants
 * @property {boolean} resumable
 * @property {(parameters: object, fromVersion: number) => object} migrate
 *
 * @typedef {Object} IItemTypeCatalog
 * @property {(target: object, action: string) => ItemTypeDescription|null} describe
 * @property {(input: {itemType: {id: string, version: number}, parameters: object,
 *   keyMap: Record<string, string|null>}) => object} rekeyLegacyParameters
 *   Re-keys parameters stored before schema versions (version 0, keyed by the
 *   agenda's own people entry ids) by participant reference. Removed with the
 *   week-long dual read.
 */

/** Whether `value` implements IItemTypeCatalog. */
export function isItemTypeCatalog(value) {
  return typeof value?.describe === 'function' && typeof value?.rekeyLegacyParameters === 'function';
}

/** `launchability` of an item, derived only from its description (never from a name). */
export function launchabilityOf(description) {
  if (!description) {
    return 'plain';
  }
  return description.participants?.requirement === 'none' ? 'plain' : 'participant';
}
