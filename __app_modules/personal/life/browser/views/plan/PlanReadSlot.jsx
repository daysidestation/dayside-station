import { Button, DataSlot, StateMessage, dataOutcome, useRetryRegion } from '@/lib/ui';

// Keep the named focus destination mounted across retries and retain the
// plan's folded technical details without nesting alerts inside DataSlot.
export function PlanReadSlot({ componentId, regionId, label, regionLabel = label + ' results', failureTitle, data, loading, error,
  refetch, placeholder, count, empty, children }) {
  const outcome = dataOutcome({ data, loading, error });
  const { regionProps, retry } = useRetryRegion(refetch, loading);
  const refreshFailed = Boolean(error && !loading && data != null);
  const message = typeof error === 'string' ? error : error?.message;
  const failure = error && (
    <StateMessage state="error" role={refreshFailed ? 'alert' : undefined}
      title={refreshFailed ? 'Couldn’t refresh ' + label : failureTitle ?? label + ' failed to load'}>
      {message && <details className="ds-state__technical">
        <summary>Details</summary>
        <p className="ds-state__detail">{message}</p>
      </details>}
      <Button density="compact" variant="secondary" onClick={retry}>Retry</Button>
    </StateMessage>
  );
  return <section {...regionProps} aria-label={regionLabel}>
    <DataSlot componentId={componentId} regionId={regionId} name={label} outcome={outcome} placeholder={placeholder} count={count} empty={empty}
      refreshing={loading && data != null} refused={failure} refreshFailed={refreshFailed}>
      {children}
    </DataSlot>
  </section>;
}
