import { isDeepStrictEqual } from 'node:util';

// Series.toPlain orders items by their section. An item that the domain
// accepted can also spell an absent optional field as null or empty options.
function comparableItems(items, projected) {
  if (!Array.isArray(items) || !Array.isArray(projected)) return items;
  const byId = new Map(items.map(row => [row?.id, row]));
  if (byId.size !== items.length || items.length !== projected.length ||
      !projected.every(row => row?.id && byId.has(row.id))) return items;
  return projected.map(({ id }) => {
    const item = { ...byId.get(id) };
    for (const key of ['label', 'target', 'action', 'itemType', 'options']) {
      if (item[key] === null) delete item[key];
    }
    if (item.options && Object.keys(item.options).length === 0) delete item.options;
    return item;
  });
}

// Compare the stored document with the domain's projection before applying
// edits. An omitted optional field is owned by the domain, not an extension.
function hasUnprojectedFields(raw, projected) {
  if (!raw || typeof raw !== 'object' || raw instanceof Date) return false;
  if (Array.isArray(raw)) return raw.some((item, i) => hasUnprojectedFields(item, projected?.[i]));
  return Object.entries(raw).some(([key, value]) =>
    !Object.hasOwn(projected ?? {}, key) || hasUnprojectedFields(value, projected[key]));
}

/** Keep extensions on the same record. Never graft unknown data onto a moved or replaced child. */
export function preserveAgendaFields(raw, before, after, owned, rel) {
  const next = { ...after };
  for (const [key, value] of Object.entries(raw)) {
    if (!owned.includes(key)) {
      Object.defineProperty(next, key, { value, enumerable: true, writable: true, configurable: true });
    } else if (hasUnprojectedFields(key === 'items' ? comparableItems(value, before[key]) : value, before[key])) {
      if (!isDeepStrictEqual(before[key], after[key])) {
        throw Object.assign(new Error(`Cannot safely rewrite ${key} with unrecognized fields`),
          { code: 'invalid_document', field: rel, path: rel });
      }
      next[key] = value;
    }
  }
  return next;
}
