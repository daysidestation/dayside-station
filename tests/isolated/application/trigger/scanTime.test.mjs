import { describe, it, expect } from 'vitest';
import { scanTimeOf } from '../../../../__capabilities/device-dispatch/server/application/scanTime.mjs';

const NOW = 1_800_000_000_000;

describe('scanTimeOf', () => {
  it('reads the reader\'s own time from the end of a scan id', () => {
    expect(scanTimeOf(`04_aa_bb-${NOW - 51_000}`, NOW)).toEqual({ at: NOW - 51_000, source: 'reader' });
  });

  it.each([
    ['no id', null],
    ['an id without a time', 'scan-1'],
    ['a time too old to be a held tap', `a-${NOW - 11 * 60_000}`],
    ['a time in the future', `a-${NOW + 60_000}`],
  ])('falls back to the arrival time: %s', (_name, scanId) => {
    expect(scanTimeOf(scanId, NOW)).toEqual({ at: NOW, source: 'arrival' });
  });

  it('never reports a scan after its own arrival', () => {
    expect(scanTimeOf(`a-${NOW + 40}`, NOW)).toEqual({ at: NOW, source: 'reader' });
  });
});
