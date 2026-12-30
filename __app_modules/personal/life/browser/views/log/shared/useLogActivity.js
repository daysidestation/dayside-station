import { useMemo } from 'react';
import { useLifeFeatures } from '../../../hooks/useLifeFeatures.js';
import { isVisible, periodEnding } from './logModels.js';
import { useLifelog } from '../../../hooks/useLifelog.js';

/** Project the selected categories from the current member and date range's loaded log. */
export function useLogActivity({ categories, ...query }) {
  const { enabled } = useLifeFeatures();
  const range = query.scope && query.end ? periodEnding(query.scope, query.end) : query;
  const { data, hasResult = data != null, loading, error, refetch } = useLifelog({ ...range, username: query.username });
  const activity = useMemo(() => {
    const days = data?.days ?? {};
    const summaries = data?.summaries ?? [];
    const sources = Object.entries(data?.categories ?? {}).flatMap(([category, entries]) => (
      Object.keys(entries || {}).map(source => ({ source, category }))
    ));
    if (!categories?.length && enabled('journal') && enabled('map')) return { days, summaries, sources };

    const visible = entry => isVisible(entry.source, enabled) && (!categories?.length || categories.includes(entry.category));
    const visibleSummaries = entries => (entries ?? []).filter(visible);
    const visibleSources = sources.filter(visible);
    // Keep dates with zero matches so the heatmap and active-day denominator retain the selected period.
    const visibleDays = Object.fromEntries(Object.entries(days).map(([date, day]) => [date, {
      sources: Object.fromEntries((categories?.length
        ? categories.flatMap(category => Object.entries(day.categories?.[category] ?? {}))
        : Object.entries(day.sources ?? {})).filter(([source]) => isVisible(source, enabled))),
      summaries: visibleSummaries(day.summaries),
    }]));
    return { days: visibleDays, summaries: visibleSummaries(summaries), sources: visibleSources };
  }, [data, categories, enabled]);

  return {
    ...activity,
    hasResult,
    startDate: data?.startDate ?? null,
    endDate: data?.endDate ?? null,
    loading,
    error,
    refetch,
  };
}
