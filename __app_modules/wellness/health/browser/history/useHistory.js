import { useEffect, useState } from 'react';
import { addCalendarDays } from '../../../../../frontend/src/lib/calendarDay.js';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { budgetTimelinePath } from '../healthResources.js';
import { useBudgetRange } from '../today/useBudgetRange.js';

export function useHistory({ active, expanded, asOf, today, week, archiveOnly = false }) {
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
  const from = week ? addCalendarDays(week, -35) : asOf && addCalendarDays(asOf, -29);
  const to = week ? (week < today ? week : today) : asOf;
  const needsRecent = !archiveOnly || (!!timeline.error && timeline.error.status !== 409);
  const recent = useBudgetRange(from, to, { enabled: active && needsRecent });
  const diaryWeights = useApiResource(week ? `api/v1/health/weight?view=timeline&through=${asOf}` : null, {
    enabled: active && !!week, swr: true, freshMs: 30000, label: 'weight-timeline',
  });
  const weights = useApiResource('api/v1/health/weight', {
    enabled: active && (!week || expanded), swr: true, freshMs: 30000, label: 'weight',
  });

  useEffect(() => { setStartedDay(archiveDay); }, [archiveDay]);

  function retry() {
    if (!active) return;
    if (recent.error) recent.reload();
    if (diaryWeights.error) diaryWeights.reload();
    if (weights.error) weights.reload();
    if (expanded && timeline.error) timeline.reload();
  }

  const starting = archiveDay && archiveDay !== startedDay;
  return { recent: { ...recent, from, to }, weights, diaryWeights, retry, timeline: starting
    ? { ...timeline, data: null, error: null, loading: true, hasResult: false }
    : timeline };
}
