import { useEffect, useRef, useState } from 'react';
import { IconPlayerPause, IconPlayerPlay, IconRewindBackward10, IconRewindForward10 } from '@tabler/icons-react';
import { Button } from '@/lib/ui';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';

/** Further apart than this, the copy jumps to where the learner is. */
const APART_S = 0.75;
/** A slider being dragged asks once it rests. */
const REST_MS = 250;
const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/**
 * The learner's video: this page's own copy of the same file, kept in step with theirs. It is always muted, because the
 * learner's room has the sound and the teacher's microphone would send it back. The buttons move the learner's video, and
 * the copy follows. The address comes from `info`, which, unlike `play`, leaves the learner's progress alone.
 */
export function StudentVideo({ view, at, onAsk }) {
  const { contentId, playing, position, duration, rate } = view;
  const video = useRef(null), rest = useRef(null);
  const [item, setItem] = useState(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(position);
  const [dragged, setDragged] = useState(null);

  useEffect(() => {
    let gone = false;
    const cut = contentId.indexOf(':');
    DaysideAPI(`api/v1/info/${contentId.slice(0, cut)}/${contentId.slice(cut + 1).split('/').map(encodeURIComponent).join('/')}`)
      .then(found => { if (!gone) { if (found?.mediaUrl) setItem(found); else setFailed(true); } }, () => { if (!gone) setFailed(true); });
    return () => { gone = true; clearTimeout(rest.current); };
  }, [contentId]);
  useEffect(() => { if (failed) getLogger().child({ component: 'piano-tutor' }).warn('piano-tutor.video-unavailable', { contentId }); }, [contentId, failed]);

  // Where the learner is by now: what they last said, and the time since.
  useEffect(() => {
    const where = () => Math.min(duration || Infinity, position + (playing ? (performance.now() - at) / 1000 * rate : 0));
    const follow = () => {
      const there = where(), copy = video.current;
      setNow(there);
      if (!copy || copy.readyState < 1) return;
      if (copy.playbackRate !== rate) copy.playbackRate = rate;
      if (Math.abs(copy.currentTime - there) > APART_S && !copy.seeking) copy.currentTime = there;
      if (playing && copy.paused && !copy.ended) copy.play().catch(() => {});
      if (!playing && !copy.paused) copy.pause();
    };
    follow();
    const timer = setInterval(follow, 500);
    return () => clearInterval(timer);
  }, [at, duration, item, playing, position, rate]);
  useEffect(() => { setDragged(null); }, [position]);

  const seek = to => onAsk({ do: 'seek', contentId, to: Math.max(0, Math.min(duration || to, to)) });
  const drag = to => { setDragged(to); clearTimeout(rest.current); rest.current = setTimeout(() => seek(to), REST_MS); };
  const shown = dragged ?? now;
  return <div className="student-video">
    {item && !failed ? <video ref={video} src={item.mediaUrl} poster={item.thumbnail ?? undefined} muted playsInline preload="auto" aria-label="Their video" onError={() => setFailed(true)} />
      : <p role="status">{failed ? 'This video cannot be shown here. You can still play, pause and move it for them.' : 'Getting the video'}</p>}
    <div className="student-video__controls" role="group" aria-label="Their video">
      <Button density="compact" onClick={() => onAsk({ do: playing ? 'pause' : 'play', contentId })}>
        {playing ? <IconPlayerPause aria-hidden="true" size={18} /> : <IconPlayerPlay aria-hidden="true" size={18} />} {playing ? 'Pause' : 'Play'}</Button>
      <Button variant="secondary" density="compact" aria-label="Back 10 seconds" onClick={() => seek(now - 10)}><IconRewindBackward10 aria-hidden="true" size={18} /></Button>
      <Button variant="secondary" density="compact" aria-label="Forward 10 seconds" onClick={() => seek(now + 10)}><IconRewindForward10 aria-hidden="true" size={18} /></Button>
      <input type="range" aria-label="Place in the video" min={0} max={Math.max(1, Math.round(duration))} value={Math.round(shown)} aria-valuetext={clock(shown)} onChange={event => drag(Number(event.target.value))} />
      <span>{clock(shown)} / {clock(duration)}</span>
    </div>
  </div>;
}
