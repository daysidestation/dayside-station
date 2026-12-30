import { FieldRow, Skeleton, SkeletonText } from '@/lib/ui';

export function StoryItemsShape({ count = 3, thumbnails = false }) {
  return <div className="life-story__suggestions" aria-hidden="true">
    {Array.from({ length: count }, (_, i) =>
      <div key={i} className="life-story__choice">
        <Skeleton width="1em" height="1em" radius="xs" />
        {thumbnails && <Skeleton className="life-story__thumbnail" />}
        <span style={{ flex: 1 }}>
          <SkeletonText width="38%" />
          <span className="life-story__excerpt"><SkeletonText width="78%" /></span>
        </span>
      </div>)}
  </div>;
}

export function StoryPhotosShape() {
  return <StoryItemsShape thumbnails />;
}

export function StoryListShape({ count = 3 }) {
  return <div aria-hidden="true">{Array.from({ length: count }, (_, i) =>
    <div key={i} className="life-story__row life-row">
      <span style={{ width: '48%' }}><SkeletonText /></span><span style={{ width: '30%' }}><SkeletonText /></span>
    </div>)}</div>;
}

export function LogSourcesShape({ weekly = false }) {
  return <div aria-hidden="true">
    <StoryItemsShape count={weekly ? 7 : 4} />
    <div className="life-action"><SkeletonText width="20ch" /></div>
    {!weekly && <div className="life-story__nearby">
      <h4><SkeletonText width="40%" /></h4>
      <StoryListShape count={3} />
    </div>}
  </div>;
}

export function StoryShape() {
  return <div className="life-section-layout" aria-hidden="true">
    <div className="life-sections">
      <div className="life-section-picker">My Story<Skeleton width="14ch" height="var(--ds-control-compact-height)" /></div>
      <div className="life-section-list">
        {Array.from({ length: 9 }, (_, i) =>
          <div className="life-section-item" key={i}><Skeleton width="1em" height="1em" /><SkeletonText width="72%" /></div>)}
      </div>
    </div>
    <div className="life-story">
      <header><h2>My Story</h2></header>
      <div className="life-story__layout">
        <div className="life-story__gather">
          <FieldRow min="11rem" className="life-story__period">
            {['35%', '55%'].map(width => <label key={width}>
              <SkeletonText width={width} /><Skeleton height="var(--ds-control-touch-target)" />
            </label>)}
          </FieldRow>
          <h3><SkeletonText width="78%" /></h3>
          <div className="life-story__tabs">
            {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} width="8ch" height="var(--ds-control-compact-height)" />)}
          </div>
          <LogSourcesShape />
        </div>
        <aside><h3>Local archive</h3><p><SkeletonText /><SkeletonText width="60%" /></p></aside>
      </div>
    </div>
  </div>;
}

export function AtlasShape() {
  return <div className="life-story" aria-hidden="true">
    <header><h2>Atlas</h2></header>
    <div className="life-story__intro">
      <h3><SkeletonText width="68%" /></h3>
      <p><SkeletonText /><SkeletonText width="55%" /></p>
    </div>
  </div>;
}
