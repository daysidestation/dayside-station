import { Skeleton, SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import { WINDOW_DAYS } from './state/windowMath.js';
import './WeeklyReview.scss';

export function WeeklyReviewShape() {
  return (
    <div className="weekly-review" aria-hidden="true">
      <div className="weekly-review-window-header"><SkeletonText width="16ch" /></div>
      <div className="weekly-review-grid">
        {Array.from({ length: WINDOW_DAYS }, (_, i) => (
          <div className="day-column" key={i}>
            <div className="day-header"><SkeletonText width="65%" center /></div>
            <div className="day-photos"><Skeleton height="100%" radius="0" /></div>
          </div>
        ))}
      </div>
      <div className="recording-bar"><SkeletonText width="25%" /><SkeletonText width="15%" /></div>
    </div>
  );
}
