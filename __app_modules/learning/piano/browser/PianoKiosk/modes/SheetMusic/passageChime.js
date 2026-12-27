// passageChime.js — the short sound for a passage turning Silver or Gold, and the
// longer one for a whole piece. Synthesized through the player's own WebAudio
// context (the metronome click's), so there is no asset to load and nothing new
// to unlock. Best effort: a refused context costs the celebration nothing.
import { audioContext } from './click.js';

// Pitches in Hz. Silver is a rising fifth, Gold the same figure a third higher.
const FIGURES = Object.freeze({
  silver: [659.25, 987.77],
  gold: [783.99, 1174.66],
});
const PIECE = Object.freeze({
  silver: [523.25, 659.25, 783.99, 1046.5],
  gold: [659.25, 783.99, 987.77, 1318.51],
});

function tone(ac, frequency, at, seconds, gain) {
  const osc = ac.createOscillator();
  const envelope = ac.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(frequency, at);
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(gain, at + 0.012);
  envelope.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
  osc.connect(envelope).connect(ac.destination);
  osc.start(at);
  osc.stop(at + seconds + 0.02);
  return osc;
}

// Book only a complete figure that fits inside the current grant. Disconnect
// every oscillator on teardown, including those waiting on the audio clock.
export function playPassageChime({ level = 'silver', piece = false } = {}, isCurrent = () => true) {
  const notes = (piece ? PIECE : FIGURES)[level] ?? FIGURES.silver;
  const step = piece ? 0.13 : 0.11;
  const last = piece ? 0.9 : 0.32;
  if (!isCurrent(((notes.length - 1) * step + last + 0.02) * 1000)) return null;
  const tones = [];
  const cancel = () => {
    for (const osc of tones.splice(0)) {
      try { osc.disconnect(); } catch { /* audio device already gone */ }
    }
  };
  try {
    const ac = audioContext();
    if (!ac) return null;
    if (ac.state === 'suspended') ac.resume?.();
    const start = ac.currentTime;
    notes.forEach((frequency, index) => tones.push(tone(ac, frequency, start + index * step,
      index === notes.length - 1 ? last : 0.32, 0.09)));
    return { cancel };
  } catch { cancel(); return null; }
}

export default playPassageChime;
