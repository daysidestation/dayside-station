import { useEffect, useRef } from 'react';
import { PianoKeyboard } from '../components/PianoKeyboard.jsx';
import { useHeldKeys } from './keyBoard.js';

export function Keys({ board, label, ...props }) {
  const activeNotes = useHeldKeys(board);
  return <div className="lesson-keys" role="group" aria-label={label}><PianoKeyboard activeNotes={activeNotes} {...props} /></div>;
}

/** The other end's voice. A browser that refuses sound before a press plays it on the next one. */
export function Voice({ stream }) {
  const element = useRef(null);
  useEffect(() => {
    const audio = element.current;
    audio.srcObject = stream;
    if (!stream) return undefined;
    const play = () => { audio.play()?.catch?.(() => {}); };
    play();
    window.addEventListener('pointerdown', play);
    return () => window.removeEventListener('pointerdown', play);
  }, [stream]);
  return <audio ref={element} autoPlay />;
}

export function Face({ stream, label, mirrored = false }) {
  const element = useRef(null);
  useEffect(() => {
    element.current.srcObject = stream;
    if (stream) element.current.play()?.catch?.(() => {});
  }, [stream]);
  return <video ref={element} className="lesson-face" data-mirrored={mirrored || undefined} aria-label={label} autoPlay playsInline muted />;
}
