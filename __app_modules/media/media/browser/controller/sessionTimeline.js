import { playbackTimeline } from '../../../../../__capabilities/playback/browser/timeline.mjs';

// Sessions keep the recording clock. The active queue visit carries the cut
// even when the compact currentItem omits it. Never search by recording id:
// one recording may appear in the queue many times.
export function sessionTimeline(snapshot) {
  const { currentItem, queue } = snapshot ?? {};
  const visit = queue?.items?.[queue.currentIndex];
  const matches = currentItem && visit &&
    (currentItem.contentId == null || currentItem.contentId === visit.contentId) &&
    (currentItem.queueItemId == null || currentItem.queueItemId === visit.queueItemId);
  return playbackTimeline({
    duration: currentItem?.duration,
    segment: currentItem?.segment ?? (matches ? visit.segment : null),
  });
}
