import { DataSlot } from '../../lib/ui/DataSlot.jsx';
import { SkeletonText } from '../../lib/ui/Skeleton.jsx';
import { denied, stationRead } from './stationRead.js';
import { Button, Group, Text, Title } from '@mantine/core';
import { useApiResource } from '../../lib/hooks/useApiResource.js';
import { isUnder } from '../../modules/Features/FeatureOff.jsx';

const summary = { machineUp: 'Machine uptime', memory: 'Machine RAM', appUp: 'App uptime', runtime: 'Runtime' };
const technical = {
  system: 'System', cpu: 'CPU', load: 'Load average', gpu: 'GPU', gpuBusy: 'GPU usage',
  disk: 'Visible root filesystem', ipv4: 'Visible IPv4', traffic: 'Visible network totals',
  rss: 'App memory (RSS)', node: 'Node.js', build: 'Build', mode: 'Environment',
};
const limits = { current: 'Container RAM', limit: 'Container RAM limit', quota: 'Container CPU quota' };

function Readings({ fields, values }) {
  return <dl className="station-grid">
    {Object.entries(fields).map(([key, label]) =>
      <div key={key}><dt>{label}</dt><dd>{values ? values.get(key) || 'Unavailable' : <SkeletonText width="70%" />}</dd></div>)}
  </dl>;
}

function SnapshotShape() {
  return <div aria-hidden="true">
    <SkeletonText width="18ch" />
    <Readings fields={summary} />
    <SkeletonText width="12ch" />
  </div>;
}

function Snapshot() {
  const { data, loading, error, reload } = useApiResource('/api/v1/fleet/server', {
    dedupe: false, clearDataOnError: denied,
  });

  const values = new Map();
  if (!denied(error) && Array.isArray(data?.info)) {
    for (const row of data.info) {
      if (typeof row?.value === 'string' && (Object.hasOwn(summary, row.key) ||
        Object.hasOwn(technical, row.key) || Object.hasOwn(limits, row.key))) values.set(row.key, row.value);
    }
  }
  const time = Date.parse(data?.member?.lastSeenAt);
  const state = stationRead({ loading, error }, Array.isArray(data?.info) ? [...values] : null);
  const action = state.outcome === 'failed' || state.outcome === 'empty' ? 'Retry' : 'Refresh';
  return <section className="station-server" hidden={denied(error)}>
    {!denied(error) && <Group gap="sm">
      <Title order={2}>Server</Title>
      <Text>{window.location.hostname}</Text>
      <Button aria-label={action + ' server'} variant="subtle" disabled={loading} onClick={reload}>{action}</Button>
    </Group>}
    <DataSlot className="station-snapshot" componentId="Snapshot" regionId="server" {...state}
      name="server" placeholder={SnapshotShape} empty={<Text role="status">Server unavailable</Text>}
      refused={state.refreshFailed ? 'Couldn’t refresh server' : 'Server unavailable'}>
      <Text role="status">{Number.isFinite(time)
        ? `Snapshot at ${new Date(time).toLocaleTimeString()}` : 'Snapshot time unavailable'}</Text>
      <Readings fields={summary} values={values} />
      <details>
        <summary>Technical details</summary>
        <Readings fields={values.get('runtime') === 'Container' ? { ...technical, ...limits } : technical} values={values} />
      </details>
    </DataSlot>
  </section>;
}

export function ServerStats({ adminScope, featuresOff = [] }) {
  if (!adminScope || featuresOff.some(feature => feature.admin?.some(path => isUnder('/admin/household/devices', path)))) return null;
  return <Snapshot key={adminScope} />;
}
