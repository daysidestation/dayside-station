/**
 * Checks a parameter set against an item type's parameter schema.
 *
 * Schema: `{item?: {key: Field}, perParticipant?: {key: Field}}`, where a Field is
 *   `{type: 'enum', values, default?}` | `{type: 'integer', min?, max?, default?}` |
 *   `{type: 'boolean', default?}` | `{type: 'string', maxLength?, default?}`.
 *
 * - `edit` (saving): any invalid value or unknown key is refused. The set is returned as given.
 * - `launch`: an invalid value falls back to its default and is listed in
 *   `degraded`. With no default, an item value is refused, and a per-person value
 *   is dropped and listed: that person then has no value, and the item type gives
 *   them what it gives anyone without one (a stale setting never stops a launch). An unknown key is dropped and
 *   listed. Missing keys take their defaults (not listed). With `participants`,
 *   the per-person values are exactly those people's.
 *
 * An UNSET value counts as absent. Never mutates its input.
 */
import { ValidationError } from '../ids.mjs';
import { ParameterSet, UNSET } from '../value-objects/ParameterSet.mjs';

const MODES = Object.freeze(['edit', 'launch']);

/**
 * @typedef {object} Degraded
 * @property {string} field
 * @property {*} value
 * @property {*} [fallback]
 * @property {'invalid_value'|'unknown_key'} reason
 */

function refuse(field, value, message) {
  return new ValidationError(message, { code: 'invalid_parameter', field, value });
}

function hasDefault(spec) {
  return Object.prototype.hasOwnProperty.call(spec, 'default');
}

/** True when `value` satisfies the field spec. */
function isValid(spec, value) {
  switch (spec?.type) {
    case 'enum':
      return Array.isArray(spec.values) && spec.values.includes(value);
    case 'integer':
      return Number.isInteger(value) &&
        (spec.min === undefined || value >= spec.min) &&
        (spec.max === undefined || value <= spec.max);
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return typeof value === 'string' && (spec.maxLength === undefined || value.length <= spec.maxLength);
    default:
      return false;
  }
}

/** One `{key: value}` map checked against `fields`; `field` is the path prefix. */
function checkValues(fields, values, field, mode, degraded, {dropWithoutDefault = false} = {}) {
  const out = {};
  for (const [key, value] of Object.entries(values)) {
    if (value === UNSET) continue;
    const path = `${field}.${key}`;
    const spec = Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : undefined;
    if (!spec) {
      if (mode === 'edit') throw refuse(path, value, `Unknown parameter "${key}"`);
      degraded.push({ field: path, value, reason: 'unknown_key' });
      continue;
    }
    if (isValid(spec, value)) {
      out[key] = value;
      continue;
    }
    if (mode === 'launch' && !hasDefault(spec) && dropWithoutDefault) {
      degraded.push({ field: path, value, reason: 'invalid_value' });
      continue;
    }
    if (mode === 'edit' || !hasDefault(spec)) throw refuse(path, value, `Invalid value for parameter "${key}"`);
    out[key] = spec.default;
    degraded.push({ field: path, value, fallback: spec.default, reason: 'invalid_value' });
  }
  if (mode === 'launch') {
    for (const [key, spec] of Object.entries(fields)) {
      if (!(key in out) && hasDefault(spec)) out[key] = spec.default;
    }
  }
  return out;
}

/**
 * @param {object|undefined|null} schema
 * @param {ParameterSet|object} set - a set or its JSON
 * @param {{mode: 'edit'|'launch', participants?: Array<string|object>}} options
 * @returns {{parameters: ParameterSet, degraded: Degraded[]}}
 */
export function validateParameters(schema, set, { mode, participants } = {}) {
  if (!MODES.includes(mode)) throw new TypeError(`validateParameters: unknown mode "${mode}"`);
  const input = ParameterSet.from(set);
  const itemFields = schema?.item || {};
  const personFields = schema?.perParticipant || {};
  const degraded = [];

  const item = checkValues(itemFields, input.item, 'parameters.item', mode, degraded);

  const people = participants ? participants.map(String) : Object.keys(input.perParticipant);
  const perParticipant = {};
  for (const ref of people) {
    const values = input.perParticipant[ref] || {};
    perParticipant[ref] = checkValues(personFields, values, `parameters.perParticipant.${ref}`, mode, degraded, { dropWithoutDefault: true });
  }

  const parameters = ParameterSet.from({
    itemType: input.itemType,
    schemaVersion: input.schemaVersion,
    item,
    perParticipant,
  });
  return { parameters, degraded };
}
