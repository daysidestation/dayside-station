import React, { useState, useRef } from 'react';
import { Button, Group, Stack, Table, Text, Title } from '@mantine/core';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import PolicyReview, { explain } from './PolicyReview.jsx';

const path = 'api/v1/admin/access';

export default function AccessSettings() {
  const { data, loading, error, reload } = useApiResource(path, { dedupe: false, label: 'access' });
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState(null);
  const view = useRef(null);
  view.current = data ? `${data.householdId}:${data.revision}` : null;

  async function submit(candidate) {
    const scope = view.current;
    if (!candidate && (preview?.householdId !== data.householdId || preview?.revision !== data.revision)) return;
    setBusy(true);
    setMessage('');
    setFailure(null);
    setPreview(null);
    try {
      const method = 'POST';
      const response = candidate
        ? await daysideApiResponse(path + '/preview', { method, data: {
          revision: data.revision, candidate: { ...candidate, householdId: data.householdId },
        } })
        : await daysideApiResponse(path + '/activate', { method, data: { revision: preview.revision, digest: preview.digest } });
      const requestId = response.headers.get('X-Request-Id');
      if (view.current !== scope) return;
      if (!response.ok) {
        setFailure({ status: response.status, requestId, scope });
        return;
      }
      if (candidate) {
        const result = await response.json();
        if (view.current === scope) setPreview({ ...result, requestId, revision: data.revision, householdId: data.householdId });
      } else {
        setMessage(`Policy published.${requestId ? ` Support reference ${requestId}` : ''}`);
        reload();
      }
    } catch {
      if (view.current === scope) setFailure({ status: 503, scope });
    } finally {
      setBusy(false);
    }
  }

  function refresh() {
    setPreview(null);
    setFailure(null);
    reload();
  }

  if (loading) return <Text>Loading permissions…</Text>;
  if (error || !data?.permissions) return <Text>Access settings unavailable.</Text>;
  const currentPreview = preview?.householdId === data.householdId && preview.revision === data.revision ? preview : null;
  return <Stack>
    <Title order={2}>Household permission review · {data.householdId}</Title>
    <Text>Policy revision {data.revision}. Inherit removes the personal exception created here.</Text>
    <Text>Conditional access requires live checks such as sign-in, resource ownership and approvals.
      Unavailable means this member cannot sign in to use the operation.</Text>
    {message && <Text role="status">{message}</Text>}
    <PolicyReview preview={currentPreview} busy={busy} failure={failure?.scope === view.current ? failure : null} onPublish={() => submit()}
      onCancel={() => setPreview(null)} onRefresh={refresh} />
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
    {data.history.map(row => <Group key={row.receipt}>
      <Text>{new Date(row.at).toLocaleString()} · {row.kind === 'published'
        ? `Published revision ${row.newRevision} (${row.affectedCount} affected subjects)${row.sourceRevision !== undefined ? ` · restored revision ${row.sourceRevision}` : ''}`
        : `Authorized a change to revision ${row.revision}`}</Text>
      {row.kind === 'published' && data.canChange && <Button size="xs" variant="light" disabled={busy}
        onClick={() => submit({ kind: 'restore', sourceRevision: row.oldRevision })}>Preview restore revision {row.oldRevision}</Button>}
    </Group>)}
  </Stack>;
}
