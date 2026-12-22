import React, { useState } from 'react';
import { Button, Paper, Radio, Stack, Text } from '@mantine/core';

export default function TargetPicker(props) {
  const { householdId, roleId, subject, targets } = props;
  return <ScopedTargetPicker key={JSON.stringify([householdId, roleId, subject, targets])} {...props} />;
}

function ScopedTargetPicker({ roleId, subject, targets = [], busy, onPreview, onDraftChange }) {
  const [selected, setSelected] = useState('');
  const target = targets.find(row => JSON.stringify([row.type, row.id]) === selected);
  return <Stack gap="sm">
    {!targets.length ? <Text c="dimmed" role="status">No eligible targets</Text> :
      <Radio.Group label="Target" description="Choose the resource this role can access." value={selected}
        onChange={value => { setSelected(value); onDraftChange?.(); }} required>
        <Stack gap="xs" mt="xs">
          {targets.map(row => <Paper key={JSON.stringify([row.type, row.id])} withBorder p="sm">
            <Radio value={JSON.stringify([row.type, row.id])} label={row.label} description={row.type} disabled={busy} />
          </Paper>)}
        </Stack>
      </Radio.Group>}
    <Button disabled={busy || !target || !subject || !roleId} onClick={() => {
      onPreview({ kind: 'assign', assignment: {
        id: 'assignment.' + (globalThis.crypto?.randomUUID?.() ?? (Date.now() + '.' + Math.random().toString(36).slice(2))), roleId, subject, resource: { type: target.type, id: target.id },
      } });
    }}>Preview assignment</Button>
  </Stack>;
}
