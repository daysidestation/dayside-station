/**
 * A change of meeting day made as a series command (`changeRecurrence`)
 * carries the later dates' facts with the day, as the legacy calendar route
 * moved the program's dates (portable moveProgramDates): nothing planned for a
 * meeting is left on a date that is no longer one.
 *
 * The shift is the legacy one: from the open floor (today, or the day after
 * the last closed meeting), the first old-day meeting moves to the first
 * new-day date, and every later meeting by the same number of days. `since`
 * is that first new-day date (as meetingDayChange computes it).
 *
 * The change is returned as one batch, so it is one op, journaled and undone
 * whole:
 *   1. the `changeRecurrence` itself;
 *   2. for each old-day date file with facts whose meeting moves: the facts
 *      written to the new date (skip, move, title, note, start, presence, each
 *      item's change, its own items); and, when the old date is no longer a
 *      meeting, its facts cleared and the date skipped (a stored date on a
 *      superseded rule's day would still be shown, S7);
 *   3. each series item's dates (span, one-date on and off, off from) moved
 *      as moveProgramDates moves a row's.
 * A new date that already has facts of its own is refused (`date_conflict`).
 *
 * `(commands, {householdId, seriesId}) → Promise<commands>`.
 */
import { LocalDate } from '../domain/value-objects/LocalDate.mjs';
import { availabilityOf } from '../domain/services/programToSeries.mjs';
import { moveProgramDates } from '../../portable/meetingDay.mjs';
import { rolloverDate } from '../../portable/occurrences.mjs';

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEK = 7;

const parseDay = (date) => new Date(`${date}T12:00:00Z`);
const addDays = (date, days) => {
  const next = parseDay(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
};
const weekdayOf = (date) => parseDay(date).getUTCDay();
const onOrAfter = (date, day) => addDays(date, (WEEKDAYS.indexOf(day) - weekdayOf(date) + WEEK) % WEEK);
const daysBetween = (from, to) => Math.round((parseDay(to) - parseDay(from)) / 86400000);

const conflict = (date) => Object.assign(new Error(`The meeting on ${date} already has plans of its own`), {
  code: 'date_conflict', field: 'since', value: date,
});

/** The rule in force on `date` (the last whose since is on or before it). */
function ruleOn(rules, date) {
  let found = null;
  for (const rule of rules) if (!rule.since || rule.since <= date) found = rule;
  return found;
}

/** A moved meeting's own move, as moveOccurrences keeps it: dropped on the new date, kept within a week of it, else shifted. */
function movedTo(target, movedFrom, shift) {
  if (!movedFrom) return null;
  if (movedFrom === target) return null;
  const near = movedFrom > addDays(target, -WEEK) && movedFrom < addDays(target, WEEK);
  return near ? movedFrom : addDays(movedFrom, shift);
}

/** The commands that write `plain`'s facts onto the date `target`. */
function factsOnto(aggregate, plain, target, shift) {
  const out = [];
  const add = (command) => out.push({ aggregate, ...command });
  if (plain.status === 'skipped') add({ type: 'skip' });
  const move = movedTo(target, plain.movedTo ?? null, shift);
  if (move) add({ type: 'move', to: move });
  if (plain.title) add({ type: 'setTitle', value: plain.title });
  if (plain.note) add({ type: 'setNote', value: plain.note });
  if (plain.displayStart) add({ type: 'setDisplayStart', value: plain.displayStart });
  for (const ref of plain.presence?.away ?? []) add({ type: 'setPresence', ref, state: 'away' });
  for (const ref of plain.presence?.added ?? []) add({ type: 'setPresence', ref, state: 'added' });
  for (const [itemId, change] of Object.entries(plain.itemChanges ?? {})) add({ type: 'changeItem', itemId, change });
  for (const item of plain.oneOffItems ?? []) add({ type: 'addItem', item });
  return out;
}

/** The commands that clear `plain`'s facts from its own date and skip it. */
function factsCleared(aggregate, plain, date) {
  const out = [];
  const add = (command) => out.push({ aggregate, ...command });
  if (plain.movedTo && plain.movedTo !== date) add({ type: 'move', to: date });
  if (plain.title) add({ type: 'setTitle', value: null });
  if (plain.note) add({ type: 'setNote', value: null });
  if (plain.displayStart) add({ type: 'setDisplayStart', value: null });
  for (const ref of [...(plain.presence?.away ?? []), ...(plain.presence?.added ?? [])]) add({ type: 'setPresence', ref, state: 'none' });
  for (const [itemId, change] of Object.entries(plain.itemChanges ?? {})) {
    add({ type: 'changeItem', itemId, change: Object.fromEntries(Object.keys(change).map((key) => [key, null])) });
  }
  for (const item of plain.oneOffItems ?? []) add({ type: 'removeItem', itemId: item.id });
  if (plain.status !== 'skipped') add({ type: 'skip' });
  return out;
}

/** The legacy row of an item's dates, and back. */
const rowOf = (availability = {}) => ({
  ...(availability.span ? { span: { from: availability.span.from, until: availability.span.until ?? null } } : {}),
  ...(availability.on ? { on: [...availability.on] } : {}),
  ...(availability.off ? { off: [...availability.off] } : {}),
  ...(availability.offFrom ? { off_from: availability.offFrom } : {}),
});

export function meetingDayCarry({ series, occurrences, clock = () => new Date() }) {
  return async (commands, { householdId, seriesId }) => {
    const index = commands.findIndex((command) => command?.aggregate === 'series' && command.type === 'changeRecurrence');
    if (index < 0) return commands;
    const command = commands[index];
    const since = typeof command.since === 'string' ? command.since : null;
    const newDay = command.rule?.day;
    if (!since || !WEEKDAYS.includes(newDay)) return commands;
    const aggregate = await series.get({ householdId, seriesId });
    const recurrence = aggregate.recurrence;
    const oldDay = ruleOn(recurrence.toPlain().rules ?? [], since)?.day;
    if (!oldDay || oldDay === newDay) return commands;

    const today = rolloverDate({ now: clock(), calendar: { timezone: recurrence.timezone, rollover: recurrence.rolloverTime } });
    const closed = await occurrences.listClosed({ householdId, seriesId, invalid: [] });
    const lastClosed = closed.filter((occurrence) => occurrence.origin !== 'extra').map((occurrence) => occurrence.id.date).sort().at(-1);
    const afterClosed = lastClosed ? addDays(lastClosed, 1) : today;
    const floor = afterClosed > today ? afterClosed : today;
    const shift = daysBetween(onOrAfter(floor, oldDay), onOrAfter(floor, newDay));
    // The first old-day meeting that moves: the one whose new date is `since`.
    const moveFrom = addDays(since, -shift);

    const open = await occurrences.listOpen({ householdId, seriesId });
    const byDate = new Map(open.filter((occurrence) => occurrence.origin !== 'extra' && !occurrence.id.sequence).map((occurrence) => [occurrence.id.date, occurrence]));
    const carried = [];
    for (const [date, occurrence] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
      if (date < moveFrom || weekdayOf(date) !== WEEKDAYS.indexOf(oldDay) || occurrence.isDefault()) continue;
      const target = addDays(date, shift);
      const there = byDate.get(target);
      if (there && !there.isDefault()) throw conflict(target);
      const plain = occurrence.toPlain();
      carried.push(...factsOnto(`${seriesId}/${target}`, plain, target, shift));
      // A date still in force before `since` stays a meeting as it is.
      if (date >= since) carried.push(...factsCleared(`${seriesId}/${date}`, plain, date));
    }

    const items = aggregate.toPlain().items ?? [];
    const rows = Object.fromEntries(items.map((item) => [item.id, rowOf(item.availability)]));
    const moved = moveProgramDates({ people: [], rows, occurrences: {} }, { from: moveFrom, shift, oldDay }).program.rows;
    for (const item of items) {
      const before = availabilityOf(rows[item.id]);
      const after = availabilityOf(moved[item.id]);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        carried.push({ aggregate: 'series', type: 'changeItem', itemId: item.id, change: { availability: after } });
      }
    }
    return [...commands.slice(0, index + 1), ...carried, ...commands.slice(index + 1)];
  };
}

/** Whether `date` is a meeting of the rule in force before the last rule's `since`, and before it. */
export function beforeNewDay(recurrence, date, today) {
  const rules = recurrence.toPlain().rules ?? [];
  const last = rules.at(-1);
  if (!last?.since || date >= last.since || date < today) return false;
  return recurrence.produces(LocalDate.parse(date)) && weekdayOf(date) !== WEEKDAYS.indexOf(last.day);
}
