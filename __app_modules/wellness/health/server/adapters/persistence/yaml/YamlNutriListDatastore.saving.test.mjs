import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { loadYaml, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { YamlNutriListDatastore } from './YamlNutriListDatastore.mjs';

let root, store;
const row = (extra = {}) => ({ uuid: 'food-a', userId: 'u', name: 'Food', date: '2020-01-01', grams: 100, unit: 'g', amount: 100, calories: 200, ...extra });
const newStore = () => new YamlNutriListDatastore({ dataService: { user: { resolveDir: rel => path.join(root, rel) } }, logger: { info() {}, warn() {} } });
const file = name => path.join(root, 'lifelog/nutrition', `${name}.yml`);
const text = name => fs.readFileSync(file(name), 'utf8');
const inode = name => fs.statSync(file(name)).ino;
const everything = () => Object.fromEntries(fs.readdirSync(path.join(root, 'lifelog/nutrition')).sort().map(name => [name, fs.readFileSync(path.join(root, 'lifelog/nutrition', name), 'utf8')]));
const audit = id => ({ id, fingerprint: 'f', at: '2020-01-02T00:00:00.000Z' });
const edit = (id, changes, extra = {}) => ({ updates: [{ id, changes }], ...extra });

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'health-saving-'));
  store = newStore();
  await store.saveMany([row(), row({ uuid: 'food-b' }), row({ uuid: 'food-c' })]);
  await store.deleteById('u', 'food-c');
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

describe('saving the food log', () => {
  it('leaves a file whose content did not change alone', async () => {
    const before = { nutriday: inode('nutriday'), 'ledger-deleted': inode('ledger-deleted') };
    await store.mutateEntries('u', edit('food-a', { settled: true }, { audit: audit('one') }));
    expect({ nutriday: inode('nutriday'), 'ledger-deleted': inode('ledger-deleted') }).toEqual(before);
    expect((await store.findByUuid('u', 'food-a')).settled).toBe(true);
  });

  it('writes nothing for a repeated save', async () => {
    const before = everything();
    const list = inode('nutrilist');
    await store.saveMany([row()]);
    expect(everything()).toEqual(before);
    expect(inode('nutrilist')).toBe(list);
  });

  it('adds one receipt without rewriting the others', async () => {
    const earlier = "old-1: {fingerprint: 'f', result: {items: []}}\nold-2:\n    note: |-\n        two\n\n        lines\n";
    fs.writeFileSync(file('cleanup-audit'), earlier);
    await store.mutateEntries('u', edit('food-a', { calories: 5 }, { audit: audit('new') }));
    expect(text('cleanup-audit').startsWith(earlier)).toBe(true);
    expect(Object.keys(loadYaml(file('cleanup-audit')))).toEqual(['old-1', 'old-2', 'new']);
    expect(await store.getCleanupAudit('u', 'old-2')).toEqual({ note: 'two\n\nlines' });
    expect((await store.listCleanupAudit('u', { limit: 1 })).records[0].id).toBe('new');
  });

  it('refuses to save over receipts that are damaged anywhere', async () => {
    fs.writeFileSync(file('cleanup-audit'), 'old-1: [ broken\nold-2:\n  a: 1\n');
    const before = everything();
    await expect(store.mutateEntries('u', edit('food-a', { calories: 5 }, { audit: audit('new') }))).rejects.toThrow();
    expect(everything()).toEqual(before);
  });

  it('keeps both of two edits made at once, also from two stores', async () => {
    const other = newStore();
    await Promise.all([
      store.mutateEntries('u', edit('food-a', { calories: 1 }, { audit: audit('one') })),
      other.mutateEntries('u', edit('food-b', { calories: 2 }, { audit: audit('two') })),
      store.saveMany([row({ uuid: 'food-d', calories: 4 })]),
      other.runOperation('u', 'op-1', { operation: 'x' }, () => other.update('u', 'food-a', { fiber: 9 })),
    ]);
    const rows = Object.fromEntries((await store.findByDate('u', '2020-01-01')).map(item => [item.uuid, item]));
    expect([rows['food-a'].calories, rows['food-a'].fiber, rows['food-b'].calories, rows['food-d'].calories]).toEqual([1, 9, 2, 4]);
    expect(loadYaml(file('nutriday'))['2020-01-01'].calories).toBe(7);
    expect(Object.keys(loadYaml(file('cleanup-audit')))).toEqual(['one', 'two']);
    expect(await store.readOperationResult('u', 'op-1')).toMatchObject({ uuid: 'food-a' });
  });

  it('refuses a stale edit that waited behind another save', async () => {
    const stale = calories => ({ updates: [{ id: 'food-a', changes: { calories }, expectedVersion: 1 }] });
    const results = await Promise.allSettled([store.mutateEntries('u', stale(1)), store.mutateEntries('u', stale(2))]);
    expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected']);
    expect((await store.findByUuid('u', 'food-a')).calories).toBe(1);
  });

  it('loses nothing when a save fails before it is complete, and saves again after', async () => {
    const before = everything();
    const open = fs.promises.open;
    vi.spyOn(fs.promises, 'open').mockImplementation((target, ...rest) => (String(target).includes('ledger-transaction')
      ? Promise.reject(Object.assign(new Error('disk full'), { code: 'ENOSPC' })) : open(target, ...rest)));
    await expect(store.mutateEntries('u', edit('food-a', { calories: 5 }, { audit: audit('one') }))).rejects.toThrow('disk full');
    vi.restoreAllMocks();
    expect(everything()).toEqual(before);
    await store.mutateEntries('u', edit('food-a', { calories: 6 }, { audit: audit('one') }));
    expect((await store.findByUuid('u', 'food-a')).calories).toBe(6);
  });

  it('completes every file of a save that stopped between two of them', async () => {
    const rename = fs.renameSync;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === file('nutriday')) throw new Error('stopped');
      return rename(from, to);
    });
    await expect(store.mutateEntries('u', edit('food-a', { calories: 5, note: 'one\n\n  two\n' }, { audit: audit('one') }))).rejects.toThrow('stopped');
    vi.restoreAllMocks();
    expect(loadYaml(file('ledger-transaction')).pending).toBe(true);
    const restarted = newStore();
    expect(await restarted.findByUuid('u', 'food-a')).toMatchObject({ calories: 5, note: 'one\n\n  two\n' });
    expect(loadYaml(file('nutriday'))['2020-01-01'].calories).toBe(205);
    expect((await restarted.getCleanupAudit('u', 'one')).after[0].calories).toBe(5);
    expect(loadYaml(file('ledger-transaction'))).toEqual({ pending: false });
    expect(fs.readdirSync(path.dirname(file('nutriday'))).filter(name => name.includes('.tmp-'))).toEqual([]);
  });

  it('lets others read while it saves: all of the old version, then all of the new', async () => {
    const revision = store.getRevision('u');
    const seen = [];
    let saving = true;
    const saved = store.mutateEntries('u', edit('food-a', { calories: 5 }, { audit: audit('one') })).finally(() => { saving = false; });
    while (saving) {
      await new Promise(resolve => { setImmediate(resolve); });
      const day = store.readDaySnapshot('u', '2020-01-01');
      seen.push([day.items.find(item => item.uuid === 'food-a').calories, day.revision - revision, loadYaml(file('nutriday'))['2020-01-01'].calories].join());
    }
    await saved;
    expect([...new Set(seen)]).toEqual(['200,0,400', '5,1,205']);
  });

  it('keeps an edit made to the file by hand while it saves', async () => {
    const open = fs.promises.open;
    let edited = false;
    vi.spyOn(fs.promises, 'open').mockImplementation((target, ...rest) => {
      if (!edited && String(target).includes('ledger-transaction')) {
        edited = true;
        saveYamlToPathAtomic(file('nutrilist'), loadYaml(file('nutrilist')).map(item => (item.uuid === 'food-b' ? { ...item, calories: 77 } : item)));
      }
      return open(target, ...rest);
    });
    await store.mutateEntries('u', edit('food-a', { calories: 5 }));
    expect(edited).toBe(true);
    expect((await store.findByUuid('u', 'food-a')).calories).toBe(5);
    expect((await store.findByUuid('u', 'food-b')).calories).toBe(77);
    expect(loadYaml(file('nutriday'))['2020-01-01'].calories).toBe(82);
  });
});

describe('what a save of the food log keeps', () => {
  const replaceList = value => fs.writeFileSync(file('nutrilist'), typeof value === 'string' ? value : yaml.dump(value));

  it('keeps fields it does not know, on the row it changes and on the others', async () => {
    replaceList(loadYaml(file('nutrilist')).map(item => ({ ...item, laterField: { of: item.uuid } })));
    await store.mutateEntries('u', edit('food-a', { calories: 5 }));
    const rows = Object.fromEntries(loadYaml(file('nutrilist')).map(item => [item.uuid, item]));
    expect(rows['food-a']).toMatchObject({ calories: 5, laterField: { of: 'food-a' } });
    expect(rows['food-b']).toMatchObject({ calories: 200, laterField: { of: 'food-b' } });
  });

  it('reads the older list keyed by ID, and keeps every row when it is saved as a list', async () => {
    const rows = loadYaml(file('nutrilist'));
    replaceList(Object.fromEntries(rows.map(item => [item.uuid, item])));
    await store.mutateEntries('u', edit('food-a', { calories: 5 }));
    expect(loadYaml(file('nutrilist')).map(item => [item.uuid, item.calories]).sort()).toEqual([['food-a', 5], ['food-b', 200]]);
  });

  it.each([['malformed YAML', '- uuid: "food-a\n'], ['a date', '2020-01-01\n'], ['binary', '!!binary aGk=\n'], ['nothing', '']])(
    'refuses to save over %s, and changes no file', async (_name, body) => {
      replaceList(body);
      const before = everything();
      await expect(store.saveMany([row({ uuid: 'food-d' })])).rejects.toThrow();
      await expect(store.mutateEntries('u', edit('food-a', { calories: 5 }))).rejects.toThrow();
      expect(everything()).toEqual(before);
    },
  );
});
