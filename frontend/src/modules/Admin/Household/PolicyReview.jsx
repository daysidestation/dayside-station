import React from 'react';
import { Alert, Button, Group, Stack, Table, Text, Title } from '@mantine/core';

export const explain = row => row.sources?.length ? row.effect + ' via ' + row.sources.join(', ') : 'No matching grant';

function Decision({ decision }) {
  return <>{explain(decision)} ({decision.access ?? decision.effect})</>;
}

export default function PolicyReview({ preview, busy, failure, onPublish, onCancel, onRefresh }) {
  if (failure) return <Alert color="red" role="alert">
    <Stack gap="xs">
      <Text>{failure.status === 409 ? 'The policy or its targets changed. Refresh and review the change again.'
        : failure.status === 403 ? 'Access denied. Confirm your administrator access and sign in again if needed.'
          : 'The request could not be completed. Refresh the policy before trying again.'}</Text>
      {failure.requestId && <Text size="sm">Support reference {failure.requestId}</Text>}
      <Button variant="light" onClick={onRefresh} disabled={busy}>Refresh policy</Button>
    </Stack>
  </Alert>;
  if (!preview) return null;
  const sourceRevision = preview.diff?.sourceRevision ?? preview.sourceRevision;
  return <Stack gap="sm">
    <Title order={3}>{sourceRevision !== undefined ? `Restore revision ${sourceRevision}` : 'Review policy change'}</Title>
    <Text>Publish as a new revision of policy revision {preview.revision}.</Text>
    <Table>
      <Table.Thead><Table.Tr><Table.Th>Affected subject</Table.Th><Table.Th>Permission</Table.Th><Table.Th>Resource</Table.Th>
        <Table.Th>Before</Table.Th><Table.Th>After</Table.Th></Table.Tr></Table.Thead>
      <Table.Tbody>{(preview.changes ?? []).map((change, index) => <Table.Tr key={`${change.subject.kind}:${change.subject.id}:${change.action}:${index}`}>
        <Table.Td>{change.subject.id}</Table.Td><Table.Td>{change.action}</Table.Td>
        <Table.Td>{change.resource?.type}{change.resource?.id && ` · ${change.resource.id}`}</Table.Td>
        <Table.Td><Decision decision={change.before} /></Table.Td><Table.Td><Decision decision={change.after} /></Table.Td>
      </Table.Tr>)}</Table.Tbody>
    </Table>
    {preview.requestId && <Text size="sm">Support reference {preview.requestId}</Text>}
    <Group>
      <Button disabled={busy} onClick={onPublish}>Publish policy</Button>
      <Button variant="subtle" disabled={busy} onClick={onCancel}>Cancel</Button>
    </Group>
  </Stack>;
}
