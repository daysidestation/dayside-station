import { buildGuestCandidates } from '../lib/guestOptionsBuilder.js';

const idsOf = (p) => [p?.id, p?.profileId].filter(Boolean).map(String);
const toPerson = (p) => {
  const ids = idsOf(p);
  return { id: ids[0], ids, name: p.displayLabel || p.name || ids[0] };
};

/**
 * Everyone who can be put on a machine, each once, grouped for the picker:
 * people in the workout, then the household, then everybody else it knows.
 * Empty groups are left out.
 */
export function equipmentPeople({ participants = [], usersConfig = null } = {}) {
  const live = (participants || []).filter((p) => idsOf(p).length);
  const working = new Set(live.flatMap(idsOf));
  const rest = buildGuestCandidates({ usersConfig }).filter((c) => !idsOf(c).some((id) => working.has(id)));
  return [
    { label: 'Working out now', people: live.map(toPerson) },
    { label: 'Household', people: rest.filter((c) => c.isPrimary).map(toPerson) },
    { label: 'Family and friends', people: rest.filter((c) => !c.isPrimary).map(toPerson) },
  ].filter((group) => group.people.length);
}

/** Whether `id` is this person: a machine may hold their participant id or their profile id. */
export const isPerson = (person, id) => id != null && (person.ids || [person.id]).includes(String(id));

/** A person's name from those groups; 'Guest' for an unnamed guest whose strap has gone; or null. */
export const personName = (groups, id) => groups.flatMap((g) => g.people).find((p) => isPerson(p, id))?.name
  || (String(id).startsWith('guest_') ? 'Guest' : null);
