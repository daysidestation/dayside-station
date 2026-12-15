/**
 * A date's own changes (Phase 8 cutover: series commands on one date) as
 * entries of the planner's journal ("Changes this week"), in the shape the
 * planner reads: `{op_id, at, type, aggregate, target: {date, aggregate, row?,
 * title?, hidden?, value?}}`. `rowOf(itemId)` names the planner row a series
 * item is, or null.
 */
export function dateChangeEntry(record, rowOf = () => null) {
  const { command } = record;
  const date = record.aggregate.slice(record.aggregate.indexOf('/') + 1);
  const target = { date, aggregate: record.aggregate };
  const row = command.itemId ? rowOf(command.itemId) : null;
  if (row) target.row = row;
  const title = command.item?.title ?? record.inverse?.item?.title;
  if (title) target.title = title;
  if (command.type === 'hide') target.hidden = command.hidden ?? true;
  if ('value' in command) target.value = command.value;
  return { op_id: record.opId, at: record.at, type: command.type, aggregate: record.aggregate, target };
}

/** Both journals, newest first, up to `limit`. */
export function mergeJournal(program, dates, limit) {
  return [...program, ...dates]
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, limit);
}
