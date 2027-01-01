import { describe, expect, it } from 'vitest';
import { RiderChoices } from './RiderChoices.js';

const noon = new Date(2026, 0, 5, 12).getTime();
const nextDay = new Date(2026, 0, 6, 8).getTime();

describe('RiderChoices', () => {
  it('tells "nobody" apart from "no choice"', () => {
    const choices = new RiderChoices();
    expect(choices.has('tricycle')).toBe(false);
    choices.set('tricycle', null, 'rider_a', { at: noon });
    expect(choices.has('tricycle')).toBe(true);
    expect(choices.isReleased('tricycle', 'rider_a')).toBe(true);
    expect(choices.isReleased('tricycle', 'rider_b')).toBe(false);
  });

  it('remembers everyone taken off, until they are put back on', () => {
    const choices = new RiderChoices();
    choices.set('tricycle', 'rider_b', 'rider_a', { at: noon }); // swap
    choices.set('tricycle', null, 'rider_b', { at: noon });      // then off
    expect(choices.isReleased('tricycle', 'rider_a')).toBe(true);
    expect(choices.isReleased('tricycle', 'rider_b')).toBe(true);
    choices.set('tricycle', 'rider_a', null, { at: noon });
    choices.set('tricycle', null, null, { at: noon });
    expect(choices.isReleased('tricycle', 'rider_a')).toBe(false);
  });

  it('keeps only touch choices when a workout ends', () => {
    const choices = new RiderChoices();
    choices.set('tricycle', null, 'rider_a', { source: 'touch', at: noon });
    choices.set('bike_a', 'rider_b', null, { source: 'selector', at: noon });
    choices.keepTouchOnly();
    expect(choices.has('tricycle')).toBe(true);
    expect(choices.has('bike_a')).toBe(false);
  });

  it('drops only the choices made on another day', () => {
    const choices = new RiderChoices();
    choices.set('tricycle', null, 'rider_a', { at: noon });
    choices.set('bike_a', 'rider_b', null, { at: nextDay });
    expect(choices.dropOtherDays(nextDay)).toEqual(['tricycle']);
    expect(choices.has('bike_a')).toBe(true);
  });

  it('keeps touch choices on the screen for the day, and survives a broken note', () => {
    const notes = new Map();
    const storage = { getItem: (k) => notes.get(k) ?? null, setItem: (k, v) => notes.set(k, v) };
    const first = new RiderChoices({ storage });
    first.set('tricycle', null, 'rider_a', { source: 'touch', at: noon });
    first.set('bike_a', 'rider_b', null, { source: 'selector', at: noon });
    const reloaded = new RiderChoices({ storage, now: noon + 1000 });
    expect(reloaded.isReleased('tricycle', 'rider_a')).toBe(true);
    expect(reloaded.has('bike_a')).toBe(false);
    expect(new RiderChoices({ storage, now: nextDay }).entries()).toEqual([]);
    notes.forEach((_, key) => notes.set(key, '{"x":'));
    expect(new RiderChoices({ storage, now: noon }).entries()).toEqual([]);
  });
});
