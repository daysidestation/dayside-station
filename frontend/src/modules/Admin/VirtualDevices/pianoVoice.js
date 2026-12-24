import { createAppLogger } from '../../../lib/ui/createAppLogger.js';

const logger = createAppLogger('virtual-piano');
const GRAND_PIANO = 0;
const loadSynth = async (audioContext) => {
  const { createGmSynth } = await import('../../../../../__app_modules/learning/piano/browser/voice.mjs');
  const synth = createGmSynth({ audioContext });
  await synth.load(GRAND_PIANO);
  synth.setChannelProgram(0, GRAND_PIANO);
  return synth;
};

/** A struck string, roughly: for a station that has not installed the piano's recorded notes. */
function strike(context, note, force) {
  const gain = context.createGain();
  const from = context.currentTime;
  gain.gain.setValueAtTime(0.0001, from);
  gain.gain.exponentialRampToValueAtTime(0.28 * (force / 127), from + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, from + 3.5 - note / 48);
  gain.connect(context.destination);
  const pitch = 440 * 2 ** ((note - 69) / 12);
  const strings = [['triangle', pitch], ['sine', pitch * 2]].map(([type, hertz]) => {
    const string = context.createOscillator();
    string.type = type;
    string.frequency.value = hertz;
    string.connect(gain);
    string.start(from);
    string.stop(from + 4);
    return string;
  });
  return () => {
    gain.gain.cancelScheduledValues(context.currentTime);
    gain.gain.setTargetAtTime(0.0001, context.currentTime, 0.05);
    for (const string of strings) string.stop(context.currentTime + 0.4);
  };
}

/**
 * The virtual piano's own sound, from the bytes a MIDI cable carries. It is the
 * app's browser piano, and a plain tone until that is loaded. Nothing sounds
 * before the first note, and a browser lets it sound once its page was touched.
 */
export function createPianoVoice({ load = loadSynth } = {}) {
  let context = null;
  let synth = null;
  const sounding = new Map();
  const waiting = new Set();

  const wake = () => {
    if (!context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return false;
      context = new Context();
      load(context).then((loaded) => { synth = loaded; }, (error) => logger.info('virtual_piano.plain_tone', { reason: error?.message }));
    }
    if (context.state === 'suspended') void context.resume();
    return true;
  };
  const release = (note) => { sounding.get(note)?.(); sounding.delete(note); };
  const act = ([status, note, force]) => {
    const kind = status & 0xf0;
    if (kind !== 0x90 && kind !== 0x80) return;
    release(note);
    if (kind === 0x80 || !force || !wake()) return;
    if (synth) {
      const played = synth;
      played.noteOn(0, note, force);
      sounding.set(note, () => played.noteOff(0, note));
    } else sounding.set(note, strike(context, note, force));
  };

  return {
    /** `at` is a time on the page's own clock, as MIDI gives it. */
    play(bytes, at = 0) {
      const ahead = at - performance.now();
      if (!(ahead > 1)) { act(bytes); return; }
      const timer = setTimeout(() => { waiting.delete(timer); act(bytes); }, ahead);
      waiting.add(timer);
    },
    hush() {
      for (const timer of waiting) clearTimeout(timer);
      waiting.clear();
      for (const note of [...sounding.keys()]) release(note);
    },
    close() { this.hush(); synth?.dispose(); void context?.close?.(); },
  };
}
