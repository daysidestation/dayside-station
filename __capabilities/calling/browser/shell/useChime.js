import { useEffect } from 'react';

/** Two soft notes every few seconds while it rings. */
export function useChime(ringing) {
  useEffect(() => {
    if (!ringing || typeof AudioContext === 'undefined') return undefined;
    const context = new AudioContext();
    const chime = () => [660, 880].forEach((frequency, i) => {
      const at = context.currentTime + i * 0.35, tone = context.createOscillator(), level = context.createGain();
      tone.frequency.value = frequency;
      level.gain.setValueAtTime(0, at); level.gain.linearRampToValueAtTime(0.2, at + 0.03); level.gain.exponentialRampToValueAtTime(0.001, at + 0.9);
      tone.connect(level).connect(context.destination); tone.start(at); tone.stop(at + 1);
    });
    chime();
    const timer = setInterval(chime, 3_000);
    return () => { clearInterval(timer); context.close().catch(() => {}); };
  }, [ringing]);
}
