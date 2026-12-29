import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPartReader, openFile, PART_BYTES, WHOLE_BYTES } from './fileParts.js';

afterEach(() => vi.unstubAllGlobals());
const answer = (bytes, total) => ({ ok: true, status: total ? 206 : 200, arrayBuffer: async () => new ArrayBuffer(bytes), headers: new Headers(total ? { 'content-range': `bytes 0-${bytes - 1}/${total}` } : {}) });

describe('reading a file', () => {
  it('fetches a small one whole, and only the start of a large one', async () => {
    const asked = vi.fn(async (_url, { headers }) => (headers ? answer(PART_BYTES, 1_000_000) : answer(1_000_000)));
    vi.stubGlobal('fetch', asked);
    expect((await openFile('/f')).data).toHaveLength(1_000_000);
    expect(asked).toHaveBeenCalledTimes(2);
    vi.stubGlobal('fetch', vi.fn(async () => answer(PART_BYTES, WHOLE_BYTES + 1)));
    expect(await openFile('/f')).toMatchObject({ length: WHOLE_BYTES + 1 });
    vi.stubGlobal('fetch', vi.fn(async () => answer(500, 500)));
    expect((await openFile('/f')).data).toHaveLength(500);
  });

  it('never asks for more than four parts at once, and tries a failed one again', async () => {
    let open = 0;
    let most = 0;
    let failed = false;
    vi.stubGlobal('fetch', vi.fn(async () => {
      open += 1; most = Math.max(most, open);
      await new Promise((resolve) => { setTimeout(resolve, 1); });
      open -= 1;
      if (!failed) { failed = true; return { ok: false, status: 502 }; }
      return answer(10, 1000);
    }));
    const read = createPartReader('/f');
    const parts = await Promise.all(Array.from({ length: 50 }, (_, i) => read(i * 10, i * 10 + 10)));
    expect(parts.every((part) => part.length === 10)).toBe(true);
    expect(most).toBe(4);
  });
});
