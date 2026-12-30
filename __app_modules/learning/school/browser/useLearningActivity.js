import { useMemo } from 'react';
import { activityFor } from './activities/activityManifest.js';
import { mountId, useDeviceActivity } from '../../../../__capabilities/screen-host/browser/publishers.mjs';

// `activity` is its id in the School's own list, whose public name every viewer shows; `title` is a lesson's own.
// Session IDs and answer documents stay local. The recipient policy filters the learner.
export function useLearningActivity({
  run, activity, title, courseId, contentId, learnerId, phase, current, total, waitingReason, metrics, media, checkpoint,
}) {
  const id = useMemo(mountId, [run, courseId]);
  const label = (typeof title === 'string' && title.trim()) || activityFor(activity)?.label;
  const state = phase === 'complete' ? 'ended' : waitingReason ? 'waiting' : 'active';
  const transitionedAt = useMemo(() => Date.now(), [id, state, phase]);
  const entry = {
    id, schema: 'learning.session', focused: true,
    ...(label && { label }),
    payload: { courseId, phase, ...(typeof contentId === 'string' && contentId.trim() && contentId !== courseId && { contentId }), ...metrics, ...(waitingReason && { waitingReason }), ...(checkpoint && { checkpoint }) },
    ...(typeof learnerId === 'string' && learnerId.trim() && !/^guest(?:$|:)/i.test(learnerId)
      && { audience: { people: [{ id: learnerId, role: 'learner' }] } }),
    contexts: [
      { schema: 'lifecycle', version: 1, payload: { state, phase, transitionedAt } },
      { schema: 'completion', version: 1, payload: { kind: media ? 'natural' : 'goal' } },
      ...(waitingReason ? [{ schema: 'attention', version: 1, payload: { activityId: id, reason: waitingReason } }] : []),
    ],
    progress: [{ key: 'tasks', kind: 'tasks', unit: 'tasks', direction: 'up', current,
      ...(total != null && { total }), rate: 0, advancing: false }],
  };

  // One progress: the time in an open question, else the video's, else the tasks done.
  function sample(now) {
    let progress = entry.progress;
    const element = media?.current;
    if (element && Number.isFinite(element.currentTime) && element.currentTime >= 0) {
      const advancing = phase === 'playing' && !element.paused && !element.ended && element.playbackRate > 0;
      progress = [{ key: 'video', kind: 'elapsed', unit: 'seconds', direction: 'up',
        current: element.currentTime, advancing, rate: advancing ? element.playbackRate : 0, sampledAt: now,
        ...(Number.isFinite(element.duration) && element.duration >= element.currentTime && { total: element.duration }) }];
    }
    // Checkpoint questions are untimed. Measure time in the question, never invent a deadline.
    if (phase === 'checkpoint') progress = [{
      key: 'quiz', kind: 'elapsed', unit: 'seconds', direction: 'up', sampledAt: now,
      current: Math.max(0, now - transitionedAt) / 1000, advancing: true, rate: 1,
    }];
    return { ...entry, progress };
  }
  useDeviceActivity(run && typeof courseId === 'string' && courseId.trim() ? { ...entry, sample } : null);
}
