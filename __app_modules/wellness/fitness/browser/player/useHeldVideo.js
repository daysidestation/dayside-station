import { useCallback, useEffect, useRef } from 'react';

/**
 * Keeps a video waiting while something is in its place, and plays it again once nothing holds it.
 * A video that somebody had paused before stays paused. One that starts while it is held waits, and then plays.
 *
 * @param {HTMLMediaElement|null} args.mediaElement
 * @param {boolean} args.held pause it, and play it again afterwards
 * @param {boolean} args.blocked anything at all that forbids playing, such as a lock or an emergency
 * @returns {{ playWhenFree: () => void }} for whoever wanted to play it and may not yet
 */
export function useHeldVideo({ mediaElement, held, blocked }) {
  const wanted = useRef(false);
  useEffect(() => {
    if (!mediaElement) return undefined;
    if (held) {
      const wait = () => {
        if (mediaElement.paused) return;
        wanted.current = true;
        mediaElement.pause();
      };
      wait();
      mediaElement.addEventListener('play', wait);
      mediaElement.addEventListener('playing', wait);
      return () => { mediaElement.removeEventListener('play', wait); mediaElement.removeEventListener('playing', wait); };
    }
    if (wanted.current && !blocked) {
      wanted.current = false;
      mediaElement.play()?.catch?.(() => {});
    }
    return undefined;
  }, [blocked, held, mediaElement]);
  return { playWhenFree: useCallback(() => { wanted.current = true; }, []) };
}
