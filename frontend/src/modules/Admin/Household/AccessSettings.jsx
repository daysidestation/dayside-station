import React, { useState, useRef, useContext } from 'react';
import { Alert, Button, Group, Paper, Select, Stack, Table, Text, Title } from '@mantine/core';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { Link, useParams } from 'react-router-dom';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import PermissionBrowser from './PermissionBrowser.jsx';
import TargetPicker from './TargetPicker.jsx';
import RoleEditor from './RoleEditor.jsx';
import PolicyReview, { explain } from './PolicyReview.jsx';

const path = 'api/v1/admin/access';

const sections = ['permissions', 'roles', 'assignments', 'effective', 'history'];

function Catalog({ roles }) {
  const { data, loading, error, reload } = useApiResource(path + '/catalog', { dedupe: false, label: 'permission catalog' });
  if (loading) return <Text>Loading permission catalog…</Text>;
  if (error || !data?.permissions) return <Alert color="red" role="alert">Permission catalog unavailable.
    <Button variant="subtle" onClick={reload}>Retry</Button></Alert>;
  return <AuthorizedPermissionBrowser permissions={data.permissions} roles={roles} />;
}

function AuthorizedPermissionBrowser({ permissions, roles }) {
  const { data, loading, error } = useApiResource('api/v1/admin/api-explorer/catalog', {
    dedupe: false, label: 'Explorer availability', retryTransient: false,
  });
  return <PermissionBrowser permissions={permissions} roles={roles}
    canExplore={!loading && !error && Boolean(data?.openApi) && Array.isArray(data?.permissions)} />;
}

function RoleCatalog({ data, busy, onPreview, onDraftChange }) {
  const { data: catalog, loading, error, reload } = useApiResource(path + '/catalog', { dedupe: false, label: 'permission catalog' });
  if (loading) return <Text>Loading permission catalog…</Text>;
  if (error || !catalog?.permissions) return <Alert color="red" role="alert">Permission catalog unavailable.
    <Button variant="subtle" onClick={reload}>Retry</Button></Alert>;
  return <RoleEditor roles={data.roles ?? []} permissions={catalog.permissions} roleActions={data.roleActions ?? []}
    canChange={data.canChange === true} busy={busy} onPreview={onPreview} onDraftChange={onDraftChange} />;
}

function EligibleTargets({ householdId, roleId, subject, busy, onPreview, onDraftChange }) {
  const { data, loading, error, reload } = useApiResource(path + '/targets?roleId=' + encodeURIComponent(roleId),
    { dedupe: false, label: 'eligible assignment targets' });
  if (loading) return <Text role="status">Loading eligible targets…</Text>;
  if (error || !data?.targets) return <Alert role="alert" color="red">Eligible targets unavailable.
    <Button variant="subtle" onClick={reload}>Retry</Button></Alert>;
  return <TargetPicker householdId={householdId} subject={subject} roleId={roleId} targets={data.targets}
    busy={busy} onPreview={onPreview} onDraftChange={onDraftChange} />;
}

function Assignments({ data, busy, onPreview, onDraftChange }) {
  const [subjectKey, setSubjectKey] = useState(null);
  const [roleId, setRoleId] = useState(null);
  const subjects = data.assignmentSubjects ?? [];
  const subject = subjects.find(row => JSON.stringify([row.kind, row.id]) === subjectKey);
  const roles = data.roles ?? [];
  const assignments = data.assignments ?? [];
  return <Stack>
    <Title order={3}>Role assignments</Title>
    {!assignments.length && <Text c="dimmed">No role assignments.</Text>}
    {assignments.map(row => <Paper key={row.id} withBorder p="md">
      <Group justify="space-between" align="start">
        <Stack gap={4} style={{ overflowWrap: 'anywhere' }}>
          <Text fw={600}>{roles.find(role => role.id === row.roleId)?.name ?? row.roleId}</Text>
          <Text size="sm">{row.subject.kind} · {row.subject.id}</Text>
          <Text size="sm">{row.resource ? row.resource.type + ' · ' + row.resource.id : 'Household'}</Text>
        </Stack>
        {data.canChange && <Button variant="light" color="red" disabled={busy}
          onClick={() => onPreview({ kind: 'revoke', assignmentId: row.id })}>Preview revoke</Button>}
      </Group>
    </Paper>)}
    {data.canChange && <Paper withBorder p="md"><Stack>
      <Title order={4}>Grant a role</Title>
      <Select label="Subject" placeholder="Choose a person" data={subjects.map(row => ({ value: JSON.stringify([row.kind, row.id]), label: row.label }))}
        value={subjectKey} disabled={busy} onChange={value => { setSubjectKey(value); onDraftChange(); }} searchable required />
      <Select label="Role" placeholder="Choose a role" data={roles.filter(row => row.definition).map(row => ({ value: row.id, label: row.name }))}
        value={roleId} disabled={busy} onChange={value => { setRoleId(value); onDraftChange(); }} searchable required />
      {subject && roleId && <EligibleTargets key={JSON.stringify([data.householdId, roleId, subjectKey])}
        householdId={data.householdId} roleId={roleId} subject={{ kind: subject.kind, id: subject.id }}
        busy={busy} onPreview={onPreview} onDraftChange={onDraftChange} />}
    </Stack></Paper>}
  </Stack>;
}

export default function AccessSettings() {
  const householdId = useContext(PublicAuthContext)?.data?.householdId;
  return <ScopedAccessSettings key={householdId ?? 'current'} householdId={householdId} />;
}

function ScopedAccessSettings({ householdId }) {
  const { section } = useParams();
  const { data, loading, error, reload } = useApiResource(path, { dedupe: false, label: 'access' });
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState(null);
  const view = useRef(null);
  const draftVersion = useRef(0);
  view.current = data ? `${data.householdId}:${data.revision}` : null;

  async function submit(candidate) {
    const scope = view.current;
    const generation = draftVersion.current;
    if (!candidate && (preview?.householdId !== data.householdId || preview?.revision !== data.revision)) return;
    setBusy(true);
    setMessage('');
    setFailure(null);
    setPreview(null);
    let requestId;
    try {
      const method = 'POST';
      const response = candidate
        ? await daysideApiResponse(path + '/preview', { method, data: {
          revision: data.revision, candidate: { ...candidate, householdId: data.householdId },
        } })
        : await daysideApiResponse(path + '/activate', { method, data: { revision: preview.revision, digest: preview.digest } });
      requestId = response.headers.get('X-Request-Id');
      if (view.current !== scope || generation !== draftVersion.current) return;
      if (!response.ok) {
        setFailure({ status: response.status, requestId, scope });
        return;
      }
      if (candidate) {
        const result = await response.json();
        if (view.current === scope && generation === draftVersion.current) setPreview({ ...result, requestId, revision: data.revision, householdId: data.householdId });
      } else {
        setMessage(`Policy published.${requestId ? ` Support reference ${requestId}` : ''}`);
        reload();
      }
    } catch {
      if (view.current === scope && generation === draftVersion.current) setFailure({ status: 503, requestId, scope });
    } finally {
      setBusy(false);
    }
  }

  function invalidateDraft() {
    draftVersion.current += 1;
    setPreview(null);
    setFailure(null);
  }

  function refresh() {
    invalidateDraft();
    reload();
  }

  if (loading) return <Text>Loading permissions…</Text>;
  if (error || !data?.permissions || (householdId && data.householdId !== householdId)) {
    return <Alert color="red" role="alert">Access settings unavailable.</Alert>;
  }
  const catalogAvailable = data.catalogAvailable === true;
  const active = catalogAvailable ? (sections.includes(section) ? section : 'permissions') : 'legacy';
  const show = name => active === 'legacy' || active === name;
  const currentPreview = data.canChange !== false && preview?.householdId === data.householdId && preview.revision === data.revision ? preview : null;
  return <Stack>
    <Title order={2}>{catalogAvailable ? 'Identity & Access' : 'Household permission review'} · {data.householdId}</Title>
    {catalogAvailable && <Group component="nav" gap="xs" aria-label="Identity & Access sections">
      {sections.map(name => <Button key={name} component={Link} to={`/admin/household/access/${name}`}
        variant={active === name ? 'filled' : 'light'} aria-current={active === name ? 'page' : undefined}>
        {name[0].toUpperCase() + name.slice(1)}</Button>)}
    </Group>}
    {catalogAvailable && !data.canChange && <Text c="dimmed">Read-only access. Publishing requires permission and recent sign-in proof.</Text>}
    {active === 'permissions' && <Catalog key={`${data.householdId}:${data.revision}`} roles={data.roles} />}
    {active === 'roles' && <RoleCatalog key={`${data.householdId}:${data.revision}`} data={data}
      busy={busy} onPreview={submit} onDraftChange={invalidateDraft} />}
    {show('effective') && <>
    <Text>Policy revision {data.revision}. Inherit removes the personal exception created here.</Text>
    <Text>Conditional access requires live checks such as sign-in, resource ownership and approvals.
      Unavailable means this member cannot sign in to use the operation.</Text>
    </>}
    {message && <Text role="status">{message}</Text>}
    <PolicyReview preview={currentPreview} busy={busy} failure={failure?.scope === view.current ? failure : null} onPublish={() => submit()}
      onCancel={() => setPreview(null)} onRefresh={refresh} />
    {show('effective') && <Table.ScrollContainer minWidth={700}><Table>
      <Table.Thead><Table.Tr><Table.Th>Person</Table.Th><Table.Th>Permission</Table.Th>
        <Table.Th>Grant and sources</Table.Th><Table.Th>Access</Table.Th><Table.Th>Personal exceptions</Table.Th>
      </Table.Tr></Table.Thead>
      <Table.Tbody>{data.permissions.map(row => <Table.Tr key={row.personId + ':' + row.action + ':' + row.service}>
        <Table.Td>{row.personId}</Table.Td><Table.Td>{row.action}{row.service && ' · ' + row.service}</Table.Td>
        <Table.Td>{explain(row)}</Table.Td><Table.Td>{row.access}</Table.Td>
        <Table.Td>{row.exceptions.map(item => item.effect).join(', ') || 'None'}
          {row.editable && data.canChange !== false && <Group gap="xs">{['allow', 'deny', 'inherit'].map(effect =>
            <Button key={effect} size="xs" variant="light" disabled={busy}
              onClick={() => submit({ personId: row.personId, action: row.action, effect })}>Preview {effect}</Button>)}</Group>}
        </Table.Td>
      </Table.Tr>)}</Table.Tbody>
    </Table></Table.ScrollContainer>}
    {active === 'assignments' && <Assignments key={`${data.householdId}:${data.revision}`} data={data}
      busy={busy} onPreview={submit} onDraftChange={invalidateDraft} />}
    {(active === 'assignments' || (show('effective') && data.services.length > 0)) && <Title order={3}>Delegated services</Title>}
    {active === 'assignments' && !data.services.length && <Text c="dimmed">No delegated services.</Text>}
    {(show('effective') || show('assignments')) && data.services.map(row => <Text key={row.service}>{row.service} · {row.mode}</Text>)}
    {show('history') && <Title order={3}>Audit history</Title>}
    {show('history') && data.history.map(row => <Group key={row.receipt}>
      <Text>{new Date(row.at).toLocaleString()} · {row.kind === 'published'
        ? `Published revision ${row.newRevision} (${row.affectedCount} affected subjects)${row.sourceRevision !== undefined ? ` · restored revision ${row.sourceRevision}` : ''}`
        : `Authorized a change to revision ${row.revision}`}</Text>
      {row.kind === 'published' && data.canChange && <Button size="xs" variant="light" disabled={busy}
        onClick={() => submit({ kind: 'restore', sourceRevision: row.oldRevision })}>Preview restore revision {row.oldRevision}</Button>}
    </Group>)}
  </Stack>;
}
