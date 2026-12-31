import { useMemo, useState } from 'react';
import { IconPlayerPause, IconPlayerPlay, IconRewindBackward10, IconRewindForward10 } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import { Player } from '../playback.mjs';
import { useWatchTogether } from './useWatchTogether.js';
import './sharedVideo.scss';

const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/**
 * One end's own copy of the video both are watching. Whoever leads has the buttons. The Player is auxiliary: it keeps no
 * progress for anybody, and takes no commands meant for the screen's own player.
 */
export function SharedVideo({ item, place, leading, onMove }) {
  const { player, onMediaRef, startAt, ready, now, duration, toggle, seek, step } = useWatchTogether({ item, place, leading, onMove });
  const [seconds] = useState(startAt);
  const play = useMemo(() => ({ contentId: item.id, resume: false, seconds }), [item.id, seconds]);
  const [failed, setFailed] = useState(false);
  const [dragged, setDragged] = useState(null);
  const shown = dragged ?? now;
  const drop = () => { if (dragged !== null) { seek(dragged); setDragged(null); } };
  return <div className="visit-video">
    <div className="visit-video__picture" inert="">
      <Player auxiliary ref={player} play={play} playerType="video" ignoreKeys onMediaRef={onMediaRef} onError={() => setFailed(true)} />
    </div>
    {failed && <p role="alert">This video does not play here.</p>}
    <div className="visit-video__line">
      {leading && <>
        <Button bare disabled={!ready} onClick={toggle}>{place.playing ? <IconPlayerPause aria-hidden="true" /> : <IconPlayerPlay aria-hidden="true" />}{place.playing ? 'Pause' : 'Play'}</Button>
        <Button bare disabled={!ready} aria-label="Back 10 seconds" onClick={() => step(-10)}><IconRewindBackward10 aria-hidden="true" /></Button>
        <Button bare disabled={!ready} aria-label="Forward 10 seconds" onClick={() => step(10)}><IconRewindForward10 aria-hidden="true" /></Button>
        <input type="range" aria-label="Place in the video" min={0} max={Math.max(1, Math.round(duration))} value={Math.round(shown)} disabled={!ready} aria-valuetext={clock(shown)}
          onChange={event => setDragged(Number(event.target.value))} onPointerUp={drop} onKeyUp={drop} onBlur={drop} />
      </>}
      <span>{ready ? `${clock(shown)} / ${clock(duration)}` : 'Getting the video'}{ready && !leading && !place.playing ? ' · paused' : ''}</span>
    </div>
  </div>;
}
