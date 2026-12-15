/**
 * Field readers shared by the item shapes (TemplateItem, OneOffItem,
 * ItemChange). Pure; each throws a ValidationError naming the field.
 */
import { ValidationError } from '../ids.mjs';
import { ParameterSet, UNSET } from '../value-objects/ParameterSet.mjs';

export const invalidItem = (field, value, message = 'Invalid item') => new ValidationError(message, { code: 'invalid_item', field, value });

/** Optional text: undefined or null is absent (null). */
export function optionalText(value, field) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalidItem(field, value);
  return value;
}

/** A title: non-empty text. */
export function title(value, field = 'title') {
  if (typeof value !== 'string' || !value.trim()) throw invalidItem(field, value, 'An item needs a title');
  return value;
}

/** Only the fields `allowed` may appear in `patch`. */
export function assertFields(patch, allowed, field = 'change') {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw invalidItem(field, patch);
  const unknown = Object.keys(patch).filter((key) => !allowed.includes(key));
  if (unknown.length) throw invalidItem(`${field}.${unknown[0]}`, patch[unknown[0]], 'Unknown item field');
}

function overlayKeepingUnset(base, overlay) {
  const out = { ...base };
  for (const [key, value] of Object.entries(overlay)) out[key] = value;
  return out;
}

/**
 * A per-date parameter override laid over an earlier one, key by key. Unlike
 * `ParameterSet.merge`, an UNSET value is kept: it is the date's instruction to
 * drop the series default for that key, applied when the date is resolved.
 */
export function mergeOverride(previous, overlay) {
  const next = ParameterSet.from(overlay);
  if (!previous) return next;
  const people = { ...previous.perParticipant };
  for (const [ref, values] of Object.entries(next.perParticipant)) people[ref] = overlayKeepingUnset(people[ref] || {}, values);
  const plainValues = (values) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === UNSET ? { $unset: true } : value]));
  return ParameterSet.from({
    itemType: next.itemType ?? previous.itemType,
    schemaVersion: next.itemType !== undefined ? next.schemaVersion : previous.schemaVersion,
    item: plainValues(overlayKeepingUnset(previous.item, next.item)),
    perParticipant: Object.fromEntries(Object.entries(people).map(([ref, values]) => [ref, plainValues(values)])),
  });
}
