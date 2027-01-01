import { Skeleton, SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';

export function GratitudeShape() {
  return (
    <div className="gratitude-app-inner" aria-hidden="true" style={{ width: '100%', height: '100%' }}>
      <div className="gratitude-layout" style={{ display: 'flex', height: '100%' }}>
        {['left', 'right'].map(side => (
          <div key={side} className={'gratitude-' + side} style={{ flex: 1 }}>
            <SkeletonText width="55%" center />
            {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} height="12%" style={{ margin: '1em' }} />)}
          </div>
        ))}
      </div>
    </div>
  );
}
