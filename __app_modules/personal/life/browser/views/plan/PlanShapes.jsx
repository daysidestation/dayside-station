import { Skeleton, SkeletonText } from '@/lib/ui';
import './Plan.scss';
import './GoalTracking.scss';

export function PurposeShape() {
  return <div className="life-plan" aria-hidden="true">
    <p className="life-plan__statement"><SkeletonText width="85%" /><SkeletonText width="60%" /></p>
    <p className="life-plan__note"><SkeletonText width="20ch" /></p>
  </div>;
}

export function ValuesShape({ count = 4 }) {
  return <div className="life-plan" aria-hidden="true">
    {Array.from({ length: count }, (_, index) => (
      <section key={index} className="life-plan__entry life-plan__row">
        <span className="life-plan__rank"><SkeletonText /></span>
        <div className="life-plan__name">
          <strong><SkeletonText width="40%" /></strong>
          <p><SkeletonText width="85%" /></p>
        </div>
        <div className="life-plan__tools">
          <Skeleton height="1.25em" width="1.25em" /><Skeleton height="1.25em" width="1.25em" />
        </div>
      </section>
    ))}
  </div>;
}

export function QualitiesShape({ count = 4 }) {
  return <div className="life-plan" aria-hidden="true">
    {Array.from({ length: count }, (_, index) => (
      <section key={index} className="life-plan__entry">
        <div className="life-plan__summary"><strong><SkeletonText width="36%" /></strong></div>
        {index === 0 && <>
          <h3><SkeletonText width="25%" /></h3>
          <ul><li><SkeletonText width="80%" /></li><li><SkeletonText width="65%" /></li></ul>
        </>}
      </section>
    ))}
  </div>;
}

function MeasureShape() {
  return <div className="life-plan__measure">
    <small><SkeletonText width="72%" /></small>
    <Skeleton height="0.4em" />
  </div>;
}

export function BeliefsShape({ count = 3 }) {
  return <div className="life-plan" aria-hidden="true">
    {Array.from({ length: count }, (_, index) => (
      <article key={index} className="life-plan__entry">
        <div className="life-plan__row">
          <div className="life-plan__name">
            <strong><SkeletonText width="76%" /></strong>
            <p><SkeletonText width="90%" /></p>
            <small><SkeletonText width="28%" /></small>
          </div>
          <MeasureShape />
        </div>
        <p className="life-plan__note"><SkeletonText width="25%" /></p>
        <Skeleton height="var(--ds-control-compact-height)" width="11ch" />
      </article>
    ))}
  </div>;
}

export function GoalsShape({ count = 3 }) {
  return <div className="life-plan" aria-hidden="true">
    <section className="life-plan__section">
      <h3><SkeletonText width="12ch" /></h3>
      {Array.from({ length: count }, (_, index) => (
        <div className="life-goal-item" key={index}>
          <div className="life-plan__goal life-plan__row">
            <div className="life-plan__name">
              <strong><SkeletonText width="70%" /></strong>
              <div className="life-plan__note"><SkeletonText width="55%" /></div>
            </div>
            <MeasureShape />
          </div>
          <div className="life-row"><Skeleton height="var(--ds-control-compact-height)" width="9ch" /></div>
        </div>
      ))}
    </section>
  </div>;
}

export function GoalDetailShape() {
  return <div className="life-plan" aria-hidden="true">
    <p className="life-muted"><SkeletonText width="40%" /></p>
    <section className="life-plan__entry">
      <h3><SkeletonText width="25%" /></h3>
      <p><SkeletonText width="65%" /></p>
    </section>
    <section className="life-plan__entry">
      <h3><SkeletonText width="28%" /></h3>
      <div className="life-plan__log">
        <SkeletonText width="55%" />
        <small><SkeletonText width="28%" /></small>
      </div>
    </section>
    <section className="life-plan__entry">
      <SkeletonText width="9ch" />
      <Skeleton width="45%" height="var(--ds-control-touch-target)" />
    </section>
  </div>;
}

export function CeremonyConfigShape({ count = 6 }) {
  return <div className="life-plan" aria-hidden="true">
    <p className="life-plan__note"><SkeletonText width="65%" /></p>
    {Array.from({ length: count }, (_, index) => (
      <section className="life-plan__entry life-plan__row" key={index}>
        <div className="life-plan__name">
          <strong><SkeletonText width="36%" /></strong>
          <p className="life-plan__note"><SkeletonText width="76%" /></p>
        </div>
        <div className="life-plan__tools"><Skeleton width="2.5em" height="1.25em" radius="1em" /></div>
      </section>
    ))}
  </div>;
}
