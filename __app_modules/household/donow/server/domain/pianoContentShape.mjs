/**
 * pianoContentShape — what the Piano Kiosk can open from a DoNow launch: a
 * sheet-music `contentId`, or a course lesson (`isPianoCourseLessonAction`).
 *
 * The frontend's `useKioskLaunchCommand` routes a well-formed `piano.launch`
 * message to `onPianoOpen(contentId)`, which resolves one shape of id:
 * an explicit `source:localId` content id (e.g. `hymn:12`), opened directly
 * via SheetMusic's own `sheetmusic/view/<contentId>` route. Every other piano
 * mode (Videos, Music, …) has its own bespoke route shape with no reachable
 * generic resolver, and a bare colon-less id falls into `splitSourceId`'s
 * "legacy default to plex" branch — ambiguous across modes, so it is NOT
 * treated as reachable either.
 *
 * This is the SAME predicate as the frontend's `isSheetMusicContentId`,
 * mirrored server-side so `PianoKioskSurface.validateAction` can reject a
 * launch that the tablet would only warn about, instead of reporting
 * `dispatched: true` for work that never opens.
 *
 * @param {*} contentId
 * @returns {boolean}
 */
export function isSheetMusicContentId(contentId) {
  if (typeof contentId !== 'string') return false;
  const s = contentId.trim();
  const i = s.indexOf(':');
  return i > 0 && i < s.length - 1;
}

/**
 * A course lesson School can launch: course and lesson both from Plex, for a
 * named learner. A pair from two sources cannot be opened.
 * @param {*} raw
 * @returns {boolean}
 */
export function isPianoCourseLessonAction(raw) {
  return raw?.kind === 'course-lesson'
    && /^plex:\d+$/.test(raw.courseId ?? '')
    && /^plex:\d+$/.test(raw.lessonId ?? '')
    && typeof raw.learnerId === 'string' && raw.learnerId.trim().length > 0;
}

export default isSheetMusicContentId;
