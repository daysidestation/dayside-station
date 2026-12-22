/** The playable interval in recording seconds. Renderer recovery maps native
 * time to recording time upstream. Only the presentation clock starts at zero. */
export function clipWindow(item) {
  const { start, end } = item?.segment ?? {};
  return Number.isFinite(start) && start >= 0 && Number.isFinite(end) && end > start
    ? { start, end } : null;
}

export function playbackTimeline(item) {
  const clip = clipWindow(item);
  const start = clip?.start ?? 0;
  const end = clip?.end ?? (Number.isFinite(item?.duration) && item.duration > 0 ? item.duration : null);
  const duration = end === null ? 0 : end - start;
  const bound = seconds => Math.min(end ?? Infinity, Math.max(start, seconds));
  const elapsed = recording => Number.isFinite(recording) ? bound(recording) - start : 0;
  const recordingTime = seconds => bound(start + seconds);
  return Object.freeze({
    start, end, duration, isClip: !!clip, bound, elapsed, recordingTime,
    remaining: recording => duration - elapsed(recording),
    step: (recording, delta) => recordingTime(elapsed(recording) + delta),
  });
}
