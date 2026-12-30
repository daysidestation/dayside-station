import { RingProgress, Text, Stack, Badge } from '@mantine/core';
import { driftStatusColor } from '../theme/semantics.js';

export function DriftGauge({ correlation = 0, status = 'aligned' }) {
  const pct = Math.round(correlation * 100);
  const color = driftStatusColor(status);

  return (
    <Stack align="center" gap="var(--ds-space-sm)">
      <RingProgress
        size={120}
        thickness={10}
        sections={[{ value: pct, color }]}
        label={
          <Text ta="center" fz="var(--ds-type-heading)" fw={700}>
            {pct}%
          </Text>
        }
      />
      <Badge color={color} variant="light" size="lg">
        {status}
      </Badge>
      <Text fz="var(--ds-type-label)" c="var(--ds-text-mid)">Value Alignment</Text>
    </Stack>
  );
}
