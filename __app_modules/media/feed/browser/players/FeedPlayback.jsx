import { useContext, useRef, useState } from 'react';
import { MainAction } from '@/lib/ui/ActionRow.jsx';
import { useFeedPlayer } from './FeedPlayerContext.jsx';
import { LocalSessionContext, EmbeddedQueue, EmbeddedPlaybackStatus, PlayOnButton, ReadOnDialog, usePlayerHost, useReadDestination } from '../../../media-library/browser/embedded.mjs';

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
 * One button that opens the article's pages where it says (this person's Mac, a screen, or here), and an arrow with
 * the other ways: here, another screen, and the source's own page (`original`: { label, href, onOpen }). Sent to a
 * screen, that screen's controls show in the feed. `onRead(where)`: 'here', 'screen' or 'ask', as it was pressed.
 */
export function FeedRead({ reading, title, original = null, onRead }) {
  const { setTarget } = useFeedPlayer();
  const { elsewhere, asks, label, send, choseHere } = useReadDestination();
  const [asking, setAsking] = useState(false);
  const ask = () => { onRead('ask'); setAsking(true); };
  const press = async () => {
    if (asks) { ask(); return; }
    onRead(elsewhere ? 'screen' : 'here');
    if (elsewhere) setTarget((await send(reading, title))[0] ?? null);
  };
  return <>
    <MainAction label={label} icon={elsewhere || asks ? 'cast' : 'notebook'} onClick={press} othersLabel="Other ways to read" others={[
      (elsewhere || asks) && { label: 'Read here', icon: 'notebook', onSelect: () => { choseHere(); onRead('here'); } },
      { label: 'Another screen…', icon: 'cast', onSelect: ask },
      original && { label: original.label, icon: 'external', href: original.href, onSelect: original.onOpen },
    ]} />
    <ReadOnDialog document={reading} title={title} opened={asking} onClose={() => setAsking(false)}
      onComplete={({ targetIds }) => setTarget(targetIds[0] ?? null)} />
  </>;
}
