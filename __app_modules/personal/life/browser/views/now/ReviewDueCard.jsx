import { Group, Text } from '@mantine/core';
import { Link } from 'react-router-dom';
import { DataSlot, dataOutcome, SectionCard } from '@/lib/ui';
import { ReviewDueShape } from './NowShapes.jsx';
import { useLifeUsername } from "../../hooks/useLifeUser.js";
import { useReviewDue } from "../../hooks/useReviewDue.js";

/**
 * A card when one of the signed-in person's review follow-ups is due.
 * It shows no question, no count and no review, and links to the Review tab.
 * It renders nothing on another member's page.
 */
export function ReviewDueCard() {
  const due = useReviewDue(useLifeUsername());
  const outcome = dataOutcome({ data: due, isEmpty: value => !value });
  if (outcome === 'empty') return null;
  return (
    <DataSlot componentId="ReviewDueCard" regionId="ReviewDue" role="region" aria-label="Review follow-up" name="review follow-up"
      outcome={outcome} placeholder={ReviewDueShape}>
      <SectionCard title="Review">
        <Group justify="space-between" align="center" wrap="wrap" gap="var(--ds-space-sm)">
          <Text>A review follow-up is ready.</Text>
          <Link className="life-action" to="/life/review" aria-label="Open Review">Open</Link>
        </Group>
      </SectionCard>
    </DataSlot>
  );
}
