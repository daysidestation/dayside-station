import { describe, expect, it } from 'vitest';
import { deviceStatusLine } from './castCopy.js';

const entry = (said) => ({ snapshot: { state: 'playing', currentItem: { title: 'The Paper Kite', duration: 300 }, ...said } });

describe('deviceStatusLine', () => {
  it('says how much is left of what plays', () => {
    expect(deviceStatusLine(entry({ position: 60 })).text).toBe('Playing: The Paper Kite — 4:00 left');
    expect(deviceStatusLine(entry({ position: 0 })).text).toBe('Playing: The Paper Kite — 5:00 left');
  });

  it.each([
    ['a place marked as not read', { position: 0, positionKnown: false }],
    ['no place at all', { position: null }],
  ])('names what plays and counts nothing down from %s', (_case, said) => {
    expect(deviceStatusLine(entry(said)).text).toBe('Playing: The Paper Kite');
  });
});
