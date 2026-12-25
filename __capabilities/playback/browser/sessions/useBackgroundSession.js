// useBackgroundSession: reports sound a surface plays on its own media element
// (ArtMode's music) as the device's session, so every monitor sees it.
//
// The element is not a Player: it has no queue owner to adopt, restore or hand
// off. It registers as `background`, which publishes it and keeps it away from
// the ports that act on an owned queue (registrySessionSource.js).
import { useEffect, useRef } from 'react';
import { getPlayerSessionRegistry } from './playerSessionRegistry.js';

const EVENTS = ['playing', 'pause', 'waiting', 'loadedmetadata'];
const HAVE_FUTURE_DATA = 3;

function stateOf(el) {
  if (!el || el.paused) return 'paused';
  return typeof el.readyState === 'number' && el.readyState < HAVE_FUTURE_DATA ? 'buffering' : 'playing';
}

function itemOf(track, el) {
  if (!track?.id) return null;
  const duration = Number(el?.duration);
  return {
    contentId: track.id, format: 'audio',
    ...(track.title ? { title: track.title } : {}),
    ...(track.artist ? { artist: track.artist } : {}),
    ...(track.thumbnail ? { thumbnail: track.thumbnail } : {}),
    ...(Number.isFinite(duration) && duration > 0 ? { duration } : {}),
  };
}

/**
 * @param {{current: HTMLMediaElement|null}} mediaRef the element that makes the sound
 * @param {{id: string, title?: string, artist?: string, thumbnail?: string}|null} track what it is playing
 * @param {{shuffle?: boolean, getSound?: () => object|null}} [opts] getSound: what a move takes from here
 *   (`meta.sound`, shared/contracts/media/soundMove.mjs); leave it out when a remote Stop does not end this sound
 */
export function useBackgroundSession(mediaRef, track, { shuffle = false, getSound = null } = {}) {
  const soundRef = useRef(getSound);
  soundRef.current = getSound;
  const trackRef = useRef(track);
  trackRef.current = track;
  const listenersRef = useRef(new Set());
  const reporting = !!track?.id;

  useEffect(() => {
    const el = mediaRef.current;
    if (!reporting || !el) return undefined;
    const listeners = listenersRef.current;
    const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
    const notify = () => { for (const fn of [...listeners]) fn(stateOf(el)); };
    EVENTS.forEach((event) => el.addEventListener(event, notify));
    const unregister = getPlayerSessionRegistry().registerPlayerSession({
      background: true,
      getSound: () => soundRef.current?.() ?? null,
      player: {
        getState: () => stateOf(el),
        getPosition: () => el.currentTime,
        getDuration: () => el.duration,
        getConfig: () => ({ shuffle, repeat: 'all' }),
        subscribe,
      },
      queueController: { getCurrentItem: () => itemOf(trackRef.current, el), subscribe },
    });
    return () => {
      EVENTS.forEach((event) => el.removeEventListener(event, notify));
      unregister();
      listeners.clear();
    };
  }, [mediaRef, reporting, shuffle]);

  // The next song is news even when the element says nothing new about itself.
  useEffect(() => {
    for (const fn of [...listenersRef.current]) fn(stateOf(mediaRef.current));
  }, [mediaRef, track]);
}

export default useBackgroundSession;
