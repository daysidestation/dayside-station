/**
 * IItemTypeFiles: the household files of an item type that a housekeeping step
 * may read and rewrite, as the item type's owner lays them out. The agenda names none of
 * them: composition hands the owner's layout in. Paths are relative to the
 * household folder.
 *
 * - `definitions`: `<folder>/<id>/<file>`, `id` matching `segment`.
 * - `manifests`: `<folder>/<name>`, `name` matching `file`.
 *
 * @typedef {Object} IItemTypeFiles
 * @property {{folder: string, file: string, segment: RegExp}} definitions
 * @property {{folder: string, file: RegExp}} manifests
 */

/** Whether `value` implements IItemTypeFiles. */
export function isItemTypeFiles(value) {
  const { definitions, manifests } = value ?? {};
  return typeof definitions?.folder === 'string' && typeof definitions.file === 'string' && definitions.segment instanceof RegExp
    && typeof manifests?.folder === 'string' && manifests.file instanceof RegExp;
}
