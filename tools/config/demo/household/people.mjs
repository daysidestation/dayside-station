/** Who does what in the household apps, from content/household/people.yml. */
import { readContent } from '../content.mjs';

const EVERYONE = readContent('household/people');

/** Ids by role: `PEOPLE.saver` is whoever keeps their coins. */
export const PEOPLE = Object.freeze(Object.fromEntries(EVERYONE.map(({ id, role }) => [role, id])));

/** The ids in a group (parents, earners or guests), without anyone removed from the household file. */
export const inGroup = (group, users) => EVERYONE.filter((person) => person.group === group && isPresent(person.id, users)).map(({ id }) => id);

export const isPresent = (id, users) => users.some((user) => user.id === id);
