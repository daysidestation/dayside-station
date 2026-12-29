import { useContext, useRef } from 'react';
import { Button } from '@/lib/ui/Button.jsx';
import { UiIcon } from '@/lib/ui/UiIcon.jsx';
import { useFeedPlayer } from './FeedPlayerContext.jsx';
import { LocalSessionContext, EmbeddedQueue, EmbeddedPlaybackStatus, PlayOnButton, ReadOnButton, usePlayerHost, useReadDestination } from '../../../media-library/browser/embedded.mjs';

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

/**
 * Read opens the article's pages on the screen it names, or here with none; "Read on…" asks which screen. Sent to a
 * screen, that screen's controls show in the feed. `onRead(where)`: 'here', 'screen' or 'ask', as it was pressed.
 */
export function FeedRead({ reading, title, onRead }) {
  const { setTarget } = useFeedPlayer();
  const { elsewhere, label, send, choseHere } = useReadDestination();
  const press = async () => {
    onRead(elsewhere ? 'screen' : 'here');
    if (elsewhere) setTarget((await send(reading, title))[0] ?? null);
  };
  return <>
    <Button bare type="button" className="detail-open-link" onClick={press}>
      <UiIcon name={elsewhere ? 'cast' : 'notebook'} size={16} />
      {label}
    </Button>
    {elsewhere && <Button variant="plain" density="compact" onClick={() => { choseHere(); onRead('here'); }}>Read here</Button>}
    <ReadOnButton document={reading} title={title} onOpen={() => onRead('ask')}
      onComplete={({ targetIds }) => setTarget(targetIds[0] ?? null)} />
  </>;
}
