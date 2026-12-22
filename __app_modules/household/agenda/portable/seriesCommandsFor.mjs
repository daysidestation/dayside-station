/**
 * The series commands that say what one planner edit changed (Phase 10,
 * `planner: series`). Pure, shared by the planner and the server's tests.
 *
 * The planner keeps the program shape as its view model: the table it reads
 * is the program projected from the series files, and each edit is still one
 * of the program commands (programCommands.mjs), applied to that view. What
 * is sent is the difference between the program before and after the edit,
 * written as series commands, read the way the series files were written from
 * the program (programToSeries):
 *
 *   - a row is a series item (`itemIds[rowId]`, else the row id itself): its
 *     title, label, target, action, options, rule, availability, item type and
 *     audience change through `changeItem`; its settings through
 *     `changeItem {defaults}` (`defaultsOf`, the item type's own reading of
 *     them); a new row is `addItem`, a row gone is `removeItem`, a row placed
 *     elsewhere `moveItem`;
 *   - people with no one-date list are standing (`addStanding`,
 *     `removeStanding`); a date's away and one-date people are its presence
 *     (`setPresence`);
 *   - a date's skip, move and note, and each row's cell, are commands on that
 *     date (`skip`/`unskip`, `move`, `setNote`, `changeItem {selection}`).
 *
 * Only dates on or after `from` (the current meeting) get date commands. Item
 * changes come first, then the dates, and removals last, so one op applies them
 * in an order the series accepts. A row with no dates at all (no span, no `on`)
 * is no series item.
 *
 * `seriesCommandsFor({before, after, seriesId, from, itemIds?, defaultsOf?, unsaid?})`
 * (`unsaid({rowId, what})` is told of each change the series cannot hold:
 * `settings` no `defaultsOf` can read, an `options` value that is not one value)
 * → an array of commands, each naming its aggregate. `defaultsOf({rowId, row,
 * refByEntry})` returns the item's default parameters for the row's settings,
 * or null when it cannot tell (the settings are then not sent).
 */
import { OccurrenceId } from './OccurrenceId.mjs';
import { ParticipantRef } from './ParticipantRef.mjs';

const SERIES = 'series';
const ITEM_FIELDS = ['input', 'action'];
const RULE_FIELDS = ['kind', 'values', 'over', 'value', 'within', 'when_empty', 'recent'];
const CHANGE_FIELDS = ['title', 'label', 'target', 'action', 'options', 'rule', 'availability', 'itemType', 'audience'];

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function isScalar(value) {
  return value === null || ['string', 'boolean'].includes(typeof value) || (typeof value === 'number' && Number.isFinite(value));
}

function refOf(entry) {
  if (!entry?.person) return null;
  return ParticipantRef.tryParse(`${entry.person.kind}:${entry.person.id}`)?.toString() ?? null;
}

function refsByEntry(program) {
  const refs = new Map();
  for (const entry of program.people ?? []) {
    const ref = refOf(entry);
    if (ref) refs.set(entry.id, ref);
  }
  return refs;
}

/**
 * A row the series has. Under the series planner every row of the table is a
 * series item, dates or none: a row whose dates are all unticked stays (with no
 * availability), as the program keeps it, so it can be ticked again.
 */
export function isListed(row) {
  return Boolean(row);
}

function ruleOf(rule) {
  const plain = {};
  for (const key of RULE_FIELDS) if (rule?.[key] !== undefined) plain[key] = rule[key];
  if (!plain.kind) plain.kind = 'repeat';
  return plain;
}

function availabilityOf(row) {
  const plain = {};
  if (row.span) plain.span = { from: row.span.from, ...(row.span.until ? { until: row.span.until } : {}) };
  // No span and no dates is on no date (`{on: []}`); the series reads a bare `{}` as every date.
  if (row.on?.length) plain.on = [...row.on].sort();
  else if (!row.span) plain.on = [];
  if (row.off?.length) plain.off = [...row.off].sort();
  if (row.off_from) plain.offFrom = row.off_from;
  return plain;
}

function optionsOf(item) {
  const options = {};
  for (const key of Object.keys(item ?? {}).sort()) {
    if (ITEM_FIELDS.includes(key) || !isScalar(item[key])) continue;
    options[key] = item[key];
  }
  return Object.keys(options).length ? options : null;
}

/** An item's options that are not one value each (a series item cannot hold them). */
function nonScalarOf(item) {
  return Object.fromEntries(Object.keys(item ?? {}).sort().filter((key) => !ITEM_FIELDS.includes(key) && !isScalar(item[key])).map((key) => [key, item[key]]));
}

/** A row's series fields, as programToSeries writes them (null for an absent optional field). */
export function itemFieldsOf(row, refByEntry) {
  const input = row.item?.input;
  const explicit = row.setup?.participants?.mode === 'explicit';
  return {
    title: row.title,
    label: row.label || null,
    target: input !== undefined && input !== null ? input : null,
    action: row.item?.action || null,
    options: optionsOf(row.item),
    rule: ruleOf(row.rule),
    availability: availabilityOf(row),
    itemType: row.setup?.consumer?.id ?? null,
    audience: explicit
      ? { only: (row.setup.participants.ids ?? []).filter((id) => refByEntry.has(id)).map((id) => refByEntry.get(id)) }
      : null,
  };
}

/** The selection a cell makes on its date (programToSeries' reading), or null. */
export function selectionOfCell(cell, row) {
  if (!cell || cell.input === undefined || cell.input === null || cell.input === '') return null;
  let mode = (row?.rule?.kind ?? 'repeat') === 'repeat' ? 'once' : 'carry';
  if (cell.once) mode = 'once';
  if (cell.carry) mode = 'carry';
  return { value: cell.input, mode };
}

function newItem(slug, fields, defaults) {
  const item = { id: slug, title: fields.title, rule: fields.rule, availability: fields.availability };
  for (const key of ['label', 'target', 'action', 'itemType', 'audience', 'options']) {
    if (fields[key] !== null) item[key] = fields[key];
  }
  if (defaults) item.defaults = defaults;
  return item;
}

/** Each section's listed rows, as series item ids, in order. */
function order(program, slugOf) {
  return (program.sections ?? []).map((section) => ({
    id: section.uid,
    items: (section.rows ?? []).filter((rowId) => isListed(program.rows?.[rowId])).map(slugOf),
  }));
}

function placementIn(sections, slug) {
  for (const section of sections) {
    const index = section.items.indexOf(slug);
    if (index >= 0) return { section: section.id, after: index === 0 ? 'start' : section.items[index - 1] };
  }
  return null;
}

function detach(sections, slug) {
  for (const section of sections) section.items = section.items.filter((id) => id !== slug);
}

function insert(sections, slug, placement) {
  const section = sections.find((entry) => entry.id === placement.section);
  if (!section) return;
  const at = placement.after === 'start' ? 0 : section.items.indexOf(placement.after) + 1;
  section.items.splice(at, 0, slug);
}

/** Who is where on each date, `from` on: ref → 'added' | 'away'. */
function presenceByDate(program, refByEntry, counts) {
  const dates = new Map();
  const mark = (date, ref, state) => {
    if (!counts(date)) return;
    if (!dates.has(date)) dates.set(date, new Map());
    dates.get(date).set(ref, state);
  };
  for (const entry of program.people ?? []) {
    const ref = refByEntry.get(entry.id);
    if (!ref) continue;
    if (entry.on) for (const date of entry.on) mark(date, ref, 'added');
    else for (const date of entry.away ?? []) mark(date, ref, 'away');
  }
  return dates;
}

function standingOf(program, refByEntry) {
  return (program.people ?? []).filter((entry) => !entry.on && refByEntry.has(entry.id)).map((entry) => refByEntry.get(entry.id));
}

function occurrenceOf(entry, date) {
  return {
    skipped: entry?.skipped === true,
    to: entry?.held_on && entry.held_on !== date ? entry.held_on : date,
    note: typeof entry?.note === 'string' && entry.note ? entry.note : null,
  };
}

export function seriesCommandsFor({ before, after, seriesId, from = null, itemIds = {}, defaultsOf = null, unsaid = null }) {
  const cannotSay = (rowId, what) => { if (typeof unsaid === 'function') unsaid({ rowId, what }); };
  const counts = (date) => !from || date >= from;
  const slugOf = (rowId) => itemIds?.[rowId] ?? rowId;
  const beforeRefs = refsByEntry(before);
  const afterRefs = refsByEntry(after);
  const onDate = (date) => OccurrenceId.of(seriesId, date).toString();
  const items = [];
  const dates = [];
  const removals = [];

  // Items: added, changed and removed rows; then where they sit.
  const sections = order(before, slugOf);
  const rowIds = [...new Set([...Object.keys(before.rows ?? {}), ...Object.keys(after.rows ?? {})])];
  for (const rowId of rowIds) {
    const was = isListed(before.rows?.[rowId]) ? before.rows[rowId] : null;
    const now = isListed(after.rows?.[rowId]) ? after.rows[rowId] : null;
    const slug = slugOf(rowId);
    if (was && !now) {
      removals.push({ aggregate: SERIES, type: 'removeItem', itemId: slug });
      detach(sections, slug);
      continue;
    }
    if (!now) continue;
    const fields = itemFieldsOf(now, afterRefs);
    const settingsChanged = !same(was?.setup?.settings, now.setup?.settings) || !same(was?.setup?.consumer, now.setup?.consumer);
    const defaults = now.setup?.settings && settingsChanged && typeof defaultsOf === 'function'
      ? defaultsOf({ rowId, row: now, refByEntry: afterRefs })
      : null;
    // What the series cannot hold is named (the planner refuses such an edit rather than lose it).
    if (now.setup && settingsChanged && !defaults && !same(now.setup.settings ?? {}, {})) cannotSay(rowId, 'settings');
    if (!same(nonScalarOf(was?.item), nonScalarOf(now.item))) cannotSay(rowId, 'options');
    if (!was) {
      const placement = placementIn(order(after, slugOf), slug);
      items.push({ aggregate: SERIES, type: 'addItem', item: newItem(slug, fields, defaults), placement });
      if (placement) insert(sections, slug, placement);
      continue;
    }
    const old = itemFieldsOf(was, beforeRefs);
    const change = {};
    for (const key of CHANGE_FIELDS) if (!same(old[key], fields[key])) change[key] = fields[key];
    if (defaults) change.defaults = defaults;
    // A type change with no defaults to say clears the old type's (empty for the new one), never leaves them.
    else if (Object.hasOwn(change, 'itemType')) change.defaults = null;
    if (Object.keys(change).length) items.push({ aggregate: SERIES, type: 'changeItem', itemId: slug, change });
  }
  // Places: walk the order after the edit, moving only what sits elsewhere.
  for (const section of order(after, slugOf)) {
    section.items.forEach((slug, index) => {
      const wanted = { section: section.id, after: index === 0 ? 'start' : section.items[index - 1] };
      if (same(placementIn(sections, slug), wanted)) return;
      if (!placementIn(sections, slug)) return;
      items.push({ aggregate: SERIES, type: 'moveItem', itemId: slug, placement: wanted });
      detach(sections, slug);
      insert(sections, slug, wanted);
    });
  }

  // Standing people.
  const wasStanding = standingOf(before, beforeRefs);
  const nowStanding = standingOf(after, afterRefs);
  for (const ref of nowStanding) if (!wasStanding.includes(ref)) items.push({ aggregate: SERIES, type: 'addStanding', ref });
  for (const ref of wasStanding) if (!nowStanding.includes(ref)) removals.push({ aggregate: SERIES, type: 'removeStanding', ref });

  // Dates: skip, move, note, presence and cells.
  const wasPresence = presenceByDate(before, beforeRefs, counts);
  const nowPresence = presenceByDate(after, afterRefs, counts);
  const allDates = new Set([
    ...Object.keys(before.occurrences ?? {}), ...Object.keys(after.occurrences ?? {}),
    ...wasPresence.keys(), ...nowPresence.keys(),
  ]);
  for (const program of [before, after]) {
    for (const row of Object.values(program.rows ?? {})) for (const date of Object.keys(row?.cells ?? {})) allDates.add(date);
  }
  for (const date of [...allDates].filter(counts).sort()) {
    const aggregate = onDate(date);
    const was = occurrenceOf(before.occurrences?.[date], date);
    const now = occurrenceOf(after.occurrences?.[date], date);
    if (was.to !== now.to) dates.push({ aggregate, type: 'move', to: now.to });
    if (was.note !== now.note) dates.push({ aggregate, type: 'setNote', value: now.note });
    const people = new Set([...(wasPresence.get(date)?.keys() ?? []), ...(nowPresence.get(date)?.keys() ?? [])]);
    for (const ref of [...people].sort()) {
      const state = nowPresence.get(date)?.get(ref) ?? 'none';
      if ((wasPresence.get(date)?.get(ref) ?? 'none') !== state) dates.push({ aggregate, type: 'setPresence', ref, state });
    }
    for (const rowId of rowIds) {
      const nowRow = after.rows?.[rowId];
      if (!isListed(nowRow)) continue;
      const wasRow = before.rows?.[rowId];
      const selection = selectionOfCell(nowRow.cells?.[date], nowRow);
      if (!same(selectionOfCell(wasRow?.cells?.[date], wasRow), selection)) {
        dates.push({ aggregate, type: 'changeItem', itemId: slugOf(rowId), change: { selection } });
      }
    }
    // A skip last, so the date's other changes land before it is called off (and an unskip first).
    if (was.skipped !== now.skipped) {
      if (now.skipped) dates.push({ aggregate, type: 'skip' });
      else {
        const first = dates.findIndex((command) => command.aggregate === aggregate);
        dates.splice(first < 0 ? dates.length : first, 0, { aggregate, type: 'unskip' });
      }
    }
  }
  return [...items, ...dates, ...removals];
}
