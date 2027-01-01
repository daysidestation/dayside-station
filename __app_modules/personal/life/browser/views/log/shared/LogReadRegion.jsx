import { VisuallyHidden } from '@mantine/core';
import { DataSlot, dataOutcome } from '@/lib/ui';
import { LifePage } from '../../../components/LifePage.jsx';

export function LogReadRegion({ read, placeholder, title, tools, empty, children }) {
  const { hasResult, loading, error, refetch } = read;
  const outcome = dataOutcome({ data: hasResult ? read : null, loading, error, isEmpty: () => Boolean(empty) });
  const heading = title && <LifePage scrollReady={hasResult}
    title={<>{title}{outcome === 'loading' && <VisuallyHidden> (loading)</VisuallyHidden>}</>}>
    {tools}
  </LifePage>;

  return (
    <DataSlot componentId="LogReadRegion" regionId="placeholder" name="log results" role="region" aria-label="Log results" className={title ? 'life-log-page' : ''}
      outcome={outcome} placeholder={placeholder} onRetry={refetch} refreshFailed={Boolean(error)}
      header={heading} empty={empty}>
      {children}
    </DataSlot>
  );
}
