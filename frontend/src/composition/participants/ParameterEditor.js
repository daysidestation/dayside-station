/**
 * The browser half of the item-type contract for planning: a ParameterEditor is
 * the plug-in an item type registers so a planner can edit an item's settings.
 * Looked up by item-type id and version; the planner names no type.
 *
 * @typedef {{id:string,version:number}} ItemTypeRef
 * @typedef {{
 *   itemType: ItemTypeRef,
 *   Panel: Function,
 *   defaultSettings: () => object,
 *   remapParticipantKeys: (input:{settings:object,keyMap:Record<string,string|null>}) => object,
 *   parametersOf: (settings:object) => {itemType?:string,schemaVersion?:number,item:object,perParticipant:Record<string,object>},
 * }} ParameterEditor
 *
 * `parametersOf(settings)` is the item type's own view of its stored settings as a
 * parameter set, with `perParticipant` keyed as stored (by the planner's people
 * entry ids). Values are kept as written so the planner can flag stale ones.
 */

const keyOf = (itemType) => JSON.stringify([itemType?.id, itemType?.version]);

function assertEditor(entry) {
  const { itemType } = entry || {};
  const valid = typeof itemType?.id === 'string' && itemType.id && Number.isSafeInteger(itemType.version)
    && typeof entry.Panel === 'function'
    && typeof entry.defaultSettings === 'function'
    && typeof entry.remapParticipantKeys === 'function'
    && typeof entry.parametersOf === 'function';
  if (!valid) throw new Error('Invalid parameter editor');
}

/** A registry of ParameterEditors: `resolve({id, version})` → the editor, or null. */
export function createParameterEditorRegistry(entries = []) {
  const editors = new Map();
  for (const entry of entries) {
    assertEditor(entry);
    const key = keyOf(entry.itemType);
    if (editors.has(key)) throw new Error('Duplicate parameter editor');
    editors.set(key, entry);
  }
  return {
    resolve(itemType) {
      return itemType ? editors.get(keyOf(itemType)) || null : null;
    },
  };
}
