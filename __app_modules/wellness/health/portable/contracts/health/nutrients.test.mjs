import { describe, expect, it } from 'vitest';
import { MACRO_KEYS, MICRO_KEYS, NUTRIENTS, NUTRIENT_KEYS, REQUIRED_NUTRIENT_KEYS, extraNutrients, readStoredMicros, statedNutrients } from './nutrients.mjs';
import * as foodQuantity from './foodQuantity.mjs';
import * as micros from '../../../server/domain/nutrition/services/micros.mjs';

describe('the one nutrient list', () => {
  it('keeps the core eight in their order, each with a unit and a label', () => {
    expect(NUTRIENT_KEYS).toEqual(['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium', 'cholesterol']);
    expect(MACRO_KEYS).toEqual(['protein', 'carbs', 'fat']);
    expect(MICRO_KEYS).toEqual(['fiber', 'sugar', 'sodium', 'cholesterol']);
    expect(REQUIRED_NUTRIENT_KEYS).toEqual(['calories', 'protein', 'carbs', 'fat']);
    expect(NUTRIENTS.every(({ key, unit, label }) => key && unit && label)).toBe(true);
    expect(new Set(NUTRIENTS.map(({ key }) => key)).size).toBe(NUTRIENTS.length);
  });

  it('is the list the older names point at', () => {
    expect(foodQuantity.MICRO_KEYS).toBe(MICRO_KEYS);
    expect(foodQuantity.NUTRIENT_KEYS).toBe(NUTRIENT_KEYS);
    expect(micros.MICRO_KEYS).toBe(MICRO_KEYS);
  });
});

describe('an open map of nutrients', () => {
  it('keeps any plainly named nutrient that is a number, listed or not', () => {
    expect(extraNutrients({ potassium: 400, selenium: 12, sodium: 5, 'bad key': 1, iron: 'lots', calcium: -1, zinc: null }))
      .toEqual({ potassium: 400, selenium: 12 });
    expect(extraNutrients(null)).toEqual({});
  });

  it('states only what is known: a missing or null nutrient is absent, a zero is kept', () => {
    expect(statedNutrients({ calories: 90, protein: 0, sodium: null, nutrients: { potassium: 400 } }))
      .toEqual({ calories: 90, protein: 0, potassium: 400 });
  });
});

describe('reading rows written before unknown had its own value', () => {
  const row = { fiber: 0, sugar: 0, sodium: 0, cholesterol: 0, microsSource: null };
  it('reads an unclaimed 0 as unknown', () => {
    expect(readStoredMicros(row)).toMatchObject({ fiber: null, sugar: null, sodium: null, cholesterol: null });
  });
  it('keeps a 0 that something says was stated', () => {
    expect(readStoredMicros({ ...row, microsSource: 'ai' })).toMatchObject({ fiber: 0, sodium: 0 });
    expect(readStoredMicros({ ...row, nutrientProvenance: { sugar: { source: 'label' } } })).toMatchObject({ sugar: 0, sodium: null });
    expect(readStoredMicros({ ...row, manualFields: ['sodium'] })).toMatchObject({ sodium: 0, fiber: null });
  });
  it('leaves stated values, group rows and already-unknown values as they are', () => {
    const stated = { fiber: 3, sugar: null, sodium: 120, cholesterol: null };
    expect(readStoredMicros(stated)).toBe(stated);
    const group = { ...row, kind: 'group' };
    expect(readStoredMicros(group)).toBe(group);
  });
});
