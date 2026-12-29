import { LocalSessionContext, useControllerSnapshot } from '../../../media-library/browser/embedded.mjs';
import { adjustableNonMusic, isMusicPlayback } from '../../../../../__capabilities/playback/browser/contracts.mjs';
import { feedMedia } from './feedMedia.js';
/* eslint-disable react-refresh/only-export-components -- provider and its required consumer hook form one context module */
import { createContext, useEffect, useState, useContext, useReducer, useCallback, useMemo } from 'react';
import { browserPreference } from '@/lib/browserPreference.js';
// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const SPEED_STEPS = [1, 1.25, 1.5, 1.75, 2];
const DEFAULT_VOLUME = 1;

function decodeNumber(raw) {
  if (!raw.trim()) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

const volumePreference = browserPreference('feedPlayer:volume', DEFAULT_VOLUME, raw => {
  const value = decodeNumber(raw);
  return value !== null && value >= 0 && value <= 1 ? value : null;
});
const speedPreference = browserPreference('feedPlayer:speed', 1, raw => {
  const value = decodeNumber(raw);
  return SPEED_STEPS.includes(value) ? value : null;
});

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------

function buildInitialState() {
  const volume = volumePreference.read();
  const speed = speedPreference.read();
  const preMuteVolume = volume > 0 ? volume : DEFAULT_VOLUME;
  return {
    activeMedia: null,      // null | { item, contentId, position? }
    pausedMedia: null,       // null | { item, contentId, position }
    inlineOwnerId: null,
    volume,                  // 0-1
    speed,                   // playback rate
    muted: volume === 0,
    preMuteVolume,
  };
}

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

// Only park a seekable position observed for the current renderer. The
// shared session checks ownership and maps native to content seconds.
function capturePosition(controller) {
  const observation = controller?.portability.getNativeObservation();
  const item = controller?.getSnapshot().currentItem;
  const timeline = item?.contentTimeline;
  if (!item || item.isLive || observation?.identity?.contentId !== item.contentId
    || timeline?.rendererStartSeconds !== timeline?.contentStartSeconds) return null;
  const { contentSeconds, currentTime, duration, ended } = observation;
  return !ended && Number.isFinite(contentSeconds) && contentSeconds >= 0
    && Number.isFinite(duration) && currentTime >= 0 && currentTime < duration
    ? { contentId: item.contentId, position: contentSeconds } : null;
}

function parkMedia(active, captured) {
  return { ...active, position: captured?.contentId === active.contentId ? captured?.position : null };
}

function feedPlayerReducer(state, action) {
  switch (action.type) {
    case 'SELECT':
      return { ...state, ...action.payload, inlineOwnerId: null };

    case 'CLAIM_INLINE':
      return { ...state, inlineOwnerId: action.payload.ownerId };

    case 'RELEASE_INLINE':
      return state.inlineOwnerId === action.payload.ownerId
        ? { ...state, inlineOwnerId: null }
        : state;

    case 'SET_VOLUME': {
      const volume = Math.max(0, Math.min(1, action.payload));
      volumePreference.write(volume);
      return {
        ...state,
        volume,
        muted: volume === 0,
        preMuteVolume: volume > 0 ? volume : state.preMuteVolume,
      };
    }

    case 'TOGGLE_MUTE': {
      if (state.muted || state.volume === 0) {
        const volume = state.preMuteVolume > 0 ? state.preMuteVolume : DEFAULT_VOLUME;
        volumePreference.write(volume);
        return { ...state, muted: false, volume, preMuteVolume: volume };
      }
      return { ...state, muted: true, preMuteVolume: state.volume, volume: 0 };
    }

    case 'SET_SPEED': {
      const speed = action.payload;
      speedPreference.write(speed);
      return { ...state, speed };
    }

    case 'CYCLE_SPEED': {
      const idx = SPEED_STEPS.indexOf(state.speed);
      const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
      speedPreference.write(next);
      return { ...state, speed: next };
    }

    default:
      return state;
  }
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

const FeedPlayerContext = createContext(null);

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export function FeedPlayerProvider({ children }) {
  const [state, dispatch] = useReducer(feedPlayerReducer, undefined, buildInitialState);

  const controller = useContext(LocalSessionContext)?.controller;
  const snapshot = useControllerSnapshot(controller);
  const [target, setTarget] = useState(null);
  const current = snapshot?.currentItem;

  // The session owns playback. Retain the original article for display and
  // Resume previous, but follow changes made by the picker, retry or handoff.
  const activeMedia = useMemo(() => {
    if (!current) return null;
    if (current.contentId === state.activeMedia?.contentId) return state.activeMedia;
    const item = { id: current.contentId, title: current.title, image: current.thumbnail };
    return { item, contentId: current.contentId };
  }, [current, state.activeMedia]);

  useEffect(() => { controller?.config.setVolume(state.volume * 100); }, [controller, state.volume]);
  const supportsRate = typeof controller?.config?.setPlaybackRate === 'function' && controller.capabilities?.speed?.available !== false;
  const showSpeed = !controller || (supportsRate && adjustableNonMusic(snapshot));
  // Keep the spoken-word preference for the next item without speeding up music.
  const music = supportsRate && !snapshot?.currentItem?.isLive && isMusicPlayback(snapshot) && !snapshot?.config?.locked?.includes('rate');
  useEffect(() => {
    if (controller && (showSpeed || music)) controller.config.setPlaybackRate(music ? 1 : state.speed);
  }, [controller, showSpeed, music, state.speed]);

  const stop = useCallback(() => controller?.transport.stop(), [controller]);

  const play = useCallback((item, contentId) => {
    if (!controller || !contentId) return;
    const previous = state.pausedMedia;
    const resume = previous?.contentId === contentId;
    const next = resume ? previous : { item, contentId };
    const input = feedMedia(next.item, contentId);
    if (Number.isFinite(next.position)) Object.assign(input, { seconds: next.position, resume: false });
    const pausedMedia = activeMedia && activeMedia.contentId !== contentId
      ? parkMedia(activeMedia, capturePosition(controller))
      : resume ? null : previous;
    setTarget(null);
    dispatch({ type: 'SELECT', payload: { activeMedia: next, pausedMedia } });
    controller.queue.playNow(input, { clearRest: true });
  }, [controller, activeMedia, state.pausedMedia]);

  const resumePaused = useCallback(() => {
    const media = state.pausedMedia;
    if (media) play(media.item, media.contentId);
  }, [play, state.pausedMedia]);

  const claimInlinePlayback = useCallback(ownerId => {
    if (ownerId) dispatch({ type: 'CLAIM_INLINE', payload: { ownerId } });
  }, []);

  const releaseInlinePlayback = useCallback(ownerId => {
    if (ownerId) dispatch({ type: 'RELEASE_INLINE', payload: { ownerId } });
  }, []);

  const setVolume = useCallback((v) => {
    dispatch({ type: 'SET_VOLUME', payload: v });
  }, []);

  const toggleMute = useCallback(() => {
    dispatch({ type: 'TOGGLE_MUTE' });
  }, []);

  const setSpeed = useCallback((s) => {
    dispatch({ type: 'SET_SPEED', payload: s });
  }, []);

  const cycleSpeed = useCallback(() => {
    dispatch({ type: 'CYCLE_SPEED' });
  }, []);

  // Memoize context value to prevent unnecessary consumer re-renders.
  // Without this, every provider render creates a new object reference,
  // triggering all consumers (Scroll, FeedLayout, etc.) to re-render.
  const value = useMemo(() => ({
    ...state, showSpeed, activeMedia,
    controller, target, setTarget,
    play,
    stop,
    resumePaused,
    claimInlinePlayback,
    releaseInlinePlayback,
    setVolume,
    toggleMute,
    setSpeed,
    cycleSpeed,
    dispatch,
  }), [
    state, showSpeed, activeMedia, controller, target,
    play, stop, resumePaused, claimInlinePlayback, releaseInlinePlayback, setVolume, toggleMute,
    setSpeed, cycleSpeed,
  ]);

  return (
    <FeedPlayerContext.Provider value={value}>
      {children}
    </FeedPlayerContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useFeedPlayer() {
  const ctx = useContext(FeedPlayerContext);
  if (!ctx) {
    throw new Error('useFeedPlayer must be used within a FeedPlayerProvider');
  }
  return ctx;
}
