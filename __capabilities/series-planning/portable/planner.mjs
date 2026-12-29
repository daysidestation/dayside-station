/**
 * Meeting-date arithmetic for a series calendar.
 * Dates are 'YYYY-MM-DD' strings. Nothing here names a weekday as a constant:
 * the meeting day and the rollover time come from the series calendar.
 */
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10); // literal: the date part of an ISO timestamp
}

function weekdayOf(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The local calendar date and 'HH:MM' time of an instant in a timezone. */
export function localParts(now, timezone) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = format.formatToParts(new Date(now));
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    date: `${value.year}-${value.month}-${value.day}`,
    time: `${value.hour}:${value.minute}`,
  };
}

/** The first `count` meeting dates on or after `from`. */
export function meetingDatesFrom({ calendar, from, count }) {
  const target = WEEKDAYS.indexOf(calendar.meeting_day);
  if (target < 0) {
    throw new RangeError('Unknown meeting day');
  }
  const offset = (target - weekdayOf(from) + 7) % 7; // literal: days to the weekday, within a week
  const first = addDays(from, offset);
  return Array.from({ length: count }, (_, index) => addDays(first, index * 7)); // literal: one week between weekly meetings
}

/**
 * The local date whose meeting is still running: before the rollover time,
 * yesterday's meeting is still current (a late finish).
 */
export function cutoffDate(local, rollover) {
  if (local.time >= (rollover || '00:00')) {
    return local.date;
  }
  return addDays(local.date, -1);
}

/** The calendar date of an instant in a timezone, 'YYYY-MM-DD'. */
export function localDate({ now, timezone }) {
  return localParts(now, timezone).date;
}

/** Today's local date, or yesterday's before the rollover time: meetings before it have passed. */
export function rolloverDate({ now, calendar }) {
  return cutoffDate(localParts(now, calendar.timezone), calendar.rollover);
}

/**
 * Whether a row or a person takes part on a meeting date.
 * A row is 'on' (it plays), 'off' (listed unchecked) or 'absent'
 * (not in that date's list at all).
 */
export function rowState(row, date) {
  if (row.on?.includes(date)) {
    return 'on';
  }
  const span = row.span;
  if (!span) {
    return 'absent';
  }
  if (date < span.from) {
    return 'absent';
  }
  if (span.until && date > span.until) {
    return 'absent';
  }
  if (row.off?.includes(date)) {
    return 'off';
  }
  if (row.off_from && date >= row.off_from) {
    return 'off';
  }
  return 'on';
}

export const MAX_OCCURRENCES = 52;

function dateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || addDays(value, 0) !== value) {
    throw new RangeError('Choose a valid date');
  }
  return value;
}

/** Expand original opportunities first. Edits never create a second occurrence. */
export function expand(calendar, range, exceptions = []) {
  const { count = 12, from, runId = 'preview' } = range;
  if (!Number.isInteger(count) || count < 1 || count > MAX_OCCURRENCES) throw new RangeError('Preview 1–52 opportunities');
  let dates;
  if (calendar.kind === 'explicit') {
    if (!Array.isArray(calendar.dates) || !calendar.dates.length || calendar.dates.length > MAX_OCCURRENCES) {
      throw new RangeError('Choose 1–52 dates');
    }
    dates = calendar.dates.map(dateOnly).sort();
  } else if (calendar.kind === 'on-demand') {
    dates = Array(count).fill(null);
  } else if ((calendar.kind ?? calendar.frequency) === 'weekly') {
    dates = meetingDatesFrom({ calendar, from: dateOnly(from), count }).map(dateOnly);
  } else throw new RangeError('Unknown calendar');

  const edits = new Map(exceptions.map(change => [change.key, change]));
  if (edits.size !== exceptions.length) throw new RangeError('Repeated exception');
  const ordinals = new Map();
  const occupied = new Map();
  const occurrences = dates.map((originalDate, index) => {
    const ordinal = (ordinals.get(originalDate) ?? 0) + 1;
    ordinals.set(originalDate, ordinal);
    const key = [runId, originalDate ?? 'step', ordinal].join(':');
    const change = edits.get(key) ?? {};
    edits.delete(key);
    if (!originalDate && change.move !== undefined) throw new RangeError('An on-demand step has no date');
    const effectiveDate = change.move === undefined ? originalDate : dateOnly(change.move);
    const skipped = change.skipped ?? false;
    if (!skipped && effectiveDate) occupied.set(effectiveDate, (occupied.get(effectiveDate) ?? 0) + 1);
    return { key, runId, position: index + 1, originalDate, effectiveDate, skipped, absent: change.absent ?? false };
  });
  if (edits.size) throw new RangeError('Exception outside the term');
  return occurrences.map(item => ({ ...item, collision: !item.skipped && occupied.get(item.effectiveDate) > 1 }))
    .sort((a, b) => a.effectiveDate === b.effectiveDate ? a.position - b.position : a.effectiveDate < b.effectiveDate ? -1 : 1);
}

/**
 * Source entries are opaque identifiers. Return a proposed cursor only. A
 * consumer can keep its confirmed cursor even after presenting this item.
 */
export function select(rule, source, cursor = {}, override) {
  const { kind, fallback = 'request', eligible } = rule;
  const { last } = cursor;
  const unchanged = (reason, selection) => ({ selection, reason, cursor });
  const advance = (selection, reason) => ({ selection, reason, cursor: { ...cursor, last: selection } });
  if (override?.kind === 'omit') return unchanged('omit');
  if (override?.input !== undefined) {
    if (override.kind === 'once') return unchanged('once', override.input);
    const candidate = advance(override.input, override.kind);
    if (override.kind === 'carry') candidate.cursor.carried = override.input;
    return candidate;
  }
  if (kind === 'repeat') {
    const value = cursor.carried ?? source[0];
    return value === undefined ? unchanged('missing') : advance(value, 'repeat');
  }
  if (kind === 'rotate') {
    const index = source.indexOf(last);
    for (let step = 1; step <= source.length; step++) {
      const turn = (index + step) % source.length;
      if (!eligible || eligible[turn]) return advance(source[turn], 'rotate');
    }
    return unchanged('unavailable', fallback === 'hold' ? last : undefined);
  }
  if (kind === 'next') {
    const index = last === undefined ? -1 : source.indexOf(last);
    if (last !== undefined && index < 0) return unchanged('missing', fallback === 'hold' ? last : undefined);
    if (index + 1 === source.length) return unchanged('exhausted', fallback === 'hold' ? last : undefined);
    return advance(source[index + 1], 'next');
  }
  if (kind !== 'pick') throw new RangeError('Unknown selection');
  if (fallback === 'hold') return unchanged('hold', last);
  return unchanged(fallback);
}
