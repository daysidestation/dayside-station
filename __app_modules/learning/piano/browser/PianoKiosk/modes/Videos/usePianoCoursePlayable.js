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
  const [state, setState] = useState({ data: null, loading: !!courseId, error: null });

  // Guest behaves like "no user": the piano endpoint 400s unknown ids (audit F5 —
  // guests got a dead 'No lectures found'), but accepts `guest` and skips credit.
  const effectiveUserId = isPersistentUser(userId) ? userId : 'guest';

  useEffect(() => {
    if (!courseId) {
      setState({ data: null, loading: false, error: null });
      return undefined;
    }
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));

    const url = `api/v1/piano/courses/${idSegment(courseId)}/playable?userId=${encodeURIComponent(effectiveUserId)}`;

    DaysideAPI(url)
      .then((r) => {
        if (!cancelled) setState({ data: r || { items: [] }, loading: false, error: null });
      })
      .catch((err) => {
        if (!cancelled) setState({ data: null, loading: false, error: err.message });
        logger().warn('piano.course-playable.failed', { courseId, error: err.message });
      });
    return () => { cancelled = true; };
  }, [courseId, effectiveUserId]);

  return {
    data: state.data,
    loading: state.loading,
    error: state.error,
    items: state.data?.items ?? null,
    info: state.data?.info ?? {},
    parents: state.data?.parents ?? null,
    isSequential: state.data?.isSequential ?? false,
    coProgressLock: state.data?.coProgressLock ?? null,
    referenceUnitIds: state.data?.referenceUnitIds ?? [],
  };
}
