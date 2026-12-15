/**
 * The series commands the program still plans (Phase 9, until Phase 10 moves
 * the planner off the program). The planner edits the program, and every
 * program write is synced into the series files (SyncSeriesFromProgram), so a
 * series command for something the program owns would be overwritten by the
 * next sync if it were applied to the date file. Instead it is said in the
 * program's own words and applied there: the program journals it with its
 * inverse (its undo is the program's), and the sync carries it into the date
 * file, so it is never overwritten and the planner shows it as its own edit.
 *
 * `programCommandFor` gives the one program command that says the same thing,
 * or null when the program cannot say it:
 *   - on a meeting date `<series>/<date>`: `skip`, `unskip`, `move`, `setNote`,
 *     `setPresence` and `changeItem` with only a `selection`;
 *   - on the series: `changeItem` with only a `title` and/or `label`.
 * In Phase 10 these become plain series commands and this file goes.
 */
import { OccurrenceId, ParticipantRef } from '../domain/ids.mjs';

export const PROGRAM_PLANNED = Object.freeze(new Set(['skip', 'unskip', 'move', 'setNote', 'setPresence', 'changeItem']));
const ROW_TEXT = new Set(['title', 'label']);
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

/** The program row of a series item: the row whose alias it is, else a row of its own id. */
function rowOf({ series, program, itemId }) {
  if (typeof itemId !== 'string') return null;
  const aliased = Object.entries(series?.itemAliases ?? {}).find(([rowId, slug]) => slug === itemId && program.rows?.[rowId]);
  if (aliased) return aliased[0];
  return program.rows?.[itemId] ? itemId : null;
}

function personOf(ref) {
  const parsed = ParticipantRef.tryParse(ref);
  if (!parsed) return null;
  const [kind, ...rest] = parsed.toString().split(':');
  return { kind, id: rest.join(':') };
}

const samePerson = (a, b) => a?.kind === b?.kind && a?.id === b?.id;

function presenceCommand({ date, command, program }) {
  const person = personOf(command.ref);
  if (!person) return null;
  const entry = (program.people ?? []).find((candidate) => samePerson(candidate.person, person));
  if (command.state === 'away') return { type: 'set-away', date, person, away: true };
  if (command.state === 'added') {
    const id = entry?.id ?? person.id;
    return SAFE_ID.test(id) ? { type: 'add-person', date, person, id } : null;
  }
  if (command.state === 'none') {
    if (entry?.on) return { type: 'remove-person', date, person };
    return { type: 'set-away', date, person, away: false };
  }
  return null;
}

function selectionCommand({ date, command, series, program }) {
  const change = command.change;
  if (!change || typeof change !== 'object' || Object.keys(change).join() !== 'selection') return null;
  const row = rowOf({ series, program, itemId: command.itemId });
  if (!row) return null;
  if (change.selection === null) return { type: 'clear-cell', date, row };
  const { value, mode } = change.selection ?? {};
  if (typeof value !== 'string' || !value || !['once', 'carry'].includes(mode)) return null;
  const other = mode === 'once' ? 'carry' : 'once';
  const previous = program.rows[row].cells?.[date];
  return { type: 'set-cell', date, row, value: { input: value, [mode]: true, ...(previous?.[other] ? { [other]: false } : {}) } };
}

function dateCommand({ date, command, series, program }) {
  switch (command.type) {
    case 'skip': return { type: 'skip-occurrence', date, skipped: true };
    case 'unskip': return { type: 'skip-occurrence', date, skipped: false };
    case 'move': {
      if (typeof command.to !== 'string') return null;
      return { type: 'move-occurrence', date, held_on: command.to === date ? null : command.to };
    }
    case 'setNote': {
      const value = command.value ?? null;
      return value === null || typeof value === 'string' ? { type: 'set-note', date, note: value || null } : null;
    }
    case 'setPresence': return presenceCommand({ date, command, program });
    case 'changeItem': return selectionCommand({ date, command, series, program });
    default: return null;
  }
}

function seriesCommand({ command, series, program }) {
  if (command.type !== 'changeItem') return null;
  const change = command.change;
  const keys = change && typeof change === 'object' ? Object.keys(change) : [];
  if (!keys.length || keys.some((key) => !ROW_TEXT.has(key))) return null;
  if (keys.some((key) => change[key] !== null && typeof change[key] !== 'string')) return null;
  const row = rowOf({ series, program, itemId: command.itemId });
  return row ? { type: 'update-row', row, changes: { ...change } } : null;
}

/** `{command, seriesId, series (plain or aggregate with itemAliases), program}` → a program command, or null. */
export function programCommandFor({ command, seriesId, series, program }) {
  if (!command || typeof command !== 'object' || !program?.rows) return null;
  if (command.aggregate === 'series' || command.aggregate === seriesId) return seriesCommand({ command, series, program });
  const id = typeof command.aggregate === 'string' ? OccurrenceId.tryParse(command.aggregate) : null;
  if (!id || id.seriesId !== seriesId || id.sequence) return null;
  return dateCommand({ date: id.date, command, series, program });
}
