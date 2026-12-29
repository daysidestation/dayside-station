import { useEffect, useRef, useState } from 'react';
import { Button } from '@/lib/ui/Button.jsx';
import { usePlayerHost, usePlaybackPosition, useSessionController } from '../../../media/media-library/browser/embedded.mjs';

export function clock(seconds) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

export default function Listening({ onChange }) {
  const { controller, snapshot, transport } = useSessionController('local');
  const host = useRef(null);
  const item = snapshot?.currentItem;
  usePlayerHost(host, 1, !!item);
  const position = usePlaybackPosition(controller);
  // A read-along may start before the session observer attaches. Use the
  // mounted decoder's state when present, leaving commands with Media.
  const [decoder, setDecoder] = useState(null);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const selector = ':is(audio,video):not([data-role="ambient"])';
    function sync(event) {
      const media = event.target;
      if (!media.matches?.(selector)) return;
      const playing = !media.paused && !media.ended;
      setDecoder(old => old?.node === media && old.playing === playing ? old : { node: media, playing });
    }
    const events = ['playing', 'pause', 'ended', 'timeupdate'];
    events.forEach(type => node.addEventListener(type, sync, true));
    for (const media of node.querySelectorAll(selector)) if (!media.paused) sync({ target: media });
    return () => events.forEach(type => node.removeEventListener(type, sync, true));
  }, [item?.contentId, item?.listId]);
  const playing = decoder && host.current?.contains(decoder.node)
    ? decoder.playing : ['playing', 'buffering', 'stalled'].includes(snapshot?.state);
  const previous = useRef(null);
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(() => {
    const last = previous.current;
    if (last && (last.contentId !== item?.contentId || last.listId !== item?.listId || (last.playing && !playing))) {
      changed.current?.(last.listId);
    }
    previous.current = item && { listId: item.listId, contentId: item.contentId, playing };
  }, [item?.listId, item?.contentId, playing]);
  if (!item) return null;
  const duration = Number(item.duration) || 0;
  return <section className="study-listening" aria-label="Playback">
    <div className="study-actions">
      <strong>{item.title}</strong>
      <Button density="compact" variant="secondary" onClick={() => playing ? transport.pause() : transport.play()}>
        {playing ? 'Pause' : 'Resume'}
      </Button>
      <Button density="compact" variant="plain" onClick={() => transport.stop()}>Stop</Button>
    </div>
    {duration > 0 && <div className="study-seek">
      {clock(position.seconds || 0)}
      <input aria-label="Playback position" type="range" min="0" max={duration}
        value={Math.min(position.seconds || 0, duration)}
        onChange={event => transport.seekAbs(Number(event.target.value))} />
      {clock(duration)}
    </div>}
    <div className="study-player" data-format={item.format} ref={host} />
  </section>;
}
