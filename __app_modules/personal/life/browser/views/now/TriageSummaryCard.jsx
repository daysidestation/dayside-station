import { useEffect, useMemo, useState } from 'react';
import { Group, Text } from '@mantine/core';
import { Link } from 'react-router-dom';
import { IconAlertCircle } from '@tabler/icons-react';
import { Button, DataSlot, dataOutcome, SectionCard, UiIcon, useRetryRegion } from '@/lib/ui';
import { TriageSummaryShape } from './NowShapes.jsx';
import getLogger from "../../../../../../frontend/src/lib/logging/Logger.js";

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * Compact head-of-dashboard card. Counts as the content, one action. Renders nothing
 * for a user who is not enrolled. `summary` is the /api/v1/triage/summary body.
 */
export function TriageSummaryCard({ summary, loading = false, error = null, onRetry = null }) {
  const logger = useMemo(() => getLogger().child({ component: 'triage-summary-card' }), []);
  const enrolled = summary?.enrolled === true;
  const [requestedRetry, setRequestedRetry] = useState(false);
  const { regionProps, retry } = useRetryRegion(() => {
    setRequestedRetry(true);
    return onRetry?.();
  }, loading);
  useEffect(() => {
    if (enrolled) logger.debug('life.triage.card.shown', { mode: summary.mode, mailbox: summary.mailbox });
  }, [enrolled, summary?.mode, summary?.mailbox, logger]);

  const outcome = dataOutcome({ data: summary, loading, error, isEmpty: value => !value.enrolled });
  if (outcome === 'empty' && !requestedRetry) return null;
  return (
    <section aria-label="Triage summary" {...regionProps}>
      <DataSlot componentId="TriageSummaryCard" regionId="TriageSummary" name="triage summary" outcome={outcome} placeholder={TriageSummaryShape} refreshFailed={!!error}
        empty={<Text role="status" fz="var(--ds-type-detail)" c="var(--ds-text-mid)">Triage is not set up for this member.</Text>}
        refused={<Group gap="var(--ds-space-sm)">
          <IconAlertCircle size={16} color="var(--ds-text-mid)" />
          <Text fz="var(--ds-type-detail)" c="var(--ds-text-mid)">{summary ? 'Couldn’t refresh triage.' : 'Triage unavailable'}</Text>
          {onRetry && <Button variant="plain" density="compact" onClick={retry}>retry</Button>}
        </Group>}>
        <SummaryContent summary={summary} logger={logger} />
      </DataSlot>
    </section>
  );
}

function SummaryContent({ summary, logger }) {
  const open = summary.open ?? {};
  const pre = summary.preDone ?? {};
  const drafted = summary.draftsReady ?? 0;
  // Dry-run cards are counted in wouldHave, not as calls to make (the backend excludes them).
  const needCall = (open.unsure ?? 0) + (open.todo ?? 0) + Math.max(0, (open.reply ?? 0) - drafted);
  const dry = summary.mode === 'dryRun';
  const reconnect = summary.mailbox === 'reconnect_needed';
  const total = needCall + drafted;
  const icon = (name, color) => <UiIcon name={name} color={color} />;

  const parts = [];
  if (dry) {
    const w = summary.wouldHave ?? {};
    parts.push({ key: 'dry', icon: icon('check', 'var(--ds-text-mid)'), text: `Dry run: would have archived ${w.archived ?? 0} · closed ${w.closed ?? 0}` });
  } else {
    parts.push({ key: 'archived', icon: icon('check', 'var(--ds-success)'), text: `${plural(pre.archived ?? 0, 'email', 'emails')} archived` });
    parts.push({ key: 'closed', icon: icon('check', 'var(--ds-success)'), text: plural(pre.closed ?? 0, 'stale todo', 'stale todos') });
  }
  parts.push({ key: 'call', icon: icon('circleFilled', 'var(--ds-warning)'), text: `${needCall} need your call` });
  parts.push({ key: 'drafted', icon: icon('edit', 'var(--ds-text-mid)'), text: `${plural(drafted, 'reply', 'replies')} drafted` });

  return (
    <SectionCard title="Triage">
      <Group justify="space-between" align="center" wrap="wrap" gap="var(--ds-space-sm)">
        <Group gap="var(--ds-space-md)" wrap="wrap">
          {parts.map((p) => (
            <Group key={p.key} gap="var(--ds-space-sm)" wrap="nowrap">{p.icon}<Text fz="var(--ds-type-detail)">{p.text}</Text></Group>
          ))}
        </Group>
        <Link to="/life/now/triage" className="life-action ds-touch-target"
          onClick={() => logger.info('life.triage.card.start', { open: total })}>Start triage →</Link>
      </Group>
      {reconnect && <Text fz="var(--ds-type-detail)" c="var(--ds-danger)" mt="var(--ds-space-sm)">Reconnect {summary.mailboxName || 'your mailbox'}: mail can&apos;t be archived until it is reconnected.</Text>}
    </SectionCard>
  );
}

export default TriageSummaryCard;
