import { createVoiceOverKeys } from '../../portable/lesson-call/voiceOverKeys.mjs';

/** How far the room is turned down while only the teacher's keys are heard, and how often it looks. */
const DUCKED = 0.03, LOOK_MS = 25;
/** The sound is sent this much later than it is judged, so the start of a note is caught. */
const AHEAD_S = 0.03;

/**
 * The teacher's microphone, without their own piano in it (voiceOverKeys.mjs says when it is open).
 *
 * `shape` answers the stream to send. When this browser cannot work on the sound, that is the microphone as it was opened.
 */
export function createTeacherMicrophone({ now = () => performance.now() } = {}) {
  const rule = createVoiceOverKeys();
  let context = null, gain = null, timer = null, look = () => {}, following = true;
  const told = { ducks: 0, opened: 0 };
  return {
    counts: () => ({ keysHeldBack: told.ducks, voiceOverKeys: told.opened }),
    /** Off while the learner's piano does not sound the teacher's keys: then this microphone is how they are heard. */
    follow(on) { following = on; look(); },
    note(note, velocity) { rule.note(note, velocity, now()); look(); },
    pedal(value) { rule.pedal(value, now()); },
    async shape(stream) {
      try {
        context = new AudioContext();
        if (context.state !== 'running') await Promise.race([context.resume(), new Promise(done => setTimeout(done, 1_000))]);
        if (context.state !== 'running') return stream;
        const source = context.createMediaStreamSource(stream), meter = context.createAnalyser();
        const late = context.createDelay(), out = context.createMediaStreamDestination();
        gain = context.createGain();
        meter.fftSize = 1024;
        late.delayTime.value = AHEAD_S;
        source.connect(meter);
        source.connect(late).connect(gain).connect(out);
        const wave = new Float32Array(meter.fftSize);
        let open = true;
        look = () => {
          meter.getFloatTimeDomainData(wave);
          let sum = 0;
          for (const value of wave) sum += value * value;
          const wanted = rule.hear(Math.sqrt(sum / wave.length), now()) || !following;
          if (wanted === open) return;
          open = wanted;
          told[open ? 'opened' : 'ducks'] += 1;
          gain.gain.setTargetAtTime(open ? 1 : DUCKED, context.currentTime, open ? 0.02 : 0.005);
        };
        timer = setInterval(look, LOOK_MS);
        return out.stream;
      } catch { return stream; }
    },
    close() {
      clearInterval(timer);
      look = () => {};
      void context?.close().catch(() => {});
      context = null;
    },
  };
}
