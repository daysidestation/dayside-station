/** A tiny music box: turns written notes into WAV files, so the demo needs no downloads. */

const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "C4/1 F#4/0.5 -/2" → [{ midi, beats }]; a note with no length lasts one beat. */
export function parseTune(text) {
  return text.trim().split(/\s+/).map((token) => {
    const [name, length = '1'] = token.split('/');
    const beats = Number(length);
    if (name === '-') return { midi: null, beats };
    const match = /^([A-G])([#b]?)(\d)$/.exec(name);
    if (!match || !(beats > 0)) throw new Error(`Not a note: ${token}`);
    const accidental = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0;
    return { midi: 12 * (Number(match[3]) + 1) + STEPS[match[1]] + accidental, beats };
  });
}

export const tuneBeats = (notes) => notes.reduce((sum, note) => sum + note.beats, 0);

/** Seconds a tune lasts, with the short tail that lets the last note fade. */
export const tuneSeconds = (notes, bpm, tail = 1.5) => tuneBeats(notes) * 60 / bpm + tail;

/** Plucked notes over a soft octave below: mono samples. */
export function renderTune(notes, { bpm, rate = 11025, transpose = 0, tail = 1.5 }) {
  const samples = new Float32Array(Math.ceil(tuneSeconds(notes, bpm, tail) * rate));
  let start = 0;
  for (const { midi, beats } of notes) {
    const seconds = beats * 60 / bpm;
    if (midi !== null) {
      const step = 2 * Math.PI * 440 * 2 ** ((midi + transpose - 69) / 12) / rate;
      const from = Math.round(start * rate);
      const length = Math.min(samples.length - from, Math.round((seconds + 0.9) * rate));
      const attack = Math.max(1, Math.round(0.008 * rate));
      for (let i = 0; i < length; i += 1) {
        const t = i / rate;
        const phase = step * i;
        const fade = Math.exp(-2.4 * t) * Math.min(1, i / attack) * Math.min(1, (length - i) / (0.05 * rate));
        samples[from + i] += fade * (0.55 * Math.sin(phase) + 0.18 * Math.sin(2 * phase) * Math.exp(-3 * t)
          + 0.08 * Math.sin(3 * phase) * Math.exp(-5 * t) + 0.22 * Math.sin(phase / 2));
      }
    }
    start += seconds;
  }
  return { samples, rate };
}

/** A soft wash of low-passed noise that swells and falls, like rain or surf. */
export function renderWash({ seconds, random, rate = 8000, swellSeconds = 11, softness = 0.06 }) {
  const samples = new Float32Array(Math.round(seconds * rate));
  let level = 0;
  for (let i = 0; i < samples.length; i += 1) {
    level += softness * ((random() * 2 - 1) - level);
    const t = i / rate;
    const swell = 0.6 + 0.4 * Math.sin(2 * Math.PI * t / swellSeconds);
    const edge = Math.min(1, t / 3, (seconds - t) / 3);
    samples[i] = level * 2.6 * swell * edge;
  }
  return { samples, rate };
}

const chunk = (id, body) => {
  const head = Buffer.alloc(8);
  head.write(id, 0, 'ascii');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]);
};

/** Mono 16-bit PCM with its title, artist and album in the file, where players look for them. */
export function toWav({ samples, rate }, { title, artist, album } = {}) {
  const format = Buffer.alloc(16);
  format.writeUInt16LE(1, 0);
  format.writeUInt16LE(1, 2);
  format.writeUInt32LE(rate, 4);
  format.writeUInt32LE(rate * 2, 8);
  format.writeUInt16LE(2, 12);
  format.writeUInt16LE(16, 14);
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i] * 0.8)) * 32767), i * 2);
  }
  const tags = [['INAM', title], ['IART', artist], ['IPRD', album]]
    .filter(([, text]) => text)
    .map(([id, text]) => chunk(id, Buffer.from(`${text}\0`, 'latin1')));
  const list = tags.length ? [chunk('LIST', Buffer.concat([Buffer.from('INFO', 'ascii'), ...tags]))] : [];
  const body = Buffer.concat([Buffer.from('WAVE', 'ascii'), chunk('fmt ', format), ...list, chunk('data', data)]);
  return chunk('RIFF', body);
}
