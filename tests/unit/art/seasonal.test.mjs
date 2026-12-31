import { describe, it, expect } from 'vitest';
import { resolveSeasonal, anchorDay } from "../../../__app_modules/media/art/server/adapters/seasonal.mjs";
import { resolveCollection } from "../../../__app_modules/media/art/server/adapters/collections.mjs";

const shell = {
  timeZone: 'America/Los_Angeles',
  fallback: 'paintings',
  seasons: [{
    name: 'christmas', from: 'thanksgiving+1', to: 'epiphany',
    rules: [
      { when: { weekdays: ['sun'] }, pick: 'christmas-sacred' },
      { when: { dates: ['12-24', '12-25', 'epiphany'] }, pick: 'christmas-sacred' },
      { rotate: ['christmas-sacred', 'christmas-secular', 'winter'] },
    ],
  }],
};
// Local noon in LA, so the calendar day is unambiguous.
const on = (y, m, d) => new Date(Date.UTC(y, m - 1, d, 20, 0, 0));
const pick = (y, m, d) => resolveSeasonal(shell, on(y, m, d));

describe('anchorDay', () => {
  it('finds US Thanksgiving (4th Thursday of Nov)', () => {
    const d = (y) => new Date(anchorDay('thanksgiving', y) * 86400000).toISOString().slice(0, 10);
    expect(d(2026)).toBe('2026-11-26');
    expect(d(2027)).toBe('2027-11-25');
    expect(d(2028)).toBe('2028-11-23');
  });
  it('applies day offsets', () => {
    expect(anchorDay('thanksgiving+1', 2026) - anchorDay('thanksgiving', 2026)).toBe(1);
  });
  it('rejects unknown anchors', () => {
    expect(() => anchorDay('easter', 2026)).toThrow();
  });
});

describe('resolveSeasonal', () => {
  it('falls back outside the season (Thanksgiving Day itself, and mid-year)', () => {
    expect(pick(2026, 11, 26)).toBe('paintings');
    expect(pick(2026, 7, 4)).toBe('paintings');
    expect(pick(2026, 11, 1)).toBe('paintings');
  });
  it('starts the day after Thanksgiving', () => {
    expect(pick(2026, 11, 27)).not.toBe('paintings');
  });
  it('Sundays are always sacred', () => {
    for (const [m, d] of [[11, 29], [12, 6], [12, 13], [12, 20], [12, 27], [1, 3]]) {
      const y = m === 1 ? 2027 : 2026;
      expect(pick(y, m, d)).toBe('christmas-sacred');
    }
  });
  it('a date nobody can read does not undo another that matches', () => {
    const odd = { ...shell, seasons: [{ from: '12-01', to: '12-31', rules: [{ when: { dates: ['12-25', 'someday'] }, pick: 'winter' }] }] };
    expect(resolveSeasonal(odd, on(2026, 12, 25))).toBe('winter');
  });
  it('Christmas Eve, Christmas Day and Epiphany are sacred', () => {
    expect(pick(2026, 12, 24)).toBe('christmas-sacred');
    expect(pick(2026, 12, 25)).toBe('christmas-sacred');
    expect(pick(2027, 1, 6)).toBe('christmas-sacred');
  });
  it('covers the Twelve Days: Dec 26 – Jan 5 stay seasonal, ending after Epiphany', () => {
    for (const [y, m, d] of [[2026, 12, 26], [2026, 12, 31], [2027, 1, 1], [2027, 1, 5]]) {
      expect(pick(y, m, d)).not.toBe('paintings');
    }
    expect(pick(2027, 1, 7)).toBe('paintings');
  });
  it('rotates the three themes on consecutive weekdays', () => {
    // 2026-12-01 Tue, 02 Wed, 03 Thu — consecutive day-of-season indexes.
    const run = [pick(2026, 12, 1), pick(2026, 12, 2), pick(2026, 12, 3)];
    expect(new Set(run)).toEqual(new Set(['christmas-sacred', 'christmas-secular', 'winter']));
  });
  it('uses the household timezone for the calendar day, not UTC', () => {
    // 2026-12-07 02:00 UTC is still Sun Dec 6 in Los Angeles → sacred.
    expect(resolveSeasonal(shell, new Date(Date.UTC(2026, 11, 7, 2, 0, 0)))).toBe('christmas-sacred');
  });
});

describe('resolveCollection with a seasonal shell', () => {
  const defs = {
    all: {},
    paintings: { display: 'high' },
    'christmas-sacred': { folder: 'religious', section: 'christmas' },
    seasonal: { seasonal: shell },
  };
  it('resolves to the leaf collection for the date', () => {
    const r = resolveCollection(defs, 'seasonal', { now: on(2026, 12, 6) });
    expect(r.key).toBe('christmas-sacred');
    expect(r.def).toEqual({ folder: 'religious', section: 'christmas' });
    expect(r.via).toBe('seasonal');
  });
  it('resolves to today\'s normal collection out of season', () => {
    const r = resolveCollection(defs, 'seasonal', { now: on(2026, 7, 4) });
    expect(r.key).toBe('paintings');
  });
  it('plain collections are unchanged (no `via`)', () => {
    expect(resolveCollection(defs, 'paintings')).toEqual({ key: 'paintings', def: { display: 'high' } });
  });
  it('a shell pointing at a missing leaf falls back to all, never loops', () => {
    const bad = { all: {}, a: { seasonal: { fallback: 'a', seasons: [] } } };
    expect(resolveCollection(bad, 'a').key).toBe('all');
  });
});
