import { useEffect, useRef, useState } from 'react';
import { StarterCredits } from '../../../../starter-library/browser/public.mjs';

const MEDIA_EVENTS = ['play', 'playing', 'pause', 'ended'];

/**
 * Source and licence credits over a film or a track, shown while it is paused.
 *
 * Listens on the parent in the capture phase: media events do not bubble, and the
 * player may replace its media element while this stays mounted.
 */
export default function PausedCredits({ records, className }) {
  const root = useRef(null);
  const [paused, setPaused] = useState(false);
  const present = records?.length > 0;

  useEffect(() => {
    const host = root.current?.parentElement;
    if (!host) return undefined;
    const read = () => setPaused(host.querySelector('video, audio')?.paused !== false);
    read();
    MEDIA_EVENTS.forEach(name => host.addEventListener(name, read, true));
    return () => MEDIA_EVENTS.forEach(name => host.removeEventListener(name, read, true));
  }, [present]);

  if (!present) return null;
  return <div ref={root} className={className} hidden={!paused}>
    {paused && <details>
      <summary>Credits</summary>
      <StarterCredits records={records} />
    </details>}
  </div>;
}
