import { describe, expect, it } from 'vitest';
import { createVoiceOverKeys } from './voiceOverKeys.mjs';

const STEP = 25;
/** A struck string: a quick rise, then half as loud every 700 ms. */
const string = (at, now, loud = 0.12) => (now < at ? 0 : loud * Math.min(1, (now - at + 5) / 30) * 0.5 ** ((now - at) / 700));

/** Runs a room: `sound(now)` is the microphone's loudness. Answers the times at which it was open. */
function room({ keys = [], sound, until }) {
  const gate = createVoiceOverKeys(), open = [];
  const waiting = [...keys].sort((a, b) => a.at - b.at);
  for (let now = 0; now <= until; now += STEP) {
    while (waiting[0]?.at <= now) { const { at, note, velocity, pedal } = waiting.shift(); if (pedal === undefined) gate.note(note, velocity, at); else gate.pedal(pedal, at); }
    if (gate.hear(sound(now), now)) open.push(now);
  }
  return { open, between: (from, to) => open.filter(at => at >= from && at <= to).length };
}
const press = (at, length, note = 60) => [{ at, note, velocity: 80 }, { at: at + length, note, velocity: 0 }];

describe('the teacher\'s microphone while their own piano sounds', () => {
  it('is open when nothing is played', () => {
    expect(room({ sound: () => 0.05, until: 1000 }).open).toHaveLength(41);
  });
  it('lets none of a phrase through, and opens again after it', () => {
    const at = [500, 900, 1300, 1700];
    const heard = room({ keys: at.flatMap((time, i) => press(time, 350, 60 + i)), sound: now => at.reduce((sum, time) => sum + string(time, now), 0.002), until: 4000 });
    expect(heard.between(500, 2050)).toBe(0);
    expect(heard.between(2600, 4000)).toBeGreaterThan(50);
  });
  it('opens for a voice that comes in over a held chord', () => {
    const heard = room({ keys: press(500, 4000), sound: now => string(500, now) + (now > 2000 && now < 3000 ? 0.12 : 0), until: 4000 });
    expect(heard.between(500, 1950)).toBe(0);
    expect(heard.between(2050, 3000)).toBeGreaterThan(36);
    expect(heard.between(3800, 4000)).toBe(0);
  });
  it('takes a low string that hardly fades for what it is, and still opens for a voice', () => {
    const heard = room({ keys: press(500, 5000, 28), sound: now => (now < 500 ? 0 : 0.12 * 0.5 ** ((now - 500) / 6000)) + (now > 3000 && now < 4000 ? 0.12 : 0), until: 4900 });
    expect(heard.between(500, 2950)).toBe(0);
    expect(heard.between(3050, 4000)).toBeGreaterThan(34);
    expect(heard.between(4800, 4900)).toBe(0);
  });
  it('allows for a microphone that gives the sound late', () => {
    const heard = room({ keys: press(500, 1500), sound: now => string(800, now), until: 3500 });
    expect(heard.between(500, 2300)).toBe(0);
    expect(heard.between(2900, 3500)).toBeGreaterThan(20);
  });
  it('stays down while the pedal holds the sound after the keys are up', () => {
    const heard = room({ keys: [{ at: 400, pedal: 127 }, ...press(500, 200), { at: 2500, pedal: 0 }], sound: now => string(500, now), until: 4000 });
    expect(heard.between(500, 2500)).toBe(0);
    expect(heard.between(3150, 4000)).toBeGreaterThan(32);
  });
  it('a lost key-up does not keep it down for good', () => {
    expect(room({ keys: [{ at: 0, note: 60, velocity: 90 }], sound: now => string(0, now), until: 7000 }).between(6100, 7000)).toBeGreaterThan(30);
  });
});
