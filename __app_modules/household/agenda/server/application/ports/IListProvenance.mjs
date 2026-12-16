/**
 * Port: what a computed list was built from, in the list interchange shape's
 * own terms (`written_from`). The use cases build the list and hand it here;
 * they never read the answer, which is for whatever stores or compares lists.
 *
 * @typedef {Object} IListProvenance
 * @property {(input: {list: object, program: object}) => object} of  the list's `written_from`
 */

/** Whether `value` implements IListProvenance. */
export function isListProvenance(value) {
  return typeof value?.of === 'function';
}
