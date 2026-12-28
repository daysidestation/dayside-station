import { useEffect, useRef } from 'react';
import { Button } from '@/lib/ui/Button.jsx';
import { FeedVideo } from "../players/FeedPlayback.jsx";
import { useFeedPlayer } from "../players/FeedPlayerContext.jsx";
import { feedMedia } from "../players/feedMedia.js";

export default function ReaderYouTubePlayer({ article }) {
  const { activeMedia, play } = useFeedPlayer();
  const { contentId } = feedMedia(article);
  const active = activeMedia?.contentId === contentId;
  // Expanding a row starts its video once. A metadata refresh or another
  // player taking over must never restart an already expanded row.
  const opened = useRef(false);
  useEffect(() => {
    if (!opened.current && !active) play(article, contentId);
    opened.current = true;
  }, [active, article, contentId, play]);

  return active ? <FeedVideo active /> : (
    <Button onClick={() => play(article, contentId)}>Play video</Button>
  );
}
