/**
 * Exposure: which state gates and triggers the household shows to Home
 * Assistant. Normalizes the household app config `home-assistant-bridge`
 * (`{gates: [{id, subject: {kind, id}, name}], triggers: [{location, type,
 * value, name, inbound, outbound}]}`) and derives the stable unique ids HA
 * keys its entities on. Absent config exposes nothing.
 *
 * NFC values are canonicalized the way device-dispatch keys tags (separators
 * dropped, lowercase), so `04:A1` and `04a1` are one entity. Voice values are
 * canonicalized with device-dispatch's `voiceKeyword`, so `Play Jazz` and
 * `play_jazz` are one entity.
 *
 * Trigger types are `nfc`, `state`, `barcode` and `voice`. `normalizeExposure`
 * is strict (save); `readExposure` is tolerant (load), so a bad hand edit
 * costs only its own entry.
 *
 * @module home-assistant-bridge/domain/Exposure
 */
import { canonicalizeNfcUid } from '../../../device-dispatch/server/domain/nfcUid.mjs';
import { voiceKeyword } from '../../../device-dispatch/server/domain/services/VoiceResolver.mjs';

const SEP = '__';

function invalid(message, field) {
  return Object.assign(new Error(message), { name: 'ValidationError', code: 'INVALID_EXPOSURE', status: 400, field });
}
function text(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw invalid(`${field} is required`, field);
  return value.trim();
}
/** A part of a unique id: required text that cannot contain the separator. */
function idPart(value, field) {
  const part = text(value, field);
  if (part.includes(SEP)) throw invalid(`${field} must not contain "${SEP}"`, field);
  return part;
}
function subjectOf(subject, field) {
  return { kind: idPart(subject?.kind, `${field}.kind`), id: idPart(subject?.id, `${field}.id`) };
}
function entries(list, field) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw invalid(`${field} must be a list`, field);
  list.forEach((entry, i) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw invalid(`${field}[${i}] must be a mapping`, `${field}[${i}]`);
  });
  return list;
}
function triggerValue(type, value, field) {
  if (type === 'voice') {
    const keyword = voiceKeyword(value);
    if (!keyword) throw invalid(`${field} is not a voice keyword`, field);
    return keyword;
  }
  if (type !== 'nfc') return value.toLowerCase();
  const uid = canonicalizeNfcUid(value);
  if (!uid) throw invalid(`${field} is not an nfc uid`, field);
  return uid;
}
export function uniqueIdFor(kind, parts) { return [kind, ...parts].join(SEP); }

function dedupe(items) {
  const seen = new Set();
  return items.filter(item => (seen.has(item.uniqueId) ? false : seen.add(item.uniqueId)));
}

const TRIGGER_TYPES = new Set(['nfc', 'state', 'barcode', 'voice']);

function triggerType(value, field) {
  const type = idPart(value, field);
  if (!TRIGGER_TYPES.has(type)) throw invalid(`${field} must be one of ${[...TRIGGER_TYPES].join(', ')}`, field);
  return type;
}

function normalizeGate(g, i) {
  const subject = subjectOf(g.subject, `gates[${i}].subject`);
  const id = idPart(g.id, `gates[${i}].id`);
  return { id, subject, name: text(g.name, `gates[${i}].name`), uniqueId: uniqueIdFor('gate', [id, subject.kind, subject.id]) };
}

function normalizeTrigger(t, i) {
  const location = idPart(t.location, `triggers[${i}].location`);
  const type = triggerType(t.type, `triggers[${i}].type`);
  const value = triggerValue(type, idPart(t.value, `triggers[${i}].value`), `triggers[${i}].value`);
  return {
    location, type, value, name: text(t.name, `triggers[${i}].name`),
    inbound: t.inbound === true, outbound: t.outbound === true,
    uniqueId: uniqueIdFor('trigger', [location, type, value]),
  };
}

/** Strict: the first bad entry throws a 400 INVALID_EXPOSURE naming its field. Used on save. */
export function normalizeExposure(raw) {
  const gates = entries(raw?.gates, 'gates').map(normalizeGate);
  const triggers = entries(raw?.triggers, 'triggers').map(normalizeTrigger);
  return { gates: dedupe(gates), triggers: dedupe(triggers) };
}

/** A finite number becomes its string: YAML reads an unquoted `1001` as a number. */
const asText = value => (typeof value === 'number' && Number.isFinite(value) ? String(value) : value);

function coerceGate(g) {
  const subject = g.subject && typeof g.subject === 'object' && !Array.isArray(g.subject)
    ? { ...g.subject, kind: asText(g.subject.kind), id: asText(g.subject.id) }
    : g.subject;
  return { ...g, id: asText(g.id), name: asText(g.name), subject };
}
function coerceTrigger(t) {
  return { ...t, location: asText(t.location), type: asText(t.type), value: asText(t.value), name: asText(t.name) };
}

/**
 * Tolerant, for reading the file: finite numbers become strings, and an entry
 * that still fails is skipped and listed in `invalid` as
 * `{index, kind: 'gate'|'trigger', field, reason}` (index null when the whole
 * list is unreadable). One hand-edited bad entry then costs that entry, not
 * every route, and Admin can still load the rest and save over it.
 */
export function readExposure(raw) {
  const invalidEntries = [];
  const read = (key, kind, coerce, normalize) => {
    const list = raw?.[key];
    if (list == null) return [];
    if (!Array.isArray(list)) {
      invalidEntries.push({ index: null, kind, field: key, reason: `${key} must be a list` });
      return [];
    }
    const out = [];
    list.forEach((entry, i) => {
      try {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw invalid(`${key}[${i}] must be a mapping`, `${key}[${i}]`);
        out.push(normalize(coerce(entry), i));
      } catch (error) {
        if (error?.code !== 'INVALID_EXPOSURE') throw error;
        invalidEntries.push({ index: i, kind, field: error.field, reason: error.message });
      }
    });
    return out;
  };
  const gates = read('gates', 'gate', coerceGate, normalizeGate);
  const triggers = read('triggers', 'trigger', coerceTrigger, normalizeTrigger);
  return { gates: dedupe(gates), triggers: dedupe(triggers), invalid: invalidEntries };
}
