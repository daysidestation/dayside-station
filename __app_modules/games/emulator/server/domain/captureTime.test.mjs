import { describe, expect, it } from 'vitest';
import { captureTime, progressTime } from './captureTime.mjs';

const at = (hour) => `2030-01-05T${hour}:00:00.000Z`;
const now = at(18);

describe('when progress was made', () => {
  it('is what the device says, not when the save arrived', () => {
    expect(captureTime({ claimed: at(15), latest: null, now })).toBe(at(15));
  });
  it('is never in the future, and never before the save it builds on', () => {
    expect(captureTime({ claimed: at(20), latest: null, now })).toBe(now);
    expect(captureTime({ claimed: at(12), latest: { kind: 'save', createdAt: at(17), capturedAt: at(14) }, now })).toBe(at(14));
    expect(captureTime({ claimed: at(12), latest: { kind: 'recover', createdAt: at(17), capturedAt: at(10) }, now })).toBe(at(17));
    expect(captureTime({ claimed: at(12), latest: { kind: 'save', createdAt: at(19) }, now })).toBe(now);
  });
  it.each([[undefined], [null], ['yesterday'], [7], [{}], [['2030-01-05']]])('is the arrival when the device says %j', (claimed) => {
    expect(captureTime({ claimed, latest: null, now })).toBe(now);
  });
  it('of an older save is its arrival; of one that was moved here it is unknown unless it was kept', () => {
    expect(progressTime({ kind: 'save', createdAt: at(12) })).toBe(at(12));
    expect(progressTime({ kind: 'save', createdAt: at(12), capturedAt: at(11) })).toBe(at(11));
    for (const kind of ['baseline', 'import', 'recover']) {
      expect(progressTime({ kind, createdAt: at(12) })).toBeNull();
      expect(progressTime({ kind, createdAt: at(12), capturedAt: at(3) })).toBe(at(3));
    }
  });
});
