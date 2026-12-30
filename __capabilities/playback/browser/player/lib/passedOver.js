/**
 * Where a queue goes from a title that turned out to play nothing.
 *
 * Titles of a query are opened when their turn comes, and one may have nothing to play. The queue passes over it in the
 * direction it was going. It remembers which, until something plays: a queue that repeats would otherwise ask for the
 * same titles round and round.
 */
export function createPassedOver() {
  const passed = new Set();
  let back = false;
  return {
    /** The queue was moved, by a person or an end: a negative step is the way back. */
    moved(step = 1) { back = Number(step) < 0; },
    /** Something plays, so what was passed over may be tried again on the next round. */
    played() { passed.clear(); back = false; },
    /**
     * How far to go from `guid`, as a step of the queue; null when nothing else is left to try.
     * @param {{guid: string, before: string[], after: string[]}} queue - what was before it and what comes after, in order
     * @returns {number|null}
     */
    stepFrom({ guid, before, after }) {
      passed.add(guid);
      const earlier = back ? before.findLastIndex((id) => !passed.has(id)) : -1;
      if (earlier >= 0) return earlier - before.length;
      back = false;
      const next = after.findIndex((id) => !passed.has(id));
      return next >= 0 ? next + 1 : null;
    },
  };
}
