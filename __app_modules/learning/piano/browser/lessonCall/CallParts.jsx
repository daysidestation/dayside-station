import { useEffect, useId, useRef, useState } from 'react';
import { PianoKeyboard } from '../components/PianoKeyboard.jsx';
import { useHeldKeys } from './keyBoard.js';

/** One person's keys. `player` picks their colour, the same on both ends of the call. */
export function Keys({ board, label, player, ...props }) {
  const activeNotes = useHeldKeys(board);
  return <div className="lesson-keys" data-player={player} role="group" aria-label={label}><PianoKeyboard activeNotes={activeNotes} {...props} /></div>;
}

/** A person's name in the colour of their keys. */
export const Player = ({ player, children }) => <strong className="lesson-player" data-player={player}>{children}</strong>;

const readLevel = (key, initial) => {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    return Number.isInteger(saved) && saved >= 0 && saved <= 100 ? saved : initial;
  } catch { return initial; }
};
/** A loudness from 0 to 100 that this browser remembers. */
// eslint-disable-next-line react-refresh/only-export-components
export function useLevel(key, initial = 100) {
  const [level, setLevel] = useState(() => readLevel(key, initial));
  useEffect(() => { try { localStorage.setItem(key, String(level)); } catch { /* storage unavailable */ } }, [key, level]);
  return [level, setLevel];
}
export function Level({ label, value, onChange, disabled = false }) {
  const id = useId();
  return <span className="lesson-level">
    <label htmlFor={id}>{label}</label>
    <input id={id} type="range" min="0" max="100" step="5" value={value} disabled={disabled} aria-valuetext={value ? value + '%' : 'Off'}
      onChange={event => onChange(Number(event.target.value))} />
  </span>;
}

/** The other end's voice, `level` loud. A browser that refuses sound before a press plays it on the next one. */
export function Voice({ stream, level = 100, onBlocked }) {
  const element = useRef(null);
  const blocked = useRef(onBlocked); blocked.current = onBlocked;
  // Loudness is heard by ratio, so the slider is squared.
  useEffect(() => { element.current.volume = (level / 100) ** 2; }, [level]);
  useEffect(() => {
    const audio = element.current;
    audio.srcObject = stream;
    if (!stream) return undefined;
    const play = () => audio.play()?.catch?.(error => { if (error.name === 'NotAllowedError') blocked.current?.(); });
    void play();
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
