import { materializePianoScalePrompt } from './pianoScale.mjs';
import { libraryScoreLocalPath } from './practiceKey.mjs';
import { musicXmlToNotes } from '../../../../../__capabilities/music-notation/portable/musicXmlToNotes.mjs';

export const scales = ['C', 'G', 'D', 'F', 'A', 'E', 'B'];
export const maxPresses = 256;
export const practicing = stage => stage === 'practice' || stage === 'backing';

export function readMaterial(material) {
  if (material?.owner !== 'piano') return null;
  const { id, revision } = material;
  const scale = scales.find(key => 'scale-' + key === id);
  if (scale && revision === '1') return { scale, title: scale + ' major scale', passage: null };
  const match = /^([a-f0-9]{64}):([1-9]\d{0,4})-([1-9]\d{0,4})$/.exec(revision);
  if (!match || !libraryScoreLocalPath(id) || Number(match[3]) < Number(match[2])) return null;
  return { id, revision: match[1], passage: match[2] + '-' + match[3], title: id.split('/').pop() };
}

// The same native material drives playback in the browser and untimed
// assessment on the server. Positions are one-based inclusive bar ordinals.
export function eventsFor({ scale, passage }, xml) {
  if (scale) return materializePianoScalePrompt({ scale: { tonic: scale, mode: 'major', octave: 4 } }).expected_events;
  const [start, end] = passage.split('-').map(Number);
  const parts = xml.replace(/<!--[\s\S]*?-->/g, '').match(/<part\b(?!-)[^>]*>[\s\S]*?<\/part>/g);
  if (!parts?.length) return [];
  const events = new Map();
  for (const part of parts) {
    const bars = part.match(/<measure\b[^>]*>[\s\S]*?<\/measure>/g);
    if (!bars || end > bars.length) return [];
    const attributes = bars.slice(0, start - 1).join('').match(/<attributes\b[^>]*>[\s\S]*?<\/attributes>/g) ?? [];
    const source = attributes.reverse().join('') + bars.slice(start - 1, end).join('');
    const { ppq, notes } = musicXmlToNotes(source);
    for (const { ticks, durationTicks, midi } of notes) {
      if (!Number.isInteger(midi) || midi < 0 || midi > 127 || ticks < 0 || ppq <= 0) return [];
      const onsetQuarter = ticks / ppq;
      const event = events.get(onsetQuarter) ?? { onsetQuarter, notes: [] };
      if (!event.notes.some(note => note.midi === midi)) event.notes.push({ midi, durationQuarters: durationTicks / ppq });
      events.set(onsetQuarter, event);
    }
  }
  return [...events.values()].sort((a, b) => a.onsetQuarter - b.onsetQuarter);
}
