/**
 * Small, pure edits to a program. Every edit the planner makes is one of
 * these commands; the server applies them under the series write lane.
 *
 * applyCommand(program, command, { currentDate, calendar })
 *   -> { program, before, after, dates }
 * `calendar` (the series calendar) is needed to move a meeting.
 *
 * Never mutates its input. `before` and `after` are restore payloads that
 * undo and redo the edit: { path, value } for one change, otherwise
 * { changes: [{ path, value }], placements: [{ row, section, prev, next }],
 *   memberships: [{ row, date, list, member }],
 *   presence: [{ person, id, date, list, member }] }. Paths are recorded at the
 * leaf (one cell, one date, one person on one date), so undoing one edit
 * never reverts another.
 * A row's place is recorded by row id and neighbours, never by index, so an
 * undo puts back only that row. `dates` lists the meeting dates whose columns changed,
 * or null when the edit can change every open date.
 *
 * Throws an Error with `code`: 'held_occurrence' for a date before
 * `currentDate`, 'not_a_meeting_date' for an open date off the calendar's
 * meeting day (when a calendar is given), 'unknown_row', or 'invalid_command'.
 */
import { rowState } from './presence.mjs';
import { WEEKDAYS, addDays, meetingDatesFrom } from './occurrences.mjs';
import { MEETING_LOOKAROUND_COUNT, MEETING_LOOKAROUND_DAYS } from './agendaPolicy.mjs';

const ROW_SETTINGS = ['title', 'label', 'item', 'rule', 'setup'];
const DATE_PATTERN = /^\d{4}-\d\d-\d\d$/;
// Row ids end up in list uids and file paths: plain ids only.
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
// Maps at this depth or deeper (rows.<id>.cells) are removed when an undo empties them.
const MIN_PRUNED_DEPTH = 3; // literal: a path depth (rows.<id>.cells)

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function isDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value; // literal: the date part of an ISO timestamp
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function dayBefore(date) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10); // literal: the date part of an ISO timestamp
}

/* ---------- paths ---------- */

function clone(value) {
  if (value === undefined) {
    return undefined;
  }
  return structuredClone(value);
}

function readAt(document, path) {
  let node = document;
  for (const key of path) {
    if (node === null || typeof node !== 'object' || !Object.hasOwn(node, key)) {
      return undefined;
    }
    node = node[key];
  }
  return node;
}

/**
 * Write `value` at `path`, creating objects on the way. Undefined deletes the
 * key, and then removes maps it leaves empty inside a row (such as `cells`).
 */
function writeAt(document, path, value) {
  let node = document;
  for (const key of path.slice(0, -1)) {
    if (node[key] === null || typeof node[key] !== 'object') {
      node[key] = {};
    }
    node = node[key];
  }
  const last = path[path.length - 1];
  if (value !== undefined) {
    node[last] = clone(value);
    return;
  }
  delete node[last];
  for (let depth = path.length - 1; depth >= MIN_PRUNED_DEPTH; depth -= 1) {
    const holder = readAt(document, path.slice(0, depth - 1));
    const key = path[depth - 1];
    if (!isObject(holder?.[key]) || Object.keys(holder[key]).length) {
      return;
    }
    delete holder[key];
  }
}

/* ---------- memberships: one date in a row's `on` or `off` list ---------- */

function membershipOf(program, { row, date, list }) {
  const dates = program.rows[row]?.[list] || [];
  return { row, date, list, member: dates.includes(date) };
}

function setMembership(program, { row, date, list, member }) {
  const target = program.rows[row];
  if (!target) {
    fail('unknown_row', 'No such row');
  }
  const without = withoutDate(target[list], date);
  setList(target, list, member ? withDate(without, date) : without);
}

/* ---------- presence: one person on one date, in their `on` or `away` list ---------- */

function findPerson(program, person) {
  return (program.people || []).find((entry) => samePerson(entry.person, person));
}

/** { person, id, date, list, member }: `id` is the person's program id when they have one. */
function presenceOf(program, { person, id, date, list }) {
  const entry = findPerson(program, person);
  const member = Boolean(entry?.[list]?.includes(date));
  const presence = { person: { kind: person.kind, id: person.id }, date, list, member };
  const programId = entry?.id ?? id;
  if (programId !== undefined) {
    presence.id = programId;
  }
  return presence;
}

/**
 * Put one person's date in or out of their list. A one-date person gains an
 * entry (with `id`) for their first date and loses it with their last.
 */
function setPresence(program, { person, id, date, list, member }) {
  program.people = program.people || [];
  const entry = findPerson(program, person);
  if (list === 'away') {
    if (!entry || entry.on) {
      fail('invalid_command', 'Only someone always here can be away');
    }
    const without = withoutDate(entry.away, date);
    setList(entry, 'away', member ? withDate(without, date) : without);
    return;
  }
  if (entry && !entry.on) {
    fail('invalid_command', 'Already one of the people');
  }
  if (!entry) {
    if (!member) {
      return;
    }
    if (typeof id !== 'string' || !SAFE_ID.test(id) || program.people.some((other) => other.id === id)) {
      fail('invalid_command', 'A new person needs an unused id');
    }
    program.people.push({ id, person: { kind: person.kind, id: person.id }, on: [date] });
    return;
  }
  const without = withoutDate(entry.on, date);
  entry.on = member ? withDate(without, date) : without;
  if (!entry.on.length) {
    program.people = program.people.filter((other) => other !== entry);
  }
}

/* ---------- placements: where a row sits, by row id ---------- */

/** { row, section, prev, next }: the row's section and its neighbours; section null when placed nowhere. */
function placementOf(program, rowId) {
  for (const section of program.sections) {
    const index = section.rows.indexOf(rowId);
    if (index >= 0) {
      return {
        row: rowId,
        section: section.uid,
        prev: section.rows[index - 1] ?? null,
        next: section.rows[index + 1] ?? null,
      };
    }
  }
  return { row: rowId, section: null, prev: null, next: null };
}

function removeFromSections(program, rowId) {
  for (const section of program.sections) {
    const index = section.rows.indexOf(rowId);
    if (index >= 0) {
      section.rows.splice(index, 1);
    }
  }
}

/**
 * Put a row back by its neighbours: after `prev`; first when it had no `prev`;
 * before `next` when `prev` has gone; otherwise at the end.
 */
function place(program, placement) {
  removeFromSections(program, placement.row);
  if (placement.section === null) {
    return;
  }
  const section = program.sections.find((entry) => entry.uid === placement.section);
  if (!section) {
    fail('invalid_command', 'The row\'s section no longer exists');
  }
  let position = section.rows.length;
  if (placement.prev === null) {
    position = 0;
  } else if (section.rows.includes(placement.prev)) {
    position = section.rows.indexOf(placement.prev) + 1;
  } else if (placement.next !== null && section.rows.includes(placement.next)) {
    position = section.rows.indexOf(placement.next);
  }
  section.rows.splice(position, 0, placement.row);
}

function restorePayload(document, { paths, placed, members, presence }) {
  const changes = paths.map((path) => ({ path, value: clone(readAt(document, path)) }));
  if (!placed.length && !members.length && !presence.length && changes.length === 1) {
    return changes[0];
  }
  const payload = {};
  if (changes.length) {
    payload.changes = changes;
  }
  if (placed.length) {
    payload.placements = placed.map((rowId) => placementOf(document, rowId));
  }
  if (members.length) {
    payload.memberships = members.map((entry) => membershipOf(document, entry));
  }
  if (presence.length) {
    payload.presence = presence.map((entry) => presenceOf(document, entry));
  }
  return payload;
}

function payloadChanges(payload) {
  if (payload.changes) {
    return payload.changes;
  }
  if (payload.path) {
    return [{ path: payload.path, value: payload.value }];
  }
  return [];
}

/** A row itself, its settings or its place: undoing these over later edits would lose them. */
function isStructural(payload) {
  if (payload.placements?.length) {
    return true;
  }
  return payloadChanges(payload).some(({ path }) => {
    if (path[0] === 'sections') {
      return true;
    }
    return path[0] === 'rows' && (path.length <= 2 || ROW_SETTINGS.includes(path[2]));
  });
}

/**
 * Whether the program still holds what an edit wrote (its `after`), before
 * undoing it. Returns { clean, structural, current } where `current` lists
 * the values now at the edit's paths that differ.
 */
export function undoCheck(program, after) {
  const current = [];
  for (const change of payloadChanges(after)) {
    const value = readAt(program, change.path);
    if (JSON.stringify(value) !== JSON.stringify(change.value)) {
      current.push({ path: change.path, value: clone(value) });
    }
  }
  for (const membership of after.memberships || []) {
    const now = membershipOf(program, membership);
    if (now.member !== membership.member) {
      current.push(now);
    }
  }
  for (const presence of after.presence || []) {
    const now = presenceOf(program, presence);
    if (now.member !== presence.member) {
      current.push(now);
    }
  }
  let placed = true;
  for (const placement of after.placements || []) {
    if (placementOf(program, placement.row).section !== placement.section) {
      placed = false;
    }
  }
  return { clean: placed && current.length === 0, structural: isStructural(after), current };
}

/* ---------- checks ---------- */

function requireDate(date, field = 'date') {
  if (!isDate(date)) {
    fail('invalid_command', `${field} must be a meeting date`);
  }
}

/**
 * An open date, and with the calendar known, a date the series meets on: a
 * command made before the meeting day changed names a date that is no
 * longer a meeting.
 */
function requireOpenDate(date, currentDate, calendar) {
  requireDate(date);
  if (currentDate && date < currentDate) {
    fail('held_occurrence', 'That meeting has already happened');
  }
  const day = WEEKDAYS.indexOf(calendar?.meeting_day);
  if (day >= 0 && new Date(`${date}T00:00:00Z`).getUTCDay() !== day) {
    fail('not_a_meeting_date', 'The series does not meet on that date');
  }
}

/** A moved meeting stays after the meeting before it and before the one after it. */
function requireBetweenMeetings(date, heldOn, calendar) {
  if (!calendar) {
    fail('invalid_command', 'Moving a meeting needs the series calendar');
  }
  const around = meetingDatesFrom({ calendar, from: addDays(date, -MEETING_LOOKAROUND_DAYS), count: MEETING_LOOKAROUND_COUNT });
  const previous = around.filter((candidate) => candidate < date).pop();
  const next = around.find((candidate) => candidate > date);
  if (heldOn <= previous || heldOn >= next) {
    fail('invalid_command', 'A meeting can move only to a day after the one before it and before the one after it');
  }
}

function requireRow(program, rowId) {
  if (typeof rowId !== 'string' || !Object.hasOwn(program.rows, rowId)) {
    fail('unknown_row', 'No such row');
  }
  return program.rows[rowId];
}

function requireCellValue(value) {
  if (!isObject(value) || Object.hasOwn(value, 'uid')) {
    fail('invalid_command', 'A cell value must be an object of list-item fields');
  }
}

function requireSection(program, sectionUid) {
  const section = program.sections.find((entry) => entry.uid === sectionUid);
  if (!section) {
    fail('invalid_command', 'No such section');
  }
  return section;
}

/* ---------- affected dates ---------- */

function cellCanCarry(row, cell) {
  return row.rule?.kind !== 'repeat' || Boolean(cell?.carry);
}

/** A cell edit on a repeat row without carry changes its own date only. */
function cellDates(row, date, ...cells) {
  if (cells.some((cell) => cellCanCarry(row, cell))) {
    return null;
  }
  return [date];
}

/* ---------- presence lists ---------- */

function withoutDate(list, date) {
  return (list || []).filter((entry) => entry !== date);
}

function requirePerson(person) {
  const known = isObject(person) && ['user', 'guest'].includes(person.kind);
  if (!known || typeof person.id !== 'string' || !person.id) {
    fail('invalid_command', 'A person is a user or a guest, by id');
  }
  return person;
}

function samePerson(a, b) {
  return a?.kind === b.kind && a?.id === b.id;
}

/** Rows whose setup names the person (by program id) among chosen players. */
function rowsChoosing(program, personId) {
  return Object.entries(program.rows)
    .filter(([, row]) => row.setup?.participants?.mode === 'explicit')
    .filter(([, row]) => (row.setup.participants.ids || []).includes(personId))
    .map(([rowId]) => rowId);
}

function withDate(list, date) {
  return [...(list || []), date].sort();
}

function setList(row, key, list) {
  if (list.length) {
    row[key] = list;
  } else {
    delete row[key];
  }
}

/* ---------- occurrences ---------- */

function setOccurrenceField(program, date, key, value) {
  program.occurrences = program.occurrences || {};
  const entry = { ...(program.occurrences[date] || {}) };
  if (value === undefined) {
    delete entry[key];
  } else {
    entry[key] = value;
  }
  if (Object.keys(entry).length) {
    program.occurrences[date] = entry;
  } else {
    delete program.occurrences[date];
  }
}

/* ---------- handlers ----------
 * Each handler checks its command against `program` (a clone, not yet
 * changed) and returns { paths, apply, dates }: the paths the edit touches,
 * a function that makes the edit on the clone, and the affected dates.
 */

const handlers = {
  'set-cell'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    const row = requireRow(program, command.row);
    requireCellValue(command.value);
    const previous = row.cells?.[command.date];
    const next = { ...(previous || {}), ...command.value };
    const path = ['rows', command.row, 'cells', command.date];
    const apply = () => writeAt(program, path, next);
    return { paths: [path], apply, dates: cellDates(row, command.date, previous, next) };
  },

  'clear-cell'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    const row = requireRow(program, command.row);
    const previous = row.cells?.[command.date];
    const path = ['rows', command.row, 'cells', command.date];
    const apply = () => writeAt(program, path, undefined);
    return { paths: [path], apply, dates: cellDates(row, command.date, previous) };
  },

  'set-cell-on'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    const row = requireRow(program, command.row);
    if (typeof command.on !== 'boolean') {
      fail('invalid_command', 'on must be true or false');
    }
    const apply = () => {
      const target = program.rows[command.row];
      if (command.on) {
        setList(target, 'off', withoutDate(target.off, command.date));
        if (rowState(target, command.date) !== 'on') {
          setList(target, 'on', withDate(target.on, command.date));
        }
      } else {
        setList(target, 'on', withoutDate(target.on, command.date));
        if (rowState(target, command.date) === 'on') {
          setList(target, 'off', withDate(target.off, command.date));
        }
      }
    };
    const members = [
      { row: command.row, date: command.date, list: 'off' },
      { row: command.row, date: command.date, list: 'on' },
    ];
    const dates = row.rule?.kind === 'repeat' ? [command.date] : null;
    return { paths: [], members, apply, dates };
  },

  'set-row-on'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    requireRow(program, command.row);
    if (typeof command.on !== 'boolean') {
      fail('invalid_command', 'on must be true or false');
    }
    const path = ['rows', command.row, 'off_from'];
    const value = command.on ? undefined : command.date;
    return { paths: [path], apply: () => writeAt(program, path, value), dates: null };
  },

  'add-row'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    const rowId = command.rowId;
    if (typeof rowId !== 'string' || !SAFE_ID.test(rowId)) {
      fail('invalid_command', 'A row id is letters, digits, dot, dash or underscore');
    }
    if (Object.hasOwn(program.rows, rowId)) {
      fail('invalid_command', 'A new row needs an unused id');
    }
    if (!isObject(command.row) || Object.hasOwn(command.row, 'uid')) {
      fail('invalid_command', 'A new row needs its settings');
    }
    const section = requireSection(program, command.section);
    if (command.before !== undefined && !section.rows.includes(command.before)) {
      fail('invalid_command', 'The row to insert before is not in that section');
    }
    const row = {
      ...command.row,
      item: command.row.item || {},
      rule: command.row.rule || { kind: 'repeat' },
    };
    delete row.span;
    delete row.on;
    if (command.once) {
      row.on = [command.date];
    } else {
      row.span = { from: command.date, until: null };
    }
    const apply = () => {
      program.rows[rowId] = row;
      const position = command.before === undefined ? section.rows.length : section.rows.indexOf(command.before);
      section.rows.splice(position, 0, rowId);
    };
    return { paths: [['rows', rowId]], placed: [rowId], apply, dates: null };
  },

  // A person here for one date (a guest): someone already here for other
  // dates gains the date; someone always here needs nothing added.
  'add-person'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    const person = requirePerson(command.person);
    const existing = findPerson(program, person);
    if (existing && !existing.on) {
      fail('invalid_command', 'Already one of the people');
    }
    const idUsed = (program.people || []).some((entry) => entry.id === command.id);
    if (!existing && (typeof command.id !== 'string' || !SAFE_ID.test(command.id) || idUsed)) {
      fail('invalid_command', 'A new person needs an unused id');
    }
    const presence = { person, id: existing?.id ?? command.id, date: command.date, list: 'on' };
    const apply = () => setPresence(program, { ...presence, member: true });
    return { paths: [], presence: [presence], apply, dates: null };
  },

  // A one-date person not coming after all: they lose the date. With no date
  // left they leave the people, and the rows that chose them as players.
  'remove-person'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    const person = requirePerson(command.person);
    const existing = findPerson(program, person);
    if (!existing?.on?.includes(command.date)) {
      fail('invalid_command', 'Not here for that date only');
    }
    const leaving = existing.on.length === 1;
    const choosing = leaving ? rowsChoosing(program, existing.id) : [];
    const paths = choosing.map((rowId) => ['rows', rowId, 'setup', 'participants', 'ids']);
    const presence = { person, id: existing.id, date: command.date, list: 'on' };
    const apply = () => {
      setPresence(program, { ...presence, member: false });
      for (const path of paths) {
        writeAt(program, path, readAt(program, path).filter((id) => id !== existing.id));
      }
    };
    return { paths, presence: [presence], apply, dates: null };
  },

  // Someone always here, away on one date (or back for it).
  'set-away'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    const person = requirePerson(command.person);
    if (typeof command.away !== 'boolean') {
      fail('invalid_command', 'away must be true or false');
    }
    const existing = findPerson(program, person);
    if (!existing || existing.on) {
      fail('invalid_command', 'Only someone always here can be away');
    }
    const presence = { person, date: command.date, list: 'away' };
    const apply = () => setPresence(program, { ...presence, member: command.away });
    return { paths: [], presence: [presence], apply, dates: null };
  },

  'delete-row'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    const row = requireRow(program, command.row);
    const spanStartedBefore = Boolean(row.span) && row.span.from < command.date;
    const playedBefore = spanStartedBefore || (row.on || []).some((date) => date < command.date);
    const apply = () => {
      if (!playedBefore) {
        delete program.rows[command.row];
        removeFromSections(program, command.row);
        return;
      }
      const target = program.rows[command.row];
      if (target.span) {
        target.span = { ...target.span, until: dayBefore(command.date) };
      }
      setList(target, 'on', (target.on || []).filter((date) => date < command.date));
    };
    const placed = playedBefore ? [] : [command.row];
    return { paths: [['rows', command.row]], placed, apply, dates: null };
  },

  'update-row'({ program, command }) {
    requireRow(program, command.row);
    if (!isObject(command.changes) || !Object.keys(command.changes).length) {
      fail('invalid_command', 'Nothing to change');
    }
    const keys = Object.keys(command.changes);
    if (keys.some((key) => !ROW_SETTINGS.includes(key))) {
      fail('invalid_command', 'Only a row\'s own settings can be changed here');
    }
    const paths = keys.map((key) => ['rows', command.row, key]);
    const apply = () => {
      for (const key of keys) {
        const value = command.changes[key];
        writeAt(program, ['rows', command.row, key], value === null ? undefined : value);
      }
    };
    return { paths, apply, dates: null };
  },

  'move-row'({ program, command }) {
    requireRow(program, command.row);
    const target = requireSection(program, command.section);
    if (command.before !== undefined) {
      if (command.before === command.row || !target.rows.includes(command.before)) {
        fail('invalid_command', 'The row to move before is not in that section');
      }
    }
    const apply = () => {
      removeFromSections(program, command.row);
      const position = command.before === undefined ? target.rows.length : target.rows.indexOf(command.before);
      target.rows.splice(position, 0, command.row);
    };
    return { paths: [], placed: [command.row], apply, dates: null };
  },

  'swap-cells'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    const first = requireRow(program, command.first);
    const second = requireRow(program, command.second);
    if (command.first === command.second) {
      fail('invalid_command', 'Swap needs two rows');
    }
    let firstValue = second.cells?.[command.date];
    let secondValue = first.cells?.[command.date];
    if (command.values !== undefined) {
      firstValue = command.values?.[command.first];
      secondValue = command.values?.[command.second];
      requireCellValue(firstValue);
      requireCellValue(secondValue);
    }
    const firstPath = ['rows', command.first, 'cells', command.date];
    const secondPath = ['rows', command.second, 'cells', command.date];
    const apply = () => {
      writeAt(program, firstPath, firstValue);
      writeAt(program, secondPath, secondValue);
    };
    const firstDates = cellDates(first, command.date, firstValue, secondValue);
    const secondDates = cellDates(second, command.date, firstValue, secondValue);
    const dates = firstDates && secondDates ? [command.date] : null;
    return { paths: [firstPath, secondPath], apply, dates };
  },

  'skip-occurrence'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    if (typeof command.skipped !== 'boolean') {
      fail('invalid_command', 'skipped must be true or false');
    }
    const value = command.skipped ? true : undefined;
    const apply = () => setOccurrenceField(program, command.date, 'skipped', value);
    return { paths: [['occurrences', command.date]], apply, dates: null };
  },

  'move-occurrence'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    if (command.held_on !== null && command.held_on !== undefined) {
      requireDate(command.held_on, 'held_on');
      requireBetweenMeetings(command.date, command.held_on, calendar);
    }
    const value = command.held_on || undefined;
    const apply = () => setOccurrenceField(program, command.date, 'held_on', value);
    return { paths: [['occurrences', command.date]], apply, dates: [command.date] };
  },

  'set-note'({ program, command, currentDate, calendar }) {
    requireOpenDate(command.date, currentDate, calendar);
    if (command.note !== null && command.note !== undefined && typeof command.note !== 'string') {
      fail('invalid_command', 'A note is text');
    }
    const value = command.note ? command.note : undefined;
    const apply = () => setOccurrenceField(program, command.date, 'note', value);
    return { paths: [['occurrences', command.date]], apply, dates: [command.date] };
  },

  restore({ program, command, currentDate, calendar }) {
    const changes = payloadChanges(command);
    const placements = command.placements || [];
    const memberships = command.memberships || [];
    const presence = command.presence || [];
    if (!changes.length && !placements.length && !memberships.length && !presence.length) {
      fail('invalid_command', 'Nothing to restore');
    }
    for (const change of changes) {
      if (!Array.isArray(change.path) || !change.path.length) {
        fail('invalid_command', 'Restore needs a path');
      }
      for (const key of change.path) {
        if (isDate(key)) {
          requireOpenDate(key, currentDate, calendar);
        }
      }
    }
    for (const membership of memberships) {
      requireRow(program, membership.row);
      requireOpenDate(membership.date, currentDate, calendar);
      if (!['on', 'off'].includes(membership.list) || typeof membership.member !== 'boolean') {
        fail('invalid_command', 'A restored checkbox needs its list and state');
      }
    }
    for (const entry of presence) {
      requirePerson(entry.person);
      requireOpenDate(entry.date, currentDate, calendar);
      if (!['on', 'away'].includes(entry.list) || typeof entry.member !== 'boolean') {
        fail('invalid_command', 'A restored person needs their list and state');
      }
    }
    const apply = () => {
      for (const change of changes) {
        writeAt(program, change.path, change.value);
      }
      for (const placement of placements) {
        place(program, placement);
      }
      for (const membership of memberships) {
        setMembership(program, membership);
      }
      for (const entry of presence) {
        setPresence(program, entry);
      }
    };
    const placed = placements.map((placement) => placement.row);
    const members = memberships.map(({ row, date, list }) => ({ row, date, list }));
    const people = presence.map(({ person, id, date, list }) => ({ person, id, date, list }));
    const paths = changes.map((change) => change.path);
    return { paths, placed, members, presence: people, apply, dates: null };
  },
};

export const COMMAND_TYPES = Object.keys(handlers);

export function applyCommand(program, command, { currentDate, calendar } = {}) {
  const handler = handlers[command?.type];
  if (!handler) {
    fail('invalid_command', 'Unknown command');
  }
  const next = structuredClone(program);
  const plan = handler({ program: next, command, currentDate, calendar });
  const touched = {
    paths: plan.paths, placed: plan.placed || [], members: plan.members || [], presence: plan.presence || [],
  };
  const before = restorePayload(program, touched);
  plan.apply();
  const after = restorePayload(next, touched);
  return { program: next, before, after, dates: plan.dates };
}
