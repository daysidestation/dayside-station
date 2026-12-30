import { Badge, Group, Text, Tooltip } from '@mantine/core';
import { beliefConfidenceColor } from "../theme/semantics.js";

export function BeliefConfidenceChip({ belief }) {
  const { id, if: condition, then: outcome, confidence, effectiveConfidence, state, foundational } = belief;
  const displayConf = effectiveConfidence ?? confidence;
  const pct = Math.round(displayConf * 100);

  return (
    <Group justify="space-between" wrap="nowrap" gap="var(--ds-space-md)">
      <Text fz="var(--ds-type-detail)">{condition ? `If ${condition}${outcome ? `, then ${outcome}` : ''}` : id}</Text>
      <Tooltip label={`${state} (raw: ${Math.round(confidence * 100)}%)`}>
        <Badge
          color={beliefConfidenceColor(displayConf)}
          variant={foundational ? 'outline' : 'light'}
          size="lg"
          style={{ flexShrink: 0 }}
        >
          {pct}%
        </Badge>
      </Tooltip>
    </Group>
  );
}
