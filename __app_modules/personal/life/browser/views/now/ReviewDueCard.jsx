import { Button, Group, Text } from '@mantine/core';
import { Link } from 'react-router-dom';
import { SectionCard } from "../../components/index.js";
import { useLifeUsername } from "../../hooks/useLifeUser.js";
import { useReviewDue } from "../../hooks/useReviewDue.js";

/**
 * A card on Now when one of the signed-in person's review follow-ups is due.
 * It shows no question, no count and no review, and links to the Review tab.
 * It renders nothing on another member's Now.
 */
export function ReviewDueCard() {
  const due = useReviewDue(useLifeUsername());
  if (!due) return null;
  return (
    <section aria-label="Review follow-up">
      <SectionCard title="Review">
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Text>A review follow-up is ready.</Text>
          <Button component={Link} to="/life/review" variant="default" aria-label="Open Review">Open</Button>
        </Group>
      </SectionCard>
    </section>
  );
}
