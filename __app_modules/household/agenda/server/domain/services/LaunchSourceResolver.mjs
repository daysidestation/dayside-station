/**
 * Turns an agenda item at one meeting into what its launcher needs: the
 * people it is for (with how to show them), its checked parameters, and where
 * to return. Pure: the caller supplies the item, its type's descriptor and the
 * display of every person it knows.
 *
 * Soft problems do not stop a launch: a person with no display entry is
 * dropped and listed in `warnings`; parameters written for another item type
 * or a newer schema are ignored, and a stale value falls back to its default,
 * each listed in `degraded`. Hard failures throw a ValidationError.
 */
import { ValidationError } from '../ids.mjs';
import { ParameterSet } from '../value-objects/ParameterSet.mjs';
import { effectiveAudience } from './effectiveAudience.mjs';
import { validateParameters } from './validateParameters.mjs';

/**
 * @typedef {object} LaunchSource
 * @property {{ref: string, label: string}} source
 * @property {Array<{ref: string, display: {name: string, avatar: *}}>} participants
 * @property {object} parameters - ParameterSet plain data, stamped with the descriptor's id and schema version
 * @property {Array<object>} degraded
 * @property {Array<{code: 'participant_unresolved', ref: string}>} warnings
 * @property {*} returnTo
 */

function displayOf(display, ref) {
  if (!display) return undefined;
  if (typeof display.get === 'function') return display.get(ref);
  return Object.prototype.hasOwnProperty.call(display, ref) ? display[ref] : undefined;
}

/** The count bounds the descriptor sets; `none` takes nobody. */
function bounds(spec = {}) {
  const requirement = spec.requirement || 'optional';
  if (requirement === 'none') return { requirement, min: 0, max: 0 };
  return {
    requirement,
    min: Number.isInteger(spec.min) ? spec.min : (requirement === 'required' ? 1 : 0),
    max: Number.isInteger(spec.max) ? spec.max : Infinity,
  };
}

/** The item's stored parameters, made fit for this descriptor, or ignored with a reason. */
function readParameters(stored, descriptor, degraded) {
  const schemaVersion = Number.isInteger(descriptor.schemaVersion) ? descriptor.schemaVersion : 0;
  const empty = ParameterSet.empty({ itemType: descriptor.id, schemaVersion });
  if (stored === undefined || stored === null) return empty;
  let set = ParameterSet.from(stored);
  if (set.itemType !== undefined && set.itemType !== descriptor.id) {
    degraded.push({ field: 'parameters', reason: 'item_type_mismatch', value: set.itemType });
    return empty;
  }
  if (set.schemaVersion > schemaVersion) {
    degraded.push({ field: 'parameters', reason: 'schema_version_ahead', value: set.schemaVersion });
    return empty;
  }
  if (set.schemaVersion < schemaVersion && typeof descriptor.migrate === 'function') {
    set = ParameterSet.from(descriptor.migrate(set.toPlain(), set.schemaVersion));
  }
  return ParameterSet.from({ ...set.toPlain(), itemType: descriptor.id, schemaVersion });
}

/**
 * @param {object} input
 * @param {object} input.item - `{itemId, action, source, returnTo, standing, presence, audience, parameters}`
 * @param {object} input.descriptor - `{id, schemaVersion, parameterSchema, participants, migrate}`
 * @param {Map<string, {name, avatar}>|object} input.display - by participant ref string
 * @returns {LaunchSource}
 */
export function resolveLaunchSource({ item, descriptor, display }) {
  const warnings = [];
  const degraded = [];
  const { requirement, min, max } = bounds(descriptor.participants);

  const participants = [];
  if (requirement !== 'none') {
    const audience = effectiveAudience({ standing: item.standing, presence: item.presence, selector: item.audience });
    for (const ref of audience.map(String)) {
      const shown = displayOf(display, ref);
      if (shown) participants.push({ ref, display: shown });
      else warnings.push({ code: 'participant_unresolved', ref });
    }
    if (participants.length < min || participants.length > max) {
      throw new ValidationError(`This item takes ${min}–${max} people; ${participants.length} would take part`, {
        code: 'participants_out_of_range',
        field: 'audience',
        value: participants.length,
        details: { min, max, count: participants.length },
      });
    }
  }

  const refs = participants.map((entry) => entry.ref);
  const stored = readParameters(item.parameters, descriptor, degraded).forParticipants(refs);
  const checked = validateParameters(descriptor.parameterSchema, stored, { mode: 'launch', participants: refs });

  return {
    source: item.source,
    participants,
    parameters: checked.parameters.toPlain(),
    degraded: [...degraded, ...checked.degraded],
    warnings,
    returnTo: item.returnTo,
  };
}

/** A class face for `resolveLaunchSource`, for callers that inject a resolver. */
export class LaunchSourceResolver {
  resolve(item, descriptor, display) {
    return resolveLaunchSource({ item, descriptor, display });
  }
}
