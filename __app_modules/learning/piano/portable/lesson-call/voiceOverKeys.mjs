/**
 * When a teacher's microphone may be open while their own piano sounds in the same room.
 *
 * The learner's piano already plays every key of the teacher's, so the microphone would give each note a second time, a
 * little later. The keys are known the moment they go down, and that explains a rise in the sound. A rise that no key
 * explains is a person talking, and the microphone opens for it.
 *
 * Give it what is played (`note`, `pedal`) and the loudness of the microphone a few times a tenth of a second (`hear`);
 * `hear` answers whether the microphone may be open. Times are in milliseconds.
 */
/** A key's sound may still rise this long after it goes down: a microphone gives it some 50 to 250 ms late. */
const STRIKE_MS = 450;
/** A piano goes on sounding in the room after the last key is let go. */
const RING_MS = 600;
/** A key held longer than this has faded. */
const HELD_MS = 6_000;
/** How long the voice may pause between words. */
const VOICE_MS = 700;
/** Louder than this is heard at all, and this many times what the keys explain is somebody talking. */
const HEARD = 0.01, RISE = 1.6;
/** What the keys explain follows the sound this slowly, so a string may ring long or fade fast and a voice still stands out. */
const FOLLOW_MS = 300;

export function createVoiceOverKeys() {
  const held = new Set();
  let struckAt = -Infinity, endedAt = -Infinity, voiceAt = -Infinity, readAt = null, down = false, keys = 0;
  const sounding = now => (held.size > 0 || down ? now - struckAt < HELD_MS : now - endedAt < RING_MS) || now - struckAt < STRIKE_MS;
  return {
    note(note, velocity, now) {
      if (velocity) { held.add(note); struckAt = now; } else if (held.delete(note) && !held.size && !down) endedAt = now;
    },
    pedal(value, now) {
      const was = down;
      down = value >= 64;
      if (was && !down && !held.size) endedAt = now;
    },
    /** @returns {boolean} whether the microphone may be open now */
    hear(level, now) {
      const passed = readAt === null ? 0 : now - readAt;
      readAt = now;
      if (!sounding(now)) { keys = 0; return true; }
      if (now - struckAt < STRIKE_MS) keys = Math.max(keys, level);
      else if (level > HEARD && level > keys * RISE) voiceAt = now;
      else keys += (level - keys) * (1 - Math.exp(-passed / FOLLOW_MS));
      return now - voiceAt < VOICE_MS;
    },
  };
}
