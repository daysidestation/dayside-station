import { DataSlot } from '../../../lib/ui/DataSlot.jsx';
import { FormShape } from '../../../lib/ui/LoadingLayouts.jsx';
import { Stack } from '@mantine/core';
import { ErrorState } from '../../../lib/ui/states.jsx';
import { useRetryRegion } from '../../../lib/ui/useRetryRegion.js';

export default function EditorReadRegion({ label, loading, error, errorTitle, reload, back, children }) {
  const { regionProps, retry } = useRetryRegion(reload, loading);

  return (
    <section {...regionProps} aria-label={label}>
      {loading ? <DataSlot componentId="EditorReadRegion" regionId="content" name="editor" outcome="loading"
        placeholder={EditorReadRegionShape} role="status" aria-label="Loading editor" />
        : error ? (
          <Stack gap="md">
            {back}
            <ErrorState error={error} onRetry={retry} title={errorTitle} />
          </Stack>
        ) : children}
    </section>
  );
}

function EditorReadRegionShape() {
  return <FormShape count={5} />;
}
