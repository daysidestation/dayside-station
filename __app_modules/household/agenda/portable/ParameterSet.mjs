/**
 * An item's parameters: values for the item as a whole and values per person,
 * stamped with the item type and schema version they were written for.
 *
 * `{itemType?, schemaVersion, item: {key: value}, perParticipant: {ref: {key: value}}}`.
 * Values are scalars (string, finite number, boolean, null) or UNSET. Keys are
 * written in sorted order, and a person is keyed by the canonical participant
 * ref, so two equal sets serialise to the same text.
 */
import { ParticipantRef } from './ParticipantRef.mjs';
import { ValidationError } from './errors.mjs';

/** Removes a key in `merge`. Its JSON spelling is `{$unset: true}`. */
export const UNSET = Object.freeze({ $unset: true });

function invalid(field, value, message = 'Invalid parameters') {
  return new ValidationError(message, { code: 'invalid_parameters', field, value });
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isUnset(value) {
  return value === UNSET || (isPlainObject(value) && value.$unset === true && Object.keys(value).length === 1);
}

function readValue(value, field) {
  if (isUnset(value)) return UNSET;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  throw invalid(field, value, 'A parameter value must be a string, number, boolean or null');
}

/** A frozen copy of a `{key: value}` map, keys sorted. */
function readValues(json, field) {
  if (json === undefined || json === null) return Object.freeze({});
  if (!isPlainObject(json)) throw invalid(field, json);
  const out = {};
  for (const key of Object.keys(json).sort()) out[key] = readValue(json[key], `${field}.${key}`);
  return Object.freeze(out);
}

function readPeople(json) {
  const field = 'parameters.perParticipant';
  if (json === undefined || json === null) return Object.freeze({});
  if (!isPlainObject(json)) throw invalid(field, json);
  const out = {};
  for (const key of Object.keys(json)) {
    const ref = ParticipantRef.tryParse(key);
    if (!ref) {
      throw new ValidationError('Invalid participant ref', { code: 'invalid_participant_ref', field: `${field}.${key}`, value: key });
    }
    out[ref.toString()] = readValues(json[key], `${field}.${ref}`);
  }
  return sortKeys(out);
}

function sortKeys(map) {
  const out = {};
  for (const key of Object.keys(map).sort()) out[key] = map[key];
  return Object.freeze(out);
}

/** `base` with `overlay` laid over it: a value replaces, UNSET removes. */
function overlayValues(base, overlay) {
  const out = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    if (value === UNSET) delete out[key];
    else out[key] = value;
  }
  return sortKeys(out);
}

function writeValues(map) {
  const out = {};
  for (const [key, value] of Object.entries(map)) out[key] = value === UNSET ? { $unset: true } : value;
  return out;
}

export class ParameterSet {
  #itemType;
  #schemaVersion;
  #item;
  #perParticipant;

  constructor({ itemType, schemaVersion, item, perParticipant }) {
    this.#itemType = itemType;
    this.#schemaVersion = schemaVersion;
    this.#item = item;
    this.#perParticipant = perParticipant;
    Object.freeze(this);
  }

  /** A set read from its JSON; a missing schemaVersion reads as 0. */
  static from(json) {
    if (json instanceof ParameterSet) return json;
    if (!isPlainObject(json)) throw invalid('parameters', json);
    const { itemType, schemaVersion = 0 } = json;
    if (itemType !== undefined && (typeof itemType !== 'string' || itemType === '')) {
      throw invalid('parameters.itemType', itemType);
    }
    if (!Number.isInteger(schemaVersion) || schemaVersion < 0) throw invalid('parameters.schemaVersion', schemaVersion);
    return new ParameterSet({
      itemType,
      schemaVersion,
      item: readValues(json.item, 'parameters.item'),
      perParticipant: readPeople(json.perParticipant),
    });
  }

  /** A set with no values. */
  static empty({ itemType, schemaVersion = 0 } = {}) {
    return ParameterSet.from({ itemType, schemaVersion });
  }

  get itemType() { return this.#itemType; }
  get schemaVersion() { return this.#schemaVersion; }
  get item() { return this.#item; }
  get perParticipant() { return this.#perParticipant; }

  /**
   * This set with `overlay` (a ParameterSet or `{item?, perParticipant?}` JSON)
   * laid over it, key by key. A person left with no values is removed.
   * The item type and schema version are this set's.
   */
  merge(overlay) {
    if (!(overlay instanceof ParameterSet) && !isPlainObject(overlay)) throw invalid('parameters', overlay);
    const other = overlay instanceof ParameterSet
      ? overlay
      : ParameterSet.from({ item: overlay.item, perParticipant: overlay.perParticipant });
    const people = { ...this.#perParticipant };
    for (const [ref, values] of Object.entries(other.perParticipant)) {
      const merged = overlayValues(people[ref] || {}, values);
      if (Object.keys(merged).length) people[ref] = merged;
      else delete people[ref];
    }
    return new ParameterSet({
      itemType: this.#itemType,
      schemaVersion: this.#schemaVersion,
      item: overlayValues(this.#item, other.item),
      perParticipant: sortKeys(people),
    });
  }

  /** This set with per-person values only for `refs` (refs or ref strings). */
  forParticipants(refs) {
    const keep = new Set(refs.map((ref) => String(ref)));
    const people = {};
    for (const [ref, values] of Object.entries(this.#perParticipant)) if (keep.has(ref)) people[ref] = values;
    return new ParameterSet({
      itemType: this.#itemType,
      schemaVersion: this.#schemaVersion,
      item: this.#item,
      perParticipant: Object.freeze(people),
    });
  }

  /** The set as plain data (UNSET written `{$unset: true}`); the adapters store this. */
  toPlain() {
    const perParticipant = {};
    for (const [ref, values] of Object.entries(this.#perParticipant)) perParticipant[ref] = writeValues(values);
    return {
      ...(this.#itemType === undefined ? {} : { itemType: this.#itemType }),
      schemaVersion: this.#schemaVersion,
      item: writeValues(this.#item),
      perParticipant,
    };
  }
}
