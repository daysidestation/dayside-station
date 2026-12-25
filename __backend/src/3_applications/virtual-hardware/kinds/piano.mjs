/**
 * The household's piano. Its notes are what a MIDI piano sends: a key going down,
 * a key coming up, and a sitting that begins with the first note and ends when
 * nobody has played for a while.
 */
import { choice, keys } from './values.mjs';

const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const KEY_MS = 350;
const SITTING_MS = 20_000;
/** A repeated note needs its key to come up in between. */
const LIFT_MS = 40;

function keyOf(pitch) {
  const [, letter, sharp, octave] = /^([A-G])([#b]?)(\d)$/.exec(pitch) ?? [];
  return letter ? STEPS[letter] + { '#': 1, b: -1, '': 0 }[sharp] + 12 * (Number(octave) + 1) : null;
}

/**
 * The keys of a written tune: `E4 F4/2 C4+E4 rest | G4`. C4 is middle C, a number
 * after the slash is how many beats it lasts, and a bar line is only for the eye.
 */
export function notesOf({ bpm, hands }) {
  const beatMs = 60_000 / bpm;
  return hands.flatMap((written, hand) => {
    let atMs = 0;
    return written.split(/[\s|]+/).filter(Boolean).flatMap((each) => {
      const [pitches, beats = '1'] = each.split('/');
      const lastsMs = Number(beats) * beatMs;
      const from = atMs;
      atMs += lastsMs;
      if (!(lastsMs > 0)) throw new Error(`Not a note: ${each}`);
      if (pitches === 'rest') return [];
      return pitches.split('+').map((pitch) => {
        const note = keyOf(pitch);
        if (note === null) throw new Error(`Not a note: ${each}`);
        return { note, fromMs: from, toMs: from + lastsMs - LIFT_MS, force: hand ? 62 : 84 };
      });
    });
  }).sort((a, b) => a.fromMs - b.fromMs);
}

const phrasesOf = (script) => (script?.phrases ?? []).flatMap((phrase) => {
  try { return [{ id: phrase.id, label: phrase.name, notes: notesOf(phrase) }]; } catch { return []; }
});

function down({ memory, nowMs, say }, note, force) {
  memory.endSitting?.();
  memory.endSitting = null;
  if (!memory.sitting) {
    Object.assign(memory, { sitting: `virtual-${nowMs}`, played: 0, startedMs: nowMs });
    say({ as: 'sitting', begins: true, sitting: memory.sitting });
  }
  memory.held = (memory.held ?? new Set()).add(note);
  memory.played += 1;
  say({ as: 'note', on: true, note, force, sitting: memory.sitting });
}

function up({ memory, say }, note) {
  if (memory.held?.delete(note)) say({ as: 'note', on: false, note, force: 0, sitting: memory.sitting });
}

/** Called once the last key is up, with a wait that outlives the request. */
function leaveLater({ memory, say, after, now }) {
  if (!memory.sitting) return;
  memory.endSitting?.();
  memory.endSitting = after(SITTING_MS, () => {
    say({ as: 'sitting', begins: false, sitting: memory.sitting, played: memory.played, seconds: Math.round((now() - memory.startedMs) / 1000) });
    Object.assign(memory, { sitting: null, endSitting: null });
  });
}

export const piano = {
  kind: 'piano', place: 'Piano', apps: ['Piano'], faults: ['disconnected'],
  devices: ({ piano: settings }) => (settings?.label ? [{ id: 'piano', name: settings.label }] : []),
  actions(_device, { script }) {
    const phrases = phrasesOf(script);
    const named = (id) => phrases.find((phrase) => phrase.id === id);
    return [
      {
        id: 'key', label: 'Play a key', type: 'event', values: [keys('note', 'Keyboard', { min: 48, max: 84, start: 60 })],
        perform(hands) {
          const { values: { note }, after } = hands;
          up(hands, note);
          down(hands, note, 84);
          after(KEY_MS, () => { up(hands, note); leaveLater(hands); });
        },
      },
      ...(phrases.length ? [{
        id: 'phrase', label: 'Play', type: 'hold', values: [choice('phrase', 'Tune', phrases.map(({ id, label }) => ({ id, label })))],
        describe: ({ phrase }) => `plays ${named(phrase).label}`,
        lastsMs: ({ phrase }) => Math.max(...named(phrase).notes.map(({ toMs }) => toMs)) + KEY_MS,
        beat(hands) {
          hands.memory.tune = named(hands.values.phrase).label;
          for (const { note, fromMs, toMs, force } of named(hands.values.phrase).notes) {
            hands.after(fromMs, () => down(hands, note, force));
            hands.after(toMs, () => up(hands, note));
          }
        },
        rest(hands) {
          hands.memory.tune = null;
          for (const note of [...hands.memory.held ?? []]) up(hands, note);
          leaveLater(hands);
        },
      }] : []),
    ];
  },
  reading: ({ tune, sitting }) => (tune ? `Plays ${tune}` : sitting ? 'Somebody is playing' : null),
};

export const PIANO_KINDS = [piano];
