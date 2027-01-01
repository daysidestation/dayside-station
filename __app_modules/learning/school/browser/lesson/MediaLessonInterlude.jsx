import { useEffect, useRef } from 'react';
import { getActionBus } from '../../../../../__capabilities/screen-host/browser/input.mjs';
import ProfileAvatar from '../../../../../frontend/src/lib/identity/ProfileAvatar.jsx';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { Skeleton, SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';
import { SchoolActivityFrame } from '../portal/SchoolActivityFrame.jsx';
import { SchoolButton } from '../portal/SchoolButton.jsx';
import { SchoolSurfaceProvider } from '../portal/SchoolSurface.jsx';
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

export default function MediaLessonInterlude({ view, loading, lessonCelebration, learner, title, notice, onDismissNotice, onRetryCompletion }) {
  const name = learner?.name || learner?.displayName;
  const showInterlude = view === 'open' || lessonCelebration;
  const canDismissNotice = Boolean(notice && onDismissNotice && (view === 'idle' || view === 'done'));
  const dismissRef = useRef(null);
  const retryRef = useRef(null);
  useEffect(() => {
    const button = retryRef.current ?? dismissRef.current;
    if (canDismissNotice && button && button.ownerDocument.activeElement === button.ownerDocument.body) {
      button.focus({ preventScroll: true });
    }
  }, [canDismissNotice, notice?.retryCompletion]);
  useEffect(() => {
    if (!canDismissNotice) return undefined;
    return getActionBus().capture(['select'], () => {
      const button = [retryRef.current, dismissRef.current].find(candidate => candidate && candidate.ownerDocument.activeElement === candidate);
      if (!button) return false;
      button.click();
      return true;
    });
  }, [canDismissNotice, notice?.retryCompletion]);
  const NoticeHeading = showInterlude ? 'h2' : 'h1';
  return (
    <div className={`media-lesson-layer${view === 'idle' ? ' media-lesson-layer--notice' : ''}`}>
      <SchoolSurfaceProvider surfaceId="lesson" density="touch">
        <div className={`media-lesson media-lesson--${view}`} data-testid="media-lesson" data-view={view}>
          <SchoolActivityFrame layout="focus" className="media-lesson__frame">
            {notice && <div className={`media-lesson__notice media-lesson__notice--${notice.tone}`}
              data-testid="media-lesson-notice">
              <div className="media-lesson__notice-copy" role="status">
                <NoticeHeading>{notice.title}</NoticeHeading>
                {notice.detail && <p>{notice.detail}</p>}
              </div>
              {notice.retryCompletion && onRetryCompletion && <SchoolButton ref={retryRef} variant="primary" density="compact" onClick={onRetryCompletion}>Try saving again</SchoolButton>}
              {canDismissNotice && <SchoolButton ref={dismissRef} variant="secondary" density="compact" onClick={onDismissNotice}>Dismiss</SchoolButton>}
            </div>}
            {loading && <DataSlot name="lesson" outcome="loading" placeholder={MediaLessonShape}
              role="status" aria-label="Opening your lesson…" className="media-lesson__opening" />}
            {showInterlude && !loading && <div className="media-lesson__interlude"
              data-testid={lessonCelebration ? 'media-lesson-celebrate' : 'media-lesson-curtain'}>
              {(name || learner?.id) && <ProfileAvatar id={learner?.id} name={name || learner?.id} size={256} />}
              <div className="media-lesson__heading">
                {name && <p className="media-lesson__name">{name}</p>}
                <div className="media-lesson__state" role="status">
                  <h1>{lessonCelebration ? 'Lesson finished' : title || 'Opening your lesson…'}</h1>
                  {title && <p className="media-lesson__hint">
                    {lessonCelebration ? title : 'Starting your lesson…'}
                  </p>}
                </div>
              </div>
            </div>}
          </SchoolActivityFrame>
        </div>
      </SchoolSurfaceProvider>
    </div>
  );
}
