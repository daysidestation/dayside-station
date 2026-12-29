import { useEffect, useRef } from 'react';
import { useBackgroundMusic } from '../../../../../media/art/browser/music/useBackgroundMusic.js';
import { getPlayerQueueOpRegistry } from '../../../../../../__capabilities/playback/browser/contracts.mjs';
import { usePianoMix } from '../usePianoMix.js';

/**
 * The music of a picture on the stage, from the piano room's own speaker. It keeps playing while the same
 * music goes on under the next picture, and stops with the first card that has none. Pause and Play from
 * the phone act on it, and the tablet's media level sets its loudness.
 */
export function StageMusic({ music }) {
  const audioRef = useRef(null);
  const { mediaLevel = 1, mediaGain = mediaLevel } = usePianoMix() ?? {};
  useBackgroundMusic(audioRef, { ...music, volume: (music.volume ?? 0.25) * mediaGain });
  // The registry turns a throw into a refusal, so the phone is told when the music did not start.
  useEffect(() => getPlayerQueueOpRegistry().register(({ op }) => {
    if (op === 'pause') { audioRef.current.pause(); return undefined; }
    if (op === 'play') return audioRef.current.play();
    return { ok: false, code: 'UNSUPPORTED', error: 'The music on the stage only pauses and plays' };
  }), []);
  return <audio ref={audioRef} data-testid="stage-music" data-role="ambient" />;
}
