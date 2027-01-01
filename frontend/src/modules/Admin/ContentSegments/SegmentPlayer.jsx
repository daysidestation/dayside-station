import { VideoShape } from '../../../lib/ui/LoadingLayouts.jsx';
import { Suspense, lazy, useEffect, useMemo } from 'react';
import { LoadingState } from '../../../lib/ui/index.js';
import { previewStore } from '../../../../../__app_modules/media/media-library/browser/content-filter/adminWorkspace.mjs';
import { REVIEW_QUALITY } from '../ContentFilter/ReviewPlayer.jsx';

// The Media Player is heavy: load it with the editor only.
const Player = lazy(() => import('../../../../../__app_modules/media/media-library/browser/playback.mjs'));

/**
 * The recording in the Media Player as an auxiliary preview: it binds previewStore (the page's
 * clock: seekTo, currentTime, togglePlay, playSpan), keeps no resume point and logs no progress,
 * and leaves the keys to the page. Timing, not viewing: the stream is capped as on the content
 * filter's review page (REVIEW_QUALITY). Leaving stops a cut that is playing.
 */
export function SegmentPlayer({ contentId }) {
  const play = useMemo(() => ({ contentId, resume: false }), [contentId]);
  useEffect(() => () => previewStore.stopSpan(), []);
  return (
    <div className="cs-player">
      <Suspense fallback={<LoadingState componentId="SegmentPlayer" regionId="video"
        placeholder={SegmentPlayerVideoShape} waitType="code" label="player" />}>
        <Player play={play} clear={() => {}} playerType="preview" auxiliary ignoreKeys
          maxResolution={REVIEW_QUALITY.maxResolution} maxVideoBitrate={REVIEW_QUALITY.maxVideoBitrate} />
      </Suspense>
    </div>
  );
}

export default SegmentPlayer;

function SegmentPlayerVideoShape() {
  return <VideoShape />;
}
