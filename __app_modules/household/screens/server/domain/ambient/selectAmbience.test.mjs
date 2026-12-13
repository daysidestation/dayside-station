import { describe, expect, it } from 'vitest';
import { selectAmbience } from './selectAmbience.mjs';

const keys = ['christmas-sacred', 'christmas-secular', 'christmas-mixed', 'july-4th', 'sunday', 'general'];
const fixture = {
  timeZone: 'America/Los_Angeles',
  programs: Object.fromEntries(keys.map((key) => [key, {
    art: `art:${key}`, active: `art:${key}-music`, showtime: `query:${key}`,
  }])),
};
const pick = (iso, tier) => selectAmbience(fixture, new Date(iso), tier);

describe('selectAmbience', () => {
  it.each([
    ['2026-11-27T07:59Z', 'general'], ['2026-11-27T08:00Z', 'christmas-mixed'],
    ['2026-11-28T20:00Z', 'christmas-secular'], ['2026-11-29T20:00Z', 'christmas-sacred'],
    ['2027-01-07T07:59Z', 'christmas-secular'], ['2027-01-07T08:00Z', 'general'],
    ['2026-06-27T19:00Z', 'general'], ['2026-06-28T19:00Z', 'july-4th'],
    ['2027-07-04T19:00Z', 'july-4th'], ['2026-07-05T19:00Z', 'sunday'],
  ])('%s selects %s', (iso, expected) => expect(pick(iso).occasion).toBe(expected));

  it('keeps fallback choices within the selected row', () => {
    const iso = '2026-11-29T20:00Z';
    expect(pick(iso).choices.map((choice) => choice.tier)).toEqual(['art']);
    expect(pick(iso, 'showtime').choices.map((choice) => choice.tier)).toEqual(['showtime', 'active', 'art']);
    expect(() => pick(iso, 'night')).toThrow();
  });
});
