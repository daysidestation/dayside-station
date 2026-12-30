// @vitest-environment dayside-dom
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../../frontend/src/lib/logging/Logger.js', () => ({ default: () => ({ child: () => ({ info() {}, debug() {}, warn() {}, error() {} }) }) }));

import { createGameRuntimes } from './gameRuntimes.js';

const library = { systems: { gbc: { core: 'gbc' }, gb: { core: 'gb' } }, games: [] };

describe('gameRuntimes', () => {
  it('names every system of the library, as games this browser runs', async () => {
    expect(await createGameRuntimes({ read: async () => library, canRun: () => true })()).toEqual(['gb:web', 'gbc:web']);
  });

  it('names none, and asks nothing, where the browser cannot run a game', async () => {
    const read = vi.fn(async () => library);
    expect(await createGameRuntimes({ read, canRun: () => false })()).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it('reads the library once, also for two questions at the same time', async () => {
    const read = vi.fn(async () => library);
    const runtimes = createGameRuntimes({ read, canRun: () => true });
    const [one, two] = await Promise.all([runtimes(), runtimes()]);
    expect(two).toEqual(one);
    await runtimes();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('says that it does not know after a failed read, and tries again the next time', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(library);
    const runtimes = createGameRuntimes({ read, canRun: () => true });
    expect(await runtimes()).toBeNull();
    expect(await runtimes()).toEqual(['gb:web', 'gbc:web']);
  });

  it('an answer that is no library is a failed read too', async () => {
    const read = vi.fn().mockResolvedValueOnce({ error: 'no' }).mockResolvedValue(library);
    const runtimes = createGameRuntimes({ read, canRun: () => true });
    expect(await runtimes()).toBeNull();
    expect(await runtimes()).toHaveLength(2);
  });
});
