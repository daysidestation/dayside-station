import { itemWindow } from '../../../../../shared/contracts/media/effectiveSession.mjs';
import { playbackTimeline } from '../../../../../__capabilities/playback/browser/timeline.mjs';

// Raw sessions keep the recording clock. The active queue visit carries the cut
// even when the compact currentItem omits it. Never search by recording id:
// one recording may appear in the queue many times.
export function sessionTimeline(snapshot) {
  const { currentItem, queue } = snapshot ?? {};
  // effectiveSession retains the recording segment for provenance, but both
  // position and duration in a projected activity already use the clip clock.
  if (Number.isFinite(currentItem?.source?.positionSeconds)) {
    return playbackTimeline({ segment: { start: 0, end: currentItem.duration } });
  }
  const visit = queue?.items?.[queue.currentIndex];
  const matches = currentItem && visit &&
    (currentItem.contentId == null || currentItem.contentId === visit.contentId) &&
    (currentItem.queueItemId == null || currentItem.queueItemId === visit.queueItemId);
  return playbackTimeline({
    duration: currentItem?.duration,
    segment: currentItem?.segment ?? (matches ? visit.segment : null)
      ?? itemWindow(currentItem) ?? (matches ? itemWindow(visit) : null),
  });
}
