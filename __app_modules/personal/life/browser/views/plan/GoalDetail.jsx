import { Stack, Text, Group, Progress, Timeline, Select } from '@mantine/core';
import { useLayoutEffect, useRef, useState } from 'react';
import { IconFlag, IconHistory } from '@tabler/icons-react';
import { Button, Callout, SkeletonText, SubmitButton } from '@/lib/ui';
import { useGoalDetail } from "../../hooks/useLifePlan.js";
import { Link, useInRouterContext } from 'react-router-dom';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { ReadingSlot, CheckIn, TrackingEditor, useGoalDay, useGoalReadings } from './GoalTracking.jsx';
import { goalReading } from './goalTracking.js';
import { PlanReadSlot } from './PlanReadSlot.jsx';
import { GoalDetailShape } from './PlanShapes.jsx';
import './Plan.scss';
import { LifePage } from "../../components/index.js";
import { formatDate, humanize } from "../../lib/format.js";

function formatHistoryDate(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return formatDate(value);
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function TrackingSummaryShape() {
  return <div aria-hidden="true">
    <h3><SkeletonText width="36%" /></h3>
    <p><SkeletonText width="56%" /></p>
  </div>;
}

function TrackingSummary({ goal, updateTracking }) {
  const [editing, setEditing] = useState(false);
  const today = useGoalDay();
  const sources = useGoalReadings([goal], today);
  const reading = goalReading(goal, sources, today);
  return <section className="life-plan__entry">
    <ReadingSlot feed={sources[goal.tracking.source]} placeholder={TrackingSummaryShape}>
      <h3>{reading.label}</h3>
      <p>{reading.detail}</p>
    </ReadingSlot>
    <Group>
      <CheckIn goal={goal} today={today} updateTracking={updateTracking} />
      <Button variant="plain" density="compact" onClick={() => setEditing(true)}>Edit tracking</Button>
    </Group>
    {editing && <TrackingEditor goal={goal} updateTracking={updateTracking} close={() => setEditing(false)} />}
  </section>;
}

export function GoalDetail({ goalId, username }) {
  const routed = useInRouterContext();
  const { enabled } = useLifeFeatures();
  const { goal, hasResult, loading, error, refetch, transitionGoal, updateTracking } = useGoalDetail(goalId, username);
  const [transitionState, setTransitionState] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const headingRef = useRef(null);
  const transitionFocused = useRef(false);
  const focusHeadingAfterTransition = useRef(false);

  useLayoutEffect(() => {
    if (!focusHeadingAfterTransition.current) return;
    focusHeadingAfterTransition.current = false;
    headingRef.current?.focus();
  });

  const transitions = goal?.validTransitions || [];
  const selectedTransition = transitions.includes(transitionState) ? transitionState : null;
  const canTransition = Boolean(selectedTransition) && !submitting;
  const handleTransition = async () => {
    if (!canTransition) return;
    const wasFocused = transitionFocused.current;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const updatedGoal = await transitionGoal(goalId, selectedTransition, 'Manual transition');
      setTransitionState(null);
      if (wasFocused && updatedGoal?.validTransitions?.length === 0) {
        focusHeadingAfterTransition.current = true;
      }
    } catch (err) {
      setSubmitError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const content = goal && (
    <div className="life-plan">
      <p className="life-muted">{[
        humanize(goal.state), goal.deadline && 'Due ' + formatDate(goal.deadline),
        !goal.tracking && goal.progress != null && Math.round(goal.progress * 100) + '% complete',
      ].filter(Boolean).join(' · ')}</p>
      {goal.tracking && <TrackingSummary goal={goal} updateTracking={updateTracking} />}
      {goal.why && (
        <section className="life-plan__entry">
          <h3>Why</h3>
          <Text size="sm">{goal.why}</Text>
        </section>
      )}

      {goal.metrics?.length > 0 && (
        <section className="life-plan__entry">
          <h3>Metrics</h3>
          <Stack gap="xs">
            {goal.metrics.map((m, i) => (
              <Stack key={i} gap={2}>
                <Group justify="space-between">
                  <Text size="sm">{m.name}</Text>
                  <Text size="sm" className="life-muted">{m.current}/{m.target} {m.unit}</Text>
                </Group>
                <Progress
                  aria-label={m.name}
                  value={m.target > 0 ? Math.min((m.current / m.target) * 100, 100) : 0}
                  color="var(--ds-accent)"
                  size="xs"
                />
              </Stack>
            ))}
          </Stack>
        </section>
      )}

      {goal.milestones?.length > 0 && (
        <section className="life-plan__entry">
          <h3>Milestones</h3>
          <Timeline bulletSize={20}>
            {goal.milestones.map((m, i) => (
              <Timeline.Item
                key={i}
                active={Boolean(m.completed)}
                bullet={<IconFlag size={12} />}
                title={m.name}
                color={m.completed ? 'var(--ds-success)' : 'var(--ds-text-mid)'}
              >
                <Text size="sm" className="life-muted">
                  {m.completed ? `Completed: ${formatDate(m.completed_date) || 'yes'}` : formatDate(m.target_date) || 'No date'}
                </Text>
              </Timeline.Item>
            ))}
          </Timeline>
        </section>
      )}

      {goal.dependencies?.length > 0 && (
        <section className="life-plan__entry">
          <h3>Dependencies</h3>
          <Group gap="xs">
            {goal.dependencies.map((d, i) => (
              <p key={i}>
                {humanize(d.type)}: {humanize(d.target_id)}
              </p>
            ))}
          </Group>
        </section>
      )}

      {goal.state_history?.length > 0 && (
        <section className="life-plan__entry">
          <h3>State History</h3>
          <Timeline bulletSize={20}>
            {goal.state_history.slice().reverse().map((h, i) => (
              <Timeline.Item
                key={i}
                bullet={<IconHistory size={12} />}
                title={`${h.from} → ${h.to}`}
              >
                <Text size="sm" className="life-muted">{h.reason} — {formatHistoryDate(h.timestamp)}</Text>
              </Timeline.Item>
            ))}
          </Timeline>
        </section>
      )}

      {transitions.length > 0 && (
        <section className="life-plan__entry">
          <Group align="end">
            <Select
              label="New state"
              disabled={submitting}
              data={transitions.map(s => ({ value: s, label: s }))}
              value={selectedTransition}
              onChange={setTransitionState}
              size="md"
            />
            <SubmitButton density="compact" type="button" disabled={!canTransition} pending={submitting}
              onFocus={() => { transitionFocused.current = true; }}
              onBlur={() => { transitionFocused.current = false; }} onClick={handleTransition}>
              Transition
            </SubmitButton>
          </Group>
          {submitError && <Callout tone="danger"><strong>Transition failed</strong> {submitError}</Callout>}
        </section>
      )}

      {goal.retrospective && (
        <section className="life-plan__entry">
          <h3>Retrospective</h3>
          <Text size="sm">{goal.retrospective}</Text>
        </section>
      )}
    </div>
  );

  return (
    <LifePage title={goal?.name || 'Goal'} titleRef={headingRef} scrollReady={hasResult}
      actions={routed && enabled('goals') && <Link className="life-action" to="/life/plan/goals">All goals</Link>}>
      <PlanReadSlot componentId="GoalDetail" regionId="GoalDetail" label="Goal" data={hasResult ? goal ?? [] : null} loading={loading}
        error={error} refetch={refetch} placeholder={GoalDetailShape} empty={<Text c="dimmed">Goal not found</Text>}>
        {content}
      </PlanReadSlot>
    </LifePage>
  );
}
