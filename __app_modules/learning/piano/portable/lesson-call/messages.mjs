/**
 * What the two pianos of a lesson call tell each other:
 *   { type: 'note', note, velocity }          velocity 0 lets the key go
 *   { type: 'pedal', value }                  the sustain pedal
 *   { type: 'state', held, camera, mic, sounding }  sent whenever the line comes up or one of them changes
 */
const byte = value => Number.isInteger(value) && value >= 0 && value <= 127;
const flag = value => value === true;

/** A message this version understands, or null. The other end is a page too, so nothing in it is trusted. */
export function readMessage(raw) {
  if (raw?.type === 'note' && byte(raw.note) && byte(raw.velocity)) return { type: 'note', note: raw.note, velocity: raw.velocity };
  if (raw?.type === 'pedal' && byte(raw.value)) return { type: 'pedal', value: raw.value };
  if (raw?.type !== 'state') return null;
  const held = Array.isArray(raw.held) ? raw.held.slice(0, 128).filter(byte) : [];
  return { type: 'state', held, camera: flag(raw.camera), mic: flag(raw.mic), sounding: flag(raw.sounding) };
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
