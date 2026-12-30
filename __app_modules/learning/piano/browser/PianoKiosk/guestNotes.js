/**
 * What a visiting teacher plays on this piano, told apart from the learner.
 *
 * The piano sends every note and pedal move it is given back over MIDI. Usually that takes a tenth of a second. When the
 * Bluetooth link stalls, several come back together seconds later (2026-12-29: 1.5 s, six at once), so time alone cannot
 * say whose note it is. A returned note keeps its exact velocity: note and velocity together name it, for as long as
 * `LATE_MS`. Until this piano has been seen to keep velocities, the same key within `SOON_MS` is taken as well.
 */
export const LATE_MS = 10_000;
export const SOON_MS = 1_200;
/** The piano's stamp and ours may disagree by this much about what came first. */
const EARLY_MS = 50;
const MAX_WAITING = 512;
const SUSTAIN = 64;

export function createGuestNotes({ clock = Date.now } = {}) {
  let waiting = []; // sent and not yet back: { key, value, at }
  let keepsVelocity = false;
  const returned = new Set(); // keys whose returned press is down: their release is the teacher's too
  const fresh = () => ({ played: 0, returned: 0, late: 0, slowestMs: 0, unreturned: 0 });
  let count = fresh();

  const send = (key, value) => {
    waiting.push({ key, value, at: clock() });
    if (waiting.length > MAX_WAITING) { waiting.shift(); count.unreturned += 1; }
  };
  const drop = at => {
    const kept = waiting.filter(sent => at - sent.at <= LATE_MS);
    count.unreturned += waiting.slice(0, waiting.length - kept.length).filter(sent => typeof sent.key === 'number').length;
    waiting = kept;
  };
  const take = (key, value, at) => {
    drop(clock());
    const due = sent => sent.key === key && at - sent.at >= -EARLY_MS;
    let index = waiting.findIndex(sent => due(sent) && sent.value === value);
    if (index >= 0) keepsVelocity ||= typeof key === 'number';
    else if (!keepsVelocity && typeof key === 'number') index = waiting.findIndex(sent => due(sent) && at - sent.at <= SOON_MS);
    return index < 0 ? null : waiting.splice(index, 1)[0];
  };

  return {
    /** The teacher's key goes down on this piano. */
    play(note, velocity) { count.played += 1; send(note, velocity); },
    /** The teacher moves a controller (the pedal). */
    control(controller, value) { send(`cc${controller}`, value); },
    /** A key that came in: true when it is the teacher's, coming back. */
    pressed(note, velocity, at = clock()) {
      const sent = take(note, velocity, at);
      if (!sent) { returned.delete(note); return false; }
      const took = Math.max(0, Math.round(at - sent.at));
      count.returned += 1;
      if (took > SOON_MS) count.late += 1;
      count.slowestMs = Math.max(count.slowestMs, took);
      returned.add(note);
      return true;
    },
    released: note => returned.delete(note),
    moved: (controller, value, at = clock()) => controller === SUSTAIN && Boolean(take(`cc${controller}`, value, at)),
    /** The counts since the last call to this, for the lesson's record. */
    report() {
      const told = { ...count, waiting: waiting.filter(sent => typeof sent.key === 'number').length };
      count = fresh();
      return told;
    },
  };
}
