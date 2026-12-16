// parameterFlags.js — what the planner flags on an item's settings before the
// meeting, instead of only logging it at launch: (a) a stored value the item type
// no longer offers, with what the launch plays instead, and (b) a stored value for
// someone who is not on the list for the date. Item-type neutral: the item type's
// parameter editor gives its settings as parameters (`parametersOf`), and its
// descriptor gives the schema; the check is the launch's own (`validateParameters`).
import { ParticipantRef } from '../../portable/ParticipantRef.mjs';
import { validateParameters } from '../../portable/validateParameters.mjs';

const NONE = Object.freeze({ degraded: [], dropped: [] });
const ITEM = 'parameters.item.';
const PEOPLE = 'parameters.perParticipant.';
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** `some_field` → `Some field`. */
function labelOf(key) {
  const words = String(key).replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const shown = (value) => (typeof value === 'string' ? `"${value}"` : JSON.stringify(value));

function refOf(entry) {
  return entry?.person ? ParticipantRef.tryParse(`${entry.person.kind}:${entry.person.id}`)?.toString() ?? null : null;
}

function describeDegraded({ key, person, value, fallback, reason, refused }) {
  const subject = person ? `${labelOf(key)} for ${person}` : labelOf(key);
  if (refused) {
    return `${subject}: ${shown(value)} is not allowed, so this item will not launch until it is changed.`;
  }
  if (reason === 'unknown_key') {
    return `${subject}: no longer a setting, so it is ignored.`;
  }
  if (fallback !== undefined) {
    return `${subject}: ${shown(value)} is no longer offered, so it plays ${shown(fallback)}.`;
  }
  return `${subject}: ${shown(value)} is no longer offered, so they get the usual setting.`;
}

/** Splits a validation field path into its key and, for a person's value, their ref. */
function locate(field, refs) {
  if (field?.startsWith(ITEM)) {
    return { ref: null, key: field.slice(ITEM.length) };
  }
  if (field?.startsWith(PEOPLE)) {
    const rest = field.slice(PEOPLE.length);
    const ref = refs.find((candidate) => rest.startsWith(`${candidate}.`));
    if (ref) {
      return { ref, key: rest.slice(ref.length + 1) };
    }
  }
  return null;
}

/**
 * { degraded: [{field, person?, value, fallback?, text}], dropped: [{key, person?, text}] }
 *
 * descriptor: the item type's description (`parameterSchema`)
 * editor: its parameter editor (`parametersOf(settings)`)
 * setup: the row's setup (`settings`)
 * people: who is on the list for the date ([{id, person: {kind, id}, display}])
 * known: everyone the planner can name (the date's people and anyone away), for wording
 */
export function parameterFlags({ descriptor, editor, setup, people = [], known = people }) {
  const schema = descriptor?.parameterSchema;
  if (!isRecord(schema) || typeof editor?.parametersOf !== 'function' || !setup?.settings) {
    return NONE;
  }
  const view = editor.parametersOf(setup.settings) || {};
  const item = { ...(isRecord(view.item) ? view.item : {}) };
  const stored = isRecord(view.perParticipant) ? view.perParticipant : {};
  const here = new Map(people.map((entry) => [entry.id, entry]));
  const names = new Map(known.map((entry) => [entry.id, entry.display?.name]));

  const dropped = [];
  const perParticipant = {};
  const nameOfRef = new Map();
  for (const [key, values] of Object.entries(stored)) {
    const entry = here.get(key);
    const ref = refOf(entry);
    if (!ref) {
      const person = names.get(key);
      const text = person
        ? `${person} has a saved setting but is not on the list for this date, so it is not used.`
        : 'Someone no longer on the list has a saved setting, so it is not used.';
      dropped.push({ key, ...(person ? { person } : {}), text });
      continue;
    }
    perParticipant[ref] = { ...(isRecord(values) ? values : {}) };
    nameOfRef.set(ref, entry.display?.name || entry.person.id);
  }

  const degraded = [];
  const refs = [...nameOfRef.keys()];
  // A value with no fallback is refused, not degraded: record it, take it out and check the rest.
  for (let attempts = 0; attempts <= Object.keys(item).length + refs.length * 8; attempts += 1) {
    try {
      const result = validateParameters(schema, { item, perParticipant }, { mode: 'launch' });
      for (const flag of result.degraded) {
        const where = locate(flag.field, refs);
        if (!where) {
          continue;
        }
        const person = where.ref ? nameOfRef.get(where.ref) : undefined;
        const entry = { field: where.key, value: flag.value, ...(person ? { person } : {}), ...(flag.fallback !== undefined ? { fallback: flag.fallback } : {}) };
        degraded.push({ ...entry, text: describeDegraded({ ...entry, key: where.key, reason: flag.reason }) });
      }
      break;
    } catch (error) {
      const where = locate(error?.field, refs);
      if (!where) {
        break;
      }
      const values = where.ref ? perParticipant[where.ref] : item;
      const value = values[where.key];
      delete values[where.key];
      const person = where.ref ? nameOfRef.get(where.ref) : undefined;
      const entry = { field: where.key, value, ...(person ? { person } : {}) };
      degraded.push({ ...entry, text: describeDegraded({ ...entry, key: where.key, refused: true }) });
    }
  }
  return { degraded, dropped };
}

/** True when the planner has something to show for the row's settings. */
export function hasParameterFlags(flags) {
  return Boolean(flags && (flags.degraded.length || flags.dropped.length));
}
