import React, { useState } from 'react';
import { Button, Group, Stack, Table, Text, Title } from '@mantine/core';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';

import { EnrollmentPanel } from './EnrollmentPanel.jsx';

const path = 'api/v1/admin/access';
const explain = row => row.sources.length ? row.effect + ' via ' + row.sources.join(', ') : 'No matching grant';

export default function AccessSettings() {
  const { data, loading, error, reload } = useApiResource(path, { dedupe: false, label: 'access' });
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function submit(candidate) {
    setBusy(true);
    setMessage('');
    setPreview(null);
    try {
      if (candidate) {
        const result = await DaysideAPI(path + '/preview', {
          revision: data.revision, candidate: { ...candidate, householdId: data.householdId },
        }, 'POST');
        setPreview({ ...result, revision: data.revision, householdId: data.householdId });
      } else {
        await DaysideAPI(path + '/activate', { revision: preview.revision, digest: preview.digest }, 'POST');
        setMessage('Policy published.');
        reload();
      }
    } catch {
      setMessage('Could not apply this request. Refresh and sign in again to confirm access.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Text>Loading permissions…</Text>;
  if (error || !data?.permissions) return <Text>Access settings unavailable.</Text>;
  const diff = preview?.householdId === data.householdId && preview.revision === data.revision && preview.diff;
  return <Stack>
    <Title order={2}>Household permission review · {data.householdId}</Title>
    <EnrollmentPanel key={data.householdId} rows={data.enrollments ?? []} reload={reload}
      submit={(operation, body) => DaysideAPI(path + '/workloads/' + operation, body, 'POST')} />
    <Text>Policy revision {data.revision}. Inherit removes the personal exception created here.</Text>
    <Text>Conditional access requires live checks such as sign-in, resource ownership and approvals.
      Unavailable means this member cannot sign in to use the operation.</Text>
    {message && <Text role="status">{message}</Text>}
    {diff && <Group>
      <Text>{diff.personId} · {diff.action} · {diff.effect} — {explain(diff.before)} ({diff.before.access}) → {explain(diff.after)} ({diff.after.access})</Text>
      <Button disabled={busy} onClick={() => submit()}>Publish policy</Button>
      <Button variant="subtle" onClick={() => setPreview(null)}>Cancel</Button>
    </Group>}
    <Table>
      <Table.Thead><Table.Tr><Table.Th>Person</Table.Th><Table.Th>Permission</Table.Th>
        <Table.Th>Grant and sources</Table.Th><Table.Th>Access</Table.Th><Table.Th>Personal exceptions</Table.Th>
      </Table.Tr></Table.Thead>
      <Table.Tbody>{data.permissions.map(row => <Table.Tr key={row.personId + ':' + row.action + ':' + row.service}>
        <Table.Td>{row.personId}</Table.Td><Table.Td>{row.action}{row.service && ' · ' + row.service}</Table.Td>
        <Table.Td>{explain(row)}</Table.Td><Table.Td>{row.access}</Table.Td>
        <Table.Td>{row.exceptions.map(item => item.effect).join(', ') || 'None'}
          {row.editable && <Group gap="xs">{['allow', 'deny', 'inherit'].map(effect =>
            <Button key={effect} size="xs" variant="light" disabled={busy}
              onClick={() => submit({ personId: row.personId, action: row.action, effect })}>Preview {effect}</Button>)}</Group>}
        </Table.Td>
      </Table.Tr>)}</Table.Tbody>
    </Table>
    {data.services.length > 0 && <Title order={3}>Delegated services</Title>}
    {data.services.map(row => <Text key={row.service}>{row.service} · {row.mode}</Text>)}
    <Title order={3}>Audit history</Title>
    {data.history.map(row => <Text key={row.receipt}>{new Date(row.at).toLocaleString()} · {row.actor} authorized a change to revision {row.revision}</Text>)}
  </Stack>;
}
