import { describe, expect, it } from 'vitest';
import { inGameSave } from './inGameSave.mjs';

const at = (minute) => `2030-01-05T18:${String(minute).padStart(2, '0')}:00.000Z`;
const capture = (battery, minute, extra = {}) => ({ kind: 'save', createdAt: at(minute), artifacts: { battery: battery && { hash: battery, bytes: 1 } }, ...extra });
/** What each capture of a sitting is given, in order. */
const sitting = (...captures) => {
  const kept = [];
  for (const next of captures) {
    kept.push({ ...next, ...inGameSave(kept.at(-1), kept.at(-2), next) });
  }
  return kept;
};
const times = (...captures) => sitting(...captures).map(({ batteryAt }) => batteryAt ?? null);

describe('when a person last saved inside the game', () => {
  it('is the capture that first holds other save bytes, once the bytes were seen to stay the same', () => {
    expect(times(capture('a', 0), capture('a', 1), capture('b', 2), capture('b', 3))).toEqual([null, null, at(2), at(2)]);
  });
  it('is known a capture later when the save before it was not seen to rest', () => {
    expect(times(capture('a', 0), capture('b', 1), capture('b', 2), capture('b', 3))).toEqual([null, null, at(1), at(1)]);
  });
  it('is unknown in a game that writes there all the time', () => {
    expect(times(capture('a', 0), capture('b', 1), capture('c', 2), capture('d', 3))).toEqual([null, null, null, null]);
  });
  it('is unknown for a save the game had before it was first captured, and after a new game', () => {
    expect(times(capture('a', 0), capture('a', 1))).toEqual([null, null]);
    expect(times(capture('a', 0), capture(null, 1, { kind: 'reset' }), capture('b', 2), capture('b', 3))).toEqual([null, null, null, null]);
  });
  it('does not take bringing back an older save, or bringing one in, for saving in the game', () => {
    for (const kind of ['recover', 'import', 'baseline']) {
      expect(times(capture('a', 0), capture('a', 1), capture('b', 2, { kind }), capture('b', 3))).toEqual([null, null, null, null]);
    }
  });
  it('is when the device captured it, not when it arrived', () => {
    expect(times(capture('a', 10), capture('a', 11), capture('b', 12, { capturedAt: at(3) }), capture('b', 13, { capturedAt: at(4) }))).toEqual([null, null, at(3), at(3)]);
  });
  it('is marked on the capture it was made in, and on no later one, whatever the clocks say', () => {
    const fresh = (...captures) => sitting(...captures).map(({ batteryIsNew }) => batteryIsNew === true);
    expect(fresh(capture('a', 0), capture('a', 1), capture('b', 2), capture('b', 2), capture('b', 9))).toEqual([false, false, true, false, false]);
    // A game that writes there all the time proves nothing.
    expect(fresh(capture('a', 0), capture('b', 1), capture('c', 2))).toEqual([false, false, false]);
  });
  it('is nothing for a game without one', () => {
    expect(times(capture(null, 0), capture(null, 1))).toEqual([null, null]);
  });
});
