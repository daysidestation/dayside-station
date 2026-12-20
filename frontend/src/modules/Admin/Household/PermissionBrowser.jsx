import React, { useState } from 'react';
import { Badge, Button, Checkbox, Group, Paper, Stack, Text, TextInput } from '@mantine/core';
import { Link } from 'react-router-dom';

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

function Branch({ name, leaves, selected, onChange, searching, children }) {
  const [expanded, setExpanded] = useState(searching);
  const open = expanded;
  return <Paper withBorder p="sm">
    <Group wrap="nowrap" gap="sm">
      <Selection name={name} leaves={leaves} selected={selected} onChange={onChange} />
      <Button variant="subtle" size="compact-sm" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${name}`}
        onClick={() => setExpanded(!expanded)} onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); setExpanded(!expanded); }
        }}>{open ? '▾' : '▸'} {name}</Button>
      <Text size="xs" c="dimmed">{leaves.length} permissions</Text>
    </Group>
    {open && <Stack mt="sm" gap="xs" pl="sm">{children}</Stack>}
  </Paper>;
}

function Permission({ permission, roles, selected, onChange }) {
  const direct = roles.filter(role => role.direct.includes(permission.id));
  const inherited = roles.flatMap(role => role.inherited.filter(entry => entry.action === permission.id)
    .map(entry => `${role.name} (${entry.path.join(' → ')})`));
  const future = roles.filter(role => (role.direct.includes(permission.id) || role.inherited.some(entry => entry.action === permission.id))
    && role.future?.some(entry => entry.defaultRole
    ? permission.defaultRoles?.includes(entry.defaultRole)
    : !permission.sensitive && !permission.authority && permission.scope === 'household' && entry.serviceId === permission.serviceId && (entry.effects === '*' || permission.effects.every(effect => entry.effects.includes(effect)))));
  return <Paper withBorder p="sm">
    <Group align="flex-start" wrap="nowrap">
      <Selection name={permission.id} leaves={[permission]} selected={selected} onChange={onChange} />
      <Stack gap={4} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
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
        <Text size="xs" c="dimmed">Reviewed future defaults: {future.map(role => role.name).join(', ') || permission.defaultRoles?.join(', ') || 'None'}</Text>
      </Stack>
    </Group>
  </Paper>;
}

export default function PermissionBrowser({ permissions, roles = [], selected = [], onChange, canExplore = false }) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const matches = permissions.filter(permission => [permission.id, permission.serviceId, permission.resourceType,
    ...permission.operations.flatMap(operation => [operation.operation, operation.operationId, operation.variant])]
    .some(value => value?.toLowerCase().includes(query)));
  return <Stack gap="md">
    <Group justify="space-between" align="end">
      <TextInput label="Search permissions" placeholder="Action, service, resource or operation" value={search}
        onChange={event => setSearch(event.currentTarget.value)} style={{ flex: '1 1 16rem' }} />
      {canExplore && <Button component={Link} to="/admin/developer/api-explorer" variant="light">API Explorer</Button>}
    </Group>
    {onChange && <Text size="sm" c="dimmed">{selected.length} selected</Text>}
    {matches.length === 0 && <Text role="status">No matching permissions.</Text>}
    {groupBy(matches, 'serviceId').map(([service, leaves]) => <Branch key={`${service}:${query}`} name={service} leaves={leaves} selected={selected} onChange={onChange} searching={Boolean(query)}>
      {groupBy(leaves, 'resourceType').map(([resource, actions]) => <Branch key={resource} name={resource} leaves={actions} selected={selected} onChange={onChange} searching={Boolean(query)}>
        {actions.map(permission => <Permission key={permission.id} permission={permission} roles={roles} selected={selected} onChange={onChange} />)}
      </Branch>)}
    </Branch>)}
  </Stack>;
}
