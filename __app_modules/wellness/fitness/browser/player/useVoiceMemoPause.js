import { useLayoutEffect, useRef } from 'react';
import { decideVoiceMemoPause } from './voiceMemoPauseDecision.js';

// Video progress mirrors the native paused flag into context, including
// pauses made here. Memo visibility is a distinct request so releasing it
// does not require clearing a manual pause or waiting for another tick.
export function useVoiceMemoPause({
  mediaElement, contentId, memoOpen, videoPlayerPaused, locked, lastPauseToggleRef, debounceMs,
}) {
  const owner = useRef(null);
  const previous = useRef(false);
  const wasOpen = useRef(false);
  const original = useRef(null);
  useLayoutEffect(() => {
    const prior = owner.current;
    const same = prior && prior.element === mediaElement && prior.contentId === contentId
      && prior.src === mediaElement?.currentSrc;
    if (!same) owner.current = null;
    const releasingMemo = same && prior.memo && !memoOpen;
    // Starting a memo is an independent request even if a just-resumed
    // video still has a stale 'paused' progress sample.
    const opening = memoOpen && !wasOpen.current;
    wasOpen.current = memoOpen;
    const decision = decideVoiceMemoPause({
      prevRequested: !opening && previous.current,
      requested: memoOpen || (videoPlayerPaused && !releasingMemo),
      hasElement: Boolean(mediaElement),
      elementPaused: Boolean(mediaElement?.paused),
      wePausedIt: Boolean(same),
      governanceLocked: locked,
    });
    if (decision.action === 'pause') {
      // A memo must silence the player before capture even during debounce.
      if (!memoOpen && Date.now() - lastPauseToggleRef.current < debounceMs) return;
      owner.current = { element: mediaElement, contentId, src: mediaElement.currentSrc, memo: memoOpen };
      lastPauseToggleRef.current = Date.now();
      mediaElement.pause();
    } else if (!decision.wePausedIt) {
      owner.current = null;
    }
    previous.current = decision.nextPrev;
    if (decision.action === 'resume') {
      if (!releasingMemo && Date.now() - lastPauseToggleRef.current < debounceMs) return;
      lastPauseToggleRef.current = Date.now();
      mediaElement.play()?.catch?.(() => {});
    }
  }, [mediaElement, contentId, memoOpen, videoPlayerPaused, locked, lastPauseToggleRef, debounceMs]);

  // The decision above acts once per request. An open memo is a standing hold:
  // recovery can attach another element, and elements autoplay on their own.
  // Runs after the decision so the pause it owns is recorded first.
  useLayoutEffect(() => {
    if (!memoOpen) { original.current = null; return undefined; }
    if (!mediaElement) return undefined;
    original.current ??= mediaElement;
    const silence = () => {
      if (mediaElement.paused) return;
      mediaElement.pause();
      // A gate that released the original video mid-memo asks to play only once,
      // so closing the memo honours it. A replacement earns no resume.
      if (original.current === mediaElement) {
        owner.current = { element: mediaElement, contentId, src: mediaElement.currentSrc, memo: true };
      }
    };
    silence();
    mediaElement.addEventListener?.('play', silence);
    mediaElement.addEventListener?.('playing', silence);
    return () => {
      mediaElement.removeEventListener?.('play', silence);
      mediaElement.removeEventListener?.('playing', silence);
    };
  }, [mediaElement, contentId, memoOpen]);
}
