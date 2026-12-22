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
 * whole, in this order:
 *   1. each moving old-day meeting cleared of its facts and skipped (a stored
 *      date on a superseded rule's day would still be shown, S7; one before
 *      `since` is still the old rule's meeting);
 *   2. the `changeRecurrence` itself;
 *   3. each one's facts written to its new date (skip, move, title, note,
 *      start, presence, each item's change, its own items);
 *   4. each series item's dates (span, one-date on and off, off from) moved
 *      as moveProgramDates moves a row's.
 * A new date with another meeting stored on it (a bonus included) is refused
 * (`date_conflict`); one holding only a skip (what an earlier carry left) is
 * free and taken.
 *
 * `(commands, {householdId, seriesId}) → Promise<commands>`.
 */
import { OccurrenceId } from '../domain/ids.mjs';
import { LocalDate } from '../domain/value-objects/LocalDate.mjs';
import { availabilityOf } from '../domain/services/programToSeries.mjs';
import { moveProgramDates } from '../../portable/meetingDay.mjs';
import { WEEKDAYS, rolloverDate } from '../../portable/occurrences.mjs';
import { DAY_MS } from '../../portable/meetingDay.mjs';

const WEEK = 7; // literal: a unit

const parseDay = (date) => new Date(`${date}T12:00:00Z`);
const addDays = (date, days) => {
  const next = parseDay(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10); // literal: the date part of an ISO timestamp
};
const weekdayOf = (date) => parseDay(date).getUTCDay();
const onOrAfter = (date, day) => addDays(date, (WEEKDAYS.indexOf(day) - weekdayOf(date) + WEEK) % WEEK);
const daysBetween = (from, to) => Math.round((parseDay(to) - parseDay(from)) / DAY_MS);

const conflict = (date) => Object.assign(new Error(`The meeting on ${date} already has plans of its own`), {
  code: 'date_conflict', field: 'since', value: date,
});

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

/**
 * What a change to `newDay` from `since` moves: `{oldDay, shift, moveFrom}`, or
 * null when nothing moves. The old day is the last rule's (the day the series
 * meets on from now on); `shift` the legacy one, from the open floor (today,
 * or the day after the last closed meeting): the first old-day meeting on or
 * after it moves to the first new-day date. `moveFrom` is the first old-day
 * meeting that moves: the one whose new date is `since`.
 */
export async function carryPlan({ recurrence, occurrences, householdId, seriesId, since, newDay, now }) {
  if (!since || !WEEKDAYS.includes(newDay)) return null;
  const oldDay = (recurrence.toPlain().rules ?? []).at(-1)?.day;
  if (!oldDay || oldDay === newDay) return null;
  const today = rolloverDate({ now, calendar: { timezone: recurrence.timezone, rollover: recurrence.rolloverTime } });
  const closed = await occurrences.listClosed({ householdId, seriesId, invalid: [] });
  const lastClosed = closed.filter((occurrence) => occurrence.origin !== 'extra').map((occurrence) => occurrence.id.date).sort().at(-1);
  const afterClosed = lastClosed ? addDays(lastClosed, 1) : today;
  const floor = afterClosed > today ? afterClosed : today;
  const shift = daysBetween(onOrAfter(floor, oldDay), onOrAfter(floor, newDay));
  return { oldDay, shift, moveFrom: addDays(since, -shift), today };
}

/** A date stored with nothing but a skip: what a carry leaves behind, free to take. */
const emptySkip = (plain) => plain.status === 'skipped' && Object.keys(plain).every((key) => ['id', 'origin', 'status'].includes(key));

export function meetingDayCarry({ series, occurrences, clock = () => new Date() }) {
  return async (commands, { householdId, seriesId }) => {
    const index = commands.findIndex((command) => command?.aggregate === 'series' && command.type === 'changeRecurrence');
    if (index < 0) return commands;
    const command = commands[index];
    const since = typeof command.since === 'string' ? command.since : null;
    const aggregate = await series.get({ householdId, seriesId });
    const recurrence = aggregate.recurrence;
    const plan = await carryPlan({ recurrence, occurrences, householdId, seriesId, since, newDay: command.rule?.day, now: clock() });
    if (!plan) return commands;
    const { oldDay, shift, moveFrom } = plan;

    const open = await occurrences.listOpen({ householdId, seriesId });
    const onDate = (date) => open.filter((occurrence) => occurrence.id.date === date);
    const recurring = (date) => onDate(date).find((occurrence) => occurrence.origin !== 'extra' && !occurrence.id.sequence) ?? null;
    // Every old-day meeting from `moveFrom` on: a stored date, or (before `since`) one the old rule still makes.
    const sources = new Set(open.filter((occurrence) => occurrence.origin !== 'extra' && !occurrence.id.sequence).map((occurrence) => occurrence.id.date));
    for (let date = moveFrom; date < since; date = addDays(date, WEEK)) if (recurrence.produces(LocalDate.parse(date))) sources.add(date);

    const cleared = [];
    const written = [];
    for (const date of [...sources].sort()) {
      if (date < moveFrom || weekdayOf(date) !== WEEKDAYS.indexOf(oldDay)) continue;
      const stored = recurring(date);
      const plain = stored ? stored.toPlain() : { id: OccurrenceId.of(seriesId, date).toString(), origin: 'recurring', status: 'planned' };
      // A date past `since` with nothing stored, or only the skip an earlier carry left on a day the series no
      // longer meets on, is no meeting after the change: nothing to do. (A skipped meeting of the day is carried.)
      if (date >= since && (!stored || (emptySkip(plain) && !recurrence.produces(LocalDate.parse(date))))) continue;
      const target = addDays(date, shift);
      // Any other meeting stored on the new date (a bonus included) is a conflict, unless it is a carry's empty skip.
      for (const there of onDate(target)) {
        const own = there.toPlain();
        if (there.origin === 'extra' || there.id.sequence || !(there.isDefault() || emptySkip(own))) throw conflict(target);
      }
      const targetSkipped = recurring(target)?.status === 'skipped';
      cleared.push(...factsCleared(OccurrenceId.of(seriesId, date).toString(), plain, date));
      const onto = factsOnto(OccurrenceId.of(seriesId, target).toString(), plain, target, shift);
      if (targetSkipped && plain.status !== 'skipped') onto.unshift({ aggregate: OccurrenceId.of(seriesId, target).toString(), type: 'unskip' });
      written.push(...onto);
    }

    const items = aggregate.toPlain().items ?? [];
    const rows = Object.fromEntries(items.map((item) => [item.id, rowOf(item.availability)]));
    const moved = moveProgramDates({ people: [], rows, occurrences: {} }, { from: moveFrom, shift, oldDay }).program.rows;
    const itemDates = [];
    for (const item of items) {
      const before = availabilityOf(rows[item.id]);
      const after = availabilityOf(moved[item.id]);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        itemDates.push({ aggregate: 'series', type: 'changeItem', itemId: item.id, change: { availability: after } });
      }
    }
    // The old dates are cleared while they are still meetings, then the day changes, then the new dates are
    // written: no new date collides with an old one still holding it, and the undo (last first) restores the
    // day before it puts anything back on an old date.
    // A date of the new day holding only the skip an earlier carry left (the day changed and is changed back),
    // and that nothing is carried onto, is a meeting again.
    const carriedOnto = new Set(written.map((entry) => entry.aggregate));
    for (const occurrence of open) {
      const date = occurrence.id.date;
      if (occurrence.origin === 'extra' || occurrence.id.sequence || date < since || weekdayOf(date) !== WEEKDAYS.indexOf(command.rule.day)) continue;
      if (carriedOnto.has(OccurrenceId.of(seriesId, date).toString()) || !emptySkip(occurrence.toPlain())) continue;
      written.push({ aggregate: OccurrenceId.of(seriesId, date).toString(), type: 'unskip' });
    }
    return [...commands.slice(0, index), ...cleared, command, ...written, ...itemDates, ...commands.slice(index + 1)];
  };
}

/** Whether `date` is a meeting of the rule in force before the last rule's `since`, and before it. */
export function beforeNewDay(recurrence, date, today) {
  const rules = recurrence.toPlain().rules ?? [];
  const last = rules.at(-1);
  if (!last?.since || date >= last.since || date < today) return false;
  return recurrence.produces(LocalDate.parse(date)) && weekdayOf(date) !== WEEKDAYS.indexOf(last.day);
}
