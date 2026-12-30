import { describe, expect, it } from 'vitest';
import { createGuestNotes, LATE_MS, SOON_MS } from './guestNotes.js';

const setup = () => { const time = { now: 100_000 }; return { time, guest: createGuestNotes({ clock: () => time.now }) }; };

describe('a teacher’s notes coming back from the piano', () => {
  it('knows every note of a stalled burst that comes back seconds late (2026-12-29)', () => {
    const { time, guest } = setup();
    // As sent in the first real call; the link stalled and they all came back within a tenth of a second.
    const sent = [[31, 57, 0], [33, 80, 181], [64, 73, 478], [60, 67, 481], [57, 66, 484], [45, 58, 643], [33, 101, 981], [60, 47, 1480]];
    for (const [note, velocity, at] of sent) { time.now = 100_000 + at; guest.play(note, velocity); }
    time.now = 101_900;
    expect(sent.map(([note, velocity]) => guest.pressed(note, velocity))).toEqual(sent.map(() => true));
    expect(guest.report()).toMatchObject({ played: 8, returned: 8, late: 6, slowestMs: 1900, waiting: 0 });
  });

  it('leaves the learner’s keys alone, also the key the teacher just played', () => {
    const { time, guest } = setup();
    guest.play(60, 70);
    time.now += 120;
    expect(guest.pressed(60, 70)).toBe(true);
    expect(guest.released(60)).toBe(true);
    guest.play(64, 70);
    time.now += 300;
    expect(guest.pressed(64, 91)).toBe(false); // the learner copies it before it is back
    expect(guest.released(64)).toBe(false);
    expect(guest.pressed(64, 70)).toBe(true);
    expect(guest.pressed(64, 70)).toBe(false); // one note comes back once
  });

  it('takes the same key soon after, on a piano not yet seen to keep velocities', () => {
    const { time, guest } = setup();
    guest.play(60, 70); guest.play(62, 70);
    time.now += 100;
    expect(guest.pressed(60, 64)).toBe(true);
    time.now += SOON_MS;
    expect(guest.pressed(62, 64)).toBe(false);
  });

  it('knows the teacher’s pedal, and forgets what never comes back', () => {
    const { time, guest } = setup();
    guest.control(64, 127);
    time.now += 1_500;
    expect(guest.moved(64, 127)).toBe(true);
    expect(guest.moved(64, 127)).toBe(false);
    guest.play(60, 70);
    time.now += LATE_MS + 1;
    expect(guest.pressed(60, 70)).toBe(false);
    expect(guest.report()).toMatchObject({ played: 1, returned: 0, unreturned: 1, waiting: 0 });
  });
});
