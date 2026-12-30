import { describe, expect, it } from 'vitest';
import { createPassedOver } from './passedOver.js';

/** A queue with the item at `at` playing; `off` steps from one that plays nothing. */
const queue = (names, at = 0) => ({ guid: names[at], before: names.slice(0, at), after: names.slice(at + 1) });

describe('where to go from a title that plays nothing', () => {
  it('to the next, and past those already found to play nothing', () => {
    const passed = createPassedOver();
    expect(passed.stepFrom(queue(['a', 'b', 'c']))).toBe(1);
    expect(passed.stepFrom({ guid: 'b', before: [], after: ['a', 'c'] })).toBe(2);
  });

  it('nowhere, when a round found nothing that plays; something that plays begins a new round', () => {
    const passed = createPassedOver();
    expect(passed.stepFrom({ guid: 'a', before: [], after: ['b'] })).toBe(1);
    expect(passed.stepFrom({ guid: 'b', before: [], after: ['a'] })).toBe(null);
    passed.played();
    expect(passed.stepFrom({ guid: 'a', before: [], after: ['b'] })).toBe(1);
  });

  it('further back after Previous, and at the start forward again', () => {
    const passed = createPassedOver();
    passed.moved(-1);
    expect(passed.stepFrom(queue(['a', 'b', 'c', 'd'], 2))).toBe(-1);
    expect(passed.stepFrom(queue(['a', 'b', 'c', 'd'], 1))).toBe(-1);
    expect(passed.stepFrom(queue(['a', 'b', 'c', 'd'], 0))).toBe(3);
  });

  it('a step forward ends the way back', () => {
    const passed = createPassedOver();
    passed.moved(-1);
    passed.moved();
    expect(passed.stepFrom(queue(['a', 'b', 'c'], 1))).toBe(1);
  });
});
