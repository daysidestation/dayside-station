// fakeServer.js — an in-memory stand-in for the agenda program API (table,
// commands, undo, journal, rule check), built on the same portable functions
// the server uses. For the journey tests and the development preview only.
import { OccurrenceId } from '../../../portable/OccurrenceId.mjs';
import { applyCommand } from '../../../portable/programCommands.mjs';
import { resolveTable } from '../../../portable/resolveTable.mjs';
import { addDays, currentOccurrence, meetingDatesFrom } from '../../../portable/occurrences.mjs';

const HELD_BEFORE = 2;
const COLUMN_COUNT = 9;

function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function envelope(document) {
  return { document: structuredClone(document), etag: null };
}

function heldRows(program, rows) {
  return program.sections.flatMap((section) => section.rows)
    .filter((rowId) => rows[rowId])
    .map((rowId) => {
      const { active, ...item } = rows[rowId];
      return { rowId, state: active === false ? 'off' : 'on', item, source: 'held', flags: [] };
    });
}

/** Each row's input at the last held meeting where it played. */
function heldInputs(held) {
  const inputs = {};
  for (const date of Object.keys(held).sort()) {
    for (const [rowId, item] of Object.entries(held[date])) {
      if (item.active !== false && item.input) {
        inputs[rowId] = item.input;
      }
    }
  }
  return inputs;
}

// A date's own changes (the series commands the cutover accepts).
const DATE_OWN = new Set(['addItem', 'removeItem', 'hide', 'place', 'setTitle', 'setDisplayStart']);
// All of a bonus meeting is its own (Phase 9): cancelled by a skip, brought back by an unskip.
const BONUS_OWN = new Set([...DATE_OWN, 'skip', 'unskip', 'setNote']);

function slugOf(title) {
  return String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
}

/** The series item a program row is known by (the server's slug), invented here as `item-<row>`. */
export function fakeItemId(rowId) {
  return `item-${rowId}`;
}

/**
 * createFakeServer({ series, program, held, sequences, now, people, unplayable, dateChanges })
 * - people: the people directory's entries; createGuest adds to them
 * - unplayable: inputs a content source answers are gone (cannot_play)
 * - held: { date: { rowId: item } } for meetings that have passed
 * - sequences: { rowId: [input, …] } for rows that walk a source in order
 * - now(): the clock
 * - dateChanges: the household reads open dates from the series files, so a
 *   date's own changes (one-off items, hidden items, a start time) are offered
 *   and answered through `dateCommands` / `undoDateChange`
 * - bonusMeetings: a meeting can be added on any day (`addMeeting`), as the
 *   server's `POST /:series/occurrences`; implies `dateChanges`
 * - plannerSeries: the table says `planner: 'series'` (Phase 10): no revision,
 *   `itemIds`, and every planner edit arrives as series commands with its words
 *   (`said`). They are recorded and journaled, not applied: what they do to the
 *   series files is the server's (its golden and route tests); implies `dateChanges`
 * Returns a client with the agenda client's program methods, plus
 * `requests` (every call, in order) and `offline` (set true to fail sends).
 */
export function createFakeServer({
  series, program, held = {}, sequences = {}, now, people = [], sources = {}, unplayable = [], dateChanges: dateOwnOn = false,
  bonusMeetings = false, plannerSeries = false,
}) {
  const dateChanges = dateOwnOn || bonusMeetings || plannerSeries;
  const state = {
    program: structuredClone(program), applied: new Set(), journal: [], offline: false, people: [...people],
    // date -> { oneOffs: [{id, title, label?, target, action?, section}], hidden: Set(itemId), displayStart, title }
    dates: {},
    // bonus meetings: [{occurrenceId, date, sequence, basis, skipped}], their own changes in `dates` by occurrence id
    bonuses: [],
    // op id -> the inverses of its commands, in order; and the ops already undone.
    ops: new Map(),
    undone: new Set(),
  };
  const requests = [];

  function current() {
    return currentOccurrence({ now: now(), calendar: series.calendar, occurrences: state.program.occurrences });
  }

  function table({ from, count = COLUMN_COUNT } = {}) {
    const meeting = current();
    const start = from ?? addDays(meeting.date, -7 * HELD_BEFORE);
    const dates = meetingDatesFrom({ calendar: series.calendar, from: start, count });
    const openCount = dates.filter((date) => date >= meeting.date).length;
    const open = meetingDatesFrom({ calendar: series.calendar, from: meeting.date, count: openCount });
    const gone = new Set(unplayable);
    const context = { held: heldInputs(held), sequences, unplayable: gone };
    const resolved = resolveTable({ program: state.program, dates: open, ...context });
    const byDate = new Map(resolved.map((column) => [column.date, column]));
    const columns = dates.map((date) => {
      if (date < meeting.date) {
        const rows = held[date] ? heldRows(state.program, held[date]) : [];
        return { date, held: true, skipped: false, heldOn: date, rows };
      }
      const column = { ...byDate.get(date), held: false };
      return dateChanges ? withDateOwn(column) : column;
    });
    const placed = withBonuses(columns, resolved);
    const document = { series, revision: state.program.revision, current: meeting, program: state.program, columns: placed };
    if (bonusMeetings) document.bonusMeetings = true;
    if (plannerSeries) {
      const { etag, ...shown } = series;
      const { revision, ...plain } = state.program;
      delete document.revision;
      Object.assign(document, {
        series: shown, program: plain, planner: 'series',
        itemIds: Object.fromEntries(Object.keys(state.program.rows).map((rowId) => [rowId, fakeItemId(rowId)])),
      });
    }
    return dateChanges ? { ...document, dateChanges: true } : document;
  }

  /** Each bonus meeting as its own column, after the dates on or before its day; a copy of the next meeting, or empty. */
  function withBonuses(columns, resolved) {
    const placed = [...columns];
    for (const bonus of state.bonuses) {
      const next = resolved.find((column) => column.date >= bonus.date);
      const rows = bonus.basis === 'template' && next ? structuredClone(next.rows) : [];
      const base = { date: bonus.date, occurrenceId: bonus.occurrenceId, bonus: true, basis: bonus.basis, held: false, skipped: false, heldOn: bonus.date, rows };
      const column = withDateOwn(base, bonus.occurrenceId);
      const own = state.dates[bonus.occurrenceId];
      const shown = bonus.skipped ? { ...column, skipped: true, rows: [] } : column;
      if (own?.title) shown.title = own.title;
      const at = placed.findIndex((entry) => (entry.heldOn ?? entry.date) > bonus.date);
      placed.splice(at < 0 ? placed.length : at, 0, shown);
    }
    return placed;
  }

  /** The bonus meeting an aggregate names, or null for a meeting date. */
  function bonusOf(aggregate) {
    return state.bonuses.find((bonus) => bonus.occurrenceId === aggregate) ?? null;
  }

  /** `POST /:series/occurrences`: a meeting on `date`; a further one on a day that has one. */
  function addMeeting({ op_id: opId, date, basis = 'template' }) {
    if (state.ops.has(opId)) {
      return { op_id: opId, replayed: true, results: state.ops.get(opId).results };
    }
    if (date < current().date) {
      throw httpError(422, 'bonus_into_past', 'A meeting cannot be added in the past');
    }
    const meetingDay = meetingDatesFrom({ calendar: series.calendar, from: date, count: 1 })[0] === date;
    const taken = state.bonuses.filter((bonus) => bonus.date === date).length + (meetingDay ? 1 : 0);
    const occurrenceId = OccurrenceId.of(series.series_id, date, taken).toString();
    state.bonuses.push({ occurrenceId, date, sequence: taken, basis, skipped: false });
    const results = [{ occurrenceId }];
    state.ops.set(opId, { inverses: [{ aggregate: occurrenceId, type: 'skip' }], results });
    state.journal.unshift({ op_id: opId, at: new Date(now()).toISOString(), type: 'addBonus', aggregate: occurrenceId, target: { date, aggregate: occurrenceId, bonus: true, basis } });
    return { op_id: opId, replayed: false, results };
  }

  function dateOf(date) {
    if (!state.dates[date]) {
      state.dates[date] = { oneOffs: [], hidden: new Set(), displayStart: null, title: null, placed: new Map() };
    }
    return state.dates[date];
  }

  /** An open column as the series files read it: item ids, hidden items, one-off items, start time. */
  function withDateOwn(column, key = column.date) {
    const own = state.dates[key];
    const extra = {};
    if (own?.displayStart) extra.displayStart = own.displayStart;
    if (own?.title) extra.title = own.title;
    if (column.skipped) {
      return { ...column, ...extra };
    }
    const rows = column.rows.map((row) => {
      const itemId = fakeItemId(row.rowId);
      if (!own?.hidden.has(itemId)) {
        return { ...row, itemId };
      }
      const { input, ...item } = row.item || {};
      return { ...row, itemId, state: 'off', hidden: true, item, flags: [] };
    });
    for (const once of own?.oneOffs ?? []) {
      rows.push({
        rowId: once.id,
        itemId: once.id,
        state: 'on',
        item: { input: once.target, ...(once.action ? { action: once.action } : {}) },
        source: 'planned',
        flags: [],
        oneOff: true,
        title: once.title,
        ...(once.label ? { label: once.label } : {}),
        section: once.section,
      });
    }
    // A date's own place: the item moved after the one named (or to its section's start).
    for (const [itemId, placement] of own?.placed ?? []) {
      const index = rows.findIndex((row) => row.itemId === itemId);
      if (index < 0) continue;
      const [moved] = rows.splice(index, 1);
      const anchor = placement.after === 'start'
        ? rows.findIndex((row) => (state.program.sections.find((section) => section.rows.includes(row.rowId))?.uid ?? row.section) === placement.section)
        : rows.findIndex((row) => row.itemId === placement.after) + 1;
      rows.splice(anchor < 0 ? rows.length : anchor, 0, moved);
    }
    return { ...column, rows, ...extra };
  }

  /** One date-own command: applied in memory, its inverse and result returned. */
  function applyDateOwn(command) {
    const bonus = bonusOf(command.aggregate);
    if (!(bonus ? BONUS_OWN : DATE_OWN).has(command.type)) {
      throw httpError(409, 'planned_in_program', 'Change this in the planner table');
    }
    const date = String(command.aggregate || '').split('/')[1];
    if (!bonus && !/^\d{4}-\d\d-\d\d$/.test(date || '')) {
      throw httpError(400, 'invalid_request', 'Invalid aggregate');
    }
    const own = dateOf(bonus ? bonus.occurrenceId : date);
    const aggregate = command.aggregate;
    if (command.type === 'skip' || command.type === 'unskip') {
      const was = bonus.skipped;
      bonus.skipped = command.type === 'skip';
      return { inverse: { aggregate, type: was ? 'skip' : 'unskip' }, result: {} };
    }
    if (command.type === 'addItem') {
      const item = command.item || {};
      const section = state.program.sections[0]?.uid ?? null;
      const id = `once-${slugOf(item.title)}`;
      const entry = { id, title: item.title, target: item.target, section };
      if (item.action) entry.action = item.action;
      if (item.label) entry.label = item.label;
      const index = Number.isInteger(command.index) ? command.index : own.oneOffs.length;
      own.oneOffs.splice(index, 0, entry);
      return { inverse: { aggregate, type: 'removeItem', itemId: id }, result: { itemId: id } };
    }
    if (command.type === 'removeItem') {
      const index = own.oneOffs.findIndex((entry) => entry.id === command.itemId);
      if (index < 0) {
        throw httpError(400, 'invalid_command', 'This date has no such item of its own');
      }
      const [entry] = own.oneOffs.splice(index, 1);
      const item = { title: entry.title, target: entry.target, ...(entry.action ? { action: entry.action } : {}) };
      return { inverse: { aggregate, type: 'addItem', item, index }, result: {} };
    }
    if (command.type === 'hide') {
      const was = own.hidden.has(command.itemId);
      if (command.hidden === false) own.hidden.delete(command.itemId);
      else own.hidden.add(command.itemId);
      return { inverse: { aggregate, type: 'hide', itemId: command.itemId, hidden: was }, result: {} };
    }
    if (command.type === 'setDisplayStart') {
      const was = own.displayStart;
      own.displayStart = command.value ?? null;
      return { inverse: { aggregate, type: 'setDisplayStart', value: was }, result: {} };
    }
    if (command.type === 'place') {
      own.placed ??= new Map();
      const was = own.placed.get(command.itemId) ?? null;
      own.placed.set(command.itemId, command.placement);
      return { inverse: { aggregate, type: 'place', itemId: command.itemId, placement: was ?? { section: command.placement.section, after: 'end' } }, result: {} };
    }
    if (command.type === 'setTitle') {
      const was = own.title;
      own.title = command.value ?? null;
      return { inverse: { aggregate, type: 'setTitle', value: was }, result: {} };
    }
    return { inverse: null, result: {} };
  }

  /** What a date-own change names, for the journal ("Changes this week"). */
  function dateOwnTarget(command) {
    const bonus = bonusOf(command.aggregate);
    const date = bonus ? bonus.date : command.aggregate.split('/')[1];
    const own = state.dates[bonus ? bonus.occurrenceId : date];
    const once = own?.oneOffs.find((entry) => entry.id === command.itemId);
    const rowId = Object.keys(state.program.rows).find((key) => fakeItemId(key) === command.itemId);
    const target = { date, aggregate: command.aggregate };
    if (bonus?.sequence) target.bonus = true;
    if (rowId) target.row = rowId;
    if (command.item?.title || once?.title) target.title = command.item?.title || once.title;
    if ('hidden' in command) target.hidden = command.hidden;
    if ('value' in command) target.value = command.value;
    return target;
  }

  function runDateOwn({ op_id: opId, commands }) {
    if (state.ops.has(opId)) {
      return { op_id: opId, replayed: true, results: state.ops.get(opId).results };
    }
    const inverses = [];
    const results = [];
    const entries = [];
    for (const command of commands) {
      // The journal names a removed item by its title, so it is read before the change.
      const target = dateOwnTarget(command);
      const out = applyDateOwn(command);
      if (command.type === 'addItem') target.title = command.item?.title;
      inverses.push(out.inverse);
      results.push(out.result);
      entries.push({ op_id: opId, at: new Date(now()).toISOString(), type: command.type, aggregate: command.aggregate, target });
    }
    state.ops.set(opId, { inverses, results });
    state.journal.unshift(...entries.reverse());
    return { op_id: opId, replayed: false, results };
  }

  function apply(command) {
    const result = applyCommand(state.program, command, {
      currentDate: current().date,
      calendar: series.calendar,
    });
    state.program = { ...result.program, revision: state.program.revision + 1 };
    state.applied.add(command.op_id);
    const entry = {
      op_id: command.op_id,
      at: new Date(now()).toISOString(),
      type: command.type,
      target: { row: command.row ?? command.rowId ?? command.first, date: command.date, person: command.person },
      dates: result.dates,
      before: result.before,
      after: result.after,
    };
    state.journal.unshift(entry);
  }

  function runBatch(commands) {
    const applied = [];
    const rejected = [];
    for (const command of commands) {
      if (state.applied.has(command.op_id)) {
        applied.push(command.op_id);
        continue;
      }
      try {
        apply(command);
        applied.push(command.op_id);
      } catch (error) {
        rejected.push({ op_id: command.op_id, code: error.code || 'invalid_command', message: error.message });
      }
    }
    return { revision: state.program.revision, applied, rejected, overwrote: [] };
  }

  function guardOnline() {
    if (state.offline) {
      throw new TypeError('Failed to fetch');
    }
  }

  const client = {
    requests,
    get offline() {
      return state.offline;
    },
    set offline(value) {
      state.offline = value;
    },
    program: () => state.program,
    async series() {
      requests.push(['series']);
      return envelope({ document: { schema: 'agenda-series/v2', ...series } });
    },
    // The series' picture, If-Match on the series ETag the table carries.
    async setSeriesImage(_id, image, etag) {
      requests.push(['setSeriesImage', image, etag]);
      if (image === null) {
        delete series.image;
      } else {
        series.image = image;
      }
      series.etag = `"picture-${requests.length}"`;
      return { document: { schema: 'agenda-series/v2', ...series }, etag: series.etag };
    },
    async table(_id, options = {}) {
      requests.push(['table', options]);
      guardOnline();
      return envelope(table(options));
    },
    async commands(_id, commands) {
      requests.push(['commands', commands]);
      guardOnline();
      return envelope(runBatch(commands));
    },
    async undo(_id, opId, undoOpId) {
      requests.push(['undo', opId, undoOpId]);
      guardOnline();
      const entry = state.journal.find((candidate) => candidate.op_id === opId);
      if (!entry) {
        throw httpError(404, 'not_found', 'Nothing to undo');
      }
      const command = { op_id: undoOpId, type: 'restore', undoes: opId, ...entry.before };
      return envelope(runBatch([command]));
    },
    // A date's own changes (only while the household reads the series files).
    async dateCommands(_id, body) {
      requests.push(['dateCommands', structuredClone(body)]);
      guardOnline();
      if (!dateChanges) {
        throw httpError(409, 'materializer_legacy', 'Meetings are still planned in the program');
      }
      if (plannerSeries && body.said) {
        state.ops.set(body.op_id, { inverses: [], results: [] });
        state.journal.unshift({ op_id: body.op_id, at: new Date(now()).toISOString(), type: body.said.type, said: body.said, actor: 'parent-1', target: { date: body.said.date } });
        return envelope({ op_id: body.op_id, replayed: false, results: [] });
      }
      return envelope(runDateOwn(body));
    },
    // A bonus meeting (only while the household can add one).
    async addMeeting(_id, body) {
      requests.push(['addMeeting', structuredClone(body)]);
      guardOnline();
      if (!bonusMeetings) {
        throw httpError(409, 'held_reads_legacy', 'Held meetings are still read from the old history');
      }
      return envelope(addMeeting(body));
    },
    async undoDateChange(_id, opId) {
      requests.push(['undoDateChange', opId]);
      guardOnline();
      const op = state.ops.get(opId);
      if (!op) {
        throw httpError(404, 'not_found', 'Nothing to undo');
      }
      if (state.undone.has(opId)) {
        throw httpError(409, 'already_undone', 'Already undone');
      }
      for (const inverse of [...op.inverses].reverse()) {
        if (inverse) applyDateOwn(inverse);
      }
      state.undone.add(opId);
      return envelope({ op_id: `${opId}:undo`, replayed: false, results: [] });
    },
    /** A journal entry as the server would have it (e.g. one made before the switch). */
    seedJournal(entry) {
      state.journal.unshift(entry);
    },
    async journal(_id, { date } = {}) {
      requests.push(['journal', date]);
      const touches = (entry) => entry.target?.date === date || entry.said?.date === date || entry.dates?.includes(date);
      const entries = state.journal.filter((entry) => !date || touches(entry));
      return envelope({ entries });
    },
    async checkRule(_id, within) {
      requests.push(['checkRule', within]);
      if (!sources[within]) {
        throw httpError(422, 'not_sequenceable', 'This source cannot be played in order');
      }
      return envelope({ ok: true, title: sources[within], count: 1 });
    },
    async people() {
      requests.push(['people']);
      return envelope({ people: state.people });
    },
    async createGuest(guest) {
      requests.push(['createGuest', guest]);
      guardOnline();
      // As the directory: no id means a slug of the name, and a repeat of an
      // active guest's name answers with that guest.
      const slug = String(guest.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'guest';
      const id = guest.id ?? slug;
      const same = state.people.find((p) => p.person.kind === 'guest' && p.person.id === id && p.active
        && p.display.name.trim().toLowerCase() === String(guest.name).trim().toLowerCase());
      if (same) return envelope(same);
      const entry = { person: { kind: 'guest', id }, display: { name: guest.name, avatar: null }, active: true };
      state.people.push(entry);
      return envelope(entry);
    },
    async describe() {
      return envelope({});
    },
  };
  return client;
}
