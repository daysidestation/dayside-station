/**
 * The table resolver: turns a program into one column per meeting date.
 * Pure and portable (server and browser run the same code): no clock, no I/O.
 *
 * resolveTable({ program, dates, held, played, sequences })
 *   -> [ { date, skipped, heldOn, rows: [ { rowId, state, item, source, flags } ] } ]
 *
 * `dates` are consecutive meeting dates, ascending, starting right after the
 * last held meeting. `held` maps a row id to where its rule stood there: the
 * value its rule last gave, which is not the value that played when that
 * meeting played a `once` cell. `played` maps a row id to the value that
 * actually played (for `repeats_last`); without it, `held` stands in.
 * `sequences` maps a row id to the ordered inputs its `next` rule walks.
 * A cell marked `once` plays on its date without moving the row's rule along.
 * `history` maps a row id to its inputs at the last held meetings, newest
 * first (for `used_recently`). `unplayable` is a Set of inputs that no longer
 * resolve (for `cannot_play`). Flags never block anything.
 *
 * A rotation over people passes over a standing person who is away on a
 * date: the next person present takes the turn, and the one away misses it.
 */
import { personPresent, rowState, standingPeople } from './presence.mjs';
import { DEFAULT_RECENT } from './agendaPolicy.mjs';

const CELL_FLAGS = new Set(['once', 'carry']);

/** The list-item fields a cell sets, without its own flags. */
function cellFields(cell) {
  const entries = Object.entries(cell).filter(([key]) => !CELL_FLAGS.has(key));
  return Object.fromEntries(entries);
}

function hasInput(cell) {
  return Boolean(cell) && cell.input !== undefined;
}

/** No automatic value: hold the previous one (flagged) or leave the row off. */
function pickValue({ rule, memory }) {
  if (rule.when_empty === 'off') {
    return { off: true };
  }
  return { input: memory.last, flags: ['not_picked'] };
}

function repeatValue({ row, memory }) {
  const input = memory.carried ?? row.item?.input;
  return { input, flags: [] };
}

function personTurn(rule, person) {
  const id = person.person?.id ?? person.id;
  return rule.value.replaceAll('{person.id}', id);
}

/**
 * The turns a rotation walks: its own values (always here), or the standing
 * people through the value template, each here or away on `date`.
 */
function rotationTurns(rule, people, date) {
  if (rule.values) {
    return rule.values.map((input) => ({ input, here: true }));
  }
  return people.map((person) => ({ input: personTurn(rule, person), here: personPresent(person, date) }));
}

/**
 * The entry after the one this row last played (the first when it has played
 * none), passing over anyone away that date; they miss the turn. With
 * everyone away the order goes on as usual.
 */
function rotateValue({ rule, memory, people, date }) {
  const turns = rotationTurns(rule, people, date);
  if (!turns.length) {
    return pickValue({ rule: { when_empty: 'hold' }, memory });
  }
  const index = turns.findIndex((turn) => turn.input === memory.last);
  for (let step = 1; step <= turns.length; step += 1) {
    const turn = turns[(index + step) % turns.length];
    if (turn.here) {
      return { input: turn.input, flags: [] };
    }
  }
  return { input: turns[(index + 1) % turns.length].input, flags: [] };
}

/**
 * The item after the one this row last played, in the row's ordered sequence.
 * When the sequence runs out (or the last value is not in it), hold the last
 * value and flag the cell so the owner picks what comes next.
 */
function nextValue({ sequence, memory }) {
  if (memory.last === undefined) {
    if (sequence.length) {
      return { input: sequence[0], flags: [] };
    }
    return { input: undefined, flags: ['sequence_finished'] };
  }
  const index = sequence.indexOf(memory.last);
  const hasFollowing = index >= 0 && index + 1 < sequence.length;
  if (hasFollowing) {
    return { input: sequence[index + 1], flags: [] };
  }
  return { input: memory.last, flags: ['sequence_finished'] };
}

/** What the row's rule puts in a cell the owner has not planned. Returns { input, flags } or { off: true }. */
function ruleValue({ row, rowId, date, memory, people, sequences }) {
  const rule = row.rule || { kind: 'repeat' };
  if (rule.kind === 'repeat') {
    return repeatValue({ row, memory });
  }
  if (rule.kind === 'rotate') {
    return rotateValue({ rule, memory, people, date });
  }
  if (rule.kind === 'next') {
    return nextValue({ sequence: sequences[rowId] || [], memory });
  }
  return pickValue({ rule, memory });
}

function buildItem(row, cell, input) {
  const item = { ...row.item };
  if (cell) {
    Object.assign(item, cellFields(cell));
  }
  if (input === undefined) {
    delete item.input;
  } else {
    item.input = input;
  }
  return item;
}

/** A picked value that played within the rule's recent count of meetings. */
function usedRecently({ row, memory, input }) {
  if (row.rule?.kind !== 'pick' || input === undefined) {
    return false;
  }
  const count = row.rule.recent ?? DEFAULT_RECENT;
  return memory.recent.slice(0, count).includes(input);
}

/** The row played `input`: a `once` value shows but does not move the rule along. */
function remember({ memory, input, once }) {
  memory.shown = input;
  memory.recent.unshift(input);
  if (!once) {
    memory.last = input;
  }
}

/** Resolve one row on one date, and move the row's memory forward when it plays. */
function resolveRow({ row, rowId, date, memory, people, sequences, unplayable }) {
  const state = rowState(row, date);
  if (state === 'absent') {
    return null;
  }
  const cell = row.cells?.[date];
  if (cell?.carry && hasInput(cell)) {
    memory.carried = cell.input;
  }

  let value;
  let source = 'rule';
  if (hasInput(cell)) {
    value = { input: cell.input, flags: [] };
    source = 'planned';
  } else {
    value = ruleValue({ row, rowId, date, memory, people, sequences });
  }

  if (value.off) {
    return { rowId, state: 'off', item: { ...row.item }, source, flags: [] };
  }

  const flags = [...value.flags];
  const repeats = value.input !== undefined && value.input === memory.shown;
  const repeatsByDesign = (row.rule?.kind ?? 'repeat') === 'repeat';
  if (state === 'on' && repeats && !repeatsByDesign) {
    flags.push('repeats_last');
  }
  if (source === 'planned' && usedRecently({ row, memory, input: value.input })) {
    flags.push('used_recently');
  }
  if (unplayable?.has(value.input)) {
    flags.push('cannot_play');
  }
  const item = buildItem(row, cell, value.input);
  if (state === 'on') {
    remember({ memory, input: value.input, once: cell?.once });
  }
  return { rowId, state, item, source, flags };
}

function rowOrder(program) {
  return program.sections.flatMap((section) => section.rows);
}

/** Recent inputs, newest first: the given history, else the last held value. */
function startingRecent(rowId, held, history) {
  if (history[rowId]) {
    return [...history[rowId]];
  }
  if (held[rowId] !== undefined) {
    return [held[rowId]];
  }
  return [];
}

function startingMemory(order, held, played, history) {
  const entries = order.map((rowId) => {
    const shown = played[rowId] !== undefined ? played[rowId] : held[rowId];
    const memory = { last: held[rowId], shown, recent: startingRecent(rowId, held, history) };
    return [rowId, memory];
  });
  return Object.fromEntries(entries);
}

/** One column per date. */
export function resolveTable({ program, dates, held = {}, played = {}, sequences = {}, history = {}, unplayable }) {
  const order = rowOrder(program);
  const people = standingPeople(program);
  const memory = startingMemory(order, held, played, history);
  return dates.map((date) => {
    const occurrence = program.occurrences?.[date] || {};
    if (occurrence.skipped) {
      return { date, skipped: true, heldOn: date, rows: [] };
    }
    const rows = [];
    for (const rowId of order) {
      const row = program.rows[rowId];
      const context = { row, rowId, date, memory: memory[rowId], people, sequences, unplayable };
      const resolved = resolveRow(context);
      if (resolved) {
        rows.push(resolved);
      }
    }
    return { date, skipped: false, heldOn: occurrence.held_on || date, rows };
  });
}
