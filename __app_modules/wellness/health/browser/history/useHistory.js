import { addCalendarDays } from '../../../../../frontend/src/lib/calendarDay.js';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { budgetTimelinePath } from '../healthResources.js';
import { useBudgetRange } from '../today/useBudgetRange.js';

export function useHistory({ active, expanded, asOf, today }) {
  const recent = useBudgetRange(asOf && addCalendarDays(asOf, -29), asOf, { enabled: active });
  const weights = useApiResource('api/v1/health/weight', { enabled: active, swr: true, label: 'weight' });
  // The server supplies the end date. Re-read at rollover, independently of
  // diary paging. Leave SWR off so this archive never enters the disk cache.
  const timeline = useApiResource(budgetTimelinePath, {
    // The URL never changes. Don't join a pending request from yesterday.
    enabled: active && expanded, dedupe: false, deps: [today], label: 'budget-timeline',
  });

  function retry() {
    if (!active) return;
    if (recent.error) recent.reload();
    if (weights.error) weights.reload();
    if (expanded && timeline.error) timeline.reload();
  }

  return { recent, weights, timeline, retry };
}
