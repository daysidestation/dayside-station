import { DataSlot } from '../../../lib/ui/DataSlot.jsx';
import { useLoadingRegion } from '../../../lib/ui/useLoadingRegion.js';
import { FormShape } from '../../../lib/ui/LoadingLayouts.jsx';
import { Stack } from '@mantine/core';
import { ErrorState } from '../../../lib/ui/states.jsx';
import { useRetryRegion } from '../../../lib/ui/useRetryRegion.js';

export default function EditorReadRegion({ label, loading, error, errorTitle, reload, back, children, empty, refreshing, refreshFailed, count = 5 }) {
  const { regionProps, retry } = useRetryRegion(reload, loading);

  const outcome = loading ? 'loading' : error ? 'failed' : empty ? 'empty' : 'loaded';
  const timing = useLoadingRegion('EditorReadRegion', 'content', outcome);
  useLoadingRegion('EditorReadRegion', 'content', refreshing ? 'loading' : refreshFailed ? 'failed' : outcome === 'loading' ? null : outcome, 'refresh');

  return (
    <section {...regionProps} aria-label={label}>
      {loading ? <DataSlot componentId="EditorReadRegion" regionId="content" name="editor" outcome="loading"
        timing={timing} count={count} placeholder={EditorReadRegionShape} role="status" aria-label="Loading editor" />
        : error || empty ? (
          <Stack gap="md">
            {back}
            <ErrorState error={error} onRetry={retry} title={empty || errorTitle} />
          </Stack>
        ) : children}
      {refreshFailed && <ErrorState title="Couldn’t refresh editor" error={refreshFailed} onRetry={retry} />}
    </section>
  );
}

function EditorReadRegionShape({ count }) {
  return <FormShape count={count} />;
}
