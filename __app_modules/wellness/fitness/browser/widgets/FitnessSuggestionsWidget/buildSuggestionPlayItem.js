import { DaysideMediaPath } from '@/lib/api.mjs';
import { contentPath, parseContentId } from '../../lib/contentRef.js';

function withMediaPath(path) {
  return path ? DaysideMediaPath(String(path).replace(/^\//, '')) : undefined;
}

/**
 * Turn a suggestion card into a play-queue item shaped like the one the show
 * screen builds (FitnessShow's queueItem), so a launch from the home grid gets
 * the same player context: footer seek frames (thumbId), season art, resume.
 */
export function buildSuggestionPlayItem(suggestion) {
  const { source, localId } = parseContentId(suggestion.contentId);
  const { localId: showLocalId } = parseContentId(suggestion.showId);
  const isPlex = source === 'plex';
  const seasonImage = withMediaPath(suggestion.seasonImage);
  const playhead = suggestion.progress?.playhead;

  return {
    id: localId,
    contentId: suggestion.contentId,
    contentSource: source,
    ...(isPlex ? { plex: localId } : {}),
    type: 'episode',
    title: suggestion.title,
    show: suggestion.showTitle,
    season: suggestion.parentTitle || undefined,
    grandparentTitle: suggestion.grandparentTitle || suggestion.showTitle || '',
    grandparentId: showLocalId || undefined,
    showId: showLocalId || undefined,
    summary: suggestion.description || null,
    videoUrl: DaysideMediaPath(`api/v1/play/${contentPath(source, localId)}`),
    image: withMediaPath(suggestion.thumbnail) || DaysideMediaPath(`api/v1/display/${contentPath(source, localId)}`),
    thumbId: suggestion.thumbId ?? undefined,
    parentId: suggestion.parentId ?? undefined,
    parentImage: seasonImage,
    seasonImage,
    // The player reads duration in seconds; cards carry whole minutes.
    duration: Number.isFinite(suggestion.durationMinutes) ? suggestion.durationMinutes * 60 : undefined,
    labels: suggestion.labels || [],
    ...(Number.isFinite(playhead) && playhead > 0
      ? { seconds: playhead, watchSeconds: playhead, watchProgress: suggestion.progress?.percent }
      : {}),
  };
}
