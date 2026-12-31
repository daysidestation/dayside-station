import { useCallback, useEffect, useRef, useState } from 'react';
import { bindSource, guardedElementSink } from '../../../../../__capabilities/audio-mix/browser/public.js';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { isSkipCardPaused } from '../content-filter/skipCardState.js';
import { APART_S, beginning, clockGap, END_S, guessGap, hearClock, nextLag, skippedAhead, whereNow } from './watchPlace.mjs';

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
 * from then on says where it is. A copy that waits for its stream says nothing, so the other end goes on. The Player's
 * own content filter may skip a scene or hold the picture behind a card, and this end lets it.
 */
export function useWatchTogether({ item, place, leading, onMove }) {
  const player = useRef(null);
  const latest = useRef(null); latest.current = { place, leading, onMove };
  const own = useRef(new Set()); // the moments this end wrote
  const [guess] = useState(() => guessGap(place, Date.now()));
  const heard = useRef([]); // of the leader's clock, from the places that arrived here
  const reached = useRef(null);
  const [failed, setFailed] = useState(false);
  const [clock, setClock] = useState({ now: place.position, duration: 0, ready: false });

  const seen = useRef(place.at);
  if (place.at !== seen.current) {
    seen.current = place.at;
    if (!own.current.has(place.at)) heard.current = hearClock(heard.current, place, Date.now());
  }
  const where = useCallback((duration) => {
    const { place: now } = latest.current;
    return whereNow(now, { now: Date.now(), gap: own.current.has(now.at) ? 0 : clockGap(heard.current) ?? guess, duration });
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
    let jump = null, lag = 0, said = 0, before = null, skipped = null, watched = null;
    const look = () => {
      const element = player.current?.getMediaElement?.();
      if (element !== watched || !element || element.readyState < 1) {
        // The Player opened the stream again. The new copy has to come to the place before it speaks for it.
        watched = element; before = null; skipped = null; jump = null; reached.current = null;
        if (!element || element.readyState < 1) return;
      }
      if (isSkipCardPaused()) return;
      const { place: now, leading: mine } = latest.current;
      const duration = element.duration, there = where(duration), here = element.currentTime;
      setClock({ now: there, duration: Number.isFinite(duration) ? duration : 0, ready: true });
      if (jump) {
        if ((element.seeking || element.readyState < 3) && Date.now() - jump < JUMP_MS) return;
        jump = null;
        if (now.playing && !(before && skippedAhead(before, here, Date.now()))) lag = nextLag(lag, there - here);
      }
      const over = Number.isFinite(duration) && here >= duration - END_S;
      const skips = Boolean(before) && skippedAhead(before, here, Date.now());
      const advanced = Boolean(before) && here !== before.here;
      if (skips) skipped = { from: before.here, to: here };
      // The other end has the same scene to skip. Until it is past it, going back would only show it here.
      if (skipped && (there > skipped.to - APART_S || there < skipped.from - 2 * APART_S)) skipped = null;
      before = { here, at: Date.now() };
      if (mine && (reached.current === now.at || skips)) {
        const off = Math.abs(there - here) > APART_S;
        if (skips || (now.playing && (over || (advanced && (off || Date.now() - said > SAY_MS))))) { said = Date.now(); skipped = null; reached.current = say(now.playing && !over, here); }
      } else if (Math.abs(there - here) > APART_S) {
        if (!skipped) {
          jump = Date.now();
          const to = Number.isFinite(duration) ? Math.min(there + (now.playing ? lag : 0), Math.max(0, duration - END_S)) : there;
          before = { here: to, at: jump };
          player.current.seek(to);
        }
      } else reached.current = now.at;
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
    const unbind = bindSource(element, item.id, { channel: 'video', label: item.title, sink: guardedElementSink(element) });
    const plays = () => setFailed(false);
    element.addEventListener('playing', plays);
    // The new one is there before the old one goes, so a level set in this call stays.
    bound.current?.release();
    bound.current = { element, release: () => { element.removeEventListener('playing', plays); unbind(); } };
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
    player, onMediaRef, failed, onError: () => setFailed(true), ...clock, startAt: where(), seek, step: by => seek(last().position + by),
    toggle: () => {
      const { playing, position } = last(), over = clock.duration && position >= clock.duration - END_S - 0.1;
      say(!playing, over && !playing ? 0 : position);
    },
  };
}
