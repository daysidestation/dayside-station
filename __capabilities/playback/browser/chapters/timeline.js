// Playback and transport speak absolute seconds. Intervals are half-open.
export function chapterAt(chapters, seconds) {
  return Math.max(0, chapters.findLastIndex(c => c.start <= seconds));
}

export function chapterTarget(chapters, seconds, forward) {
  const index = chapterAt(chapters, seconds);
  if (forward) return chapters[index + 1]?.start;
  const current = chapters[index];
  if (!current) return undefined;
  return seconds - current.start > 5 ? current.start : chapters[index - 1]?.start;
}

export function chapterLabel(chapters, index) {
  const title = chapters[index]?.title;
  return 'Chapter ' + (index + 1) + ' of ' + chapters.length + (title ? ' · ' + title : '');
}
