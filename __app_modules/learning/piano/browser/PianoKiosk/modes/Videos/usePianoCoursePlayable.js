import { useState, useEffect } from 'react';
import { DaysideAPI } from '../../../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../../../frontend/src/lib/logging/Logger.js';
import { isPersistentUser } from '../../pianoUser.js';
import { idSegment } from '../../contentPaths.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'piano-course-playable' });
  return _logger;
}

/**
 * Per-user course data for the piano kiosk, always from the piano courses endpoint
 * (user-keyed userPercent/userWatched/etc. plus an isSequential flag). A guest asks as
 * `userId=guest`: the same lectures, no per-user credit. The fitness show endpoint is not
 * used here, so the fitness app's content scope never has to admit the course library.
 */
export function usePianoCoursePlayable(courseId, userId) {
  // Guest behaves like "no user": the piano endpoint 400s unknown ids (audit F5 —
  // guests got a dead 'No lectures found'), but accepts `guest` and skips credit.
  const effectiveUserId = isPersistentUser(userId) ? userId : 'guest';

  const url = courseId
    ? `api/v1/piano/courses/${idSegment(courseId)}/playable?userId=${encodeURIComponent(effectiveUserId)}`
    : null;
  const initial = { url, data: null, loading: !!url, error: null, attempt: 0 };
  const [state, setState] = useState(initial);
  // Reset before children can commit the previous learner's record.
  if (state.url !== url) setState(initial);
  const reload = () => setState(s => ({ ...s, loading: !!url, error: null, attempt: s.attempt + 1 }));

  useEffect(() => {
    if (!url) return undefined;
    let cancelled = false;
    DaysideAPI(url).then(data => {
      if (!cancelled) setState(s => ({ ...s, data: data || {}, loading: false }));
    }).catch(() => {
      if (cancelled) return;
      setState(s => ({ ...s, loading: false, error: 'Unavailable' }));
      logger().warn('piano.course-playable.failed');
    });
    return () => { cancelled = true; };
  }, [url, state.attempt]);

  return {
    reload,
    data: state.data,
    loading: state.loading,
    error: state.error,
    items: state.data ? (state.data.items ?? []) : null,
    info: state.data?.info ?? {},
    parents: state.data?.parents ?? null,
    isSequential: state.data?.isSequential ?? false,
    coProgressLock: state.data?.coProgressLock ?? null,
    referenceUnitIds: state.data?.referenceUnitIds ?? [],
  };
}
