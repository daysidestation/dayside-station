import { Badge, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { Skeleton, SkeletonText } from '@/lib/ui';
import { DashboardCard } from './_shared/DashboardCard.jsx';
import './FitnessNutritionWidget/FitnessNutritionWidget.scss';
import './FitnessUpNextWidget/FitnessUpNextWidget.scss';
import './FitnessCoachWidget/FitnessCoachWidget.scss';
import './FitnessSessionsWidget/FitnessSessionsWidget.scss';
import './FitnessCalendarWidget/FitnessCalendarWidget.scss';
import './FitnessLongitudinalWidget/FitnessLongitudinalWidget.scss';
import './FitnessSuggestionsWidget/FitnessSuggestionsWidget.scss';

// The shape each home widget holds until its data arrives, declared in the manifest.
// Each uses its widget's own elements and classes, so the widget's styles size it.

const cells = (count, draw) => Array.from({ length: count }, (_, i) => draw(i));

export function WeightShape() {
  return <DashboardCard aria-hidden="true" title="Weight" className="dashboard-card--weight">
    <Stack gap={4} align="center">
      <Title order={2} className="dashboard-stat-value"><SkeletonText width="4ch" /></Title>
      <Text size="sm" c="dimmed">lbs</Text>
      <Badge color="gray" variant="light" size="lg"><SkeletonText width="9ch" /></Badge>
      <Text size="xs" c="dimmed"><SkeletonText width="11ch" /></Text>
    </Stack>
  </DashboardCard>;
}

export function NutritionShape({ count = 7 }) {
  return <DashboardCard aria-hidden="true" title="Nutrition (cal)" className="dashboard-card--nutrition">
    <Stack gap={4}>{cells(count, i => <Group key={i} justify="space-between" className="nutrition-row" wrap="nowrap">
      <Text component="div" size="xs" w={70}><SkeletonText width="80%" /></Text>
      <Text component="div" size="sm" fw={600} w={55}><SkeletonText width="80%" /></Text>
      <Group gap={4} style={{ flex: 1 }} justify="flex-end" wrap="nowrap">
        {cells(3, n => <Badge key={n} variant="light" size="xs" color="gray"><SkeletonText width="3ch" /></Badge>)}
      </Group>
    </Group>)}</Stack>
  </DashboardCard>;
}

export function UpNextShape() {
  return <DashboardCard aria-hidden="true" className="dashboard-card--upnext">
    <Group gap="md" wrap="nowrap" align="flex-start">
      <div className="content-thumbnail"><Skeleton width="100%" height="100%" radius="sm" /></div>
      <Stack gap="xs" style={{ flex: 1 }}>
        <Text component="div" size="xs"><SkeletonText width="40%" /></Text>
        <Title order={3}><SkeletonText width="75%" /></Title>
        <Group gap="xs"><Badge variant="light" color="gray"><SkeletonText width="5ch" /></Badge></Group>
        <div className="dashboard-play-btn"><Text component="div" fw={700} size="lg"><SkeletonText width="4ch" /></Text></div>
      </Stack>
    </Group>
  </DashboardCard>;
}

export function CoachShape() {
  return <DashboardCard aria-hidden="true" className="dashboard-card--coach">
    <div className="coach-briefing"><Text component="div" size="md" lh={1.5}>
      <SkeletonText /><SkeletonText width="94%" /><SkeletonText width="60%" />
    </Text></div>
    <Stack gap="xs" mt="md">{cells(2, i => <Paper key={i} className="coach-cta" p="sm" radius="sm">
      <Text component="div" size="sm"><SkeletonText width={i ? '55%' : '70%'} /></Text>
    </Paper>)}</Stack>
  </DashboardCard>;
}

export function SessionsShape({ count = 6 }) {
  return <DashboardCard aria-hidden="true" title={null} className="dashboard-card--workouts screen-surface">
    <Stack gap={4}><div>
      <Text component="div" size="xs" fw={600} className="session-date-header"><SkeletonText width="8ch" /></Text>
      {cells(count, i => <div key={i} className="session-row session-row--skeleton">
        <div className="session-row__top">
          <Skeleton className="session-poster" radius="sm" />
          <div className="session-row__info">
            <div className="session-row__title-line">
              <Text component="div" size="xs"><SkeletonText width="35%" /></Text>
              <Text component="div" size="sm"><SkeletonText width={i % 2 ? '55%' : '70%'} /></Text>
            </div>
            <div className="session-row__participants"><Text component="div" size="sm" w="45%"><SkeletonText /></Text></div>
            <div className="session-row__meta"><Text component="div" size="xs" w="40%"><SkeletonText /></Text></div>
          </div>
        </div>
      </div>)}
    </div></Stack>
  </DashboardCard>;
}

export function CalendarShape() {
  return <div aria-hidden="true" className="fitness-calendar">
    <div className="fitness-calendar__labels">{cells(7, i => <div key={i} className="fitness-calendar__label">{'\u00a0'}</div>)}</div>
    <div className="fitness-calendar__body">
      <div className="fitness-calendar__months">{cells(13, i => <div key={i} className="fitness-calendar__month-label">{'\u00a0'}</div>)}</div>
      <div className="fitness-calendar__grid">{cells(91, i => <div key={i} className="fitness-calendar__cell">
        <Skeleton width="100%" height="100%" radius="xs" animate={false} /></div>)}</div>
    </div>
  </div>;
}

const Bars = ({ title, count, series }) => <div className="longitudinal-panel">
  <div className="longitudinal-panel__header">{title}</div>
  <div className="longitudinal-panel__labels"><div className="sparkline-row__label" />
    {cells(count, i => <div key={i} className="longitudinal-panel__col-label">{'\u00a0'}</div>)}</div>
  {series.map(([label, centered]) => <div key={label} className={'sparkline-row' + (centered ? ' sparkline-row--center-zero' : '')}>
    <div className="sparkline-row__label">{label}</div>
    <div className="sparkline-row__bars"><Skeleton width="100%" height="45%" radius="xs" /></div>
  </div>)}
</div>;

export function LongitudinalShape() {
  return <div aria-hidden="true" className="longitudinal-widget">
    <Bars title="PAST 30 DAYS" count={30} series={[['Exercise Min'], ['Cals Burned'], ['Steps'], ['Protein (g)'], ['Cal +/\u2212', true]]} />
    <Bars title="PAST 6 MONTHS" count={26} series={[['Weight'], ['Wt Cal +/\u2212', true], ['Exer Cal/wk'], ['Avg HR']]} />
  </div>;
}

export function SuggestionsShape({ count = 8 }) {
  return <div aria-hidden="true" className="suggestions-grid">{cells(count, i => <div key={i} className="suggestion-card suggestion-card--skeleton">
    <div className="suggestion-card__image"><Skeleton width="100%" height="100%" radius={0} /></div>
    <div className="suggestion-card__body"><div className="suggestion-card__body-text">
      <div className="suggestion-card__title-desc"><SkeletonText width="80%" /><SkeletonText /><SkeletonText width="60%" /></div>
    </div></div>
  </div>)}</div>;
}
