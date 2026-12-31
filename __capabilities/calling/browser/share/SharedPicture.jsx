import { useEffect, useRef } from 'react';

/** The picture and sound that arrive. A browser that refuses sound before a press still shows the picture. */
export function SharedPicture({ stream, onPicture, onMuted, videoRef }) {
  const own = useRef(null);
  const element = videoRef ?? own;
  const muted = useRef(onMuted); muted.current = onMuted;
  useEffect(() => {
    const video = element.current;
    if (!video || !stream) return;
    video.srcObject = stream;
    // Any other refusal is this effect running again with a newer stream, which plays by itself.
    video.play()?.catch?.(error => {
      if (error.name !== 'NotAllowedError') return;
      muted.current?.();
      video.muted = true;
      video.play()?.catch?.(() => {});
    });
  }, [element, stream]);
  return <video ref={element} autoPlay playsInline onLoadedData={() => onPicture?.(element.current)} aria-label="Shared screen" />;
}
