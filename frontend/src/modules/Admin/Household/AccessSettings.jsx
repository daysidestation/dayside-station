import React, { useEffect, useState } from 'react';
import { Anchor, Button, Group, MultiSelect, Select, Stack, Table, Text, Title } from '@mantine/core';
import { Link } from 'react-router-dom';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';

import { EnrollmentPanel } from './EnrollmentPanel.jsx';
import { BindingEditor } from './BindingEditor.jsx';

const path = 'api/v1/admin/access';
const explain = row => row.sources.length ? row.effect + ' via ' + row.sources.join(', ') : 'No matching grant';

export default function AccessSettings() {
  const { data, loading, error, reload } = useApiResource(path, { dedupe: false, label: 'access' });
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [membershipBusy, setMembershipBusy] = useState(false);
  const [personId, setPersonId] = useState('');
  const [roles, setRoles] = useState([]);
  const [successorId, setSuccessorId] = useState('');

  const selectedMember = data?.memberships?.find(member => member.personId === personId);
  useEffect(() => {
    if (!data?.memberships?.length) return;
    const member = data.memberships.find(row => row.personId === personId) ?? data.memberships[0];
    setPersonId(member.personId);
    setRoles([...member.roles]);
    setSuccessorId('');
  }, [data?.membershipRevision, data?.memberships]);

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

  async function submitMembership() {
    if (!selectedMember || membershipBusy || !data.canAssignMembership) return;
    setMembershipBusy(true);
    setMessage('');
    try {
      await DaysideAPI(path + '/membership', {
        personId, roles, expectedRevision: data.membershipRevision,
        ...(successorId ? { successorId } : {}),
      }, 'POST');
      setMessage('Membership updated.');
      await reload();
    } catch (error) {
      if (error.status === 409) {
        setMessage('The membership changed. The latest roster has been loaded; review it before trying again.');
        await reload();
      } else setMessage('Could not update membership. Confirm owner authority and recent verification.');
    } finally {
      setMembershipBusy(false);
    }
  }

  if (loading) return <Text>Loading permissions…</Text>;
  if (error || !data?.permissions) return <Text>Access settings unavailable.</Text>;
  const diff = preview?.householdId === data.householdId && preview.revision === data.revision && preview.diff;
  return <Stack>
    <Title order={2}>Household permission review · {data.householdId}</Title>
    <Group gap="md">
      <Anchor component={Link} to="/admin/household/members">People and memberships</Anchor>
      <Anchor component={Link} to="/admin/household/sessions">Household sessions</Anchor>
      <Anchor component={Link} to="/settings/sessions">My signed-in devices</Anchor>
    </Group>
    {data.memberships?.length > 0 && <Stack gap="xs" component="section" aria-label="Household memberships">
      <Title order={3}>Household memberships</Title>
      <Text size="sm" c="dimmed">Role changes use the current membership revision and require a recently verified owner.</Text>
      <Select label="Person" value={personId || null} onChange={value => {
        const member = data.memberships.find(row => row.personId === value);
        setPersonId(value ?? ''); setRoles(member?.roles ?? []); setSuccessorId('');
      }} data={data.memberships.map(member => ({ value: member.personId, label: member.alias ? `${member.alias} (${member.personId})` : member.personId }))} />
      {selectedMember && <>
        <MultiSelect label="IAM roles" data={['member', 'admin', 'owner']} value={roles} onChange={setRoles}
          disabled={!data.canAssignMembership || membershipBusy} />
        {selectedMember.roles.includes('owner') && !roles.includes('owner') && <Select label="Transfer ownership to"
          placeholder="Choose an eligible adult account" value={successorId || null} onChange={value => setSuccessorId(value ?? '')}
          data={data.memberships.filter(member => member.personId !== personId && member.eligibleOwner)
            .map(member => ({ value: member.personId, label: member.alias ? `${member.alias} (${member.personId})` : member.personId }))}
          disabled={!data.canAssignMembership || membershipBusy} />}
        <Group>
          <Text size="xs" c="dimmed">Membership revision {data.membershipRevision}</Text>
          <Button disabled={!data.canAssignMembership || membershipBusy
            || (selectedMember.roles.includes('owner') && !roles.includes('owner') && !successorId)}
            loading={membershipBusy} onClick={submitMembership}>Save membership</Button>
        </Group>
      </>}
    </Stack>}
    <EnrollmentPanel key={data.householdId} rows={data.enrollments ?? []} reload={reload}
      submit={(operation, body) => DaysideAPI(path + '/workloads/' + operation, body, 'POST')} />
    <BindingEditor key={data.householdId + ':' + data.revision + ':' + data.membershipRevision}
      bindings={data.bindings ?? []} groupProfiles={data.groupProfiles ?? []} catalog={data.bindingCatalog}
      revision={data.revision} reload={reload}
      request={body => DaysideAPI(path + '/preview', body, 'POST')}
      publish={body => DaysideAPI(path + '/activate', body, 'POST')} />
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
