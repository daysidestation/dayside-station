import { useMemo } from 'react';
import { READING_ACTIONS } from '../../../../shared/contracts/media/reading.mjs';
import { mountId, useDeviceActivity } from '../../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';

const ordinal = n => Number.isSafeInteger(n) && n > 0;
/**
 * @param {object} p
 * @param {{ title?, cover?, to?, nearby?, label?, next?, actions?, view: { zoom, fit, layout } }|null} [p.open] a document a remote can work: its
 *   title and picture, the last page showing, the article it is in and the one after, and how it is shown. `nearby`: `{ page, picture }` of the pages around the open ones.
 *   `actions`: the words it takes, when that is not all of them
 */
export function useReadingActivity({ workId, contentId, chapter, verse, page, pageCount, narrator, clock, paused, complete, open = null }) {
  const id = useMemo(mountId, [workId]);
  const phase = complete ? 'complete' : paused ? 'paused' : 'reading';
  const transitionedAt = useMemo(() => Date.now(), [id, phase]);
  // One progress: the time of a read-along, else the page.
  const progress = [];
  const timed = clock && Number.isFinite(clock.currentTime) && clock.currentTime >= 0;
  if (ordinal(page) && !timed) progress.push({ key: 'page', kind: 'pages', direction: 'up', unit: 'pages',
    current: page, advancing: false, rate: 0, ...(ordinal(pageCount) && pageCount >= page && { total: pageCount }),
    ...(open && { contentId: workId, to: open.to, ...(open.label && { label: open.label }), ...(open.next && { next: open.next }) }) });
  if (timed) {
    const advancing = !paused && !complete;
    progress.push({ key: 'audio', kind: 'elapsed', direction: 'up', unit: 'seconds',
      current: clock.currentTime, advancing, rate: advancing ? 1 : 0,
      ...(Number.isFinite(clock.duration) && clock.duration >= clock.currentTime && clock.duration > 0 && { total: clock.duration }) });
  }
  useDeviceActivity(typeof workId === 'string' && workId.trim() ? {
    id, schema: 'reading.session', focused: true, progress,
    payload: { workId, ...(typeof contentId === 'string' && contentId.trim() && contentId !== workId && { contentId }),
       ...(ordinal(chapter) && { chapter }), ...(ordinal(verse) && { verse }),
      ...(ordinal(page) && { page }), ...(typeof narrator === 'string' && narrator.trim() && { narrator }), ...(open?.title && { title: open.title }), ...(open?.cover && { cover: open.cover }),
      ...(open?.nearby?.length && { nearby: open.nearby }) },
    contexts: [
      { schema: 'lifecycle', version: 1, payload: { state: complete ? 'ended' : paused ? 'paused' : 'active', phase, transitionedAt } },
      { schema: 'completion', version: 1, payload: { kind: clock ? 'natural' : 'dismissal' } },
      ...(open ? [{ schema: 'view', version: 1, payload: open.view },
        { schema: 'controlTarget', version: 1, payload: { activityId: id, actions: open.actions ?? [...READING_ACTIONS, 'move'] } }] : []),
    ],
  } : null);
}
