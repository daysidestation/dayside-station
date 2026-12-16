import { describe, expect, it, vi } from 'vitest';
import { ScopedPersonData } from './ScopedPersonData.mjs';

describe('ScopedPersonData', () => {
  it('looks up a bound key and confines every operation to its logical directory', () => {
    const user = { readStrict: vi.fn(() => ({ a: 1 })), writeAtomic: vi.fn(() => true) };
    const scoped = new ScopedPersonData({
      userData: user,
      ownsStorageKey: (householdId, storageKey) => householdId === 'a' && storageKey === 'sam-a',
    });

    expect(() => scoped.forStorageKey('b', 'sam-a')).toThrow();
    const person = scoped.forStorageKey('a', 'sam-a');
    expect(person.read('health/readings')).toEqual({ a: 1 });
    expect(user.readStrict).toHaveBeenCalledWith('health/readings', 'sam-a');
    expect(person.write('health/readings', { a: 2 })).toBe(true);
    expect(user.writeAtomic).toHaveBeenCalledWith('health/readings', { a: 2 }, 'sam-a');
    for (const unsafe of ['../sam-b/profile', 'health/./readings', '/system/auth', 'foo\\bar']) {
      expect(() => person.read(unsafe)).toThrow();
    }
    expect(user.readStrict).toHaveBeenCalledTimes(1);
  });
});
