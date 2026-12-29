import { expand, MAX_OCCURRENCES, rolloverDate, select } from '../../../../__capabilities/series-planning/portable/planner.mjs';

function check(valid, message = 'Check the term settings') {
  if (!valid) throw new RangeError(message);
}

function fields(item, names) {
  check(item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).every(key => names.includes(key)));
}

function validate({ calendar, range, exceptions = [] }) {
  check(calendar);
  const weekly = calendar.kind === 'weekly';
  const explicit = calendar.kind === 'explicit';
  fields(calendar, ['kind', 'timezone', 'rollover', ...(weekly ? ['meeting_day'] : explicit ? ['dates'] : [])]);
  fields(range, weekly ? ['from', 'count'] : explicit ? [] : ['count']);
  check(range.from === undefined || typeof range.from === 'string');
  check(['weekly', 'explicit', 'on-demand'].includes(calendar.kind));
  check(typeof calendar.timezone === 'string' && calendar.timezone.length > 0 && calendar.timezone.length <= 80,
    'Choose a time zone');
  check(typeof calendar.rollover === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(calendar.rollover), 'Choose a rollover time');
  check(Array.isArray(exceptions) && exceptions.length <= MAX_OCCURRENCES);
  for (const edit of exceptions) {
    fields(edit, ['key', 'move', 'skipped', 'absent', 'cells']);
    check(typeof edit.key === 'string' && (edit.skipped === undefined || typeof edit.skipped === 'boolean')
      && (edit.absent === undefined || typeof edit.absent === 'boolean'));
    if (edit.cells !== undefined) {
      check(Array.isArray(edit.cells) && edit.cells.length <= 200);
      for (const cell of edit.cells) {
        fields(cell, ['planId', 'slotId', 'kind', 'input']);
        check(typeof cell.planId === 'string' && cell.planId.length > 0, 'A choice requires its lesson');
        check(typeof cell.slotId === 'string' && (cell.kind === 'omit' ? cell.input === undefined
          : ['once', 'carry'].includes(cell.kind) && Number.isInteger(cell.input) && cell.input >= 0));
      }
    }
  }
}

// Indices are meaningful only inside this revision, lesson and slot. The
// pinned order includes the original activity even when it has no alternatives.
export const choices = activity => [activity.config, ...activity.alternatives ?? []];

export function candidate(activity, cursor, override) {
  const source = choices(activity).map((_, index) => index);
  check(override?.input === undefined || source.includes(override.input), 'Choose a published item');
  if (!override && activity.selection === 'pick' && cursor?.carried !== undefined) {
    return { selection: cursor.carried, reason: 'carry', cursor };
  }
  const kind = activity.selection ?? 'repeat';
  return select({ kind, fallback: kind === 'pick' ? activity.fallback : undefined }, source, cursor, override);
}

/** Simulate successful opportunities. No forecast cursor is a progress decision. */
export function forecast(plans, term, { now, runId = 'preview', cursors = {} }) {
  fields(term, ['calendar', 'range', 'exceptions', 'planId']);
  validate(term);
  const { calendar, range, exceptions = [], planId } = term;
  const today = rolloverDate({ calendar, now });
  const dates = expand(calendar, { ...range, runId, from: range.from ?? today }, exceptions);
  const repeat = planId === undefined ? (plans.length === 1 ? plans[0] : null) : plans.find(plan => plan.id === planId);
  check(planId === undefined || repeat, 'Choose a published lesson');
  if (calendar.kind === 'on-demand') {
    check(!(repeat ? [repeat] : plans).some(plan => plan.activities.some(activity => activity.progression === 'calendar')),
      'Calendar activities require a dated schedule. Choose weekly or specific dates.');
  }
  const memory = new Map(Object.entries(cursors));
  const edits = new Map(exceptions.map(edit => [edit.key, edit]));
  let position = 0;
  // A missed lesson stays in order. Calendar slots may already have
  // elapsed, even though attendance-dependent work is still outstanding.
  const elapsed = new Set();
  const occurrences = dates.map(item => {
    const scheduled = repeat ?? plans[position];
    const plan = item.skipped ? null : scheduled;
    const cells = edits.get(item.key)?.cells ?? [];
    check(cells.every(cell => cell.planId === scheduled?.id),
      'A choice no longer matches its lesson. Clear the choice before changing the schedule.');
    const overrides = new Map(cells.map(cell => [cell.slotId, cell]));
    check(cells.length === overrides.size);
    // Keep edits attached while skipped so restoring also restores choices.
    if (item.skipped) {
      for (const cell of cells) {
        const activity = scheduled?.activities.find(value => value.slotId === cell.slotId);
        check(activity, 'A skipped choice no longer matches its lesson');
        candidate(activity, undefined, cell);
        overrides.delete(cell.slotId);
      }
    }
    const rows = (plan?.activities ?? []).map(activity => {
      const { slotId } = activity;
      const override = overrides.get(slotId);
      overrides.delete(slotId);
      if (elapsed.has(slotId)) {
        check(!override, 'This calendar activity already elapsed');
        return { slotId, selection: null, reason: 'elapsed' };
      }
      const value = candidate(activity, memory.get(slotId), override);
      if (item.absent && activity.progression !== 'calendar') return { slotId, selection: null, reason: 'absent' };
      if (item.absent && !repeat) elapsed.add(slotId);
      memory.set(slotId, value.cursor);
      return { slotId, selection: value.selection ?? null, reason: value.reason };
    });
    check(!overrides.size, 'A choice no longer matches its lesson. Clear the exception before moving or skipping.');
    if (plan && !repeat && !rows.some(row => row.reason === 'absent')) {
      // A new lesson may reuse the slot ID with a different pinned source.
      position++;
      memory.clear();
      elapsed.clear();
    }
    return { ...item, planId: plan?.id ?? null, rows };
  });
  return { asOf: now, today, occurrences };
}
