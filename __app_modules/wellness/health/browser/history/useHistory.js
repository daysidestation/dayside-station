import { useEffect, useState } from 'react';
import { addCalendarDays } from '../../../../../frontend/src/lib/calendarDay.js';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { budgetTimelinePath } from '../healthResources.js';
import { useBudgetRange } from '../today/useBudgetRange.js';

export function useHistory({ active, expanded, asOf, today }) {
  const recent = useBudgetRange(asOf && addCalendarDays(asOf, -29), asOf, { enabled: active });
  const weights = useApiResource('api/v1/health/weight', { enabled: active, swr: true, label: 'weight' });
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

  useEffect(() => { setStartedDay(archiveDay); }, [archiveDay]);

  function retry() {
    if (!active) return;
    if (recent.error) recent.reload();
    if (weights.error) weights.reload();
    if (expanded && timeline.error) timeline.reload();
  }

  const starting = archiveDay && archiveDay !== startedDay;
  return { recent, weights, retry, timeline: starting
    ? { ...timeline, data: null, error: null, loading: true, hasResult: false }
    : timeline };
}
