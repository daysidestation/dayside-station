import { useContext, useRef } from 'react';
import { useFeedPlayer } from './FeedPlayerContext.jsx';
import { LocalSessionContext, EmbeddedQueue, EmbeddedPlaybackStatus, PlayOnButton, ReadOnButton, usePlayerHost } from '../../../media-library/browser/embedded.mjs';

export function FeedVideo({ active, priority = 2 }) {
  const ref = useRef(null);
  usePlayerHost(ref, priority, active);
  return active ? <div className="feed-video-host" ref={ref} /> : null;
}

export function FeedPlayOn() {
  const { controller, setTarget } = useFeedPlayer();
  const item = controller?.getSnapshot().currentItem;
  if (!item) return null;
  return <PlayOnButton item={item} title={item.title}
    getSnapshot={() => controller.portability.snapshotForHandoff()}
    onComplete={({ targetIds }) => setTarget(targetIds[0] ?? null)} />;
}

export function FeedPlaybackStatus() {
  const { target, setTarget } = useFeedPlayer();
  return <EmbeddedPlaybackStatus target={target} setTarget={setTarget} />;
}

export function FeedQueue() {
  const local = useContext(LocalSessionContext);
  return local?.controller ? <EmbeddedQueue target="local" /> : null;
}

/** "Read on…": sends the article's pages to a screen, then shows that screen's controls in the feed. */
export function FeedReadOn({ reading, title, onOpen }) {
  const { setTarget } = useFeedPlayer();
  return <ReadOnButton document={reading} title={title} onOpen={onOpen}
    onComplete={({ targetIds }) => setTarget(targetIds[0] ?? null)} />;
}
