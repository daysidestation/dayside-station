import { describe, expect, it } from 'vitest';
import { formatMass, fromPounds, massLabel, massUnit, toPounds } from './mass.mjs';

describe('body mass for display', () => {
  it('reads the household setting, falling back to pounds', () => {
    expect(['kg', 'KG', 'kilograms', 'metric'].map(massUnit)).toEqual(['kg', 'kg', 'kg', 'kg']);
    expect([undefined, null, '', 'lb', 'lbs', 'stone'].map(massUnit)).toEqual(['lb', 'lb', 'lb', 'lb', 'lb', 'lb']);
  });

  it('shows stored pounds in the household unit and leaves pounds alone', () => {
    expect(formatMass(180, 'kg')).toBe('81.6');
    expect(formatMass(180, 'lb')).toBe('180.0');
    expect(formatMass(-1.5, 'kg', { digits: 2 })).toBe('-0.68');
    expect(formatMass(null, 'kg')).toBe('—');
    expect(fromPounds(undefined, 'kg')).toBeNull();
  });

  it('turns a typed value back into pounds, so storage never changes unit', () => {
    expect(toPounds(80, 'kg')).toBeCloseTo(176.37, 2);
    expect(toPounds(176, 'lb')).toBe(176);
    expect(fromPounds(toPounds(72.5, 'kg'), 'kg')).toBeCloseTo(72.5, 10);
    expect(toPounds(null, 'kg')).toBeNull();
  });

  it('labels the unit', () => {
    expect([massLabel('lb'), massLabel('lb', { plural: true }), massLabel('kg'), massLabel('kg', { plural: true })]).toEqual(['lb', 'lbs', 'kg', 'kg']);
  });
});
