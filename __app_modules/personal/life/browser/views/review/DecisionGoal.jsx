import { useState } from 'react';
import { Anchor, Button, Group, NativeSelect, Stack, Text } from '@mantine/core';
import { getUser } from '@/lib/auth.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useLifeUsername } from '../../hooks/useLifeUser.js';
import { useGoals } from '../../hooks/useLifePlan.js';

// Reviews belong to the account even while another household plan is selected.
// Mount the plan reader only for the matching member, and only on demand.
export function DecisionGoal({ goalId, onChange }) {
  const member = useLifeUsername();
  const { enabled } = useLifeFeatures();
  const [choosing, setChoosing] = useState(false);
  if (!member || member !== getUser()?.sub || !enabled('goals')) return null;
  if (!goalId && !choosing) {
    return onChange ? <Button variant="default" onClick={() => setChoosing(true)}>Choose a goal</Button> : null;
  }
  return <GoalChoice goalId={goalId} onChange={onChange} close={() => setChoosing(false)} />;
}

function GoalChoice({ goalId, onChange, close }) {
  const { goals, loading, error, refetch } = useGoals();
  const [selected, setSelected] = useState('');
  const options = goals.filter(goal => typeof goal.id === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(goal.id));
  const linked = options.find(goal => goal.id === goalId);
  if (loading) return <Text span size="sm" role="status">Loading goals…</Text>;
  if (!onChange) {
    return linked
      ? <Anchor href={'/life/plan/goals/' + encodeURIComponent(linked.id)} target="_blank" rel="noopener noreferrer">{linked.name}</Anchor>
      : <Text span size="sm" c="dimmed">Linked goal unavailable</Text>;
  }
  if (goalId) return (
    <Group gap="sm">
      <Text size="sm">{linked ? linked.name : 'Linked goal unavailable'}</Text>
      <Button variant="subtle" onClick={() => onChange(undefined)}>Remove link</Button>
    </Group>
  );
  return (
    <Stack gap="xs" style={{ minWidth: 0, width: '100%' }}>
      {error ? <Group><Text role="alert">Could not load goals.</Text><Button variant="default" onClick={refetch}>Retry</Button></Group>
        : !options.length ? <Text size="sm">You have no goals to link yet.</Text>
        : <NativeSelect label="Goal to revisit at follow-up" value={selected}
            data={[{ value: '', label: 'Select a goal' }, ...options.map(goal => ({ value: goal.id, label: goal.name }))]}
            onChange={event => setSelected(event.currentTarget.value)} />}
      <Group>
        <Button disabled={!!error || !options.some(goal => goal.id === selected)}
          onClick={() => { onChange(selected); close(); }}>Link goal</Button>
        <Button variant="subtle" onClick={close}>Cancel</Button>
      </Group>
    </Stack>
  );
}
