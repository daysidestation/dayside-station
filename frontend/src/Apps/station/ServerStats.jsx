import React from 'react';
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
      <div key={key}><dt>{label}</dt><dd>{values.get(key) || 'Unavailable'}</dd></div>)}
  </dl>;
}

function Snapshot() {
  const { data, loading, error, reload } = useApiResource('/api/v1/fleet/server', {
    dedupe: false, clearDataOnError: true,
  });
  if ([401, 403].includes(error?.status)) return null;
  const values = new Map();
  if (!error && Array.isArray(data?.info)) {
    for (const row of data.info) {
      if (typeof row?.value === 'string' && (Object.hasOwn(summary, row.key) ||
        Object.hasOwn(technical, row.key) || Object.hasOwn(limits, row.key))) values.set(row.key, row.value);
    }
  }
  const time = Date.parse(data?.member?.lastSeenAt);
  const action = values.size ? 'Refresh' : 'Retry';
  return <section className="station-server">
    <Group gap="sm">
      <Title order={2}>Server</Title>
      <Text>{window.location.hostname}</Text>
      <Text role="status">{loading ? 'Loading server…' : !values.size ? 'Server unavailable' :
        Number.isFinite(time) ? `Snapshot at ${new Date(time).toLocaleTimeString()}` : 'Snapshot time unavailable'}</Text>
      <Button aria-label={action + ' server'} variant="subtle" disabled={loading} onClick={reload}>{action}</Button>
    </Group>
    {!!values.size && <>
      <Readings fields={summary} values={values} />
      <details>
        <summary>Technical details</summary>
        <Readings fields={values.get('runtime') === 'Container' ? { ...technical, ...limits } : technical} values={values} />
      </details>
    </>}
  </section>;
}

export function ServerStats({ adminScope, featuresOff = [] }) {
  if (!adminScope || featuresOff.some(feature => feature.admin?.some(path => isUnder('/admin/household/devices', path)))) return null;
  return <Snapshot key={adminScope} />;
}
