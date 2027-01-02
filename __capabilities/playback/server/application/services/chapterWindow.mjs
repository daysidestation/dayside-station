const CHAPTER = /^(.+)#(\d+)$/;

/**
 * Where a chapter of a recording begins and ends, in the recording's own seconds. A chapter's id is its
 * recording's and its number (`plex:349220#11`, a song of a concert).
 * @param {{ lookup: (contentId: string, title: string|null) => Object|null }|null} surroundStore
 * @returns {(contentId: string) => {start: number, end: number}|null} null for anything that is no known chapter
 */
export function chapterWindows(surroundStore) {
  return (contentId) => {
    const [, recording, n] = CHAPTER.exec(String(contentId ?? '')) ?? [];
    if (!recording) return null;
    const chapter = surroundStore?.lookup(recording, null)?.segments
      ?.find((segment) => String(segment.n) === n && (segment.contentId ?? recording) === recording);
    return Number.isFinite(chapter?.start) && chapter.end > chapter.start ? { start: chapter.start, end: chapter.end } : null;
  };
}
