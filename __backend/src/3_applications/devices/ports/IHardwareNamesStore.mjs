/** Where a household's names for its stations' equipment are kept: `{ <host>: { <key>: { name?, icon?, note? } } }`. */
export class IHardwareNamesStore {
  /** The names, or null when there are none yet. Throws when they are there and cannot be read. */
  read(_householdId) { throw new Error('IHardwareNamesStore.read must be implemented'); }

  /** Replaces the names with `change(names)`. Throws, and changes nothing, when the current ones cannot be used. */
  update(_householdId, _change) { throw new Error('IHardwareNamesStore.update must be implemented'); }
}
