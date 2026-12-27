import { useMemo } from 'react';
import { mountId, useDeviceActivity } from '../../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';

const ordinal = n => Number.isSafeInteger(n) && n > 0;
export function useReadingActivity({ workId, contentId, chapter, verse, page, pageCount, narrator, clock, paused, complete }) {
  const id = useMemo(mountId, [workId]);
  const phase = complete ? 'complete' : paused ? 'paused' : 'reading';
  const transitionedAt = useMemo(() => Date.now(), [id, phase]);
  const progress = [];
  if (ordinal(page)) progress.push({ key: 'page', kind: 'pages', direction: 'up', unit: 'pages',
    current: page, advancing: false, rate: 0, ...(ordinal(pageCount) && pageCount >= page && { total: pageCount }) });
  if (clock && Number.isFinite(clock.currentTime) && clock.currentTime >= 0) {
    const advancing = !paused && !complete;
    progress.push({ key: 'audio', kind: 'elapsed', direction: 'up', unit: 'seconds',
      current: clock.currentTime, advancing, rate: advancing ? 1 : 0,
      ...(Number.isFinite(clock.duration) && clock.duration >= clock.currentTime && clock.duration > 0 && { total: clock.duration }) });
  }
  useDeviceActivity(typeof workId === 'string' && workId.trim() ? {
    id, schema: 'reading.session', focused: true, progress,
    payload: { workId, ...(typeof contentId === 'string' && contentId.trim() && contentId !== workId && { contentId }),
       ...(ordinal(chapter) && { chapter }), ...(ordinal(verse) && { verse }),
      ...(ordinal(page) && { page }), ...(typeof narrator === 'string' && narrator.trim() && { narrator }) },
    contexts: [
      { schema: 'lifecycle', version: 1, payload: { state: complete ? 'ended' : paused ? 'paused' : 'active', phase, transitionedAt } },
      { schema: 'completion', version: 1, payload: { kind: clock ? 'natural' : 'dismissal' } },
    ],
  } : null);
}
