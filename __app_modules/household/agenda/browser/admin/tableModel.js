// tableModel.js — the planner's mapping between the server's table (one
// column per meeting date) and the shared list table (ListDraftEditor with
// date columns), and from the table's edit events to program commands.
// Pure: no React, no I/O.
import { applyCommand } from '../../portable/programCommands.mjs';
import { resolveTable } from '../../portable/resolveTable.mjs';
import { rowState } from '../../portable/presence.mjs';
import { addDays, meetingDatesFrom } from '../../portable/occurrences.mjs';
import { LIST_ITEM_ACTION_KEYS } from '../../../../../__capabilities/content-catalog/portable/content-actions.mjs';

// A row's item is a list item: its target keys, in the order a list reads them.
const ACTION_KEYS = LIST_ITEM_ACTION_KEYS;
const DEFAULT_ACTION = 'Play';
const NEW_ROW_TITLE = 'New item';

/** A cell flag in the household's words, shown as the cell's small mark. */
export const FLAG_TEXT = {
  repeats_last: 'Same as last time',
  not_picked: 'Not chosen yet: last time\'s stays',
  used_recently: 'Played in the last few weeks',
  sequence_finished: 'Nothing left in order: choose what comes after',
  cannot_play: 'This can\'t be played any more. Choose another.',
};

/* ---------- dates ---------- */

function localDate(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** "Tonight" for the current meeting on its own day, else "Sun, Dec 14". */
export function formatMeetingLabel(isoDate, { tonight = false } = {}) {
  if (tonight) {
    return 'Tonight';
  }
  const format = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return format.format(localDate(isoDate));
}

/* ---------- list items ---------- */

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The content an item plays, in either encoding (input, or a legacy action key). */
export function itemInput(item) {
  if (!item) {
    return '';
  }
  if (typeof item.input === 'string' && item.input) {
    return item.input;
  }
  const key = ACTION_KEYS.find((action) => item[action]);
  if (!key) {
    return '';
  }
  const payload = item[key];
  if (key === 'open') {
    return `app:${payload}`;
  }
  if (typeof payload === 'string') {
    return payload;
  }
  return payload?.contentId || '';
}

/** The item's action label ('Play', 'Open', …). */
export function itemActionLabel(item) {
  if (typeof item?.action === 'string' && item.action) {
    return capitalize(item.action.toLowerCase());
  }
  const key = ACTION_KEYS.find((action) => item?.[action]);
  return key ? capitalize(key) : DEFAULT_ACTION;
}

/** The item without its target, so a new input and action can be set in one encoding. */
function withoutTarget(item) {
  const copy = { ...item };
  for (const key of ACTION_KEYS) {
    delete copy[key];
  }
  delete copy.input;
  delete copy.action;
  return copy;
}

function rowOrder(program) {
  return program.sections.flatMap((section) => section.rows);
}

function sectionOf(program, rowId) {
  return program.sections.find((section) => section.rows.includes(rowId));
}

function entryFor(column, rowId) {
  return column?.rows?.find((entry) => entry.rowId === rowId);
}

/** Unchecked in the first column means "off from the current meeting on". */
function rowOnFrom(row, currentDate) {
  return !row.off_from || row.off_from > currentDate;
}

function shownInRange(table, rowId) {
  return table.columns.some((column) => entryFor(column, rowId));
}

function rowItem({ rowId, row, currentColumn, currentDate }) {
  const current = entryFor(currentColumn, rowId);
  const fields = withoutTarget(row.item || {});
  const item = { ...fields, uid: rowId, title: row.title };
  if (row.label !== undefined) {
    item.label = row.label;
  }
  const source = current?.item || row.item || {};
  const input = itemInput(source);
  if (input) {
    item.input = input;
  }
  item.action = itemActionLabel(source);
  item.active = rowOnFrom(row, currentDate);
  return item;
}

function marksFor(flags) {
  return (flags || [])
    .filter((flag) => FLAG_TEXT[flag])
    .map((flag) => ({ key: flag, text: FLAG_TEXT[flag] }));
}

const ABSENT_CELL = Object.freeze({ value: '', active: false });

function cellFrom(entry) {
  if (!entry) {
    return ABSENT_CELL;
  }
  return {
    value: itemInput(entry.item),
    action: itemActionLabel(entry.item),
    active: entry.state === 'on',
    filledByRow: entry.source === 'rule',
    marks: marksFor(entry.flags),
  };
}

/* ---------- a date's own changes (when the table says `dateChanges`) ---------- */

/** The note a cell hidden on its date reads as. */
export const HIDDEN_NOTE = 'Hidden on this date';

/** The mark of an item one date alone has. */
const ON_THIS_DATE_ONLY = Object.freeze({ key: 'date_only', text: 'On this date only' });

/** Nothing on that date: an item one other date alone has. */
const ABSENT_ON_DATE = Object.freeze({ absent: true });

function openForChanges(column) {
  return !column.held && !column.skipped;
}

/**
 * A column's key: its meeting date, or a bonus meeting's own id
 * (`<series>/<date>[-<n>]`, Phase 9), so two meetings on one date are two columns.
 */
/**
 * Where an item can be placed on one date (a date's own `place`): the start
 * of each section, or after each other item shown that date, in the date's
 * order. `{choices: [{value, label, placement: {section, after}}], current}`,
 * `current` the value of where it is now (null when not found).
 */
export function placementChoices(table, key, itemId) {
  const column = table.columns.find((entry) => columnKey(entry) === key);
  if (!column) {
    return { choices: [], current: null };
  }
  const sections = table.program.sections;
  const sectionOf = (entry) => sections.find((section) => section.rows.includes(entry.rowId))?.uid
    ?? (sections.some((section) => section.uid === entry.section) ? entry.section : sections[sections.length - 1]?.uid);
  const titleOf = (entry) => entry.title || table.program.rows[entry.rowId]?.title || 'an item';
  const shown = column.rows.filter((entry) => entry.itemId && !entry.hidden);
  const choices = [];
  let current = null;
  sections.forEach((section, index) => {
    const start = { section: section.uid, after: 'start' };
    const name = section.title || (sections.length > 1 ? `section ${index + 1}` : '');
    choices.push({ value: `${section.uid}:start`, label: name ? `At the start of ${name}` : 'At the start', placement: start });
    let previous = 'start';
    for (const entry of shown.filter((candidate) => sectionOf(candidate) === section.uid)) {
      if (entry.itemId === itemId) {
        current = `${section.uid}:${previous}`;
        continue;
      }
      choices.push({ value: `${section.uid}:${entry.itemId}`, label: `After ${titleOf(entry)}`, placement: { section: section.uid, after: entry.itemId } });
      previous = entry.itemId;
    }
  });
  return { choices, current };
}

export function columnKey(column) {
  return column.occurrenceId || column.date;
}

/** The list uid of a one-off item: its id is the date's own, so the column makes it unique. */
function oneOffUid(rowId, key) {
  return `${rowId}--${String(key).replace(/\//g, '--')}`;
}

/** [{date, entry}] for each item one open date alone has, in date order; `date` is the column's key. */
function oneOffEntries(table) {
  if (!table.dateChanges) {
    return [];
  }
  return table.columns
    .filter(openForChanges)
    .flatMap((column) => column.rows.filter((entry) => entry.oneOff).map((entry) => ({ date: columnKey(column), entry })));
}

/** A one-off item as a list row: shown with its date's value, locked as a row. */
function oneOffItem({ date, entry }) {
  const item = { uid: oneOffUid(entry.rowId, date), title: entry.title || '', locked: true, active: true };
  if (entry.label) {
    item.label = entry.label;
  }
  const input = itemInput(entry.item);
  if (input) {
    item.input = input;
  }
  item.action = itemActionLabel(entry.item);
  return item;
}

/**
 * The cell of a series row on an open date: what can be changed for that date
 * alone. On a bonus meeting it is locked: the planner's edits are the meeting
 * dates' (the program's), so a bonus changes only through its own menu.
 */
function dateOwnCell(entry, column) {
  const key = columnKey(column);
  if (entry.hidden) {
    return {
      value: '',
      active: false,
      locked: true,
      note: HIDDEN_NOTE,
      dateOwn: { kind: 'hidden', itemId: entry.itemId, row: entry.rowId, date: key },
    };
  }
  const cell = { ...cellFrom(entry), dateOwn: { kind: 'series', itemId: entry.itemId, row: entry.rowId, date: key } };
  return column.bonus ? { ...cell, locked: true } : cell;
}

/** "Moved from Sun, Jan 11" for a meeting held on another day. */
function movedFrom(column) {
  return column.heldOn && column.heldOn !== column.date ? `Moved from ${formatMeetingLabel(column.date)}` : null;
}

/** A passed date with nothing held (before the list began) is not shown. */
function isShown(column) {
  return !column.held || column.skipped || column.rows.length > 0;
}

/**
 * { list, columns, cellFor } for ListDraftEditor. Rows are the program's
 * rows shown on any of the dates; columns are the meeting dates.
 *
 * With `table.dateChanges` (the household reads its open dates from the
 * series files) a date's own changes show too: an item one date alone has is
 * a locked row whose cell is empty on every other date; a series row's cell
 * on an open date carries `dateOwn` ({kind: 'series'|'hidden'|'oneOff',
 * itemId, row?, title?, date}) for the host's cell menu, and a hidden one
 * reads as hidden; a column carries its own start time and, when the meeting
 * is held on another day, where it moved from. Without it nothing differs.
 *
 * A bonus meeting (Phase 9) is a column of its own, keyed by its id
 * (`columnKey`), marked `bonus` with its `basis` and `title`; its cells are
 * locked, changed only as its own.
 */
export function toListAndColumns(table) {
  const program = table.program;
  const currentDate = table.current.date;
  // The current meeting: a bonus meeting while it is the next to meet, else the date's own.
  const currentKey = table.current.occurrenceId || currentDate;
  const currentColumn = table.columns.find((column) => columnKey(column) === currentKey);
  const dateChanges = Boolean(table.dateChanges);
  const oneOffs = oneOffEntries(table);
  const sectionUids = new Set(program.sections.map((section) => section.uid));
  const lastSection = program.sections[program.sections.length - 1]?.uid;
  const sections = program.sections.map((section) => {
    const rowIds = section.rows.filter((rowId) => program.rows[rowId] && shownInRange(table, rowId));
    const items = rowIds.map((rowId) => rowItem({ rowId, row: program.rows[rowId], currentColumn, currentDate }));
    const own = oneOffs.filter(({ entry }) => (sectionUids.has(entry.section) ? entry.section : lastSection) === section.uid);
    items.push(...own.map(oneOffItem));
    return { uid: section.uid, title: section.title || '', items };
  });
  const columns = table.columns.filter(isShown).map((column) => {
    const key = columnKey(column);
    const current = key === currentKey;
    const heldOn = column.heldOn || column.date;
    const shown = {
      key,
      date: column.date,
      heldOn,
      label: formatMeetingLabel(heldOn, { tonight: current && Boolean(table.current.isToday) }),
      current,
      readOnly: Boolean(column.held),
      skipped: Boolean(column.skipped),
    };
    if (column.bonus) {
      // A new row is a program row: never added from a bonus meeting's column.
      Object.assign(shown, { bonus: true, basis: column.basis || null, title: column.title || null, noAdd: true });
    }
    if (dateChanges && !column.held) {
      Object.assign(shown, {
        dateChanges: true, displayStart: column.displayStart || null, movedFrom: movedFrom(column), title: column.title || null,
      });
    }
    return shown;
  });
  const byDate = new Map(table.columns.map((column) => [columnKey(column), column]));
  const oneOffByUid = new Map(oneOffs.map((found) => [oneOffUid(found.entry.rowId, found.date), found]));
  const cellFor = (item, column) => {
    const once = oneOffByUid.get(item.uid);
    if (once) {
      if (once.date !== column.key) {
        return ABSENT_ON_DATE;
      }
      const { entry } = once;
      const dateOwn = { kind: 'oneOff', itemId: entry.itemId || entry.rowId, title: entry.title || '', date: once.date };
      return { ...cellFrom(entry), marks: [ON_THIS_DATE_ONLY], locked: true, dateOwn };
    }
    const dated = byDate.get(column.key);
    const entry = entryFor(dated, item.uid);
    const cell = dateChanges && entry?.itemId && dated && openForChanges(dated) ? dateOwnCell(entry, dated) : cellFrom(entry);
    // A planner edit names a meeting date: a bonus meeting's cell never takes one.
    return dated?.bonus && !cell.locked ? { ...cell, locked: true } : cell;
  };
  return { list: { sections }, columns, cellFor };
}

/* ---------- edits to commands ---------- */

let rowCounter = 0;

/** A fresh row id: plain letters and digits, safe in list uids and file names. */
export function newRowId() {
  rowCounter += 1;
  const random = globalThis.crypto?.randomUUID?.().slice(0, 8) || String(Date.now());
  return `row-${random}${rowCounter}`;
}

function shownInput(table, rowId, date) {
  const column = table.columns.find((entry) => entry.date === date);
  return itemInput(entryFor(column, rowId)?.item) || null;
}

/**
 * On a row that walks a source in order, a pick is for that date only: the
 * run carries on as it was on the dates after.
 */
function goesInOrder(table, rowId) {
  return table.program.rows[rowId]?.rule?.kind === 'next';
}

/** The meeting after `date`: the next column, else the next date by the calendar. */
function meetingAfter(table, date) {
  const later = table.columns.map((column) => column.date).filter((key) => key > date).sort();
  if (later.length) {
    return later[0];
  }
  return meetingDatesFrom({ calendar: table.series.calendar, from: addDays(date, 1), count: 1 })[0];
}

/**
 * "This week only": the row is on for `date` alone from tonight on. Open dates
 * before it switch off, `date` switches on, and the row ends after it; dates
 * already held keep what they had.
 */
function thisWeekOnly(table, rowId, date, currentDate) {
  const row = table.program.rows[rowId];
  if (!row) {
    return [];
  }
  const commands = [];
  const before = table.columns
    .map((column) => column.date)
    .filter((key) => key >= currentDate && key < date && rowState(row, key) === 'on');
  for (const key of before) {
    commands.push({ type: 'set-cell-on', row: rowId, date: key, on: false });
  }
  if (rowState(row, date) !== 'on') {
    commands.push({ type: 'set-cell-on', row: rowId, date, on: true });
  }
  commands.push({ type: 'delete-row', row: rowId, date: meetingAfter(table, date) });
  return commands;
}

function withoutUndefined(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}

function cellCommands(edit, table) {
  const { itemUid: row, column: date, changes } = edit;
  const commands = [];
  if (typeof changes.active === 'boolean') {
    commands.push({ type: 'set-cell-on', row, date, on: changes.active });
  }
  const value = withoutUndefined({ ...changes, active: undefined });
  if (Object.keys(value).length) {
    if (value.input && goesInOrder(table, row)) {
      value.once = true;
    }
    const prev = { input: shownInput(table, row, date) };
    commands.push({ type: 'set-cell', row, date, value, prev });
  }
  return commands;
}

/** The row's own settings from a list-item change (label, target, artwork, …). */
export function rowChanges(row, changes) {
  const result = {};
  const itemChanges = { ...changes };
  delete itemChanges.active;
  for (const key of ['title', 'label']) {
    if (key in itemChanges) {
      result[key] = itemChanges[key];
      delete itemChanges[key];
    }
  }
  const targetKey = ACTION_KEYS.find((key) => itemChanges[key] !== undefined && itemChanges[key] !== null);
  let item = { ...(row.item || {}) };
  if (targetKey) {
    const input = itemInput({ [targetKey]: itemChanges[targetKey] });
    item = { ...withoutTarget(item), input, action: capitalize(targetKey) };
  }
  for (const key of [...ACTION_KEYS, 'input', 'action']) {
    delete itemChanges[key];
  }
  for (const [key, value] of Object.entries(itemChanges)) {
    if (value === null || value === undefined) {
      delete item[key];
    } else {
      item[key] = value;
    }
  }
  if (JSON.stringify(item) !== JSON.stringify(row.item || {})) {
    result.item = item;
  }
  return result;
}

function newRowSettings(item) {
  const title = item.title || item.label || NEW_ROW_TITLE;
  const settings = rowChanges({ item: {} }, item);
  return { title, item: settings.item || {} };
}

function copyOfRow(row) {
  const copy = { title: row.title, item: structuredClone(row.item || {}) };
  for (const key of ['label', 'rule', 'setup']) {
    if (row[key] !== undefined) {
      copy[key] = structuredClone(row[key]);
    }
  }
  return copy;
}

function swapCommand(edit, table, date) {
  const first = edit.firstUid;
  const second = edit.secondUid;
  const values = {
    [first]: withoutUndefined({ input: shownInput(table, second, date) || undefined }),
    [second]: withoutUndefined({ input: shownInput(table, first, date) || undefined }),
  };
  return { type: 'swap-cells', first, second, date, values };
}

/**
 * The commands for one table edit. `currentDate` is the current meeting
 * (row-level changes start there); `focusDate` the date in view (a swap or an
 * added row applies there). Section edits have no command: [].
 */
export function toCommands(edit, { table, currentDate, focusDate }) {
  const program = table.program;
  const onDate = focusDate || currentDate;
  if (edit.type === 'update-cell') {
    return cellCommands(edit, table);
  }
  if (edit.type === 'update-item') {
    const row = program.rows[edit.itemUid];
    if (!row) {
      return [];
    }
    const commands = [];
    if (typeof edit.changes.active === 'boolean') {
      commands.push({ type: 'set-row-on', row: edit.itemUid, date: currentDate, on: edit.changes.active });
    }
    const changes = rowChanges(row, edit.changes);
    if (Object.keys(changes).length) {
      commands.push({ type: 'update-row', row: edit.itemUid, changes });
    }
    return commands;
  }
  if (edit.type === 'add-item') {
    const command = {
      type: 'add-row',
      rowId: newRowId(),
      section: edit.sectionUid,
      date: edit.column || onDate,
      row: newRowSettings(edit.item || {}),
    };
    return [command];
  }
  if (edit.type === 'duplicate-item') {
    const row = program.rows[edit.itemUid];
    const section = sectionOf(program, edit.itemUid);
    if (!row || !section) {
      return [];
    }
    const before = section.rows[section.rows.indexOf(edit.itemUid) + 1];
    const command = { type: 'add-row', rowId: newRowId(), section: section.uid, date: onDate, row: copyOfRow(row) };
    if (before) {
      command.before = before;
    }
    return [command];
  }
  if (edit.type === 'row-this-week-only') {
    return thisWeekOnly(table, edit.itemUid, onDate, currentDate);
  }
  if (edit.type === 'delete-item') {
    return [{ type: 'delete-row', row: edit.itemUid, date: currentDate }];
  }
  if (edit.type === 'move-item') {
    const section = edit.toSectionUid || sectionOf(program, edit.itemUid)?.uid;
    const command = { type: 'move-row', row: edit.itemUid, section };
    if (edit.beforeUid) {
      command.before = edit.beforeUid;
    }
    return [command];
  }
  if (edit.type === 'swap-items') {
    return [swapCommand(edit, table, onDate)];
  }
  return [];
}

/* ---------- optimistic display ---------- */

/**
 * What a command would replace in `table`: the restore payload an undo of it
 * shows at once, before the server answers. Null when it would not apply.
 */
export function beforeOf(table, command) {
  try {
    const context = { currentDate: table.current.date, calendar: table.series?.calendar };
    return applyCommand(table.program, command, context).before;
  } catch {
    return null;
  }
}

/**
 * An undo of a change still in `commands` drops the change; an undo of one
 * the server already shows applies what it replaced (`restore`), if known.
 */
function shownCommand(command, pendingIds) {
  if (command.type !== 'undo') {
    return command;
  }
  if (pendingIds.has(command.undoes) || !command.restore) {
    return null;
  }
  return { type: 'restore', undoes: command.undoes, ...command.restore };
}

function applyAll(program, commands, currentDate, calendar) {
  const undone = new Set(commands.filter((command) => command.type === 'undo').map((command) => command.undoes));
  const pendingIds = new Set(commands.map((command) => command.op_id));
  let next = program;
  for (const queued of commands) {
    if (undone.has(queued.op_id)) {
      continue;
    }
    const command = shownCommand(queued, pendingIds);
    if (!command) {
      continue;
    }
    try {
      next = applyCommand(next, command, { currentDate, calendar }).program;
    } catch {
      // The server will refuse it too; the refusal is shown when it answers.
    }
  }
  return next;
}

/**
 * What the browser can know of the past, from the held dates shown: where
 * each row's rule stands (`held`: a `once` value moves nothing, as on the
 * server) and what it last played (`played`, for `repeats_last`). The server
 * also has each closed date's frozen cursor; the browser does not, and its
 * answer replaces this guess.
 */
function heldInputs(table) {
  const held = {};
  const played = {};
  const rows = table.program?.rows || {};
  for (const column of table.columns) {
    if (!column.held || column.skipped) {
      continue;
    }
    for (const entry of column.rows || []) {
      if (entry.state !== 'on') {
        continue;
      }
      const input = itemInput(entry.item) || undefined;
      played[entry.rowId] = input;
      if (!rows[entry.rowId]?.cells?.[column.date]?.once) {
        held[entry.rowId] = input;
      }
    }
  }
  return { held, played };
}

/** A walked row's order, as far as the dates shown reveal it. */
function visibleSequences(table, program) {
  const sequences = {};
  for (const rowId of rowOrder(program)) {
    if (program.rows[rowId]?.rule?.kind !== 'next') {
      continue;
    }
    const inputs = table.columns
      .map((column) => entryFor(column, rowId))
      .filter((entry) => entry && entry.source !== 'planned')
      .map((entry) => itemInput(entry.item))
      .filter(Boolean);
    sequences[rowId] = [...new Set(inputs)];
  }
  return sequences;
}

/** Inputs the server marked as gone, so a cell the browser re-resolves keeps the mark. */
function unplayableInputs(table) {
  const gone = new Set();
  for (const column of table.columns) {
    for (const entry of column.rows || []) {
      if (entry.flags?.includes('cannot_play') && entry.item?.input) {
        gone.add(entry.item.input);
      }
    }
  }
  return gone;
}

function localColumns(program, dates, context) {
  const resolved = resolveTable({ program, dates, ...context });
  return new Map(resolved.map((column) => [column.date, column]));
}

function sameEntry(left, right) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

/** A changed cell keeps what only the date has: its series item id, and a hide wins. */
function withDateOwn(changed, server) {
  if (!changed || !server?.itemId) {
    return changed;
  }
  if (server.hidden) {
    return server;
  }
  return { ...changed, itemId: server.itemId };
}

/** One open column after the edits: the server's cells, except those the edits changed. */
function mergeColumn({ column, before, after, program }) {
  if (after.skipped) {
    return { ...column, skipped: true, rows: [] };
  }
  const rows = [];
  for (const rowId of rowOrder(program)) {
    const server = entryFor(column, rowId);
    const old = entryFor(before, rowId);
    const changed = entryFor(after, rowId);
    const entry = sameEntry(old, changed) ? server : withDateOwn(changed, server);
    if (entry) {
      rows.push(entry);
    }
  }
  // What the date alone has stays while the program's edits are pending.
  rows.push(...(column.rows || []).filter((entry) => entry.oneOff));
  return { ...column, skipped: false, rows };
}

/**
 * The table as it will be once `commands` are applied: the program edited
 * with the shared command functions and the open dates re-resolved with the
 * shared resolver. Only cells the edits change take the local result; the
 * rest keep the server's values (it knows the full history and sequences).
 */
export function applyOptimistic(table, commands) {
  if (!commands.length) {
    return table;
  }
  const currentDate = table.current.date;
  const calendar = table.series?.calendar;
  const program = applyAll(table.program, commands, currentDate, calendar);
  if (program === table.program) {
    return table;
  }
  const openDates = table.columns.filter((column) => !column.held).map((column) => column.date);
  const context = {
    ...heldInputs(table),
    sequences: visibleSequences(table, table.program),
    unplayable: unplayableInputs(table),
  };
  const before = localColumns(table.program, openDates, context);
  const after = localColumns(program, openDates, context);
  const columns = table.columns.map((column) => {
    if (column.held) {
      return column;
    }
    return mergeColumn({ column, before: before.get(column.date), after: after.get(column.date), program });
  });
  return { ...table, program, columns };
}

