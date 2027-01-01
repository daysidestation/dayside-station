import { useState } from 'react';
import { Anchor, Button, Group, NativeSelect, Stack, Text } from '@mantine/core';
import { DataSlot, dataOutcome, Skeleton, SkeletonText } from '@/lib/ui';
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

function GoalChoiceShape() {
  return <div aria-hidden="true">
    <Text size="sm"><SkeletonText width="20ch" /></Text>
    <Skeleton height="var(--ds-control-touch-target)" />
  </div>;
}

function LinkedGoalShape() {
  return <Text size="sm" aria-hidden="true"><SkeletonText width="16ch" /></Text>;
}

function GoalChoice({ goalId, onChange, close }) {
  const { goals, hasResult, loading, error, refetch } = useGoals();
  const [selected, setSelected] = useState('');
  const options = goals.filter(goal => typeof goal.id === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(goal.id));
  const linked = options.find(goal => goal.id === goalId);
  const known = hasResult ?? (!loading && !error);
  const choosing = onChange && !goalId;
  let content;
  if (!onChange) {
    content = linked
      ? <Anchor href={'/life/plan/goals/' + encodeURIComponent(linked.id)} target="_blank" rel="noopener noreferrer">{linked.name}</Anchor>
      : <Text span size="sm" c="dimmed">Linked goal unavailable</Text>;
  } else if (goalId) {
    content = <Group gap="sm">
      <Text size="sm">{linked ? linked.name : 'Linked goal unavailable'}</Text>
      <Button variant="subtle" onClick={() => onChange(undefined)}>Remove link</Button>
    </Group>;
  } else {
    content = !options.length ? <Text size="sm">You have no goals to link yet.</Text>
      : <NativeSelect label="Goal to revisit at follow-up" value={selected}
          data={[{ value: '', label: 'Select a goal' }, ...options.map(goal => ({ value: goal.id, label: goal.name }))]}
          onChange={event => setSelected(event.currentTarget.value)} />;
  }
  return <Stack gap="xs" style={{ minWidth: 0, width: '100%' }}>
    <DataSlot componentId="GoalChoice" regionId="content" name="goals" placeholder={choosing ? GoalChoiceShape : LinkedGoalShape}
      outcome={dataOutcome({ data: known ? goals : null, loading, error, isEmpty: () => false })}
      onRetry={refetch} refreshFailed={!!error}>
      {content}
    </DataSlot>
    {choosing && <Group>
      <Button disabled={!known || !!error || !options.some(goal => goal.id === selected)}
        onClick={() => { onChange(selected); close(); }}>Link goal</Button>
      <Button variant="subtle" onClick={close}>Cancel</Button>
    </Group>}
  </Stack>;
}
