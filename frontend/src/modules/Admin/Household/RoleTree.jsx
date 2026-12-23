import React from 'react';
import { Badge, Group, Paper, Stack, Text, Title } from '@mantine/core';

/**
 * Roles nested under the roles they inherit from. A role with two parents is
 * listed under each. `path` stops a damaged policy from nesting forever.
 */
function Branch({ role, roles, path }) {
  const children = roles.filter(row => row.parents.includes(role.id) && !path.includes(row.id));
  const count = new Set([...role.direct, ...role.inherited.map(entry => entry.action)]).size;
  return <li>
    <Group gap="xs">
      <Text size="sm" fw={600}>{role.name}</Text>
      {!role.definition && <Badge size="xs" variant="light">Built-in</Badge>}
      {role.content && <Badge size="xs" variant="light" color="orange">Content limits</Badge>}
      <Text size="sm" c="dimmed">{count} {count === 1 ? 'permission' : 'permissions'}</Text>
    </Group>
    {children.length > 0 && <ul style={{ margin: 0, paddingInlineStart: 24 }}>
      {children.map(child => <Branch key={child.id} role={child} roles={roles} path={[...path, role.id]} />)}
    </ul>}
  </li>;
}

export default function RoleTree({ roles }) {
  const roots = roles.filter(role => !role.parents.some(id => roles.some(row => row.id === id)));
  return <Paper withBorder p="md">
    <Stack gap="xs">
      <Title order={4}>Inheritance</Title>
      <Text size="sm" c="dimmed">A role receives the permissions of every role above it.</Text>
      <ul aria-label="Role inheritance" style={{ margin: 0, paddingInlineStart: 20 }}>
        {roots.map(role => <Branch key={role.id} role={role} roles={roles} path={[]} />)}
      </ul>
    </Stack>
  </Paper>;
}
