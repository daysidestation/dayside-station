import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useMemo, useEffect } from 'react';
import { Stack, Paper, Title, Text, Group, SimpleGrid, Button, Anchor } from '@mantine/core';
import { Link } from 'react-router-dom';
import { IconCircleCheck, IconCircle } from '@tabler/icons-react';
import { useRetryRegion } from '@/lib/ui';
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
import { LoadingState, ErrorState, SectionCard } from "../../components/index.js";
import getLogger from "../../../../../../frontend/src/lib/logging/Logger.js";

function ChecklistRow({ done, label, to }) {
  const action = done ? {} : { component: Link, to, className: 'life-dashboard-link ds-touch-target' };
  return (
    <Group gap="xs" {...action}>
      {done ? <IconCircleCheck size={18} color="var(--mantine-color-teal-5)" aria-hidden /> : <IconCircle size={18} color="var(--mantine-color-dimmed)" aria-hidden />}
      <Text size="sm" c={done ? 'dimmed' : undefined} td={done ? 'line-through' : undefined}>{label}</Text>
    </Group>
  );
}

function Triage() {
  const { summary, loading, error, refetch } = useTriage();
  return <TriageSummaryCard summary={summary} loading={loading} error={error} onRetry={refetch} />;
}

export function Dashboard() {
  const { enabled } = useLifeFeatures();
  const logger = useMemo(() => getLogger().child({ component: 'life-dashboard' }), []);
  const priorityRead = useAlignment('priorities');
  const summaryRead = useAlignment('dashboard');
  const { isEmpty: planIsEmpty, loading: planLoading, revalidating: planRevalidating, error: planError, refetch: refetchPlan } = useLifePlan();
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

  const planBlocked = planLoading || Boolean(planError);
  const planStatus = (
    <section aria-label="Life plan" {...planRegion} className={planBlocked ? undefined : 'life-plan-status--quiet'}>
      {planLoading ? <LoadingState /> : planError
        ? <ErrorState label="Life plan" error={planError} onRetry={retryPlan} />
        : <Text role="status" size="sm" c="dimmed">{planRevalidating ? 'Refreshing life plan…' : 'Life plan loaded.'}</Text>}
    </section>
  );
  if (planBlocked) return <Stack gap="md">{planStatus}</Stack>;

  return (
    <Stack gap="md">
      {planStatus}
      <h2>Alignment</h2>
      {enabled('triage') && <Triage />}
      {enabled('review') && <ReviewDueCard />}

      {planIsEmpty && (
        <SectionCard>
          <Stack gap="sm">
            <Title order={4}>You don&apos;t have a life plan yet</Title>
            <Text c="dimmed">
              Your priorities will appear here once you start a plan.
            </Text>
            <Group gap="md" mt="xs">
              {enabled('coach') && <Button component={Link} to="/life/coach">Talk to your coach</Button>}
              {enabled('timeline') && <Anchor component={Link} to="/life/log" size="sm" c="dimmed">
                Browse my life log first
              </Anchor>}
            </Group>
          </Stack>
        </SectionCard>
      )}

      {!planIsEmpty && stage === 'scaffolding' && completeness && (
        <SectionCard title="Finish setting up">
          <Stack gap="xs">
            {enabled('purpose') && <ChecklistRow done={completeness.hasPurpose} label="Name your purpose" to="/life/plan" />}
            {enabled('values') && <ChecklistRow done={completeness.valueCount >= 2} label="Add a couple of values" to="/life/plan/values" />}
            {enabled('goals') && <ChecklistRow done={completeness.goalCount >= 1} label="Set your first goal" to="/life/plan/goals" />}
          </Stack>
        </SectionCard>
      )}

      {enabled('ceremonies') && dashboard?.cadencePosition && (
        <CadenceIndicator cadencePosition={dashboard.cadencePosition} />
      )}

      <SimpleGrid cols={{ base: 1, sm: enabled('values') && dashboard?.valueDrift ? 2 : 1 }} spacing="md">
        <Paper component="section" aria-label="Priorities" {...priorityRegion} p="md" withBorder>
          <Title order={5} mb="sm">Priorities</Title>
          {priorityRead.loading ? <LoadingState label="priorities" rows={2} /> : priorityRead.error ? (
            <ErrorState label="Priorities" error={priorityRead.error} onRetry={retryPriorities} />
          ) : <PriorityList priorities={priorityRead.data?.priorities ?? []} />}
        </Paper>

        <Stack component="section" aria-label="Dashboard summary" {...summaryRegion} className="life-dashboard-summary" gap="md">
          {summaryRead.loading && <LoadingState label="dashboard summary" rows={2} />}
          {summaryRead.error && <ErrorState label="Dashboard summary" error={summaryRead.error} onRetry={retrySummary} />}
          {enabled('values') && dashboard?.valueDrift && (
            <Paper p="md" withBorder>
              <DriftGauge
                correlation={dashboard.valueDrift.correlation}
                status={dashboard.valueDrift.status}
              />
              {dashboard.valueDrift.allocation && (
                <ValueAllocationChart allocation={dashboard.valueDrift.allocation} />
              )}
            </Paper>
          )}
          {!dashboard?.valueDrift && summaryRead.data && !summaryRead.loading && !summaryRead.error && (
            <Text className="life-summary-read-status" role="status" size="sm" c="dimmed">Dashboard summary loaded.</Text>
          )}
        </Stack>
      </SimpleGrid>

      {enabled('goals') && dashboard?.goalProgress?.length > 0 && (
        <Paper p="md" withBorder>
          <Title order={5} mb="sm">Active Goals</Title>
          <Stack gap="sm">
            {dashboard.goalProgress.map(g => (
              <GoalProgressBar key={g.id} name={g.name} state={g.state} progress={g.progress} />
            ))}
          </Stack>
        </Paper>
      )}

      {enabled('beliefs') && dashboard?.beliefConfidence?.length > 0 && (
        <Paper p="md" withBorder>
          <Title order={5} mb="sm">Beliefs</Title>
          <Stack gap="xs">
            {dashboard.beliefConfidence.map(b => (
              <BeliefConfidenceChip key={b.id} belief={b} />
            ))}
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}
