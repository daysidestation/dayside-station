import { weekWindowFor } from '../../../../learning/school/server/study-calendar.mjs';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Which week a fact settles, as PayoutService takes it: the Monday of an
 * earlier or later week, or null for the current one (so facts that name this
 * week share a debounce with facts that name no day).
 */
export function weekOfStudyDay(day, today) {
  if (!DAY.test(day ?? '')) return null;
  const monday = weekWindowFor(day).from;
  return monday === weekWindowFor(today).from ? null : monday;
}

/**
 * The week a workout pays into is the one it started in, however late it turns
 * final. An event with no start uses its end, which is the same week unless
 * the ride crossed the Monday rollover.
 * @param {{startMs?: number, endMs?: number}} workout
 * @param {{studyDayFor?: (ms: number) => string|null, currentStudyDay: () => string}} calendar - PayoutService
 */
export function weekOfWorkout({ startMs, endMs } = {}, calendar) {
  const at = [startMs, endMs].find(Number.isFinite);
  if (at === undefined) return null;
  return weekOfStudyDay(calendar.studyDayFor?.(at), calendar.currentStudyDay());
}
