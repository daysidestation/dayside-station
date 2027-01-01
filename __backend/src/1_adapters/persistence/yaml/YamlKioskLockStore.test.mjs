import { expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlKioskLockStore } from './YamlKioskLockStore.mjs';

function create() {
  let doc = { hall: { state: 'locked', extension: 4 }, other: { state: 'unknown' } };
  const household = {
    readStrictEntry: () => ({ found: true, value: doc }),
    writeAtomic: vi.fn((key, records) => { doc = structuredClone(records); return true; }),
  };
  return { household, replace: value => { doc = value; } };
}

it('keeps unrelated kiosks and annotations while updating a checked record', () => {
  const { household } = create();
  const store = new YamlKioskLockStore({ dataService: { household } });
  const records = store.load();
  records.hall.checkedAt = 5;
  store.save(records);
  expect(household.writeAtomic).toHaveBeenCalledWith('hardware/kiosk-lock', {
    hall: { state: 'locked', extension: 4, checkedAt: 5 }, other: { state: 'unknown' },
  });
});

it('refuses unreadable and externally changed lock history until reload', () => {
  const { household, replace } = create();
  const store = new YamlKioskLockStore({ dataService: { household } });
  const first = store.load();
  for (const bad of [null, [], { hall: [] }, { hall: { bad: '1' } }, { hall: { good: -1 } }, { hall: { alerted: 'other' } }, { hall: { state: 'locked', checkedAt: 'never' } }]) {
    replace(bad);
    expect(() => store.load()).toThrow();
    expect(() => store.save(first)).toThrow();
  }
  replace({ kitchen: { state: 'unknown' } });
  expect(() => store.save(first)).toThrow();
  expect(household.writeAtomic).not.toHaveBeenCalled();
  const refreshed = store.load();
  household.writeAtomic.mockReturnValueOnce(false);
  expect(() => store.save(refreshed)).toThrow();
  store.save(refreshed);
  expect(household.writeAtomic).toHaveBeenCalledTimes(2);
});

it('refuses alternate kiosk history and checks the exact data service path again before saving', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kiosk-path-'));
  try {
    const dataService = new DataService({ configService: { getHouseholdPath: name => path.join(root, name) } });
    const store = new YamlKioskLockStore({ dataService });
    const file = dataService.household.resolvePath('hardware/kiosk-lock');
    const other = file.replace(/\.yml$/, '.yaml');
    const raw = 'hall: {alerted: bad, pushedAt: 123}\n';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(other, raw);
    expect(() => store.load()).toThrow();
    expect(fs.existsSync(file)).toBe(false);
    fs.renameSync(other, file);
    const records = store.load();
    records.hall.checkedAt = 456;
    fs.writeFileSync(other, raw);
    expect(() => store.save(records)).toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe(raw);
    expect(fs.readFileSync(other, 'utf8')).toBe(raw);
    fs.unlinkSync(other);
    fs.renameSync(file, file + '.original');
    fs.symlinkSync(file + '.original', file);
    expect(() => store.save(records)).toThrow();
    expect(() => store.load()).toThrow();
    expect(fs.readlinkSync(file)).toBe(file + '.original');
    expect(fs.readFileSync(file, 'utf8')).toBe(raw);
    fs.unlinkSync(file);
    fs.renameSync(file + '.original', file);
    expect(store.load().hall.alerted).toBe('bad');
    store.save(records);
    expect(store.load()).toEqual(records);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
