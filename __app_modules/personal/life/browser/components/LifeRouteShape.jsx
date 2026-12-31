import { matchPath, useLocation } from 'react-router-dom';
import { Skeleton, SkeletonText } from '@/lib/ui';
import { canCapture, landingPages, moduleForPath, useLifeFeatures } from '../hooks/useLifeFeatures.js';
import { LifePage } from './LifePage.jsx';
import { NowShape, LatelyShape, TriageSessionShape, DashboardShape } from '../views/now/NowShapes.jsx';
import { LogShape } from '../views/log/LogShapes.jsx';
import { StoryShape, AtlasShape } from '../views/story/StoryShapes.jsx';
import { PlanContextShape } from '../views/direction/PlanContextShape.jsx';
import { GoalsShape, GoalDetailShape, ValuesShape, PurposeShape, BeliefsShape, QualitiesShape, CeremonyConfigShape } from '../views/plan/PlanShapes.jsx';
import { CeremonyFlowShape } from '../views/ceremony/CeremonyFlowShape.jsx';

const planBodies = {
  goals: GoalsShape, purpose: PurposeShape, beliefs: BeliefsShape, values: ValuesShape,
  qualities: QualitiesShape, ceremonies: CeremonyConfigShape,
};

function WorkbookShape({ title }) {
  return <div className="life-direction" aria-hidden="true">
    <header><h2>{title}</h2><Skeleton width="10ch" height="var(--ds-control-compact-height)" /></header>
    <div className="life-direction__spread" data-aside>
      <div className="life-direction__form">
        <div><SkeletonText width="36%" /><Skeleton height="var(--ds-control-touch-target)" /></div>
        <div><SkeletonText width="56%" /><Skeleton height="5lh" /></div>
        <div><SkeletonText width="42%" /><Skeleton height="3lh" /></div>
      </div>
      <aside><PlanContextShape /></aside>
    </div>
  </div>;
}

function CoachShape() {
  return <div className="life-ask" aria-hidden="true">
    <aside className="life-ask-subjects">
      <h2>Ask</h2><p><SkeletonText width="75%" /></p>
      <div>{Array.from({ length: 6 }, (_, i) =>
        <Skeleton key={i} height="var(--ds-control-compact-height)" />)}</div>
    </aside>
    <div className="coach-chat__starters">
      <h3><SkeletonText width="65%" /></h3>
      {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} height="var(--ds-control-touch-target)" />)}
    </div>
  </div>;
}

// Only the member lookup and lazy imports wait here. Once the view mounts,
// its own slots keep the controls usable while individual reads settle.
export function LifeRouteShape() {
  const { pathname, state } = useLocation();
  const { enabled, modules } = useLifeFeatures();
  const page = moduleForPath(pathname);
  const active = modules.find(item => item.id === page);
  const section = landingPages[page]?.find(item => matchPath(item.href, pathname))?.id;
  if (page === 'now') return <NowShape section={section} capture={canCapture(enabled)}
    triage={enabled('triage')} focus={enabled('focus') && enabled('goals')} />;
  if (page === 'lately') return <LatelyShape section={section} days={state?.lately?.days === 30 ? 30 : 7}
    timeline={enabled('timeline')} photos={enabled('photos')} review={enabled('review')} capture={canCapture(enabled)} />;
  if (page === 'triage') return <TriageSessionShape />;
  if (page === 'alignment') return <DashboardShape triage={enabled('triage')} />;
  if (page === 'story') return <StoryShape />;
  if (page === 'atlas') return <AtlasShape />;
  if (page === 'coach') return <CoachShape />;
  if (active?.group === 'log') {
    const scope = matchPath('/life/log/category/:category', pathname) ? 'category'
      : matchPath('/life/log/:date', pathname) ? 'day' : state?.logView?.scope;
    return <LogShape page={page} scope={scope} map={enabled('map')} standalone={scope === 'day' && !matchPath('/life/log', pathname)} />;
  }
  const ceremony = matchPath('/life/ceremony/:type', pathname);
  if (ceremony) return <CeremonyFlowShape type={ceremony.params.type} goals={enabled('goals')} />;
  const detail = matchPath('/life/plan/goals/:goalId', pathname);
  const Body = detail ? GoalDetailShape : planBodies[page];
  if (Body) return <div aria-hidden="true">
    <LifePage title={detail ? <SkeletonText width="14ch" /> : active?.label} scrollReady={false}>
      <Body />
    </LifePage>
  </div>;
  return <WorkbookShape title={active?.label} />;
}
