// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { checkGameFile } from './gameFile.js';

describe('looking for the game file before a game opens', () => {
  it.each([[404, 'NO_COPY'], [401, 'ROM_REFUSED'], [403, 'ROM_REFUSED']])('says why for a %s', async (status, startFailure) => {
    await expect(checkGameFile('/rom', { fetchImpl: async () => ({ ok: false, status }) })).rejects.toMatchObject({ startFailure });
  });
  it.each([
    ['a file that is there', async () => ({ ok: true, status: 200 })],
    ['a server error', async () => ({ ok: false, status: 500 })],
    ['a look that fails', async () => { throw new TypeError('network'); }],
    ['no way to look', undefined],
  ])('decides nothing for %s', async (_what, fetchImpl) => {
    await expect(checkGameFile('/rom', { fetchImpl })).resolves.toBeUndefined();
  });
  it('does not download the file', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    await checkGameFile('/rom', { fetchImpl });
    expect(fetchImpl.mock.calls[0][1].signal.aborted).toBe(true);
  });
});
