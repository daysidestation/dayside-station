import { GatheringError } from './GatheringError.mjs';

const isText = (value, shape) => typeof value === 'string' && shape.test(value);
const isId = value => isText(value, /^[\w-]{1,64}$/);
/** A person's or a screen's id, as the household names them. */
const isNamedId = value => isText(value, /^[^\s/\\]{1,64}$/);
const FROM = ['home', 'outside'];

const invalid = (code, message) => new GatheringError(code, message, 'invalid');
const missing = (code, message) => new GatheringError(code, message, 'missing');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const optional = (value, type) => value === undefined || typeof value === type;

/**
 * Who is together, on which screens, what is open and who has which part in it.
 *
 * A plain container. It names activities by their kind and knows nothing else about them, and it outlives each one.
 *
 * - An attendee is a person. A visit is one screen in use; a shared screen may have no attendee.
 * - At most one activity is open. The others wait, in the order they were last open.
 * - A person has one part in an activity.
 * - `number` counts the changes, so a page can tell a newer snapshot from an older one. An activity's `since` is the
 *   number at which it last came to the screen.
 */
export class Gathering {
  #attendees; #visits; #activities;

  constructor({ id, openedAt, lastInputAt = openedAt, number = 0, attendees = [], visits = [], activities = [] }) {
    this.id = id;
    this.openedAt = openedAt;
    this.lastInputAt = lastInputAt;
    this.number = number;
    this.#attendees = attendees;
    this.#visits = visits;
    this.#activities = activities;
  }

  get attendees() { return [...this.#attendees]; }
  get activities() { return [...this.#activities]; }
  get visits() { return [...this.#visits]; }
  /** The activity that is open, or null. */
  get current() { return this.#activities.find(row => row.state === 'open') ?? null; }
  /** The activity that comes back when the open one closes, or null. */
  get waiting() { return this.#activities.findLast(row => row.state === 'paused') ?? null; }

  changed() { this.number += 1; }
  /** Somebody did something: pressed, played, opened. */
  touch(at) { this.lastInputAt = Math.max(this.lastInputAt, at); }

  /**
   * A screen comes in, with a person or without one. One screen has one visit, so coming in again replaces the old one.
   * @param {Object} asked
   * @param {{id?: string, person?: string, name?: string, visitor?: boolean, from: string}|null} asked.attendee
   *   `id` is somebody who is already here, `person` one of the household. Anybody else gives a name, as a visitor.
   * @param {{id: string, shared?: boolean}} asked.screen
   * @param {() => string} newId
   */
  join({ attendee = null, screen } = {}, newId) {
    if (!isObject(screen) || !isNamedId(screen.id) || !optional(screen.shared, 'boolean')) {
      throw invalid('screen_required', 'A screen needs an id, and shared is true or false');
    }
    const who = attendee === null ? null : this.#arrive(attendee, newId);
    const visit = { id: newId(), attendeeId: who?.id ?? null, screenId: screen.id, shared: screen.shared === true, ready: null };
    this.#visits = [...this.#visits.filter(row => row.screenId !== screen.id), visit];
    return visit;
  }

  #arrive(given, newId) {
    if (!isObject(given)) throw invalid('invalid_attendee', 'An attendee has an id, or a person, or a name');
    const { id, person, name, visitor, from } = given;
    if (!FROM.includes(from)) throw new TypeError('An attendee comes from home or from outside');
    if (id !== undefined) {
      const known = this.attendee(id);
      known.from = from;
      return known;
    }
    if (person !== undefined && (!isNamedId(person) || person.startsWith('visitor-'))) {
      throw invalid('invalid_attendee', 'A person is one household id');
    }
    if (!optional(visitor, 'boolean') || (visitor !== undefined && visitor !== (person === undefined))) {
      throw invalid('invalid_attendee', 'A visitor is somebody without a household id');
    }
    if (!optional(name, 'string')) throw invalid('invalid_attendee', 'A name is text');
    const called = name?.trim().slice(0, 40) || person;
    if (!called) throw invalid('name_required', 'A visitor gives a name');
    const known = person && this.#attendees.find(row => row.person === person);
    if (known) {
      known.from = from;
      return known;
    }
    const arrived = { id: newId(), person: person ?? null, name: called, visitor: person === undefined, from };
    this.#attendees.push(arrived);
    return arrived;
  }

  visit(id) {
    const visit = this.#visits.find(row => row.id === id);
    if (!visit) throw missing('no_such_visit', 'This screen is not in the gathering');
    return visit;
  }

  attendee(id) {
    const attendee = this.#attendees.find(row => row.id === id);
    if (!attendee) throw missing('no_such_attendee', 'Nobody here has that id');
    return attendee;
  }

  /** Who a visit belongs to, or null for a screen without a person. */
  attendeeOf(visit) { return visit.attendeeId === null ? null : this.attendee(visit.attendeeId); }

  /** False once one of this person's screens says that it cannot show what is open. */
  isReady(attendeeId) { return !this.#visits.some(row => row.attendeeId === attendeeId && row.ready === false); }

  activity(id) {
    const activity = this.#activities.find(row => row.id === id);
    if (!activity) throw missing('no_such_activity', 'That activity is not in the gathering');
    return activity;
  }

  add({ id, kind }) {
    const activity = { id, kind, state: 'paused', since: 0, holders: [] };
    this.#activities.push(activity);
    return activity;
  }

  /** This activity is the open one now, and the one that was open waits. */
  show(activity) {
    if (this.current) this.current.state = 'paused';
    this.#activities = [...this.#activities.filter(row => row !== activity), activity];
    activity.state = 'open';
    activity.since = this.number + 1;
  }

  remove(activity) { this.#activities = this.#activities.filter(row => row !== activity); }

  /** The part this person has in an activity, as `{ part, attendeeId, creditId }`, or null. */
  holding(activity, attendeeId) {
    return (attendeeId && activity.holders.find(row => row.attendeeId === attendeeId)) || null;
  }

  /** Throws when a part has no room for one more. `capacity` null is any number. */
  checkRoom(activity, { id, capacity }) {
    if (capacity !== null && activity.holders.filter(row => row.part === id).length >= capacity) {
      throw new GatheringError('part_taken', 'Somebody has that part');
    }
  }

  give(activity, part, attendeeId, creditId = attendeeId) {
    activity.holders = [...activity.holders.filter(row => row.attendeeId !== attendeeId), { part, attendeeId, creditId }];
  }

  /** What is saved. `savedOf` gives each activity's own part of it. What a screen last said of itself is not saved. */
  toRecord(savedOf) {
    return {
      version: 1,
      id: this.id,
      state: 'open',
      number: this.number,
      openedAt: new Date(this.openedAt).toISOString(),
      lastInputAt: new Date(this.lastInputAt).toISOString(),
      attendees: this.#attendees.map(({ id, person, name, visitor, from }) => ({ id, person, name, visitor, from })),
      visits: this.#visits.map(({ id, attendeeId, screenId, shared }) => ({ id, attendeeId, screenId, shared })),
      activities: this.#activities.map(activity => ({
        id: activity.id, kind: activity.kind, state: activity.state, since: activity.since,
        holders: activity.holders.map(({ part, attendeeId, creditId }) => ({ part, attendeeId, creditId })),
        saved: savedOf(activity),
      })),
      program: null,
    };
  }

  /** From a record that `isGatheringRecord` accepts. */
  static fromRecord({ id, number, openedAt, lastInputAt, attendees, visits, activities }) {
    return new Gathering({
      id, number, openedAt: Date.parse(openedAt), lastInputAt: Date.parse(lastInputAt),
      attendees: attendees.map(row => ({ ...row })),
      visits: visits.map(row => ({ ...row, ready: null })),
      activities: activities.map(({ saved: _saved, ...row }) => ({ ...row, holders: row.holders.map(holder => ({ ...holder })) })),
    });
  }
}

const isTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const areRows = (rows, accepts) => Array.isArray(rows) && rows.every(row => isObject(row) && isId(row.id) && accepts(row))
  && new Set(rows.map(row => row.id)).size === rows.length;

/** Whether a saved document is a whole gathering, with nobody and nothing named that is not in it. */
export function isGatheringRecord(value) {
  if (!isObject(value) || value.version !== 1 || value.state !== 'open' || !isId(value.id)
    || !isCount(value.number) || !isTime(value.openedAt) || !isTime(value.lastInputAt)) return false;
  if (!areRows(value.attendees, row => typeof row.name === 'string' && typeof row.visitor === 'boolean' && FROM.includes(row.from)
    && (row.visitor ? row.person === null : typeof row.person === 'string'))) return false;
  const here = new Set(value.attendees.map(row => row.id));
  return areRows(value.visits, row => typeof row.screenId === 'string' && typeof row.shared === 'boolean'
      && (row.attendeeId === null || here.has(row.attendeeId)))
    && areRows(value.activities, row => typeof row.kind === 'string' && ['open', 'paused'].includes(row.state) && isCount(row.since)
      && Array.isArray(row.holders)
      && row.holders.every(holder => isObject(holder) && typeof holder.part === 'string' && here.has(holder.attendeeId) && here.has(holder.creditId)))
    && value.activities.filter(row => row.state === 'open').length <= 1;
}
