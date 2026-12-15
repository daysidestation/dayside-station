// fakeServer.js — an in-memory stand-in for the agenda program API (table,
// commands, undo, journal, rule check), built on the same portable functions
// the server uses. For the journey tests and the development preview only.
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

/**
 * createFakeServer({ series, program, held, sequences, now, people, unplayable })
 * - people: the people directory's entries; createGuest adds to them
 * - unplayable: inputs a content source answers are gone (cannot_play)
 * - held: { date: { rowId: item } } for meetings that have passed
 * - sequences: { rowId: [input, …] } for rows that walk a source in order
 * - now(): the clock
 * Returns a client with the agenda client's program methods, plus
 * `requests` (every call, in order) and `offline` (set true to fail sends).
 */
export function createFakeServer({
  series, program, held = {}, sequences = {}, now, people = [], sources = {}, unplayable = [],
}) {
  const state = {
    program: structuredClone(program), applied: new Set(), journal: [], offline: false, people: [...people],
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
      return { ...byDate.get(date), held: false };
    });
    return { series, revision: state.program.revision, current: meeting, program: state.program, columns };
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
    async journal(_id, { date } = {}) {
      requests.push(['journal', date]);
      const touches = (entry) => entry.target.date === date || entry.dates?.includes(date);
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
