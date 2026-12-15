import { it, expect } from 'vitest';
import { DirectoryGuests } from './DirectoryGuests.mjs';

it('creates a guest at the directory revision it reads, by name only', async () => {
  const calls = [];
  const directory = {
    revision: async ({ householdId }) => (householdId === 'household-a' ? 7 : -1),
    createGuest: async (input) => { calls.push(input); return { revision: 8, guests: [], id: 'guest-1', created: true }; },
  };
  expect(await new DirectoryGuests({ directory }).createGuest({ householdId: 'household-a', name: 'Guest One' })).toEqual({ id: 'guest-1', created: true });
  expect(calls).toEqual([{ householdId: 'household-a', input: { name: 'Guest One' }, expectedRevision: 7 }]);
});

it('requires a directory that can create guests', () => {
  expect(() => new DirectoryGuests({ directory: { resolve() {} } })).toThrow();
});
