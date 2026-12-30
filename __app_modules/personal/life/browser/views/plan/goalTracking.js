import { GOAL_SOURCES } from '../../../portable/goalSources.mjs';
import { addCalendarDays } from '@/lib/calendarDay.js';

export const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const EVERY_DAY = WEEK.map((_, index) => index);
export const initialTracking = { source: 'plan', focus: 'off', days: EVERY_DAY };
const weekday = day => new Date(day + 'T12:00:00Z').getUTCDay();

export function trackingSettings(draft) {
  const { source, focus, days, sourceId, target } = draft;
  const spec = GOAL_SOURCES[source];
  if (!spec || !days?.length) return null;
  const settings = { source, focus, days };
  if (spec.kind === 'target') {
    if (!Number.isInteger(+target) || +target < 1 || +target > spec.max) return null;
    settings.target = +target;
  }
  if (spec.kind === 'reference') {
    if (!sourceId) return null;
    settings.sourceId = sourceId;
  }
  return settings;
}

export function scheduled(goal, day) {
  const tracking = goal.tracking;
  return ['always', 'pending'].includes(tracking?.focus)
    && tracking.days?.includes(weekday(day))
    && !['paused', 'failed', 'achieved', 'abandoned', 'invalidated', 'evolved'].includes(goal.state);
}

// Unscheduled days neither extend nor break a streak. Today can still be completed.
export function manualStreak({ checkIns, days }, today) {
  if (!checkIns?.length || !days?.length) return 0;
  const recorded = new Set(checkIns);
  let count = 0;
  let day = today;
  for (let i = 0; i <= (recorded.size + 1) * 7; i++) {
    if (days.includes(weekday(day))) {
      if (recorded.has(day)) count++;
      else if (day !== today) break;
    }
    day = addCalendarDays(day, -1);
  }
  return count;
}

// Each measurement kind has the same presentation contract for Goals
// and Lately. A missing measurement is never treated as zero or as success.
const readings = {
  progress: ({ progress }) => ({
    label: 'Goal progress', detail: Number.isFinite(progress) ? Math.round(progress * 100) + '%' : 'No progress recorded',
    progress, met: progress >= 1,
  }),
  'check-in'({ tracking }, _, today) {
    const met = tracking.checkIns?.includes(today) ?? false;
    const streak = manualStreak(tracking, today);
    return { label: 'Manual check-in', met,
      detail: [met ? 'Done today' : 'Not checked in today', streak > 1 && streak + ' in a row'].filter(Boolean).join(' · ') };
  },
  target({ tracking }, { value, date }, today, spec) {
    const actual = date === today && Number.isFinite(value) ? value : null;
    const { target } = tracking;
    return {
      label: spec.label,
      detail: actual == null ? 'No reading today · Target ' + target + ' ' + spec.unit : actual + ' of ' + target + ' ' + spec.unit,
      progress: actual == null ? null : Math.min(1, actual / target),
      met: actual != null && actual >= target,
    };
  },
  reference({ tracking }, { items }, today, spec) {
    const item = items.find(entry => entry.id === tracking.sourceId);
    return { label: item?.name ?? spec.item, detail: item?.label || spec.item + ' unavailable',
      progress: item?.progress, met: item?.met === true };
  },
};

export function goalReading(goal, sources, today) {
  const source = goal.tracking?.source ?? 'plan';
  const feed = sources[source];
  const spec = GOAL_SOURCES[source];
  const label = spec?.label ?? 'Tracking';
  if (feed?.loading) return { label, detail: 'Checking…', met: false };
  if (feed?.error || !Object.hasOwn(readings, spec?.kind) || (['target', 'reference'].includes(spec.kind) && !feed)) return { label, detail: 'Source unavailable', met: false };
  return readings[spec.kind](goal, feed, today, spec);
}
