/**
 * One meeting as the calendar lists it (S1): `{occurrenceId, effectiveDate,
 * origin, state, closed, movedFrom?, closesAt}`. `state` is the occurrence's
 * status (`planned` or `skipped` while open; `held`, `skipped` or `lapsed`
 * once closed), and `closesAt` the instant its date rolls over, from the date
 * it meets on. Frozen plain data.
 */
import { LocalDate } from './LocalDate.mjs';

export const CalendarEntry = Object.freeze({
  /** The entry of `occurrence`, closing at `closesAt(effectiveDate)`. */
  of(occurrence, closesAt) {
    const effectiveDate = occurrence.effectiveDate;
    const entry = {
      occurrenceId: occurrence.id,
      effectiveDate,
      origin: occurrence.origin,
      state: occurrence.status,
      closed: occurrence.isClosed,
      closesAt: closesAt(effectiveDate),
    };
    if (occurrence.movedTo) entry.movedFrom = LocalDate.parse(occurrence.id.date);
    return Object.freeze(entry);
  },
});
