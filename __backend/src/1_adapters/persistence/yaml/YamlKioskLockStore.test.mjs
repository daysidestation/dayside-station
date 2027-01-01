import { expect, it, vi } from 'vitest';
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
  for (const bad of [null, [], { hall: [] }, { hall: { state: 'locked', checkedAt: 'never' } }]) {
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
