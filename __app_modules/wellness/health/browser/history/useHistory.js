import { useEffect, useState } from 'react';
import { addCalendarDays } from '../../../../../frontend/src/lib/calendarDay.js';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { budgetTimelinePath } from '../healthResources.js';
import { useBudgetRange } from '../today/useBudgetRange.js';

export function useHistory({ active, expanded = false, asOf, today, week, archiveOnly = false, needs }) {
  // The server supplies the end date. Re-read at rollover, independently of
  // diary paging. Leave SWR off so this archive never enters the disk cache.
  // On reopening, the hook retains the previous response until its fetch
  // effect starts. Keep it hidden even during that first render.
  const archiveDay = active && expanded ? today : null;
  const [startedDay, setStartedDay] = useState(archiveDay);
  const timeline = useApiResource(budgetTimelinePath, {
    // The URL never changes. Don't join a pending request from yesterday.
    enabled: active && expanded, dedupe: false, deps: [today], label: 'budget-timeline',
  });

  // One stable window covers any selected day in this week and its trailing month.
  // Progress already has these dates in the archive, so only read a fallback if it fails.
  // Keep the trailing month in view while paging within it. The earliest
  // selectable day in the window also needs its own trailing 30 days.
  const currentMonth = week && asOf >= addCalendarDays(today, -29);
  const from = currentMonth ? addCalendarDays(today, -58) : week ? addCalendarDays(week, -35) : asOf && addCalendarDays(asOf, -29);
  const to = currentMonth ? today : week ? (week < today ? week : today) : asOf;
  const needsRecent = (needs ? !!needs.recent : !archiveOnly)
    || (!!expanded && !!timeline.error && timeline.error.status !== 409);
  const recent = useBudgetRange(from, to, { enabled: active && needsRecent });
  const diaryWeights = useApiResource(week ? `api/v1/health/weight?view=timeline&through=${today}` : null, {
    enabled: active && !!week && (!needs || !!needs.weight), swr: true, freshMs: 30000, label: 'weight-timeline',
  });
  const needsWeights = expanded || !!needs?.composition || (!week && (!needs || !!needs.weight));
  const weights = useApiResource('api/v1/health/weight', {
    enabled: active && needsWeights, swr: true, freshMs: 30000, label: 'weight',
  });

  const workouts = useApiResource('api/v1/health/workouts?view=timeline&through=' + today, {
    enabled: active && !!needs?.exerciseArchive, swr: true, freshMs: 30000, label: 'exercise-timeline',
  });

  useEffect(() => { setStartedDay(archiveDay); }, [archiveDay]);

  function retry() {
    if (!active) return;
    if (needsRecent && recent.error) recent.reload();
    if ((!needs || needs.weight) && diaryWeights.error) diaryWeights.reload();
    if (needsWeights && weights.error) weights.reload();
    if (expanded && timeline.error) timeline.reload();
  }

  const starting = archiveDay && archiveDay !== startedDay;
  return { recent: { ...recent, from, to }, weights, diaryWeights, workouts, retry, timeline: starting
    ? { ...timeline, data: null, error: null, loading: true, hasResult: false }
    : timeline };
}
