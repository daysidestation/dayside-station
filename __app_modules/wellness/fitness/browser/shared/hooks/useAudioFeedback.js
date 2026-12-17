import { useCallback, useEffect, useRef } from 'react';
import getLogger from '@/lib/logging/Logger.js';
import { bindSource } from '../../../../../../__capabilities/audio-mix/browser/public.js';

/** The audio mix asset every UI feedback sound plays as (Effects). */
export const UI_FEEDBACK_ASSET = 'ui_feedback';

/**
 * Short UI feedback sounds (click, success, error, count). Each sound's
 * element is bound to the `ui_feedback` asset once, so the audio mix is its
 * one volume writer.
 */
const useAudioFeedback = ({ sounds = {} } = {}) => {
  const audioCache = useRef({});

  useEffect(() => () => {
    Object.values(audioCache.current).forEach(({ unbind }) => unbind());
    audioCache.current = {};
  }, []);

  const play = useCallback((soundName) => {
    const src = sounds[soundName];
    if (!src) return;

    let entry = audioCache.current[soundName];
    if (!entry || entry.src !== src) {
      entry?.unbind();
      const audio = new Audio(src);
      entry = { src, audio, unbind: bindSource(audio, UI_FEEDBACK_ASSET) };
      audioCache.current[soundName] = entry;
    }

    const { audio } = entry;
    audio.currentTime = 0;
    audio.play().catch(err => getLogger().warn('audio_feedback.playback_failed', { error: err.message || err }));
  }, [sounds]);

  const playClick = useCallback(() => play('click'), [play]);
  const playSuccess = useCallback(() => play('success'), [play]);
  const playError = useCallback(() => play('error'), [play]);
  const playCount = useCallback(() => play('count'), [play]);

  return {
    play,
    playClick,
    playSuccess,
    playError,
    playCount
  };
};

export default useAudioFeedback;
