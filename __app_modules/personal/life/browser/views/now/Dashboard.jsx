import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useMemo, useEffect } from 'react';
import { Stack, Text, Group, SimpleGrid } from '@mantine/core';
import { Link } from 'react-router-dom';
import { IconCircleCheck, IconCircle } from '@tabler/icons-react';
import { Button, DataSlot, dataOutcome, SectionCard, useRetryRegion } from '@/lib/ui';
import { useAlignment } from "../../hooks/useAlignment.js";
import { useLifePlan } from "../../hooks/useLifePlan.js";
import { CadenceIndicator } from "../../widgets/CadenceIndicator.jsx";
import { DriftGauge } from "../../widgets/DriftGauge.jsx";
import { GoalProgressBar } from "../../widgets/GoalProgressBar.jsx";
import { BeliefConfidenceChip } from "../../widgets/BeliefConfidenceChip.jsx";
import { ValueAllocationChart } from "../../widgets/ValueAllocationChart.jsx";
import { TriageSummaryCard } from "./TriageSummaryCard.jsx";
import { ReviewDueCard } from "./ReviewDueCard.jsx";
import { useTriage } from "../../hooks/useTriage.js";
import { PriorityList } from "./PriorityList.jsx";
import { AlignmentShape, DashboardSummaryShape, PriorityListShape } from './NowShapes.jsx';
import getLogger from "../../../../../../frontend/src/lib/logging/Logger.js";

function ChecklistRow({ done, label, to }) {
  const action = done ? {} : { component: Link, to, className: 'life-action ds-touch-target' };
  return (
    <Group gap="var(--ds-space-sm)" {...action}>
      {done ? <IconCircleCheck size={18} color="var(--ds-success)" aria-hidden /> : <IconCircle size={18} color="var(--ds-text-mid)" aria-hidden />}
      <Text fz="var(--ds-type-detail)" c={done ? 'var(--ds-text-mid)' : undefined} td={done ? 'line-through' : undefined}>{label}</Text>
    </Group>
  );
}

function Triage() {
  const { summary, loading, error, refetch } = useTriage();
  return <TriageSummaryCard summary={summary} loading={loading} error={error} onRetry={refetch} />;
}

function ReadFailure({ error, retry }) {
  return <>
    <span>{error}</span>
    <Button density="compact" variant="secondary" onClick={retry}>Retry</Button>
  </>;
}

export function Dashboard() {
  const { enabled } = useLifeFeatures();
  const logger = useMemo(() => getLogger().child({ component: 'life-dashboard' }), []);
  const priorityRead = useAlignment('priorities');
  const summaryRead = useAlignment('dashboard');
  const { hasResult: hasPlan, isEmpty: planIsEmpty, loading: planLoading, revalidating: planRevalidating,
    error: planError, refetch: refetchPlan } = useLifePlan();
  const { regionProps: planRegion, retry: retryPlan } = useRetryRegion(refetchPlan, planLoading || planRevalidating);
  const { regionProps: priorityRegion, retry: retryPriorities } = useRetryRegion(
    priorityRead.refetch, priorityRead.loading,
  );
  const { regionProps: summaryRegion, retry: retrySummary } = useRetryRegion(
    summaryRead.refetch, summaryRead.loading,
  );
  const dashboard = summaryRead.data?.dashboard;
  const stage = dashboard?.stage;
  const completeness = dashboard?.completeness;

  useEffect(() => {
    logger.info('life.dashboard.mounted');
    return () => logger.debug('life.dashboard.unmounted');
  }, [logger]);

  useEffect(() => {
    if (!priorityRead.loading && !summaryRead.loading && !planLoading
      && !priorityRead.error && !summaryRead.error && !planError) {
      logger.info('life.dashboard.loaded', {
        goalCount: dashboard?.goalProgress?.length || 0,
        beliefCount: dashboard?.beliefConfidence?.length || 0,
        hasDrift: !!dashboard?.valueDrift,
        priorityCount: priorityRead.data?.priorities?.length || 0,
        planEmpty: planIsEmpty,
      });
    }
  }, [priorityRead.loading, priorityRead.error, priorityRead.data, summaryRead.loading, summaryRead.error, dashboard, planLoading, planError, planIsEmpty, logger]);

  // An empty plan is a confirmed answer and unlocks onboarding. A cached
  // plan keeps the cards available while a failed refresh is retried.
  const planOutcome = dataOutcome({ data: hasPlan ? planIsEmpty : null, loading: planLoading, error: planError });
  const planStatus = (
    <section aria-label="Life plan" {...planRegion} className={hasPlan && !planError ? 'life-plan-status--quiet' : undefined}>
      <DataSlot componentId="Dashboard" regionId="content" name="life plan" outcome={planOutcome} placeholder={() => <AlignmentShape triage={enabled('triage')} />}
        refused={<ReadFailure error={planError} retry={retryPlan} />} refreshFailed={!!planError}>
        {!planError && <Text role="status" fz="var(--ds-type-detail)" c="var(--ds-text-mid)">
          {planRevalidating ? 'Refreshing life plan…' : 'Life plan loaded.'}
        </Text>}
      </DataSlot>
    </section>
  );
  if (!hasPlan) return <Stack gap="var(--ds-space-md)"><h2>Alignment</h2>{planStatus}</Stack>;

  return (
    <Stack gap="var(--ds-space-md)">
      <h2>Alignment</h2>
      {planStatus}
      {enabled('triage') && <Triage />}

      {planIsEmpty && (
        <SectionCard>
          <Stack gap="var(--ds-space-sm)">
            <h3>You don&apos;t have a life plan yet</h3>
            <Text c="var(--ds-text-mid)">
              Your priorities will appear here once you start a plan.
            </Text>
            <Group gap="var(--ds-space-md)" mt="var(--ds-space-sm)">
              {enabled('coach') && <Link className="life-action" to="/life/coach">Talk to your coach</Link>}
              {enabled('timeline') && <Link className="life-action" to="/life/log">Browse my life log first</Link>}
            </Group>
          </Stack>
        </SectionCard>
      )}

      {!planIsEmpty && stage === 'scaffolding' && completeness && (
        <SectionCard title="Finish setting up">
          <Stack gap="var(--ds-space-sm)">
            {enabled('purpose') && <ChecklistRow done={completeness.hasPurpose} label="Name your purpose" to="/life/plan" />}
            {enabled('values') && <ChecklistRow done={completeness.valueCount >= 2} label="Add a couple of values" to="/life/plan/values" />}
            {enabled('goals') && <ChecklistRow done={completeness.goalCount >= 1} label="Set your first goal" to="/life/plan/goals" />}
          </Stack>
        </SectionCard>
      )}

      {enabled('ceremonies') && dashboard?.cadencePosition && (
        <CadenceIndicator cadencePosition={dashboard.cadencePosition} />
      )}

      <SimpleGrid cols={{ base: 1, sm: enabled('values') && dashboard?.valueDrift ? 2 : 1 }} spacing="var(--ds-space-md)">
        <section aria-label="Priorities" {...priorityRegion}>
          <SectionCard title="Priorities">
            <DataSlot componentId="Dashboard" regionId="PriorityList" name="priorities" outcome={dataOutcome(priorityRead)} placeholder={PriorityListShape}
              refreshFailed={!!priorityRead.error} refused={<ReadFailure error={priorityRead.error} retry={retryPriorities} />}>
              <PriorityList priorities={priorityRead.data?.priorities ?? []} />
            </DataSlot>
          </SectionCard>
        </section>

        <Stack component="section" aria-label="Dashboard summary" {...summaryRegion} className="life-dashboard-summary" gap="var(--ds-space-md)">
          <DataSlot componentId="Dashboard" regionId="DashboardSummary" name="dashboard summary" outcome={dataOutcome(summaryRead)} placeholder={DashboardSummaryShape}
            refreshFailed={!!summaryRead.error} refused={<ReadFailure error={summaryRead.error} retry={retrySummary} />}>
            {enabled('values') && dashboard?.valueDrift && (
              <SectionCard>
                <DriftGauge
                  correlation={dashboard.valueDrift.correlation}
                  status={dashboard.valueDrift.status}
                />
                {dashboard.valueDrift.allocation && (
                  <ValueAllocationChart allocation={dashboard.valueDrift.allocation} />
                )}
              </SectionCard>
            )}
          </DataSlot>
          {!dashboard?.valueDrift && summaryRead.data && !summaryRead.loading && !summaryRead.error && (
            <Text className="life-summary-read-status" role="status" fz="var(--ds-type-detail)" c="var(--ds-text-mid)">Dashboard summary loaded.</Text>
          )}
        </Stack>
      </SimpleGrid>

      {enabled('goals') && dashboard?.goalProgress?.length > 0 && (
        <SectionCard title="Active Goals">
          <Stack gap="var(--ds-space-sm)">
            {dashboard.goalProgress.map(g => (
              <GoalProgressBar key={g.id} name={g.name} state={g.state} progress={g.progress} />
            ))}
          </Stack>
        </SectionCard>
      )}

      {enabled('beliefs') && dashboard?.beliefConfidence?.length > 0 && (
        <SectionCard title="Beliefs">
          <Stack gap="var(--ds-space-sm)">
            {dashboard.beliefConfidence.map(b => (
              <BeliefConfidenceChip key={b.id} belief={b} />
            ))}
          </Stack>
        </SectionCard>
      )}
      {enabled('review') && <ReviewDueCard />}
    </Stack>
  );
}
