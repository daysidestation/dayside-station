import { describe, expect, it } from 'vitest';
import { resolveMarketConfig } from './config.mjs';
import { applyAreaPatch } from './settingsDraft.mjs';
import { choreIsOn, choreRef } from './chores.mjs';

const currencies = { silver: { precision: 0 } };
const good = { id: 'set-table', title: 'Set the table', who: ['kid-one'], coins: 2 };
const resolve = (chores, more = {}) => resolveMarketConfig({ mode: 'live', currencies, chores, ...more });
const paths = (chores) => resolve(chores).errors.map((e) => e.path);

describe('chores in the config', () => {
  it('needs a yes and is for every day unless it says otherwise', () => {
    expect(resolve([good])).toMatchObject({ valid: true, config: { chores: [{ ...good, days: null, approval: true }] } });
    expect(resolve([{ ...good, days: ['sat'], approval: false }]).config.chores).toMatchObject([{ days: ['sat'], approval: false }]);
  });

  it('a household without chores resolves as before and reports nothing new', () => {
    const { chores, ...config } = resolveMarketConfig({ mode: 'live', currencies }).config;
    expect(chores).toEqual([]);
    expect(Object.keys(config)).not.toContain('chores');
    expect(resolveMarketConfig({ mode: 'live', currencies })).toMatchObject({ valid: true });
    expect(resolveMarketConfig({ mode: 'live', currencies }).defaultsUsed).not.toContain('chores');
    expect(resolveMarketConfig({}).valid).toBe(true);
  });

  it.each([
    ['not a list', 'x', 'chores'],
    ['not a map', ['x'], 'chores[0]'],
    ['no id', [{ ...good, id: undefined }], 'chores[0].id'],
    ['an id with a colon', [{ ...good, id: 'a:b' }], 'chores[0].id'],
    ['the same id twice', [good, good], 'chores[1].id'],
    ['no title', [{ ...good, title: ' ' }], 'chores[0].title'],
    ['nobody', [{ ...good, who: [] }], 'chores[0].who'],
    ['the same person twice', [{ ...good, who: ['a', 'a'] }], 'chores[0].who'],
    ['an unknown day', [{ ...good, days: ['someday'] }], 'chores[0].days'],
    ['no day', [{ ...good, days: [] }], 'chores[0].days'],
    ['no coins', [{ ...good, coins: 0 }], 'chores[0].coins'],
    ['half a coin', [{ ...good, coins: 1.5 }], 'chores[0].coins'],
    ['an unclear approval', [{ ...good, approval: 'yes' }], 'chores[0].approval'],
    ['an unknown key', [{ ...good, pay: 2 }], 'chores[0].pay'],
  ])('refuses %s', (_, chores, path) => expect(paths(chores)).toEqual([path]));

  it('needs silver', () => {
    expect(resolveMarketConfig({ chores: [good] }).errors.map((e) => e.path)).toEqual(['chores']);
  });

  it('is its own settings area', () => {
    expect(applyAreaPatch({ mode: 'live' }, 'chores', { chores: [good] })).toEqual({ mode: 'live', chores: [good] });
    expect(() => applyAreaPatch({}, 'store', { chores: [good] })).toThrow(/not part of/);
  });
});

it('knows its days and names one payment per chore, person and day', () => {
  expect([0, 1, 6].map((d) => choreIsOn({ days: ['sat', 'sun'] }, d))).toEqual([true, false, true]);
  expect(choreIsOn({ days: null }, 3)).toBe(true);
  expect(choreRef('a', 'p', '2026-11-28')).toBe('chore:a:p:2026-11-28');
});
