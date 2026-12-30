import { Group, Stack } from '@mantine/core';
import { SectionCard, Skeleton, SkeletonText } from '@/lib/ui';
import { DailyRowsShape } from '../log/LogShapes.jsx';
import './Now.scss';
import './Lately.scss';

export const NOW_TITLES = { today: 'Now', inbox: 'Inbox decisions', todos: 'To-do decisions', focus: 'Today’s goals' };
export const LATELY_TITLES = { overview: 'Lately', days: 'Recent days', photos: 'Recent photos', reflections: 'Reflections' };
export const PREVIEW = 3;
const compact = 'var(--ds-control-compact-height)';
const touch = 'var(--ds-control-touch-target)';
const gap = 'var(--ds-space-sm)';

export function DecisionListShape({ count = 6, title }) {
  return <section aria-hidden="true">
    <div className="life-row">
      {title && <h4>{title}</h4>}
      <small><SkeletonText width="8ch" /></small>
    </div>
    {Array.from({ length: count }, (_, i) => <div key={i} className="life-decision">
      <span>
        <span><SkeletonText width="72%" /></span>
        <small><SkeletonText width="45%" /></small>
      </span>
      <Skeleton height="1em" width="1em" />
    </div>)}
  </section>;
}

export function QueueShape() {
  return <div className="life-now-queue" aria-hidden="true">
    <div className="life-now-lists">
      <DecisionListShape title={NOW_TITLES.inbox} count={PREVIEW} />
      <DecisionListShape title={NOW_TITLES.todos} count={PREVIEW} />
    </div>
    <div className="life-now-run">
      <div className="life-row">
        <small><SkeletonText width="75%" /></small>
        <Skeleton width="10ch" height={compact} />
      </div>
      <small><SkeletonText width="40%" /></small>
    </div>
  </div>;
}

export function GoalReadingShape() {
  return <div aria-hidden="true">
    <small><SkeletonText width="44%" /></small>
    <div className="life-meter">
      <Skeleton height=".4em" />
      <SkeletonText width="3ch" />
    </div>
  </div>;
}

export function FocusGoalsShape({ count = 2 }) {
  return <div aria-hidden="true">
    {Array.from({ length: count }, (_, i) => <div className="life-focus-item" key={i}>
      <div className="life-focus-goal">
        <span><SkeletonText width="54%" /></span>
        <GoalReadingShape />
      </div>
    </div>)}
  </div>;
}

function HeaderShape({ title, capture }) {
  return <header className="life-row">
    <h2>{title}</h2>
    {capture && <Skeleton height={compact} width="10ch" />}
  </header>;
}

export function NowShape({ section = 'today', triage = true, focus = true, capture = true }) {
  if (section === 'triage') return <TriageSessionShape />;
  return <div className="life-now" aria-hidden="true">
    <HeaderShape title={NOW_TITLES[section]} capture={capture} />
    {triage && section === 'today' && <section className="life-now-queue">
      <div className="life-row"><h3>Triage</h3><Skeleton height={compact} width="11ch" /></div>
      <QueueShape />
    </section>}
    {triage && (section === 'inbox' || section === 'todos') && <section className="life-now-queue"><DecisionListShape /></section>}
    {focus && (section === 'today' || section === 'focus') && <section className="life-focus">
      <div className="life-row"><h3>In focus</h3><Skeleton height="1em" width="11ch" /></div>
      <FocusGoalsShape />
    </section>}
  </div>;
}

export function RecentImagesShape({ count = 4 }) {
  return <div className="life-negative-strip" aria-hidden="true">
    {Array.from({ length: count }, (_, i) => <Skeleton key={i} style={{ aspectRatio: '1' }} />)}
  </div>;
}

export function LatelyShape({ section = 'overview', days = 7, timeline = true, photos = true, capture = true, review = true }) {
  const overview = section === 'overview';
  const showDays = timeline && (overview || section === 'days');
  return <div className="life-lately" aria-hidden="true">
    <HeaderShape title={LATELY_TITLES[section]} capture={capture} />
    <div className="life-row life-lookback">
      <h3><SkeletonText width="17ch" /></h3>
      <div className="life-lookback-controls">
        <Skeleton height={compact} width="12ch" />
        <Skeleton height={compact} width={touch} />
        <Skeleton height={compact} width={touch} />
      </div>
      {(showDays || (overview && review)) && <div className="life-lookback-links">
        {showDays && <div className="life-action"><SkeletonText width="13ch" /></div>}
        {overview && review && <div className="life-action"><SkeletonText width="16ch" /></div>}
      </div>}
    </div>
    <div className="life-edition">
      {showDays && <section className="life-recent-days">
        <DailyRowsShape count={days} />
      </section>}
      {photos && overview && <aside><section>
        <div className="life-row"><h3>Photos</h3><Skeleton height="1em" width="6ch" /></div>
        <RecentImagesShape />
      </section></aside>}
      {photos && section === 'photos' && <section>
        <div className="life-row"><SkeletonText width="7ch" /></div>
        <RecentImagesShape count={12} />
      </section>}
      {section === 'reflections' && <section>{['52%', '34%', '45%'].map(width =>
        <div key={width} className="life-action life-shortcut"><SkeletonText width={width} /></div>)}</section>}
    </div>
  </div>;
}

export function TriageCardShape() {
  return <div className="life-triage__progress" aria-hidden="true">
    <div className="life-triage__steps">
      {Array.from({ length: 4 }, (_, i) =>
        <div className="life-triage__step" key={i}><SkeletonText width="62%" center /></div>)}
    </div>
    <div className="life-triage__bar-row">
      <div className="life-triage__bar"><Skeleton height=".4em" /></div>
      <div className="life-triage__count"><SkeletonText width="6ch" /></div>
    </div>
    <article className="life-triage__card">
      <div className="life-triage__head">
        <div className="life-triage__meta"><SkeletonText width="44%" /></div>
        <div className="life-triage__title"><SkeletonText width="73%" /></div>
        <div className="life-triage__snippet"><SkeletonText /><SkeletonText width="61%" /></div>
      </div>
      <div className="life-triage__choices">
        {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} height={touch} className="life-triage__choice" />)}
      </div>
      <div className="life-triage__answer-row">
        <Skeleton height={compact} className="life-triage__answer-input" />
        <Skeleton height={compact} width={compact} />
      </div>
    </article>
  </div>;
}

export function TriageSessionShape() {
  return <section className="life-triage" aria-hidden="true">
    <Group justify="space-between" wrap="nowrap">
      <div><h2>Triage</h2><small><SkeletonText width="12ch" /></small></div>
      <Skeleton width="9ch" height="1em" />
    </Group>
    <TriageCardShape />
  </section>;
}

export function ActionLogShape({ count = 3 }) {
  return <ul className="life-triage__log" aria-hidden="true">
    {Array.from({ length: count }, (_, i) => <li key={i} className="life-triage__log-row">
      <div className="life-triage__log-text">
        <div className="life-triage__log-meta"><Skeleton width="4ch" height=".8em" /><SkeletonText width="8ch" /></div>
        <div className="life-triage__log-title"><SkeletonText width="70%" /></div>
      </div>
      <Skeleton width="5ch" height="1em" />
    </li>)}
  </ul>;
}

export function ReviewDueShape() {
  return <SectionCard title="Review" aria-hidden="true">
    <Group justify="space-between" gap={gap} mih={touch}>
      <Skeleton width="55%" height="1em" /><Skeleton width="5ch" height="1em" />
    </Group>
  </SectionCard>;
}

export function TriageSummaryShape() {
  return <SectionCard title="Triage" aria-hidden="true">
    <Group justify="space-between" gap={gap}>
      <Group gap="var(--ds-space-md)">
        {['16ch', '13ch', '15ch', '14ch'].map(width => <Skeleton key={width} width={width} height="1em" />)}
      </Group>
      <Skeleton height={touch} width="11ch" />
    </Group>
  </SectionCard>;
}

export function PriorityListShape({ count = 3 }) {
  return <Stack gap={gap} aria-hidden="true">
    {Array.from({ length: count }, (_, i) => <Group key={i} className="life-priority" gap={gap} wrap="nowrap" mih={touch}>
      <Skeleton circle height="1.2em" />
      <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
        <SkeletonText width="78%" /><SkeletonText width="44%" />
      </Stack>
      <Skeleton width="6ch" height="1.2em" radius="xl" />
      <Skeleton width="1em" height="1em" />
    </Group>)}
  </Stack>;
}

export function DashboardSummaryShape({ count = 2 }) {
  return <SectionCard title="Active Goals" aria-hidden="true">
    <Stack gap={gap}>
      {Array.from({ length: count }, (_, i) => <div key={i}>
        <div className="life-meter"><SkeletonText width="68%" /><SkeletonText width="3ch" /></div>
        <Skeleton height=".4em" />
      </div>)}
    </Stack>
  </SectionCard>;
}

export function AlignmentShape({ triage = true }) {
  return <Stack gap="var(--ds-space-md)" aria-hidden="true">
    {triage && <TriageSummaryShape />}
    <SectionCard title="Priorities"><PriorityListShape /></SectionCard>
    <DashboardSummaryShape />
  </Stack>;
}

export function DashboardShape({ triage }) {
  return <Stack gap="var(--ds-space-md)" aria-hidden="true">
    <h2>Alignment</h2>
    <AlignmentShape triage={triage} />
  </Stack>;
}
