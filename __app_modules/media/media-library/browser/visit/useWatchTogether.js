import { useCallback, useEffect, useRef, useState } from 'react';
import { bindSource, guardedElementSink } from '../../../../../__capabilities/audio-mix/browser/public.js';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { APART_S, beginning, clockGap, END_S, guessGap, nextLag, whereNow } from './watchPlace.mjs';

const LOOK_MS = 250;
/** Whoever leads says this often where it is: for a clock that is wrong, and for a copy that had to wait for its stream. */
const SAY_MS = 4_000;
/** A jump that never fills is tried again. */
const JUMP_MS = 20_000;
/** A press that got no answer by now is lost. */
const ANSWER_MS = 2_000;
const logger = () => getLogger().child({ component: 'watch-together' });

/**
 * Keeps this end's copy of the video where the leader says. The leader's own copy goes there once after each press, and
 * from then on says where it is.
 */
export function useWatchTogether({ item, place, leading, onMove }) {
  const player = useRef(null);
  const latest = useRef(null); latest.current = { place, leading, onMove };
  const own = useRef(new Set()); // the moments this end wrote
  const [guess] = useState(() => guessGap(place, Date.now()));
  const gap = useRef(null); // measured, once a place has arrived here
  const reached = useRef(null);
  const [clock, setClock] = useState({ now: place.position, duration: 0, ready: false });

  const seen = useRef(place.at);
  if (place.at !== seen.current) {
    seen.current = place.at;
    if (!own.current.has(place.at)) gap.current = clockGap(gap.current, place, Date.now());
  }
  const where = useCallback((duration) => {
    const { place: now } = latest.current;
    return whereNow(now, { now: Date.now(), gap: own.current.has(now.at) ? 0 : gap.current ?? guess, duration });
  }, [guess]);
  const asked = useRef(beginning);
  const say = useCallback((playing, position) => {
    const at = Math.max(Date.now(), asked.current.at + 1);
    own.current.add(at);
    asked.current = { playing, position: Math.max(0, position), at };
    latest.current.onMove(asked.current);
    return at;
  }, []);

  useEffect(() => {
    let jump = null, lag = 0, said = 0;
    const look = () => {
      const element = player.current?.getMediaElement?.();
      if (!element || element.readyState < 1) return;
      const { place: now, leading: mine } = latest.current;
      const duration = element.duration, there = where(duration), here = element.currentTime;
      setClock({ now: there, duration: Number.isFinite(duration) ? duration : 0, ready: true });
      if (jump) {
        if ((element.seeking || element.readyState < 3) && Date.now() - jump < JUMP_MS) return;
        jump = null;
        if (now.playing) lag = nextLag(lag, there - here);
      }
      if (mine && reached.current === now.at) {
        const over = Number.isFinite(duration) && here >= duration - END_S;
        if (now.playing && (over || Date.now() - said > SAY_MS)) { said = Date.now(); reached.current = say(!over, here); }
      } else if (Math.abs(there - here) > APART_S) {
        jump = Date.now();
        player.current.seek(Number.isFinite(duration) ? Math.min(there + (now.playing ? lag : 0), Math.max(0, duration - END_S)) : there);
      } else reached.current = now.at;
      const over = Number.isFinite(duration) && here >= duration - END_S;
      if (now.playing && element.paused && !over) player.current.play();
      if ((!now.playing || over) && !element.paused) player.current.pause();
      // Opened and ready: it starts by itself.
      if (mine && !now.at) say(true, 0);
    };
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [say, where]);

  const bound = useRef(null);
  const onMediaRef = useCallback(element => {
    if (!element || bound.current?.element === element) return;
    bound.current?.release();
    bound.current = { element, release: bindSource(element, item.id, { channel: 'video', label: item.title, sink: guardedElementSink(element) }) };
  }, [item]);
  useEffect(() => () => { bound.current?.release(); bound.current = null; }, []);
  useEffect(() => {
    logger().info('watch-together.opened', { contentId: item.id });
    return () => logger().info('watch-together.closed', { contentId: item.id });
  }, [item]);

  // The next press counts from the last one, also before the station has answered that.
  const last = () => {
    const now = asked.current, open = now.at !== latest.current.place.at && Date.now() - now.at < ANSWER_MS;
    return open ? { playing: now.playing, position: whereNow(now, { now: Date.now(), duration: clock.duration }) }
      : { playing: latest.current.place.playing, position: where(clock.duration) };
  };
  const seek = to => say(last().playing, Math.min(to, clock.duration ? clock.duration - END_S : to));
  return {
    player, onMediaRef, ...clock, startAt: where(), seek, step: by => seek(last().position + by),
    toggle: () => {
      const { playing, position } = last(), over = clock.duration && position >= clock.duration - END_S - 0.1;
      say(!playing, over && !playing ? 0 : position);
    },
  };
}
