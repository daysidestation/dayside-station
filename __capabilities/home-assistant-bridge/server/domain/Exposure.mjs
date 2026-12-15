/**
 * Exposure: which state gates and triggers the household shows to Home
 * Assistant. Normalizes the household app config `home-assistant-bridge`
 * (`{gates: [{id, subject: {kind, id}, name}], triggers: [{location, type,
 * value, name, inbound, outbound}]}`) and derives the stable unique ids HA
 * keys its entities on. Absent config exposes nothing.
 *
 * @module home-assistant-bridge/domain/Exposure
 */

const SEP = '__';

function invalid(message) { return Object.assign(new Error(message), { code: 'INVALID_EXPOSURE', status: 400 }); }
function text(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw invalid(`${field} is required`);
  return value.trim();
}
function subjectOf(subject, field) {
  return { kind: text(subject?.kind, `${field}.kind`), id: text(subject?.id, `${field}.id`) };
}
export function uniqueIdFor(kind, parts) { return [kind, ...parts].join(SEP); }

function dedupe(items) {
  const seen = new Set();
  return items.filter(item => (seen.has(item.uniqueId) ? false : seen.add(item.uniqueId)));
}

export function normalizeExposure(raw) {
  const gates = (raw?.gates ?? []).map((g, i) => {
    const subject = subjectOf(g.subject, `gates[${i}].subject`);
    const id = text(g.id, `gates[${i}].id`);
    return { id, subject, name: text(g.name, `gates[${i}].name`), uniqueId: uniqueIdFor('gate', [id, subject.kind, subject.id]) };
  });
  const triggers = (raw?.triggers ?? []).map((t, i) => {
    const location = text(t.location, `triggers[${i}].location`);
    const type = text(t.type, `triggers[${i}].type`);
    const value = text(t.value, `triggers[${i}].value`).toLowerCase();
    return {
      location, type, value, name: text(t.name, `triggers[${i}].name`),
      inbound: t.inbound === true, outbound: t.outbound === true,
      uniqueId: uniqueIdFor('trigger', [location, type, value]),
    };
  });
  return { gates: dedupe(gates), triggers: dedupe(triggers) };
}
