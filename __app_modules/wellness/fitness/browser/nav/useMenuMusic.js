import { useEffect, useRef, useCallback } from 'react';
import getLogger from '@/lib/logging/Logger.js';
import { bindSource, fadingElementSink } from '../../../../../__capabilities/audio-mix/browser/public.js';

const FADE_MS = 500;

/** The audio mix asset menu music plays as (Background). */
export const MENU_MUSIC_ASSET = 'menu_music';

let _logger;
const logger = () => {
  if (!_logger) _logger = getLogger().child({ component: 'useMenuMusic' });
  return _logger;
};

/**
 * Cancel a running rAF fade.
 */
const cancelFade = (handleRef) => {
  if (handleRef.current != null) {
    cancelAnimationFrame(handleRef.current);
    handleRef.current = null;
  }
};

/**
 * Linear rAF fade of a slot's fade factor (0..1, under the mix gain) to
 * `to` over durationMs. Stores rAF id in handleRef. Calls onDone when complete.
 */
const startFade = (slot, to, durationMs, handleRef, onDone) => {
  cancelFade(handleRef);
  if (!slot) return;
  const from = slot.sink.getFade();

  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / durationMs);
    slot.sink.setFade(from + (to - from) * t);
    if (t < 1) {
      handleRef.current = requestAnimationFrame(tick);
    } else {
      handleRef.current = null;
      onDone?.();
    }
  };
  handleRef.current = requestAnimationFrame(tick);
};

/** One of the two crossfade slots: its element, bound to the mix through a fading sink. */
const createSlot = () => {
  const el = new Audio();
  const sink = fadingElementSink(el, { fade: 0 });
  const unbind = bindSource(el, MENU_MUSIC_ASSET, { sink });
  return { el, sink, unbind };
};

/**
 * useMenuMusic — ambient background music for the fitness browse screens.
 *
 * Loudness is the audio mix's `menu_music` asset (Background channel); the
 * hook only fades each slot in and out under it and never writes a volume.
 *
 * @param {object} opts
 * @param {boolean}  opts.isActive       - True when menu music should play.
 * @param {*}        opts.trackChangeKey - Changing this triggers a crossfade to a new track.
 * @param {string[]} opts.trackUrls      - Fully-qualified audio URLs to pick from.
 */
const useMenuMusic = ({ isActive, trackChangeKey, trackUrls = [] }) => {
  const audioA = useRef(null);
  const audioB = useRef(null);
  const activeSlot = useRef('a');
  const lastUrl = useRef(null);
  const fadeHandleA = useRef(null);
  const fadeHandleB = useRef(null);
  // Guards trackChangeKey effect from firing on initial mount
  const hasStarted = useRef(false);

  // Stable refs so effects don't re-subscribe on every render
  const trackUrlsRef = useRef(trackUrls);
  useEffect(() => { trackUrlsRef.current = trackUrls; }, [trackUrls]);

  const isActiveRef = useRef(isActive);
  useEffect(() => { isActiveRef.current = isActive; }, [isActive]);

  const getSlot = (name) => name === 'a' ? audioA.current : audioB.current;
  const getFadeHandle = (name) => name === 'a' ? fadeHandleA : fadeHandleB;

  const pickTrack = useCallback(() => {
    const urls = trackUrlsRef.current;
    if (!urls.length) return null;
    if (urls.length === 1) return urls[0];
    let candidate;
    let attempts = 0;
    do {
      candidate = urls[Math.floor(Math.random() * urls.length)];
      attempts++;
    } while (candidate === lastUrl.current && attempts < 10);
    return candidate;
  }, []);

  // Start a brand-new random track on the given slot, fading in from 0.
  // Used both for track-end continuation and could be reused elsewhere.
  const startFreshTrack = useCallback((slotName) => {
    const slot = getSlot(slotName);
    const handle = getFadeHandle(slotName);
    if (!slot) return;
    const audio = slot.el;
    const url = pickTrack();
    if (!url) return;
    lastUrl.current = url;
    audio.src = url;
    cancelFade(handle);
    slot.sink.setFade(0);
    audio.load();
    audio.play().catch(err => logger().warn('menu-music.continue-play-failed', { message: err?.message }));
    startFade(slot, 1, FADE_MS, handle, null);
    logger().info('menu-music.track-ended-continue', { slot: slotName });
  }, [pickTrack]);

  // Create Audio elements once on mount, destroy on unmount
  useEffect(() => {
    audioA.current = createSlot();
    audioB.current = createSlot();

    const onEndedA = () => {
      if (isActiveRef.current && activeSlot.current === 'a') startFreshTrack('a');
    };
    const onEndedB = () => {
      if (isActiveRef.current && activeSlot.current === 'b') startFreshTrack('b');
    };
    audioA.current.el.addEventListener('ended', onEndedA);
    audioB.current.el.addEventListener('ended', onEndedB);

    logger().info('menu-music.init');

    return () => {
      audioA.current?.el.removeEventListener('ended', onEndedA);
      audioB.current?.el.removeEventListener('ended', onEndedB);
      cancelFade(fadeHandleA);
      cancelFade(fadeHandleB);
      audioA.current?.el.pause();
      audioB.current?.el.pause();
      audioA.current?.unbind();
      audioB.current?.unbind();
      audioA.current = null;
      audioB.current = null;
      logger().info('menu-music.destroy');
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // isActive: start/stop music
  useEffect(() => {
    const slotName = activeSlot.current;
    const slot = getSlot(slotName);
    const handle = getFadeHandle(slotName);
    if (!slot) return;
    const audio = slot.el;

    if (isActive) {
      if (!audio.src || audio.ended) {
        const url = pickTrack();
        if (!url) return;
        lastUrl.current = url;
        audio.src = url;
        audio.load();
        logger().info('menu-music.track-loaded', { slot: slotName });
      }
      audio.play().catch(err => logger().warn('menu-music.play-failed', { message: err?.message }));
      startFade(slot, 1, FADE_MS, handle, null);
      hasStarted.current = true;
      logger().info('menu-music.started', { slot: slotName });
    } else {
      if (!hasStarted.current) return;
      startFade(slot, 0, FADE_MS, handle, () => {
        audio.pause();
        logger().info('menu-music.paused', { slot: slotName });
      });
    }
  }, [isActive]); // eslint-disable-line react-hooks/exhaustive-deps

  // trackChangeKey: crossfade to new track
  useEffect(() => {
    if (!hasStarted.current || !isActive || !trackUrlsRef.current.length) return;

    const outSlot = activeSlot.current;
    const inSlot = outSlot === 'a' ? 'b' : 'a';
    const out = getSlot(outSlot);
    const into = getSlot(inSlot);
    const outHandle = getFadeHandle(outSlot);
    const inHandle = getFadeHandle(inSlot);
    if (!out || !into) return;
    const outAudio = out.el;
    const inAudio = into.el;

    const url = pickTrack();
    if (!url) return;
    lastUrl.current = url;

    inAudio.src = url;
    cancelFade(inHandle);
    into.sink.setFade(0);
    inAudio.load();
    inAudio.play().catch(err => logger().warn('menu-music.crossfade-play-failed', { message: err?.message }));

    startFade(into, 1, FADE_MS, inHandle, null);
    startFade(out, 0, FADE_MS, outHandle, () => {
      outAudio.pause();
      outAudio.removeAttribute('src');
      outAudio.load();
    });

    activeSlot.current = inSlot;
    logger().info('menu-music.crossfade', { from: outSlot, to: inSlot });
  }, [trackChangeKey]); // eslint-disable-line react-hooks/exhaustive-deps
};

export default useMenuMusic;
