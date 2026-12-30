import { pickBuiltInMic } from '../PianoKiosk/modes/Test/effectAudit/micSelect.js';

/** How far the room is turned down while the teacher speaks, and for how long after: the speaker plays a little late. */
const DUCKED = 0.12, HOLD_MS = 600, LOUD = 0.015, LOOK_MS = 50;

/**
 * The tablet's own microphone, opened without any of the browser's voice processing.
 *
 * Asking for echo cancellation puts Android in phone-call sound: the page's sound then leaves the Bluetooth speaker for the
 * tablet's own, which the speaker guard cannot see. So the echo is kept down here instead: while the teacher is heard, the
 * microphone is turned down (`listen`).
 */
export async function openRoomMicrophone() {
  const plain = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  const devices = navigator.mediaDevices;
  const id = pickBuiltInMic(await devices.enumerateDevices());
  let stream;
  try {
    stream = await devices.getUserMedia({ audio: { ...plain, ...(id && { deviceId: { exact: id } }) } });
  } catch (error) {
    if (error.name !== 'OverconstrainedError' && error.name !== 'NotFoundError') throw error;
    stream = await devices.getUserMedia({ audio: plain });
  }
  const [raw] = stream.getAudioTracks();
  let context, gain, track = raw;
  try {
    context = new AudioContext();
    if (context.state !== 'running') await Promise.race([context.resume(), new Promise(done => setTimeout(done, 1_000))]);
    if (context.state === 'running') {
      gain = context.createGain();
      const out = context.createMediaStreamDestination();
      context.createMediaStreamSource(stream).connect(gain).connect(out);
      [track] = out.stream.getAudioTracks();
    }
  } catch { track = raw; gain = null; }

  let stopListening = () => {};
  let ducks = 0;
  return {
    track,
    label: raw.label,
    /** Whether the teacher's echo can be kept down here. */
    ducking: Boolean(gain),
    ducks: () => ducks,
    listen(remote) {
      stopListening();
      if (!gain || !remote?.getAudioTracks().length) return;
      const source = context.createMediaStreamSource(remote), look = context.createAnalyser();
      look.fftSize = 512;
      source.connect(look);
      const wave = new Float32Array(look.fftSize);
      let loudAt = 0, down = false;
      const timer = setInterval(() => {
        look.getFloatTimeDomainData(wave);
        let sum = 0;
        for (const value of wave) sum += value * value;
        const now = performance.now();
        if (Math.sqrt(sum / wave.length) > LOUD) loudAt = now;
        const wanted = loudAt > 0 && now - loudAt < HOLD_MS;
        if (wanted === down) return;
        down = wanted;
        if (down) ducks += 1;
        gain.gain.setTargetAtTime(down ? DUCKED : 1, context.currentTime, down ? 0.015 : 0.08);
      }, LOOK_MS);
      stopListening = () => { clearInterval(timer); source.disconnect(); gain.gain.setTargetAtTime(1, context.currentTime, 0.08); stopListening = () => {}; };
    },
    close() {
      stopListening();
      stream.getTracks().forEach(each => each.stop());
      if (track !== raw) track.stop();
      void context?.close().catch(() => {});
    },
  };
}
