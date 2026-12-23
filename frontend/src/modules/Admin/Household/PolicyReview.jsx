import React from 'react';
import { DecisionSummary } from './EffectiveAccess.jsx';
import { RoleSummary, futureLabel } from './RoleEditor.jsx';
import { describeContent } from './ContentLimits.jsx';

const contentChanged = change => JSON.stringify(change.before?.content ?? null) !== JSON.stringify(change.after?.content ?? null);
import { Alert, Button, Group, Paper, Stack, Table, Text, Title } from '@mantine/core';

export const explain = row => {
  if (!row.sources?.length) return 'No matching grant';
  const explanations = new Map((row.roleSources ?? []).map(({ id, paths, source }) => [
    id, (source.kind === 'membership' ? 'Membership · ' : source.groupId ? 'Group ' + source.groupId + ' · ' : 'Direct assignment · ')
      + paths.map(path => path.join(' → ')).join(', '),
  ]));
  return row.effect + ' via ' + row.sources.map(id => explanations.get(id) ?? id).join(', ');
};

function Decision({ decision }) {
  if (!decision.effective?.sources) return <>{explain(decision)} ({decision.access ?? decision.effect})</>;
  return <Stack gap="xs"><Text size="sm">{explain(decision)}</Text><DecisionSummary decision={decision} /></Stack>;
}

export default function PolicyReview({ preview, roles = [], busy, failure, onPublish, onCancel, onRefresh }) {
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
    {(preview.diff?.roleChanges ?? []).map(change => <Paper key={change.roleId} withBorder p="md">
      <Stack gap="xs" style={{ overflowWrap: 'anywhere' }}>
        <Title order={4}>{change.after?.name ?? change.before?.name}</Title>
        <Text size="sm">Added permissions: {change.added.join(', ') || 'None'}</Text>
        <Text size="sm">Removed permissions: {change.removed.join(', ') || 'None'}</Text>
        {change.before && change.after && change.before.name !== change.after.name && <Text size="sm">Previous name: {change.before.name}</Text>}
        {change.addedSources?.map(source => <Text key={`add:${source.action}:${source.path.join('/')}`} size="sm">Added source · {source.action} · {source.path.join(' → ')}</Text>)}
        {change.removedSources?.map(source => <Text key={`remove:${source.action}:${source.path.join('/')}`} size="sm">Removed source · {source.action} · {source.path.join(' → ')}</Text>)}
        {change.addedFuture?.map((source, index) => <Text key={`future-add:${index}`} size="sm">Added future default · {futureLabel(source)}</Text>)}
        {change.removedFuture?.map((source, index) => <Text key={`future-remove:${index}`} size="sm">Removed future default · {futureLabel(source)}</Text>)}
        {contentChanged(change) && <Text size="sm" fw={600}>Content limits change for everyone with this role. Before: {describeContent(change.before?.content).join('; ')}. After: {describeContent(change.after?.content).join('; ')}.</Text>}
        {change.after ? <RoleSummary role={change.after} /> : <Text size="sm">This role will be retired.</Text>}
      </Stack>
    </Paper>)}
    {(preview.diff?.groupChanges ?? []).map(group => <Paper key={group.id} withBorder p="md">
      <Title order={4}>{group.id}</Title>
      <Text size="sm">Added members: {group.added.join(', ') || 'None'}</Text>
      <Text size="sm">Removed members: {group.removed.join(', ') || 'None'}</Text>
    </Paper>)}
    {(preview.diff?.assignmentChanges ?? []).map(({ before, after }) => {
      const assignment = after ?? before;
      return <Paper key={assignment.id} withBorder p="sm">
        <Text fw={600}>{after ? 'Assign' : 'Revoke'} {roles.find(role => role.id === assignment.roleId)?.name ?? assignment.roleId}</Text>
        <Text size="sm">{assignment.subject.kind} · {assignment.subject.id}</Text>
        <Text size="sm">{assignment.resource ? assignment.resource.type + ' · ' + assignment.resource.id : 'Household'}</Text>
      </Paper>;
    })}
    {!preview.changes?.length && preview.diff?.roleChanges?.length > 0 && !preview.diff.roleChanges.some(contentChanged) && <Text size="sm">No assigned subjects affected.</Text>}
    <Table.ScrollContainer minWidth={650}><Table>
      <Table.Thead><Table.Tr><Table.Th>Affected subject</Table.Th><Table.Th>Permission</Table.Th><Table.Th>Resource</Table.Th>
        <Table.Th>Before</Table.Th><Table.Th>After</Table.Th></Table.Tr></Table.Thead>
      <Table.Tbody>{(preview.changes ?? []).map((change, index) => <Table.Tr key={`${change.subject.kind}:${change.subject.id}:${change.action}:${index}`}>
        <Table.Td>{change.subject.id}</Table.Td><Table.Td>{change.action}</Table.Td>
        <Table.Td>{change.resource?.type}{change.resource?.id && ` · ${change.resource.id}`}</Table.Td>
        <Table.Td><Decision decision={change.before} /></Table.Td><Table.Td><Decision decision={change.after} /></Table.Td>
      </Table.Tr>)}</Table.Tbody>
    </Table></Table.ScrollContainer>
    {preview.requestId && <Text size="sm">Support reference {preview.requestId}</Text>}
    <Group>
      <Button disabled={busy} onClick={onPublish}>Publish policy</Button>
      <Button variant="subtle" disabled={busy} onClick={onCancel}>Cancel</Button>
    </Group>
  </Stack>;
}
