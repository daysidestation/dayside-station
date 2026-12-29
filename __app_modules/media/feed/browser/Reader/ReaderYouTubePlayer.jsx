import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useOutletContext } from 'react-router-dom';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { Button } from '@/lib/ui/Button.jsx';
import { FeedVideo } from '../players/FeedPlayback.jsx';
import FeedPlayerMiniBar from '../players/FeedPlayerMiniBar.jsx';
import { useFeedPlayer } from '../players/FeedPlayerContext.jsx';
import { feedMedia } from '../players/feedMedia.js';
import './ReaderYouTubePlayer.scss';

const noProblems = { subscribe: () => () => {}, get: () => null };

function ReaderVideo({ article }) {
  const { claimInlinePlayback, releaseInlinePlayback, inlineOwnerId, stop } = useFeedPlayer();
  const outlet = useOutletContext();
  const owner = useId();
  const frame = useRef(null);
  const [ratio, setRatio] = useState(16 / 9);

  useLayoutEffect(() => {
    claimInlinePlayback(owner);
    return () => releaseInlinePlayback(owner);
  }, [owner, claimInlinePlayback, releaseInlinePlayback]);

  useLayoutEffect(() => {
    // A decoder returning from the sheet may have loaded metadata elsewhere.
    const node = frame.current;
    const measure = () => {
      const video = node.querySelector('video');
      if (video?.videoWidth && video.videoHeight) setRatio(video.videoWidth / video.videoHeight);
    };
    const observer = new MutationObserver(measure);
    observer.observe(node, { childList: true, subtree: true });
    node.addEventListener('resize', measure, true);
    node.addEventListener('loadedmetadata', measure, true);
    measure();
    return () => {
      observer.disconnect();
      node.removeEventListener('resize', measure, true);
      node.removeEventListener('loadedmetadata', measure, true);
    };
  }, []);

  return (
    <div className="reader-video" style={{ '--video-ratio': ratio }}>
      <div ref={frame}><FeedVideo active /></div>
      {outlet && !outlet.sheetOpen && inlineOwnerId === owner && (
        <FeedPlayerMiniBar inline item={article} playback={outlet.playback}
          openerRef={outlet.playerOpenerRef} onOpen={outlet.openPlayer} onClose={stop} />
      )}
    </div>
  );
}

export default function ReaderYouTubePlayer({ article, playOnOpen, poster }) {
  const { activeMedia, play, controller } = useFeedPlayer();
  const { contentId } = feedMedia(article);
  const active = activeMedia?.contentId === contentId;
  const problems = controller?.problems ?? noProblems;
  const problem = useSyncExternalStore(problems.subscribe, problems.get);
  const failed = problem?.item?.contentId === contentId && (!active ||
    problem.item.queueItemId === controller.getSnapshot().currentItem?.queueItemId);

  // A virtual row restored while scrolling must never take over playback.
  const opened = useRef(false);
  useEffect(() => {
    if (!controller) return;
    if (!opened.current && playOnOpen && !active) play(article, contentId);
    opened.current = true;
  }, [active, article, contentId, controller, play, playOnOpen]);

  if (failed) return (
    <div role="status" className="article-retry">
      Video unavailable here.
      <Button variant="plain" tone="inherit" onClick={() => play(article, contentId)}>Retry video</Button>
    </div>
  );
  return active ? <ReaderVideo article={article} /> : (
    <Button bare className="reader-video-poster" aria-label="Play video" onClick={() => play(article, contentId)}>
      {poster && <img src={poster} alt="" onError={event => { event.currentTarget.hidden = true; }} />}
      <span><UiIcon name="play" size={26} />{!poster && 'Play video'}</span>
    </Button>
  );
}
