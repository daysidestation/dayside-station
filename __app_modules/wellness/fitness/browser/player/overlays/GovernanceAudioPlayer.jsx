import React, { useEffect, useRef, useMemo } from 'react';
import PropTypes from 'prop-types';
import { DaysideMediaPath } from '@/lib/api.mjs';
import { bindSource } from '../../../../../../__capabilities/audio-mix/browser/public.js';

/**
 * Lightweight audio player for governance overlay sounds.
 * Replaces the heavy Player component with a simple <audio> element.
 * Its loudness is the audio mix's `governance.lock_music` asset: the element
 * is bound once and nothing here writes a volume.
 */
export const LOCK_MUSIC_ASSET = 'governance.lock_music';

const AUDIO_TRACKS = {
  init: 'audio/sfx/bgmusic/fitness/start',
  locked: 'audio/sfx/bgmusic/fitness/locked'
};

const GovernanceAudioPlayer = React.memo(function GovernanceAudioPlayer({
  trackKey,
  loop = true,
  paused = false
}) {
  const audioRef = useRef(null);
  const currentTrackRef = useRef(null);
  const playAttemptRef = useRef(null);

  // Memoize the audio source URL
  const audioSrc = useMemo(() => {
    if (!trackKey || !AUDIO_TRACKS[trackKey]) return null;
    return DaysideMediaPath(`/media/${AUDIO_TRACKS[trackKey]}.mp3`);
  }, [trackKey]);

  // The mix is the element's one volume writer. This effect is declared first,
  // so the element is bound before the playback effect's first play().
  useEffect(() => {
    const audio = audioRef.current;
    return audio ? bindSource(audio, LOCK_MUSIC_ASSET) : undefined;
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    // Cancel any pending play attempt
    if (playAttemptRef.current) {
      playAttemptRef.current = null;
    }

    // No track to play - pause and reset
    if (!audioSrc) {
      if (!audio.paused) {
        audio.pause();
      }
      audio.currentTime = 0;
      currentTrackRef.current = null;
      return;
    }

    // Same track already playing - nothing to do
    if (currentTrackRef.current === audioSrc && !audio.paused) return;

    // New track - load and play
    currentTrackRef.current = audioSrc;
    audio.src = audioSrc;
    audio.loop = loop;

    // Attempt to play (unless currently paused by an overlay, e.g. a voice memo)
    if (paused) return;
    playAttemptRef.current = audio.play().catch((err) => {
      // Autoplay blocked is common - don't log as error
      if (err.name !== 'AbortError' && err.name !== 'NotAllowedError') {
        console.warn('[GovernanceAudioPlayer] Playback failed:', err.message);
      }
    });

    return () => {
      // Cleanup on unmount or track change
      if (playAttemptRef.current) {
        playAttemptRef.current = null;
      }
    };
  }, [audioSrc, loop, paused]);

  // Pause/resume in place (no position reset) when an overlay requests silence.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !audioSrc) return;
    if (paused) {
      audio.pause();
    } else {
      audio.play().catch(() => {});
    }
  }, [paused, audioSrc]);

  // Cleanup on unmount
  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (audio) {
        audio.pause();
        audio.src = '';
      }
    };
  }, []);

  return (
    <audio
      ref={audioRef}
      preload="auto"
      style={{ display: 'none' }}
      aria-hidden="true"
    />
  );
}, (prevProps, nextProps) => {
  // Custom comparison - only re-render if trackKey, loop or paused change
  if (prevProps.trackKey !== nextProps.trackKey) return false;
  if (prevProps.loop !== nextProps.loop) return false;
  if (prevProps.paused !== nextProps.paused) return false;
  return true;
});

GovernanceAudioPlayer.propTypes = {
  trackKey: PropTypes.oneOf(['init', 'locked', null]),
  loop: PropTypes.bool,
  paused: PropTypes.bool
};

export default GovernanceAudioPlayer;
