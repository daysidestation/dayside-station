import React, { useState } from 'react';
import { Alert, Button, Group, MultiSelect, Paper, Select, Stack, Text, TextInput, Title } from '@mantine/core';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import TargetPicker from './TargetPicker.jsx';

const workloadCategory = row => row?.category && row.category[0].toUpperCase() + row.category.slice(1);
const path = 'api/v1/admin/access';
const assignmentId = () => 'assignment.' + (globalThis.crypto?.randomUUID?.() ?? (Date.now() + '.' + Math.random().toString(36).slice(2)));

function EligibleTargets({ householdId, roleId, subject, busy, onPreview, onDraftChange }) {
  const { data, loading, error, reload } = useApiResource(path + '/targets?roleId=' + encodeURIComponent(roleId),
    { dedupe: false, label: 'eligible assignment targets' });
  if (loading) return <Text role="status">Loading eligible targets…</Text>;
  if (error || !data?.targets) return <Alert role="alert" color="red">Eligible targets unavailable.
    <Button variant="subtle" onClick={reload}>Retry</Button></Alert>;
  return <TargetPicker householdId={householdId} subject={subject} roleId={roleId} targets={data.targets}
    busy={busy} onPreview={onPreview} onDraftChange={onDraftChange} />;
}

function GroupEditor({ data, busy, onPreview, onDraftChange }) {
  const [groupId, setGroupId] = useState(null);
  const [newId, setNewId] = useState('');
  const [personIds, setPersonIds] = useState([]);
  const groups = data.groups ?? [];
  const members = (data.subjects ?? []).filter(row => row.kind === 'person' && (data.groupMemberIds ?? []).includes(row.id));
  const existing = groups.find(row => row.id === groupId);
  const id = existing?.id ?? (newId.trim() ? 'policy.' + newId.trim() : '');
  const validId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,121}$/.test(id);
  return <Paper withBorder p="md"><Stack>
    <Title order={4}>Policy groups</Title>
    <Text size="sm" c="dimmed">Assign permission bundles to a group, then review changes to its members.</Text>
    {groups.map(group => <Group key={group.id} justify="space-between">
      <Text style={{ overflowWrap: 'anywhere' }}>{group.id} · {group.personIds.length} members</Text>
      {data.canChange && <Button variant="light" disabled={busy} onClick={() => {
        setGroupId(group.id); setPersonIds(group.personIds); onDraftChange();
      }}>Edit {group.id}</Button>}
    </Group>)}
    {data.canChange && <>
      {existing ? <Group justify="space-between">
        <Text fw={600}>Editing {existing.id}</Text>
        <Button variant="subtle" disabled={busy} onClick={() => {
          setGroupId(null); setNewId(''); setPersonIds([]); onDraftChange();
        }}>New group</Button>
      </Group> : <TextInput label="New group name" placeholder="Staff" value={newId} disabled={busy}
        description="Letters, digits, dots, underscores and hyphens."
        onChange={event => { setNewId(event.currentTarget.value); onDraftChange(); }} />}
      <MultiSelect label="Group members" data={members.map(row => ({ value: row.id, label: row.label }))}
        value={personIds} searchable disabled={busy} onChange={ids => { setPersonIds(ids); onDraftChange(); }} />
      {personIds.length > 0 && <Button variant="subtle" disabled={busy} onClick={() => {
        setPersonIds([]); onDraftChange();
      }}>Clear group members</Button>}
      <Button disabled={busy || !validId || (!existing && groups.some(group => group.id === id))}
        onClick={() => onPreview({ kind: 'saveGroup', group: { id, personIds } })}>Preview group change</Button>
    </>}
  </Stack></Paper>;
}

export default function RoleAssignments({ data, personId, busy, onPreview, onDraftChange }) {
  const [subjectKey, setSubjectKey] = useState(personId ? JSON.stringify(['person', personId]) : null);
  const [roleId, setRoleId] = useState(null);
  const subjects = data.assignmentSubjects ?? [];
  const subject = subjects.find(row => JSON.stringify([row.kind, row.id]) === subjectKey);
  const roles = data.roles ?? [];
  const assignments = data.assignments ?? [];
  const selectedPerson = (data.subjects ?? []).find(row => row.kind === 'person' && row.id === personId);
  const unavailable = (data.unavailableAssignments ?? []).filter(row => !selectedPerson || row.personId === selectedPerson.id);
  const directIds = new Set((data.directAssignments ?? []).filter(row => row.personId === personId).map(row => row.id));
  const visible = selectedPerson ? assignments.filter(row => directIds.has(row.id)) : assignments;
  const derived = (data.derivedAssignments ?? []).filter(row => !selectedPerson || row.personId === selectedPerson.id);
  const membership = (data.membershipSources ?? []).filter(row => !selectedPerson || row.personId === selectedPerson.id);
  const label = (kind, id) => (data.subjects ?? []).find(row => row.kind === kind && row.id === id)?.label ?? id;
  const workload = workloadCategory(subject);
  const bundle = roles.find(row => row.id === roleId);
  const householdRole = (data.householdRoles ?? []).includes(roleId);
  const actions = [...new Set([...(bundle?.direct ?? []), ...(bundle?.inherited ?? []).map(row => row.action)])];
  const workloadTargets = workload && !bundle?.future?.length && actions.length
    ? (subject.targets ?? []).filter(target => actions.every(action => target.actions.includes(action))) : [];
  return <Stack>
    <Title order={3}>Role assignments{selectedPerson ? ' · ' + selectedPerson.label : ''}</Title>
    <Text size="sm">Permission bundles grant ordinary operations. Membership determines household authority and is managed separately.</Text>
    <Paper withBorder p="md"><Stack gap="xs">
      <Title order={4}>Membership sources</Title>
      {membership.map(row => <Text key={row.personId} size="sm">{label('person', row.personId)} · {row.roles.join(', ')}</Text>)}
      {(data.membershipGroups ?? []).filter(row => !selectedPerson || row.personIds.includes(selectedPerson.id))
        .map(row => <Text key={row.id} size="sm">{row.id} · Directory group · {row.personIds.map(id => label('person', id)).join(', ')}</Text>)}
    </Stack></Paper>
    <Title order={4}>Direct assignments</Title>
    {!visible.length && <Text c="dimmed">No direct role assignments.</Text>}
    {visible.map(row => {
      const assignedSubject = (data.subjects ?? []).find(subject => subject.kind === row.subject.kind && subject.id === row.subject.id);
      const category = workloadCategory(assignedSubject);
      return <Paper key={row.id} withBorder p="md">
        <Group justify="space-between" align="start">
          <Stack gap={4} style={{ overflowWrap: 'anywhere' }}>
            <Text fw={600}>{roles.find(role => role.id === row.roleId)?.name ?? row.roleId}</Text>
            <Text size="sm">{category ?? row.subject.kind} · {label(row.subject.kind, row.subject.id)}</Text>
            <Text size="sm">{row.resource ? row.resource.type + ' · ' + row.resource.id : 'Household'}</Text>
            {category && <Text size="sm" c="dimmed">Credential limits: {(assignedSubject.limits ?? []).join(', ')}</Text>}
            {row.available === false && <Text size="sm" c="dimmed">Unavailable source</Text>}
            {row.subject.kind === 'account' && row.available === undefined && <Text size="sm" c="dimmed">
              {assignedSubject ? 'This account belongs to another household. It cannot use this role here.'
                : 'This account is not an active member here. Where it belongs cannot be confirmed.'}
            </Text>}
          </Stack>
          {data.canChange && <Button variant="light" color="red" disabled={busy}
            onClick={() => onPreview({ kind: 'revoke', assignmentId: row.id })}>Preview revoke</Button>}
        </Group>
      </Paper>;
    })}
    <Paper withBorder p="md"><Stack gap="xs">
      <Title order={4}>Group-derived assignments</Title>
      {!derived.length && <Text size="sm" c="dimmed">No group-derived role assignments.</Text>}
      {derived.map(row => <Text key={row.id + ':' + row.personId} size="sm" style={{ overflowWrap: 'anywhere' }}>
        {label('person', row.personId)} · {roles.find(role => role.id === row.roleId)?.name ?? row.roleId} · {row.groupId}
        {row.resource && ' · ' + row.resource.type + ' · ' + row.resource.id}
      </Text>)}
    </Stack></Paper>
    {unavailable.length > 0 && <Paper withBorder p="md"><Stack gap="xs">
      <Title order={4}>Unavailable assignment sources</Title>
      {unavailable.map(row => <Group key={row.id + ':' + row.personId} justify="space-between" align="start">
        <Stack gap={4} style={{ overflowWrap: 'anywhere' }}>
          <Text size="sm">{label('person', row.personId)} · {roles.find(role => role.id === row.roleId)?.name ?? row.roleId}
            {row.groupId && ' · ' + row.groupId}</Text>
          <Text size="sm">{row.resource ? row.resource.type + ' · ' + row.resource.id : 'Household'}</Text>
          <Text size="sm" c="dimmed">Unavailable source</Text>
        </Stack>
        {data.canChange && <Button variant="light" color="red" disabled={busy}
          onClick={() => onPreview({ kind: 'revoke', assignmentId: row.id })}>Preview revoke {row.id}</Button>}
      </Group>)}
    </Stack></Paper>}
    {data.canChange && <Paper withBorder p="md"><Stack>
      <Title order={4}>Grant a role</Title>
      <Select label="Subject" placeholder="Choose a subject" data={subjects.map(row => ({ value: JSON.stringify([row.kind, row.id]), label: workloadCategory(row) ? workloadCategory(row) + ' · ' + row.label : row.label }))}
        value={subjectKey} disabled={busy} onChange={value => { setSubjectKey(value); onDraftChange(); }} searchable required />
      {/* Members are listed as people. The server lists an account only for somebody of another household. */}
      {subject?.kind === 'account' && <Alert color="yellow" title="This account belongs to another household">
        It cannot use a role from this household, even after you publish the assignment.
      </Alert>}
      <Select label="Role" placeholder="Choose a role" data={roles.filter(row => row.definition || row.direct?.length || row.inherited?.length)
        .map(row => ({ value: row.id, label: row.name + (row.definition ? '' : ' (permission bundle)') }))}
        value={roleId} disabled={busy} onChange={value => { setRoleId(value); onDraftChange(); }} searchable required />
      {workload && <Text size="sm" style={{ overflowWrap: 'anywhere' }}>Credential limits: {(subject.limits ?? []).join(', ')}</Text>}
      {subject && bundle && !workload && householdRole && subject.kind !== 'account' && <Button disabled={busy}
        onClick={() => onPreview({ kind: 'assign', assignment: {
          id: assignmentId(), roleId, subject: { kind: subject.kind, id: subject.id }, resource: null,
        } })}>Preview assignment</Button>}
      {workload && bundle && <TargetPicker householdId={data.householdId} roleId={roleId}
        subject={{ kind: subject.kind, id: subject.id }} targets={workloadTargets} busy={busy}
        onPreview={onPreview} onDraftChange={onDraftChange} />}
      {subject && !workload && roleId && !householdRole && <EligibleTargets key={JSON.stringify([data.householdId, roleId, subjectKey])}
        householdId={data.householdId} roleId={roleId} subject={{ kind: subject.kind, id: subject.id }}
        busy={busy} onPreview={onPreview} onDraftChange={onDraftChange} />}
    </Stack></Paper>}
    <GroupEditor data={data} busy={busy} onPreview={onPreview} onDraftChange={onDraftChange} />
  </Stack>;
}
