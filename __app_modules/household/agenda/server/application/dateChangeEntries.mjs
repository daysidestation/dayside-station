/**
 * A date's own changes (Phase 8 cutover: series commands on one date) as
 * entries of the planner's journal ("Changes this week"), in the shape the
 * planner reads: `{op_id, at, type, aggregate, target: {date, aggregate, row?,
 * title?, hidden?, value?}}`. `rowOf(itemId)` names the planner row a series
 * item is, or null. A bonus meeting's change (Phase 9) is listed under its
 * date, marked `bonus` where its id or command tells it.
 */
import { OccurrenceId } from '../domain/ids.mjs';
export function dateChangeEntry(record, rowOf = () => null) {
  const { command } = record;
  // A bonus meeting (Phase 9) names its sequence: `<series>/<date>-<n>`.
  const occurrence = OccurrenceId.tryParse(record.aggregate);
  const date = occurrence?.date ?? record.aggregate.slice(record.aggregate.indexOf('/') + 1);
  const target = { date, aggregate: record.aggregate };
  if (command.type === 'addBonus' || occurrence?.sequence) target.bonus = true;
  if (command.type === 'addBonus' && command.basis) target.basis = command.basis;
  const row = command.itemId ? rowOf(command.itemId) : null;
  if (row) target.row = row;
  const title = command.item?.title ?? record.inverse?.item?.title;
  if (title) target.title = title;
  if (command.type === 'hide') target.hidden = command.hidden ?? true;
  if ('value' in command) target.value = command.value;
  return { op_id: record.opId, at: record.at, type: command.type, aggregate: record.aggregate, target, ...whoOf(record) };
}

function whoOf(record) {
  return { ...(record.actor ? { actor: record.actor } : {}), ...(record.device ? { device: record.device } : {}) };
}

/**
 * The journal's records of one date as "Changes this week" entries: a planner
 * op (one with the planner's own words, `said`, Phase 10) is one entry in
 * those words, however many series commands it took; any other record is a
 * date's own change (`dateChangeEntry`). `said` is shown, never read back.
 */
export function changeEntries(records, rowOf = () => null) {
  const entries = [];
  const planned = new Set();
  for (const record of records) {
    if (!record.said) {
      entries.push(dateChangeEntry(record, rowOf));
      continue;
    }
    if (planned.has(record.opId)) continue;
    planned.add(record.opId);
    entries.push({ op_id: record.opId, at: record.at, type: record.said.type, said: record.said, ...whoOf(record) });
  }
  return entries;
}

/** Both journals, newest first, up to `limit`. */
export function mergeJournal(program, dates, limit) {
  return [...program, ...dates]
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, limit);
}
