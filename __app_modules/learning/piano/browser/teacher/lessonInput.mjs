import { maxPresses, practicing } from '../../portable/music/instruction.mjs';

// One local lease, one binding per physical input. Playback never loops
// through a hardware output that might echo back as the student's playing.
export function lessonInput({ sound, passage, onPress, initialNotes = [], changed = () => {} }) {
  const ports = new Map();
  const held = new Map();
  let stage = 'practice';
  let notes = initialNotes.slice();
  function release() {
    for (const midi of held.keys()) sound(midi, 0);
    held.clear();
    changed();
  }
  function disconnect(device) {
    for (const [source, id] of ports) if (id === device) ports.delete(source);
    for (const [midi, id] of held) if (id === device) {
      held.delete(midi);
      sound(midi, 0);
    }
    changed();
  }
  return {
    passage, disconnect, release,
    held: () => [...held.keys()],
    notes: () => notes.slice(),
    stage(next) { stage = next; release(); },
    reset() { notes = []; release(); },
    bind(source, device) {
      if (device && [...ports.values()].includes(device)) return false;
      if (ports.has(source)) disconnect(ports.get(source));
      if (device) ports.set(source, device);
      return true;
    },
    note(device, midi, velocity) {
      if (!Number.isInteger(midi) || midi < 0 || midi > 127) return;
      if (!velocity) {
        if (held.get(midi) !== device) return;
        held.delete(midi);
      } else {
        const source = device === 'playback' ? 'playback' : device === 'touch' ? (stage === 'demo' ? 'teacher' : 'student')
          : [...ports].find(([, id]) => id === device)?.[0];
        if (source === 'student' && practicing(stage)) {
          if (notes.length >= maxPresses) return;
          notes.push({ source, midi });
        } else if (!(source === 'teacher' && stage === 'demo') && !(source === 'playback' && stage === 'playback')) return;
        held.set(midi, device);
        if (source !== 'playback') onPress?.(midi);
      }
      sound(midi, velocity);
      changed();
    },
  };
}

export function lessonSound() {
  let context;
  const voices = new Map();
  const enable = () => {
    if (!window.AudioContext) return;
    context ??= new window.AudioContext();
    if (context.state === 'suspended') void context.resume();
  };
  function sound(midi, velocity) {
    voices.get(midi)?.stop();
    voices.delete(midi);
    if (!velocity || !context) return;
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    envelope.gain.setValueAtTime(velocity / 1000, context.currentTime);
    envelope.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 3);
    voice.connect(envelope).connect(context.destination);
    voice.start();
    voice.stop(context.currentTime + 3);
    voices.set(midi, voice);
  }
  return { sound, enable, close() { voices.clear(); void context?.close(); context = null; } };
}
