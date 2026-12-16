// seriesEdits.js — the planner's edits on the series (Phase 10, when the table
// says `planner: 'series'`). The planner still makes each edit as a program
// command on the table's program (the series projected as a program), so its
// optimistic view, its words and its undo toast are as they were. What is sent
// is what the edit changed, as series commands (seriesCommandsFor), worked out
// here when the edit is made, against the program as shown with the edits
// before it. A row's settings are its item's default parameters, as the item
// type's parameter editor reads them.
import { applyCommand } from '../../portable/programCommands.mjs';
import { seriesCommandsFor } from '../../portable/seriesCommandsFor.mjs';

/** The planner's words for an edit, journaled beside it for "Changes this week" (display only). */
export function saidOf(command) {
  const said = { type: command.type };
  const row = command.row ?? command.rowId ?? command.first;
  if (typeof row === 'string') said.row = row;
  for (const key of ['second', 'date', 'on', 'away', 'skipped', 'held_on']) {
    if (command[key] !== undefined) said[key] = command[key];
  }
  if (command.person?.kind && command.person?.id) said.person = { kind: command.person.kind, id: command.person.id };
  if (typeof command.value?.input === 'string') said.value = { input: command.value.input };
  if (typeof command.row === 'object' && command.row?.title) said.title = command.row.title;
  return said;
}

/**
 * `defaultsOf` for seriesCommandsFor: the row's settings as its item type's
 * parameters (the editor's `parametersOf`), per person keyed by their ref. Null
 * when no editor knows the row's item type.
 */
export function defaultsFrom(editors) {
  return ({ row, refByEntry }) => {
    const consumer = row.setup?.consumer;
    const editor = typeof editors?.resolve === 'function' ? editors.resolve(consumer) : null;
    if (!editor || typeof editor.parametersOf !== 'function') return null;
    const view = editor.parametersOf(row.setup.settings) || {};
    const perParticipant = {};
    for (const [key, values] of Object.entries(view.perParticipant || {})) {
      const ref = refByEntry.get(key);
      if (ref) perParticipant[ref] = values;
    }
    return {
      itemType: consumer.id,
      schemaVersion: Number.isInteger(view.schemaVersion) ? view.schemaVersion : 0,
      item: view.item || {},
      perParticipant,
    };
  };
}

/**
 * The edits as they are queued on the series: each with `series` (its series
 * commands) and `said`, or `refusal`: the code the program would refuse it
 * with when it does not apply to the program as shown, or `not_on_series` when
 * it changes what the series cannot hold (settings no parameter editor reads,
 * an option that is not one value). An edit is sent, or refused: never lost.
 */
export function toSeriesEdits(table, commands, { editors } = {}) {
  const seriesId = table.series.series_id;
  const context = { currentDate: table.current.date, calendar: table.series.calendar };
  const defaultsOf = defaultsFrom(editors);
  let program = table.program;
  return commands.map((command) => {
    let after;
    try {
      after = applyCommand(program, command, context).program;
    } catch (error) {
      return { ...command, refusal: error?.code || 'invalid_command' };
    }
    const unsaid = [];
    const series = seriesCommandsFor({
      before: program, after, seriesId, from: table.current.date, itemIds: table.itemIds || {}, defaultsOf,
      unsaid: (entry) => unsaid.push(entry),
    });
    // What the series cannot hold is refused where it is made, never sent short and lost on the next read.
    if (unsaid.length) {
      return { ...command, refusal: 'not_on_series' };
    }
    program = after;
    return { ...command, series, said: saidOf(command) };
  });
}
