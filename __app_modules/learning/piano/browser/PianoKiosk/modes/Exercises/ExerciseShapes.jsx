import { Skeleton, SkeletonText } from '../../../../../../../frontend/src/lib/ui/Skeleton.jsx';

export function PracticeShape() {
  return (
    <div aria-hidden="true">
      <section className="piano-exercises__next">
        <SkeletonText /><div><h2><SkeletonText width="60%" /></h2><p><SkeletonText /></p></div>
        <SkeletonText width="8ch" />
      </section>
      <section className="piano-exercises__section">
        <div className="piano-exercises__section-head"><SkeletonText width="12ch" /></div>
        <div className="piano-exercises__program-grid">
          <div className="piano-exercises__program-card">
            <SkeletonText width="20%" /><strong><SkeletonText width="55%" /></strong><SkeletonText width="40%" />
          </div>
        </div>
      </section>
    </div>
  );
}

export function LibraryShape() {
  return (
    <div aria-hidden="true">
      <p><SkeletonText width="55%" /></p>
      <div className="piano-exercises__category-row">
        {Array.from({ length: 6 }, (_, i) => <div key={i}><SkeletonText /><SkeletonText width="75%" /></div>)}
      </div>
    </div>
  );
}

export function CatalogShape({ count = 12 }) {
  return (
    <div aria-hidden="true">
      <p className="piano-exercises__result-count"><SkeletonText width="12ch" /></p>
      <ul className="piano-exercises__seed-grid">
        {Array.from({ length: count }, (_, i) => (
          <li key={i}><div className="piano-exercises__seed-card">
            <SkeletonText width="45%" /><SkeletonText width="85%" /><SkeletonText width="70%" />
            <SkeletonText className="piano-exercises__seed-meta" width="60%" />
          </div></li>
        ))}
      </ul>
    </div>
  );
}

export function ProgramShape() {
  return (
    <div aria-hidden="true">
      <div className="piano-exercises__program-summary"><SkeletonText /><SkeletonText /></div>
      <section className="piano-exercises__current-step">
        <span className="piano-exercises__current-number" /><SkeletonText width="70%" /><SkeletonText width="10ch" />
      </section>
      <div className="piano-exercises__roadmap-head"><h2><SkeletonText width="22ch" /></h2></div>
      <ol className="piano-exercises__roadmap">
        {Array.from({ length: 30 }, (_, i) => (
          <li className="piano-exercises__roadmap-step" key={i}><div><span /><SkeletonText /></div></li>
        ))}
      </ol>
    </div>
  );
}

export function VariantsShape() {
  return (
    <div className="piano-exercises__detail-grid" aria-hidden="true">
      <div className="piano-exercises__notation-card"><Skeleton height="100%" /></div>
      <aside className="piano-exercises__variant-panel">
        <dl>{Array.from({ length: 4 }, (_, i) => <div key={i}><dt><SkeletonText /></dt><dd><SkeletonText /></dd></div>)}</dl>
        <SkeletonText width="60%" /><ChallengeShape />
      </aside>
    </div>
  );
}

export function ChallengeShape() {
  return <div className="piano-exercises__detail-actions" aria-hidden="true"><SkeletonText width="14ch" /></div>;
}
