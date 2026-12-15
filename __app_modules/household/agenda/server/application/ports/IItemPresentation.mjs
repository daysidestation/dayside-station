/**
 * Port: how an item is shown, to freeze into a held record (M3): its title,
 * label and image. An image is a reference (a path or content id), never bytes.
 *
 * @typedef {{itemId: string, title: string, label?: string, image?: string}} ItemDisplay
 * @typedef {Object} IItemPresentation
 * @property {(input: {householdId: string, items: Array<{itemId: string, title?: string, label?: string, image?: string, value?: unknown}>}) => Promise<ItemDisplay[]>} present
 *   One display per item, in the order given.
 */

/** Whether `value` implements IItemPresentation. */
export function isItemPresentation(value) {
  return typeof value?.present === 'function';
}
