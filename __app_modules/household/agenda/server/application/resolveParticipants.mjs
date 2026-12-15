import { OccurrenceId } from '../domain/ids.mjs';

const ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
const fail = (field, message) => { throw Object.assign(new Error(message), {code:'invalid_participant_context', field}); };
/**
 * The scope of a nameless seat: its runtime id is `anon:<scope>:<slot>` and its
 * identity carries the same `scope_id`. A written list's is its occurrence's
 * (`<series>.occ-<date>`); a weekly plan's is its own id.
 */
export function anonymousScope(plan) {
  if (plan.schema !== 'agenda-plan/v2') return plan.plan_id;
  return OccurrenceId.tryParse(plan.plan_id, { seriesId: plan.series_id })?.legacyAnonymousScope() ?? null;
}

/** Resolve references. A named person's name and photo come from the household directory
 * (the single source of truth); the plan's saved display is only for anonymous slots. */
export async function resolveParticipants({ plan, directory }) {
  const seen = new Set();
  const result = [];
  for (let [index, entry] of plan.participants.entries()) {
    const field = `participants.${index}`;
    let runtimeId;
    if (entry.person) {
      if (!['user', 'guest'].includes(entry.person.kind)) fail(`${field}.person.kind`, 'Unknown person kind');
      const identity = await directory.resolve({ householdId: plan.household_id, person: entry.person });
      if (!identity) fail(`${field}.person`, `Unknown person: ${entry.person.id}`);
      entry = { ...entry, display: identity.display };
      runtimeId = entry.person.kind === 'guest' ? `guest:${entry.person.id}` : entry.person.id;
    } else if (entry.anonymous === true) {
      const scope = anonymousScope(plan);
      if (typeof scope !== 'string' || typeof entry.id !== 'string' || scope.includes(':') || entry.id.includes(':')) fail(`${field}.id`, 'Ambiguous anonymous participant ID');
      runtimeId = `anon:${scope}:${entry.id}`;
    }
    else fail(field, 'Unknown participant');
    if (typeof runtimeId !== 'string' || !ID.test(runtimeId)) fail(entry.person ? `${field}.person.id` : `${field}.id`, 'Invalid runtime participant ID');
    if (seen.has(runtimeId)) fail(entry.person ? `${field}.person` : `${field}.id`, 'Runtime participant ID collision');
    seen.add(runtimeId);
    result.push({ ...entry, display: { ...entry.display, avatar: entry.display?.avatar ?? null }, runtimeId });
  }
  return result;
}
