import { describe, expect, it, vi } from 'vitest';
import { HouseholdRuntimeRegistry } from './HouseholdRuntimeRegistry.mjs';

describe('HouseholdRuntimeRegistry', () => {
  it('keeps concurrent equal local resource IDs in their own stores', async () => {
    const householdExists = id => ['a', 'b'].includes(id);
    const makeHome = vi.fn(async ({ householdId }) => ({ home: id => ({ id, value: householdId + '-only' }) }));
    const legacyRuntime = { householdId: 'a', create: vi.fn() };
    const runtimes = new HouseholdRuntimeRegistry({
      householdExists, factories: { home: { create: makeHome }, legacy: legacyRuntime },
    });
    const [a, b, again] = await Promise.all([
      runtimes.forHousehold('a', 'home'),
      runtimes.forHousehold('b', 'home'),
      runtimes.forHousehold('a', 'home'),
    ]);
    expect([a.home('garage').value, b.home('garage').value]).toEqual(['a-only', 'b-only']);
    expect(again).toBe(a);
    expect(makeHome).toHaveBeenCalledTimes(2);
    await expect(runtimes.forHousehold('b', 'legacy')).rejects.toMatchObject({ code: 'household_runtime_unavailable' });
    await expect(runtimes.forHousehold('unknown', 'home')).rejects.toMatchObject({ name: 'EntityNotFoundError' });
    expect(legacyRuntime.create).not.toHaveBeenCalled();
  });

  it('allows a failed initialization to be retried without accessing a different household', async () => {
    const create = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ready: true });
    const runtimes = new HouseholdRuntimeRegistry({ householdExists: () => true, factories: { media: { create } } });
    await expect(runtimes.forHousehold('b', 'media')).rejects.toMatchObject({ code: 'household_runtime_unavailable' });
    await expect(runtimes.forHousehold('b', 'media')).resolves.toEqual({ ready: true });
    expect(create.mock.calls).toEqual([[{ householdId: 'b' }], [{ householdId: 'b' }]]);
  });
});
