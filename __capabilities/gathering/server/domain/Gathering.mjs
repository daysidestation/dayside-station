import { GatheringError } from './GatheringError.mjs';

const isThere = (visit, at) => at - visit.usedAt < THERE_MS;
const isText = (value, shape) => typeof value === 'string' && shape.test(value);
const isId = value => isText(value, /^[\w-]{1,64}$/);
/** A person's or a screen's id, as the household names them. */
const isNamedId = value => isText(value, /^[^\s/\\]{1,64}$/);
const FROM = ['home', 'outside'];
/** How many screens and people one gathering holds, and after how long an unused screen may be dropped. */
export const GATHERING_LIMITS = Object.freeze({ visits: 40, attendees: 20, staleMs: 5 * 60 * 1000 });
/** A screen that was not seen for this long is not there any more. A page reads every few seconds. */
const THERE_MS = 30_000;

const invalid = (code, message) => new GatheringError(code, message, 'invalid');
const missing = (code, message) => new GatheringError(code, message, 'missing');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const optional = (value, type) => value === undefined || typeof value === type;
const checkFrom = from => { if (!FROM.includes(from)) throw new TypeError('A request comes from home or from outside'); };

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
  /** Counts what screens said of being ready, so that the last one is known. */
  #said = 0;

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
   *
   * Every visit of a person comes from where the person does. So nobody from outside can be somebody who is here from
   * home, and somebody at home who takes the place of a person from outside puts that person's other screens out.
   *
   * @param {Object} asked
   * @param {{id?: string, person?: string, name?: string, visitor?: boolean}|null} asked.attendee
   *   `id` is somebody who is already here, `person` one of the household. Anybody else gives a name, as a visitor.
   * @param {{id: string, shared?: boolean}} asked.screen
   * @param {'home'|'outside'} asked.from  how the request came in
   * @param {() => string} newId
   * @param {number} at
   */
  join({ attendee = null, screen, from } = {}, newId, at) {
    checkFrom(from);
    if (!isObject(screen) || !isNamedId(screen.id) || !optional(screen.shared, 'boolean')) {
      throw invalid('screen_required', 'A screen needs an id, and shared is true or false');
    }
    if (attendee === null && from !== 'home') throw invalid('name_required', 'Say who you are');
    const who = attendee === null ? null : this.#whoIs(attendee, from, newId);
    const before = this.#visits.find(row => row.screenId === screen.id && row.attendeeId === (who?.id ?? null));
    const visits = this.#visits.filter(row => !(row.screenId === screen.id && (from === 'home' || this.#cameFrom(row) === from))
      && !(who && who.from !== from && row.attendeeId === who.id));
    const room = this.#makeRoom(visits, who, from, at);
    if (who) who.from = from;
    const visit = { id: newId(), attendeeId: who?.id ?? null, screenId: screen.id, shared: screen.shared === true,
      ready: before?.ready ?? null, said: before?.said ?? 0, usedAt: at };
    this.#attendees = room.attendees;
    this.#visits = [...room.visits, visit];
    return visit;
  }

  /** The attendee that is meant: one who is here, or a new one who is not added yet. */
  #whoIs(given, from, newId) {
    if (!isObject(given)) throw invalid('invalid_attendee', 'An attendee has an id, or a person, or a name');
    const { id, person, name, visitor } = given;
    if (person !== undefined && (!isNamedId(person) || person.startsWith('visitor-'))) {
      throw invalid('invalid_attendee', 'A person is one household id');
    }
    if (id === undefined && visitor !== undefined && visitor !== (person === undefined)) {
      throw invalid('invalid_attendee', 'A visitor is somebody without a household id');
    }
    if (!optional(name, 'string')) throw invalid('invalid_attendee', 'A name is text');
    const known = id !== undefined ? this.attendee(id) : person && this.#attendees.find(row => row.person === person);
    if (known) {
      if (known.from === 'home' && from !== 'home') throw new GatheringError('already_here', 'This person is already here, at home');
      return known;
    }
    const called = name?.trim().slice(0, 40) || person;
    if (!called) throw invalid('name_required', 'A visitor gives a name');
    return { id: newId(), person: person ?? null, name: called, visitor: person === undefined, from };
  }

  /**
   * The visits and people that stay when one more comes in. At the limit, screens that nobody uses any more go first, and
   * for somebody at home also screens outside. People go with their last screen, unless they have a part.
   */
  #makeRoom(before, who, from, at) {
    let visits = before;
    let attendees = who && !this.#attendees.includes(who) ? [...this.#attendees, who] : this.#attendees;
    const isFull = () => visits.length >= GATHERING_LIMITS.visits || attendees.length > GATHERING_LIMITS.attendees;
    const hasPart = ({ id }) => this.#activities.some(({ holders }) => holders.some(row => row.attendeeId === id || row.creditId === id));
    const drop = gone => {
      visits = visits.filter(row => !gone(row));
      attendees = attendees.filter(row => row === who || hasPart(row) || visits.some(({ attendeeId }) => attendeeId === row.id));
    };
    if (isFull()) drop(row => at - row.usedAt >= GATHERING_LIMITS.staleMs);
    while (from === 'home' && isFull()) {
      const outside = visits.find(row => this.#cameFrom(row) !== 'home');
      if (!outside) break;
      drop(row => row === outside);
    }
    if (isFull()) throw new GatheringError('gathering_full', 'There is no room for more people here.');
    return { visits, attendees };
  }

  #cameFrom(visit) { return this.attendeeOf(visit)?.from ?? 'home'; }

  /** `from` is how the request came in: one from outside gets no visit from home, whatever handle it has. */
  visit(id, from) {
    checkFrom(from);
    const visit = this.#visits.find(row => row.id === id);
    if (!visit || (from !== 'home' && this.#cameFrom(visit) === 'home')) throw missing('no_such_visit', 'This screen is not in the gathering');
    return visit;
  }

  /** This screen can show what is open, or cannot. */
  say(visit, ready) {
    visit.ready = ready;
    visit.said = this.#said += 1;
  }

  attendee(id) {
    const attendee = this.#attendees.find(row => row.id === id);
    if (!attendee) throw missing('no_such_attendee', 'Nobody here has that id');
    return attendee;
  }

  /** Who a visit belongs to, or null for a screen without a person. */
  attendeeOf(visit) { return visit.attendeeId === null ? null : this.attendee(visit.attendeeId); }

  /** True when none of this person's screens is there any more. Their part stays theirs. */
  isAway(attendeeId, at) { return !this.#visits.some(row => row.attendeeId === attendeeId && isThere(row, at)); }

  /** False when, of this person's screens that are still there, the last one to say so cannot show what is open. */
  isReady(attendeeId, at) {
    const said = this.#visits.filter(row => row.attendeeId === attendeeId && row.ready !== null && isThere(row, at));
    return said.length === 0 || said.reduce((last, row) => (row.said > last.said ? row : last)).ready;
  }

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
      throw new GatheringError('part_taken', 'Somebody has that seat');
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

  /** From an open record that `isGatheringRecord` accepts. Every screen counts as used `at` this time. */
  static fromRecord({ id, number, openedAt, lastInputAt, attendees, visits, activities }, at) {
    return new Gathering({
      id, number, openedAt: Date.parse(openedAt), lastInputAt: Date.parse(lastInputAt),
      attendees: attendees.map(row => ({ ...row })),
      visits: visits.map(row => ({ ...row, ready: null, said: 0, usedAt: at })),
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
  if (!isObject(value) || value.version !== 1 || !['open', 'ended'].includes(value.state) || !isId(value.id)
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
