import { GOAL_SOURCES } from '../../../portable/goalSources.mjs';
import { isCalendarDate } from './CalendarDate.mjs';

/** Only settings and manual history belong to a goal. Readings stay with their source. */
export function goalTrackingSettings(input, previous) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { source, focus, days, target, sourceId } = input;
  if (typeof source !== 'string' || !Object.hasOwn(GOAL_SOURCES, source)) return null;
  if (!['off', 'always', 'pending'].includes(focus)) return null;
  if (!Array.isArray(days) || !days.length || days.length > 7 || new Set(days).size !== days.length
      || !days.every(day => Number.isInteger(day) && day >= 0 && day <= 6)) return null;

  const spec = GOAL_SOURCES[source];
  const settings = { source, focus, days: [...days] };
  if (spec.kind === 'target') {
    if (!Number.isInteger(target) || target < 1 || target > spec.max) return null;
    settings.target = target;
  } else if (spec.kind === 'reference') {
    if (typeof sourceId !== 'string' || !sourceId.trim() || sourceId.length > 120) return null;
    settings.sourceId = sourceId;
  }
  if (Object.keys(input).some(key => !Object.hasOwn(settings, key))) return null;
  return { ...settings, checkIns: previous?.checkIns ?? [] };
}

/** Repeating the same mark or undo keeps the original value. */
export function setGoalCheckIn(tracking, date, done) {
  if (GOAL_SOURCES[tracking?.source]?.kind !== 'check-in') return null;
  if (!isCalendarDate(date) || typeof done !== 'boolean') return null;
  const dates = tracking.checkIns ?? [];
  if (dates.includes(date) === done) return tracking;
  return { ...tracking, checkIns: done ? [...dates, date].sort() : dates.filter(day => day !== date) };
}
