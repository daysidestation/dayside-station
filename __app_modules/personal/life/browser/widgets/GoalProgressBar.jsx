import { Progress, Text, Group, Stack } from '@mantine/core';
import { goalStateColor } from "../theme/semantics.js";

export function GoalProgressBar({ name, state, progress = 0, showName = true }) {
  const pct = Math.round(progress * 100);
  const color = goalStateColor(state);

  return (
    <Stack gap="var(--ds-space-sm)">
      <Group justify="space-between">
        {showName && <Text fz="var(--ds-type-detail)" fw={500}>{name}</Text>}
        <Text fz="var(--ds-type-label)" c="var(--ds-text-mid)">{pct}%</Text>
      </Group>
      <Progress aria-label={`Progress toward ${name}`} value={pct} color={color} size="sm" />
    </Stack>
  );
}
