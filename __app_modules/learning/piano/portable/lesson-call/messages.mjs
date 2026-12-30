/**
 * What the two pianos of a lesson call tell each other:
 *   { type: 'note', note, velocity }          velocity 0 lets the key go
 *   { type: 'pedal', value }                  the sustain pedal
 *   { type: 'state', held, camera, mic, sounding, voice, speaker }  sent whenever the line comes up or one of them changes.
 *       From the piano: `voice` is how loud the teacher is there (0 to 100), `speaker` whether its speaker is playing the call
 *   { type: 'set', voice }                    the teacher changes that loudness
 *   { type: 'video', do, contentId, to }      the teacher plays, pauses or moves the learner's video: view.mjs
 *   { type: 'view', view } and { type: 'score', ... }  what the learner has open: view.mjs
 */
import { readScorePart, readVideoRequest, readView } from './view.mjs';

const byte = value => Number.isInteger(value) && value >= 0 && value <= 127;
const flag = value => value === true;
const level = value => Number.isInteger(value) && value >= 0 && value <= 100;

/** A message this version understands, or null. The other end is a page too, so nothing in it is trusted. */
export function readMessage(raw) {
  if (raw?.type === 'note' && byte(raw.note) && byte(raw.velocity)) return { type: 'note', note: raw.note, velocity: raw.velocity };
  if (raw?.type === 'pedal' && byte(raw.value)) return { type: 'pedal', value: raw.value };
  if (raw?.type === 'set' && level(raw.voice)) return { type: 'set', voice: raw.voice };
  if (raw?.type === 'view') return { type: 'view', view: readView(raw.view) };
  if (raw?.type === 'video') return readVideoRequest(raw);
  if (raw?.type === 'score') return readScorePart(raw);
  if (raw?.type !== 'state') return null;
  const held = Array.isArray(raw.held) ? raw.held.slice(0, 128).filter(byte) : [];
  return { type: 'state', held, camera: flag(raw.camera), mic: flag(raw.mic), sounding: flag(raw.sounding),
    voice: level(raw.voice) ? raw.voice : null, speaker: typeof raw.speaker === 'boolean' ? raw.speaker : null };
}

/** A MIDI message as one of the above, or null for anything a lesson does not carry. */
export function fromMidi([first, second, third]) {
  const kind = first & 0xf0;
  // The accompaniment and drum channels are the instrument playing by itself.
  if ((first & 0x0f) > 3) return null;
  if (kind === 0x90) return readMessage({ type: 'note', note: second, velocity: third });
  if (kind === 0x80) return readMessage({ type: 'note', note: second, velocity: 0 });
  if (kind === 0xb0 && second === 64) return readMessage({ type: 'pedal', value: third });
  return null;
}
