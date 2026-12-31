import { useEffect, useId, useRef, useState } from 'react';
import './parts.scss';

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
  return <span className="call-level">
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

/** Someone's camera. Until it shows a picture, `children` stand in for it: never the browser's own placeholder. */
export function CallVideo({ stream, label, mirrored = false, children }) {
  const element = useRef(null);
  const [showing, setShowing] = useState(false);
  useEffect(() => {
    setShowing(false);
    element.current.srcObject = stream;
    if (stream) element.current.play()?.catch?.(() => {});
  }, [stream]);
  return <span className="call-video" data-mirrored={mirrored || undefined} data-showing={showing || undefined}>
    <video ref={element} aria-label={label} autoPlay playsInline muted onPlaying={() => setShowing(true)} />
    {!showing && children && <span className="call-video__still">{children}</span>}
  </span>;
}
