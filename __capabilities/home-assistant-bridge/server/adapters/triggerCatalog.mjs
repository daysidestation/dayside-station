/**
 * triggerCatalog: flattens device-dispatch's trigger registry (the
 * `triggerConfig` built by buildTriggerRegistry) into the candidates the Admin
 * exposure picker offers: `[{location, type, value, label}]`.
 *
 * NFC tags are universal (any reader recognizes any tag), so each tag is a
 * candidate at every NFC reader location; its label is the tag's `note`, else
 * its uid. State candidates are one per location and configured state value,
 * labelled with the value (a state entry has no note field: StateResolver
 * would pass any extra key on as an action parameter). Barcode and voice values
 * cannot be enumerated, so they list nothing (Admin takes them by hand).
 *
 * Pure. Sorted by location, type, then label.
 *
 * @module home-assistant-bridge/adapters/triggerCatalog
 */
const entriesOf = value => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : []);
const noteOf = (entry, fallback) => (typeof entry?.note === 'string' && entry.note.trim() ? entry.note.trim() : fallback);

export function flattenTriggerCatalog(triggerConfig) {
  const out = [];
  const tags = entriesOf(triggerConfig?.nfc?.tags);
  for (const [location] of entriesOf(triggerConfig?.nfc?.locations)) {
    for (const [uid, tag] of tags) out.push({ location, type: 'nfc', value: uid, label: noteOf(tag?.global, uid) });
  }
  for (const [location, config] of entriesOf(triggerConfig?.state?.locations)) {
    for (const [value] of entriesOf(config?.states)) out.push({ location, type: 'state', value, label: value });
  }
  return out.sort((a, b) => a.location.localeCompare(b.location)
    || a.type.localeCompare(b.type)
    || a.label.localeCompare(b.label));
}
export default flattenTriggerCatalog;
