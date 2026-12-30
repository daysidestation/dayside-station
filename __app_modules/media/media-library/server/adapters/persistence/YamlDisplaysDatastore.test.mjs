import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { YamlDisplaysDatastore } from './YamlDisplaysDatastore.mjs';

let root;
let store;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'displays-'));
  mkdirSync(join(root, 'media'));
  store = new YamlDisplaysDatastore({ configService: { getHouseholdPath: (name, household) => join(root, household ?? '', name) } });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const file = (text) => writeFileSync(join(root, 'media', 'displays.yml'), text);

describe('displays.yml', () => {
  it('no file, or an empty one, is an empty page', async () => {
    expect(await store.load()).toEqual({ tabs: null, displays: [] });
    file('');
    expect(await store.load()).toEqual({ tabs: null, displays: [] });
  });
  it('reads tabs and displays; a file without tabs says so', async () => {
    file('displays:\n  - { id: a, query: qa }\n  - nonsense\n');
    expect(await store.load()).toEqual({ tabs: null, displays: [{ id: 'a', query: 'qa' }] });
    file('tabs:\n  - { id: t, displays: [a] }\ndisplays:\n  - { id: a, query: qa }\n');
    expect((await store.load()).tabs).toEqual([{ id: 't', displays: ['a'] }]);
  });
  it('throws for a file it cannot use, so it is not taken for an empty page', async () => {
    for (const text of ['displays: { a: 1 }', 'tabs: x\ndisplays: []', 'displays: [ {']) {
      file(text);
      await expect(store.load()).rejects.toThrow();
    }
  });
});

describe('the order last built', () => {
  const order = { builtAt: 5, madeFrom: '[]', lines: [{ type: 'list', count: 1 }], emptied: [], titles: [{ id: 'films:1', title: 'One', facts: { labels: ['x'] } }] };
  it('is one file per display, read back as it was', async () => {
    expect(await store.loadOrder(undefined, 'a')).toBeNull();
    await store.saveOrder(undefined, 'a', order);
    await store.saveOrder(undefined, 'b', order);
    expect(readdirSync(join(root, 'media', 'displays-front')).sort()).toEqual(['a.yml', 'b.yml']);
    expect(await store.loadOrder(undefined, 'a')).toEqual(order);
  });
  it('refuses an id that would leave its folder', async () => {
    await expect(store.saveOrder(undefined, '../displays', order)).rejects.toThrow(/cannot name/);
    await expect(store.loadOrder(undefined, 'a/b')).rejects.toThrow(/cannot name/);
  });
});
