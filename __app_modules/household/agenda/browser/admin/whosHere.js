// whosHere.js — who is here on one meeting date, for "Who's here…" and the
// date heading: the standing people (here, or away that date) and the people
// here for that date only, with names and portraits from the directory.
import { personPresent } from '../../portable/presence.mjs';

export function samePerson(a, b) {
  return a?.kind === b?.kind && a?.id === b?.id;
}

/** The directory's name for a person, or null. */
export function personName(directory, person) {
  const known = (directory || []).find((entry) => samePerson(entry.person, person));
  return known?.display?.name || null;
}

function keyOf(person) {
  return `${person.kind}:${person.id}`;
}

export function displayOf(entry, directory) {
  const known = entry.person && directory.find((candidate) => samePerson(candidate.person, entry.person));
  return known?.display || { name: entry.name || 'Guest', avatar: null };
}

/**
 * [{ entry, key, display, standing, away }]: the standing people, each here
 * or away on `date`, then those here for `date` only.
 */
export function peopleOn(program, directory, date) {
  const result = [];
  for (const entry of program?.people || []) {
    const standing = !entry.on;
    if (!standing && !personPresent(entry, date)) {
      continue;
    }
    const away = standing && !personPresent(entry, date);
    const key = entry.person ? keyOf(entry.person) : `anonymous:${entry.id}`;
    result.push({ entry, key, display: displayOf(entry, directory), standing, away });
  }
  return result;
}

/** The people that make `date` unlike a usual week: guests here and anyone away. */
export function unusualPeople(program, directory, date) {
  return peopleOn(program, directory, date).filter((person) => !person.standing || person.away);
}

/** Directory people who could be added for `date`: active, and not already on the list. */
export function addablePeople(program, directory, date) {
  const listed = peopleOn(program, directory, date);
  return directory.filter((candidate) => {
    const onList = listed.some((person) => samePerson(person.entry.person, candidate.person));
    return candidate.active !== false && !onList;
  });
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

/** The id a person has in the program, or a new unused one for someone new. */
export function personId(program, person) {
  const people = program?.people || [];
  const existing = people.find((entry) => samePerson(entry.person, person));
  if (existing) {
    return existing.id;
  }
  const fromId = `${person.kind}-${person.id}`;
  if (SAFE_ID.test(fromId) && !people.some((entry) => entry.id === fromId)) {
    return fromId;
  }
  let id;
  do {
    id = `guest-${Math.random().toString(36).slice(2, 10)}`;
  } while (people.some((entry) => entry.id === id));
  return id;
}

/** The command that brings `person` for `date` only. */
export function addPersonCommand(program, person, date) {
  return { type: 'add-person', id: personId(program, person), person, date };
}
