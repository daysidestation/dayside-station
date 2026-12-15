/** How the agenda names its launches to the launch context: scope, occurrence and return target. */
import { AgendaContentId, OccurrenceId } from '../ids.mjs';

const fail = (code, message) => { throw Object.assign(new Error(message), {code}); };
const SCOPE_PART = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const RETURN_TARGET_KEYS = ['kind', 'content_id', 'item_uid'];

/** The launch context's key for an occurrence: which launches belong to it (ILaunchActivity). */
export function agendaOccurrenceKey(householdId, occurrenceId) {
  return JSON.stringify([householdId, occurrenceId.toString()]);
}

/** An agenda launch scope: `[householdId, seriesId, scopeId, itemUid, action]`, as JSON. */
export function parseLaunchScope(value, actions) {
  let parts;
  try { parts = JSON.parse(value); } catch { fail('invalid_scope', 'Invalid scope'); }
  if (!Array.isArray(parts) || parts.length !== 5 || parts.some((part) => typeof part !== 'string' || !SCOPE_PART.test(part)) || !actions.includes(parts[4]) || JSON.stringify(parts) !== value) fail('invalid_scope', 'Invalid scope');
  return parts;
}

/** The list a scope launches from: a written list's occurrence, or a weekly plan's own id. */
function scopeList(seriesId, scopedPlanId) {
  const occurrence = OccurrenceId.tryParse(scopedPlanId, { seriesId });
  return occurrence ? AgendaContentId.forOccurrence(occurrence) : AgendaContentId.forPlan(seriesId, scopedPlanId);
}

/**
 * A launch's return target must name the scope's own list and item. Throws
 * `invalid_document` (field `return_to`, with the scope id) otherwise.
 */
export function assertReturnTarget(scopeKey, target, actions) {
  if (target === undefined || target === null) return;
  const [, seriesId, scopedPlanId, itemUid] = parseLaunchScope(scopeKey, actions);
  const refuse = () => {
    throw Object.assign(new Error('Invalid return target'), { code: 'invalid_document', field: 'return_to', provider: 'agenda', scopeId: scopedPlanId });
  };
  if (typeof target !== 'object' || target.kind !== 'content' || target.item_uid !== itemUid || Object.keys(target).some((k) => !RETURN_TARGET_KEYS.includes(k))) refuse();
  const named = AgendaContentId.tryParse(target.content_id);
  let expected;
  try {
    expected = scopeList(seriesId, scopedPlanId);
  } catch {
    refuse();
  }
  if (!named || !named.equals(expected)) refuse();
}
