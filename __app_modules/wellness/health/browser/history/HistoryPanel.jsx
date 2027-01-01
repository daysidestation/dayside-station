import { PlotShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useLayoutEffect, useMemo } from 'react';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { EmptyState, ErrorState, LoadingState, useRetryRegion } from '@/lib/ui';
import { isISODate } from '../../portable/contracts/health/isoDate.mjs';
import { useHealthDisplayPreferences } from '../display/HealthDisplayPreferences.jsx';
import { normalizeWeightEntries } from '../today/weightSeries.js';
import { unavailableError } from '../healthResources.js';
import { HistoryExplorer } from './HistoryExplorer.jsx';

export function HistoryPanel({ weightOnly, ...props }) {
  return weightOnly ? <WeightPanel {...props} /> : <Panel {...props} />;
}

function WeightPanel(props) {
  const archive = useApiResource('api/v1/health/weight?view=history&through=' + props.today, {
    enabled: true, label: 'weight-history',
  });
  return <Panel {...props} weightArchive={archive} />;
}

function Panel({ history, today, state, dispatch, onOpenDay, returnTo, children, weightArchive }) {
  const { timeline, recent } = history;
  const weights = weightArchive ?? history.weights;
  const { massUnit } = useHealthDisplayPreferences();
  const entries = useMemo(() => normalizeWeightEntries(weights.data, { unit: massUnit })
    .filter(row => row.date <= today), [weights.data, massUnit, today]);
  // A failed refresh can retain the pre-edit archive. Never prefer it to the current diary.
  const failure = !weightArchive && timeline.error;
  const setup = failure?.status === 409;
  const fallback = !setup && !recent.error ? recent.days : null;
  const source = weightArchive || timeline.loading ? null : failure ? fallback : timeline.data?.days;
  const days = useMemo(() => (source ?? []).filter(day => isISODate(day.date) && day.date <= today),
    [source, today]);
  const loading = weights.loading || (!weightArchive && (timeline.loading || (failure && recent.loading)));
  const { regionProps, retry } = useRetryRegion(weightArchive?.reload ?? history.retry, loading);
  useLayoutEffect(() => {
    if (!returnTo?.current || loading) return;
    const region = regionProps.ref.current;
    const main = region.closest('main');
    if (main) main.scrollTop = returnTo.current.scroll;
    (region.querySelector('[role="slider"]') ?? region).focus({ preventScroll: true });
    returnTo.current = null;
  }, [returnTo, loading, regionProps.ref]);

  return <section aria-label={weightArchive ? 'Weight history' : 'Daily calorie balance'} {...regionProps}>
    {setup ? <EmptyState title="No daily budget yet" hint="Edit your goals to see balances." />
      : failure && <>
        <ErrorState error={failure} onRetry={retry} label="Budget history" />
        {days.length > 0 && <p>Recent balances only · {days[0].date} – {days.at(-1).date}</p>}
      </>}
    {unavailableError(weights) && <ErrorState error={weights.error} onRetry={retry} label="Weight history" />}
    {(!weightArchive && timeline.loading) || (loading && !days.length && !entries.length) ? (
      <div className="history-loading">
        <LoadingState componentId="Panel" regionId="plot" placeholder={PanelPlotShape} label="history" />
      </div>
    )
      : weightArchive && unavailableError(weights) ? null : <HistoryExplorer weightOnly={!!weightArchive} days={days} weights={entries} today={today} state={state} dispatch={dispatch} onOpenDay={onOpenDay}>
        {!weightArchive && children ? period => children({ period, days, entries }) : null}
      </HistoryExplorer>}
  </section>;
}

function PanelPlotShape() {
  return <PlotShape ratio="2 / 1" />;
}
