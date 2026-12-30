import { Stack, Text, Group, Progress } from '@mantine/core';
import { humanize } from "../lib/format.js";

const COLORS = [
  'var(--ds-chart-info)', 'var(--ds-chart-success)', 'var(--ds-chart-warning)',
  'var(--ds-chart-line)', 'var(--ds-chart-danger)',
];

// Sum of char codes — a stable, order-independent bucket for a value id so its
// bar color doesn't shuffle every time the allocation re-ranks.
function hashStr(str) {
  let sum = 0;
  for (let i = 0; i < String(str).length; i++) sum += String(str).charCodeAt(i);
  return sum;
}

export function ValueAllocationChart({ allocation }) {
  if (!allocation || Object.keys(allocation).length === 0) {
    return <Text fz="var(--ds-type-detail)" c="var(--ds-text-mid)">No allocation data</Text>;
  }

  const sorted = Object.entries(allocation).sort((a, b) => b[1] - a[1]);

  return (
    <Stack gap="var(--ds-space-sm)">
      <Text fz="var(--ds-type-detail)" fw={500}>Time Allocation</Text>
      {sorted.map(([valueId, proportion]) => {
        const name = humanize(valueId);
        const percentage = Math.round(proportion * 100);
        return (
          <Stack key={valueId} gap="var(--ds-space-sm)">
            <Group justify="space-between">
              <Text fz="var(--ds-type-label)">{name}</Text>
              <Text fz="var(--ds-type-label)" c="var(--ds-text-mid)">{percentage}%</Text>
            </Group>
            <Progress aria-label={`Time allocation for ${name}`} value={percentage} color={COLORS[hashStr(valueId) % COLORS.length]} size="xs" />
          </Stack>
        );
      })}
    </Stack>
  );
}
