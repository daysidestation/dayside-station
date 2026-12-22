import { List, Stack, Text } from '@mantine/core';
import { coverageLine } from "./reviewText.js";

/** Per source, the dates the review could read. */
export function CoverageList({ coverage }) {
  const rows = Array.isArray(coverage) ? coverage : [];
  if (!rows.length) return null;
  return (
    <Stack gap={4} aria-label="What the review could read">
      <Text size="sm" fw={600}>What this review could read</Text>
      <List size="sm" spacing={2}>
        {rows.map((row) => <List.Item key={row.source}>{coverageLine(row)}</List.Item>)}
      </List>
      <Text size="xs" c="dimmed">
        Dates outside a source&apos;s range are not available for this period. That is not the same as nothing having happened.
      </Text>
    </Stack>
  );
}
