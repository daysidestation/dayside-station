import { describe, it, expect } from 'vitest';
import { canonicalValue, triggerKey, uniqueIdOf } from './haBridgeModel.js';

describe('canonicalValue: the server keys a trigger value the same way', () => {
  it.each([
    ['04:A1', '04a1'],
    ['04_a1', '04a1'],
    ['04-A1', '04a1'],
    [' 04 A1 ', '04a1'],
    ['04.A1', '04.a1'],
  ])('nfc %j → %j (only _ : - and spaces are separators)', (value, expected) => {
    expect(canonicalValue('nfc', value)).toBe(expected);
  });

  it.each([
    ['Play Jazz', 'play_jazz'],
    ['play_jazz', 'play_jazz'],
    ['  Play   Jazz! ', 'play_jazz'],
    ['Café au lait', 'café_au_lait'],
  ])('voice %j → %j', (value, expected) => {
    expect(canonicalValue('voice', value)).toBe(expected);
  });

  it('folds case for barcode and state values', () => {
    expect(canonicalValue('barcode', ' AB-12 ')).toBe('ab-12');
    expect(canonicalValue('state', 'Focus')).toBe('focus');
  });

  it('gives the unique id the server derives', () => {
    expect(uniqueIdOf('trigger', { location: 'den', type: 'nfc', value: '04.A1' })).toBe('trigger__den__nfc__04.a1');
    expect(uniqueIdOf('trigger', { location: 'kitchen', type: 'voice', value: 'Play Jazz' })).toBe('trigger__kitchen__voice__play_jazz');
  });

  it('matches a typed voice value to the exposed keyword', () => {
    expect(triggerKey({ location: 'kitchen', type: 'voice', value: 'Play Jazz' }))
      .toBe(triggerKey({ location: 'kitchen', type: 'voice', value: 'play_jazz' }));
  });
});
