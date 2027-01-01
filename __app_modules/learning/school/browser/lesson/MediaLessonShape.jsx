import { Skeleton, SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import './MediaLessonScreen.scss';

export function MediaLessonShape() {
  return (
    <div className="media-lesson__interlude" aria-hidden="true">
      <Skeleton className="piano-avatar" circle />
      <div className="media-lesson__heading" style={{ width: '70%' }}>
        <p className="media-lesson__name"><SkeletonText width="40%" /></p>
        <div className="media-lesson__state">
          <h1><SkeletonText /></h1>
          <p className="media-lesson__hint"><SkeletonText width="60%" /></p>
        </div>
      </div>
    </div>
  );
}
