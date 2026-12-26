import React, { useState } from 'react';
import { Badge, Button, Fieldset, Group, MultiSelect, Paper, Select, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
import PermissionBrowser from './PermissionBrowser.jsx';
import ContentLimits, { describeContent } from './ContentLimits.jsx';
import RoleTree from './RoleTree.jsx';

export const blank = (id, name = '') => ({ id, name, direct: [], parents: [], selectors: [] });
export const futureLabel = entry => `${entry.defaultRole ?? `${entry.serviceId} · ${entry.effects === '*' ? 'All ordinary effects' : entry.effects.join(', ')}`} (${entry.path.join(' → ')})`;

export function nextId(roles, base) {
  const prefix = base.slice(0, 100);
  let id = prefix, suffix = 1;
  while (roles.some(role => role.id === id)) id = `${prefix}-${++suffix}`;
  return id;
}

/**
 * The roles a role may inherit from: every other role that does not itself
 * inherit from it. Uses the stored graph, including empty roles with no leaves.
 */
export function parentChoices(roles, id) {
  const inherits = (role, target) => role.parents.includes(target) || role.parents.some(parent => {
    const definition = roles.find(item => item.id === parent);
    return definition && inherits(definition, target);
  });
  return roles.filter(role => role.id !== id && !inherits(role, id));
}

export function RoleSummary({ role }) {
  return <Stack gap="xs" style={{ overflowWrap: 'anywhere' }}>
    <Text size="sm" fw={600}>Direct permissions</Text>
    <Text size="sm">{role.direct.join(', ') || 'None'}</Text>
    <Text size="sm" fw={600}>Inherited permissions</Text>
    {role.inherited.length ? role.inherited.map(entry => <Text key={`${entry.action}:${entry.path.join('/')}`} size="sm">{entry.action} · {entry.path.join(' → ')}</Text>) : <Text size="sm">None</Text>}
    <Text size="sm" fw={600}>Reviewed future defaults</Text>
    {role.future.length ? role.future.map((entry, index) => <Text key={index} size="sm">{futureLabel(entry)}</Text>) : <Text size="sm">None</Text>}
    <Text size="sm" fw={600}>Content limits</Text>
    {describeContent(role.content).map(line => <Text key={line} size="sm">{line}</Text>)}
  </Stack>;
}

function FutureDefaults({ permissions, selectors, onChange }) {
  const [service, setService] = useState(null);
  const [effects, setEffects] = useState([]);
  const services = [...new Set(permissions.filter(p => p.defaultRoles?.includes('admin')).map(p => p.serviceId))];
  return <Stack gap="xs">
    <Text fw={600}>Future permissions</Text>
    <Text size="sm" c="dimmed">Optional. Include newly reviewed administrator defaults for a service and selected effects.</Text>
    {selectors.map((selector, index) => <Group key={index} justify="space-between">
      <Text size="sm">{selector.serviceId} · {selector.effects === '*' ? 'All ordinary effects' : selector.effects.join(', ')} · {selector.includeFuture ? 'Includes future defaults' : 'Fixed selection'}</Text>
      <Button variant="subtle" size="xs" aria-label={`Remove future selection ${selector.serviceId} ${index + 1}`}
        onClick={() => onChange(selectors.filter((_item, i) => i !== index))}>Remove</Button>
    </Group>)}
    <Group align="end">
      <Select label="Service for future defaults" data={services} value={service} onChange={setService} clearable />
      <MultiSelect label="Effects for future defaults" data={['read', 'write', 'execute']} value={effects} onChange={setEffects} />
      <Button variant="light" disabled={!service || !effects.length} onClick={() => {
        onChange([...selectors, { serviceId: service, effects, includeFuture: true }]);
        setService(null);
        setEffects([]);
      }}>Include future defaults</Button>
    </Group>
  </Stack>;
}

export default function RoleEditor({ roles, permissions, roleActions, canChange, busy, onPreview, onDraftChange }) {
  const [draft, setDraft] = useState(null);
  const [step, setStep] = useState('details');
  const permitted = permissions.filter(entry => roleActions.includes(entry.id));
  const update = value => {
    onDraftChange();
    setDraft(value);
  };
  const begin = value => {
    setStep('details');
    update(value);
  };
  const parents = draft ? parentChoices(roles, draft.id) : [];
  return <Stack>
    <Group justify="space-between">
      <Title order={3}>Household roles</Title>
      {canChange && <Button disabled={busy} onClick={() => begin(blank(nextId(roles, 'role')))}>Create role</Button>}
    </Group>
    {draft && canChange && <Paper withBorder p="md">
      <Fieldset legend="Role definition" disabled={busy}>
        <Stack>
          <TextInput label="Role name" value={draft.name} required onChange={event => update({ ...draft, name: event.currentTarget.value })} />
          <MultiSelect label="Parent roles" description="Inherit custom permissions and reviewed future defaults. Built-in parents contribute reviewed ordinary administrator defaults." data={parents.map(role => ({ value: role.id, label: role.name }))}
            value={draft.parents} onChange={parents => update({ ...draft, parents })} />
          {draft.parents.map(id => roles.find(role => role.id === id)).filter(Boolean).map(parent => <Paper key={parent.id} withBorder p="sm">
            <Text fw={600} size="sm">Parent role · {parent.name}</Text><RoleSummary role={parent} />
          </Paper>)}
          <Button variant="light" onClick={() => setStep(step === 'details' ? 'permissions' : 'details')}
            aria-expanded={step === 'permissions'}>{step === 'details' ? 'Choose direct permissions' : 'Hide direct permissions'}</Button>
          {step === 'permissions' && <PermissionBrowser permissions={permitted} roles={roles} selected={draft.direct}
            onChange={direct => update({ ...draft, direct })} />}
          <Text size="sm">Fixed direct permissions: {draft.direct.join(', ') || 'None'}</Text>
          {draft.direct.filter(id => !roleActions.includes(id)).map(id => <Group key={id}>
            <Text size="sm">{id} · Currently unavailable for delegation</Text>
            <Button size="xs" variant="subtle" onClick={() => update({ ...draft, direct: draft.direct.filter(action => action !== id) })}>Remove</Button>
          </Group>)}
          <FutureDefaults key={draft.id} permissions={permitted} selectors={draft.selectors}
            onChange={selectors => update({ ...draft, selectors })} />
          <ContentLimits content={draft.content} onChange={content => {
            const { content: _previous, ...rest } = draft;
            update(content ? { ...rest, content } : rest);
          }} />
          <Group>
            <Button disabled={!draft.name.trim()} onClick={() => onPreview({ kind: 'saveRole', role: { ...draft, name: draft.name.trim() } })}>Preview role</Button>
            <Button variant="subtle" onClick={() => update(null)}>Cancel editing</Button>
          </Group>
        </Stack>
      </Fieldset>
    </Paper>}
    {roles.length > 0 && <RoleTree roles={roles} />}
    <SimpleGrid cols={{ base: 1, lg: 2 }}>
      {roles.map(role => <Paper key={role.id} withBorder p="md">
        <Stack gap="sm">
          <Group justify="space-between" align="start">
            <Title order={4}>{role.name}</Title>
            <Badge variant="light">{role.definition ? 'Custom' : 'Built-in'}</Badge>
          </Group>
          <RoleSummary role={role} />
          {canChange && <Group gap="xs">
            {role.canChange && <Button variant="light" size="xs" disabled={busy} aria-label={`Edit ${role.name}`}
              onClick={() => begin({ ...role.definition, selectors: role.definition.selectors ?? [] })}>Edit</Button>}
            <Button variant="light" size="xs" disabled={busy} aria-label={`Duplicate ${role.name}`} onClick={() => begin({
              ...blank(nextId(roles, `${role.id}-copy`), `${role.name} copy`),
              direct: [...new Set([...role.direct, ...role.inherited.map(entry => entry.action)])].filter(action => roleActions.includes(action)),
              // The copy has no parents, so it takes the limits they supplied.
              ...(role.content ? { content: role.content } : {}),
            })}>Duplicate</Button>
            {role.canChange && <Button variant="subtle" color="red" size="xs" disabled={busy} aria-label={`Retire ${role.name}`} onClick={() => {
              update(null);
              onPreview({ kind: 'retireRole', roleId: role.id });
            }}>Preview retirement</Button>}
          </Group>}
        </Stack>
      </Paper>)}
    </SimpleGrid>
  </Stack>;
}
