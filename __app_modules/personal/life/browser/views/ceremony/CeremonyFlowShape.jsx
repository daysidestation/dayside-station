import { Skeleton, SkeletonText } from '@/lib/ui';
import { CeremonyFrame, CEREMONY_STEPS } from './CeremonyFrame.jsx';

function OpeningStep({ type, goals, count }) {
  if (type === 'season_alignment' || type === 'era_vision') {
    return <>
      {type === 'era_vision' ? <blockquote><SkeletonText width="78%" /></blockquote> :
        <ul>{Array.from({ length: count }, (_, index) => <li key={index}><SkeletonText width="66%" /></li>)}</ul>}
      <div className="life-ceremony__prompt">
        <SkeletonText width="75%" />
        <Skeleton height="calc(4lh + 2 * var(--ds-space-md))" />
      </div>
    </>;
  }
  if (type === 'phase_review' || type === 'unit_capture') {
    return <>
      {type === 'unit_capture' && <div className="life-ceremony__context">
        <small><SkeletonText width="24%" /></small>
        <SkeletonText width="65%" />
      </div>}
      <strong><SkeletonText width="36%" /></strong>
      <small><SkeletonText width="64%" /></small>
      {type === 'phase_review' && <div className="life-ceremony__context"><SkeletonText width="30%" /></div>}
    </>;
  }
  return <>
    <strong><SkeletonText width="28%" /></strong>
    {goals && Array.from({ length: count }, (_, index) => (
      <div key={index} className="life-ceremony__context">
        <div className="life-row"><SkeletonText width="64%" /><Skeleton height="1em" width="7ch" /></div>
        {type === 'cycle_retro' && <Skeleton height="0.4em" />}
      </div>
    ))}
  </>;
}

export function CeremonyStepShape({ type = 'unit_intention', goals = true, count = 2 }) {
  return <div className="life-ceremony__body" aria-hidden="true">
    <fieldset disabled>
      <OpeningStep type={type} goals={goals} count={count} />
    </fieldset>
    <div className="life-ceremony__controls">
      <Skeleton width="9ch" height="var(--ds-control-compact-height)" />
      <Skeleton width="9ch" height="var(--ds-control-compact-height)" />
    </div>
  </div>;
}

export function CeremonyFlowShape({ type = 'unit_intention', ...props }) {
  const steps = Object.hasOwn(CEREMONY_STEPS, type) ? CEREMONY_STEPS[type] : null;
  return <CeremonyFrame type={type} steps={steps} hidden>
    <CeremonyStepShape type={type} {...props} />
  </CeremonyFrame>;
}
