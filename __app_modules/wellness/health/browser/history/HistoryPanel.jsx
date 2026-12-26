import { useLayoutEffect, useMemo } from 'react';
import { EmptyState, ErrorState, LoadingState, useRetryRegion } from '@/lib/ui';
import { isISODate } from '../../portable/contracts/health/isoDate.mjs';
import { useHealthDisplayPreferences } from '../display/HealthDisplayPreferences.jsx';
import { normalizeWeightEntries } from '../today/weightSeries.js';
import { unavailableError } from '../healthResources.js';
import { HistoryExplorer } from './HistoryExplorer.jsx';

export function HistoryPanel({ history, today, state, dispatch, onOpenDay, returnTo, children }) {
  const { timeline, recent, weights } = history;
  const { massUnit } = useHealthDisplayPreferences();
  const entries = useMemo(() => normalizeWeightEntries(weights.data, { unit: massUnit })
    .filter(row => row.date <= today), [weights.data, massUnit, today]);
  // A failed refresh can retain the pre-edit archive. Never prefer it to the current diary.
  const failure = timeline.error;
  const setup = failure?.status === 409;
  const fallback = !setup && !recent.error ? recent.days : null;
  const source = timeline.loading ? null : failure ? fallback : timeline.data?.days;
  const days = useMemo(() => (source ?? []).filter(day => isISODate(day.date) && day.date <= today),
    [source, today]);
  const loading = timeline.loading || weights.loading || (failure && recent.loading);
  const { regionProps, retry } = useRetryRegion(history.retry, loading);
  useLayoutEffect(() => {
    if (!returnTo?.current || loading) return;
    const region = regionProps.ref.current;
    const main = region.closest('main');
    if (main) main.scrollTop = returnTo.current.scroll;
    (region.querySelector('[role="slider"]') ?? region).focus({ preventScroll: true });
    returnTo.current = null;
  }, [returnTo, loading, regionProps.ref]);

  return <section aria-label="Daily calorie balance" {...regionProps}>
    {setup ? <EmptyState title="No daily budget yet" hint="Set your goals in Progress to see balances." />
      : failure && <>
        <ErrorState error={failure} onRetry={retry} label="Budget history" />
        {days.length > 0 && <p>Recent balances only · {days[0].date} – {days.at(-1).date}</p>}
      </>}
    {unavailableError(weights) && <ErrorState error={weights.error} onRetry={retry} label="Weight history" />}
    {timeline.loading || (loading && !days.length && !entries.length) ? (
      <div className="history-loading">
        <LoadingState label="history" rows={3} />
      </div>
    )
      : <HistoryExplorer days={days} weights={entries} today={today} state={state} dispatch={dispatch} onOpenDay={onOpenDay}>
        {children && (period => children({ period, days, entries }))}
      </HistoryExplorer>}
  </section>;
}
