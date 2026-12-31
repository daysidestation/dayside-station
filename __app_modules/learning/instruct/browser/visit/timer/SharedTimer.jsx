import { useEffect, useState } from 'react';
import { IconPlayerPause, IconPlayerPlay, IconRestore } from '@tabler/icons-react';
import { countDown, pause, run, secondsLeft } from './timer.mjs';
import './timer.scss';

/** One end's view of the countdown. Whoever leads starts, pauses and resets it. */
export function SharedTimer({ item, place, leading, onMove, compact }) {
  const [now, setNow] = useState(() => Date.now());
  const running = Boolean(place.endsAt);
  useEffect(() => {
    if (!running) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [running, place.endsAt]);
  const { seconds } = item.data, left = Math.min(seconds, secondsLeft(place, now)), over = left === 0;
  return <div className="visit-timer" data-compact={compact || undefined} data-over={over || undefined}>
    <time role="timer" aria-label={`${Math.floor(left / 60)} minutes ${left % 60} seconds left`}>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</time>
    <progress max={seconds} value={left} aria-hidden="true" />
    <p role="status">{over ? 'Time is up' : ''}</p>
    {leading && <div>
      <button type="button" disabled={over} onClick={() => onMove(running ? pause(place, Date.now()) : run(place, Date.now()))}>
        {running ? <IconPlayerPause aria-hidden="true" /> : <IconPlayerPlay aria-hidden="true" />}{running ? 'Pause' : 'Start'}</button>
      <button type="button" onClick={() => onMove(countDown.start(item))}><IconRestore aria-hidden="true" />Reset</button>
    </div>}
  </div>;
}
