import { describe, expect, it } from 'vitest';
import { WHOLE, easeView, rollNote, rollPlace, viewOf } from './noteRoll.js';

const CAP = 5 * 60_000;

describe('a roll on a log scale', () => {
  it('starts at the keyboard, ends at the cap, and gives recent playing the most room', () => {
    expect(rollPlace(0, CAP)).toBe(0);
    expect(rollPlace(CAP, CAP)).toBe(1);
    expect(rollPlace(8_000, CAP)).toBeCloseTo(0.32, 2);
    expect(rollPlace(60_000, CAP)).toBeCloseTo(0.68, 2);
  });

  it('draws a held note from the keyboard, and shortens it as it gets old', () => {
    expect(rollNote({ startTime: 0, endTime: null }, 1000, CAP).from).toBe(0);
    const length = now => { const { from, to } = rollNote({ startTime: 0, endTime: 1000 }, now, CAP); return to - from; };
    expect(length(60_000)).toBeLessThan(length(2_000) / 10);
  });

  it('fades a note before the cap and drops it there', () => {
    const note = { startTime: 0, endTime: 1000 };
    expect(rollNote(note, 60_000, CAP).alpha).toBe(1);
    expect(rollNote(note, 280_000, CAP).alpha).toBeLessThan(0.3);
    expect(rollNote(note, CAP + 1000, CAP)).toBeNull();
  });
});

describe('a view that follows the playing', () => {
  const lane = x => ({ x, width: 0.02 });

  it('is the whole keyboard with no notes, and holds every note it is given', () => {
    expect(viewOf([])).toEqual(WHOLE);
    const wide = viewOf([lane(0.1), lane(0.8)]);
    expect(wide.from).toBeLessThan(0.09);
    expect(wide.to).toBeGreaterThan(0.81);
  });

  it('never comes closer than three octaves, also at the ends of the keyboard', () => {
    for (const x of [0.01, 0.5, 0.99]) {
      const { from, to } = viewOf([lane(x)]);
      expect(to - from).toBeCloseTo(21 / 52, 5);
      expect(from).toBeGreaterThanOrEqual(0);
      expect(to).toBeLessThanOrEqual(1);
    }
  });

  it('widens fast, narrows slowly, and arrives', () => {
    const near = { from: 0.4, to: 0.8 };
    expect(easeView(near, WHOLE, 500).from).toBeLessThan(0.05);
    expect(easeView(WHOLE, near, 500).from).toBeLessThan(0.1);
    let view = WHOLE;
    for (let i = 0; i < 1200; i++) view = easeView(view, near, 16);
    expect(view).toEqual(near);
  });
});
