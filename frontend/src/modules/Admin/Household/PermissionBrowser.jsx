import React, { useMemo, useState } from 'react';
import { Badge, Button, Checkbox, Group, Stack, Text, TextInput } from '@mantine/core';
import { Link } from 'react-router-dom';
import { TreeRows, useOpenRows } from '../Access/AccessTree.jsx';
import '../Access/Access.scss';

function groupBy(items, key) {
  const groups = new Map();
  for (const item of items) {
    const value = item[key];
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(item);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}

function Selection({ name, leaves, selected, onChange }) {
  const ids = leaves.map(leaf => leaf.id);
  const count = ids.filter(id => selected.includes(id)).length;
  const checked = count === ids.length;
  const partial = count > 0 && !checked;
  function toggle() {
    onChange?.(checked ? selected.filter(id => !ids.includes(id)) : [...new Set([...selected, ...ids])]);
  }
  return <Checkbox aria-label={name} checked={checked} indeterminate={partial} ref={node => { if (node) node.indeterminate = partial; }}
    disabled={!onChange} onChange={toggle} onKeyDown={event => {
      if (onChange && event.key === ' ') { event.preventDefault(); toggle(); }
    }} />;
}

function Permission({ permission, roles, selected, onChange }) {
  const direct = roles.filter(role => role.direct.includes(permission.id));
  const inherited = roles.flatMap(role => role.inherited.filter(entry => entry.action === permission.id)
    .map(entry => `${role.name} (${entry.path.join(' → ')})`));
  const future = roles.filter(role => role.futureActions?.includes(permission.id));
  return <>
    <Selection name={permission.id} leaves={[permission]} selected={selected} onChange={onChange} />
    <Stack gap={4} className="access-tree__leaf-name" style={{ overflowWrap: 'anywhere' }}>
      <Text fw={600}>{permission.id}</Text>
      <Group gap={4}>
        <Badge variant="light">{permission.scope}</Badge>
        {permission.effects.map(effect => <Badge key={effect} variant="outline">{effect}</Badge>)}
        {permission.sensitive && <Badge color="orange">Sensitive</Badge>}
        {permission.authority && <Badge color="orange">{permission.authority} authority</Badge>}
      </Group>
      {permission.operations.map(operation => <Text key={`${operation.operationId}:${operation.variant}`} size="sm">{operation.operation}{operation.variant && ` · ${operation.variant}`} · {operation.operationId}</Text>)}
      <Text size="xs" c="dimmed">Direct roles: {direct.map(role => role.name).join(', ') || 'None'}</Text>
      <Text size="xs" c="dimmed">Inherited roles: {inherited.join(', ') || 'None'}</Text>
      <Text size="xs" c="dimmed">Reviewed future defaults: {future.map(role => role.name).join(', ') || 'None'}</Text>
    </Stack>
  </>;
}

/**
 * Permissions to choose from, by service and then by resource. The rows, the
 * opening and closing and the filter that opens what matches are the Access
 * view's tree (`TreeRows`); this adds the checkboxes and each permission's detail.
 */
export default function PermissionBrowser({ permissions, roles = [], selected = [], onChange, canExplore = false }) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const matches = permissions.filter(permission => [permission.id, permission.serviceId, permission.resourceType,
    ...permission.operations.flatMap(operation => [operation.operation, operation.operationId, operation.variant])]
    .some(value => value?.toLowerCase().includes(query)));
  const tree = useMemo(() => groupBy(matches, 'serviceId').map(([service, leaves]) => ({
    key: service, label: service, leaves, stats: { permissions: leaves.length },
    children: groupBy(leaves, 'resourceType').map(([resource, actions]) => ({
      key: `${service}/${resource}`, label: resource, leaves: actions, stats: { permissions: actions.length },
      children: actions.map(permission => ({ key: `${service}/${resource}=${permission.id}`, leaf: permission })),
    })),
  })), [permissions, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const openRows = useOpenRows(null, { filtering: Boolean(query), filterKey: query });
  const rows = {
    ...openRows,
    nameOf: (node, open) => `${open ? 'Collapse' : 'Expand'} ${node.label}`,
    lead: node => <Selection name={node.label} leaves={node.leaves} selected={selected} onChange={onChange} />,
    branchCells: node => <Text size="xs" c="dimmed">{node.leaves.length} permissions</Text>,
    leafRow: node => <Permission permission={node.leaf} roles={roles} selected={selected} onChange={onChange} />,
  };
  return <Stack gap="md">
    <Group justify="space-between" align="end">
      <TextInput label="Search permissions" placeholder="Action, service, resource or operation" value={search}
        onChange={event => setSearch(event.currentTarget.value)} style={{ flex: '1 1 16rem' }} />
      {canExplore && <Button component={Link} to="/admin/developer/api-explorer" variant="light">API Explorer</Button>}
    </Group>
    {onChange && <Text size="sm" c="dimmed">{selected.length} selected</Text>}
    {matches.length === 0 && <Text role="status">No matching permissions.</Text>}
    <div className="access-tree access-tree--picker"><TreeRows nodes={tree} rows={rows} /></div>
  </Stack>;
}
