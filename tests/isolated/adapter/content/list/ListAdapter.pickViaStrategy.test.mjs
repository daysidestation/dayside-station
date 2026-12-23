// tests/isolated/adapter/content/list/ListAdapter.pickViaStrategy.test.mjs
//
// The office-program poetry slot (`strategy: rotation`) once every poem has
// been heard: the candidates must carry `lastPlayed` (and the progress
// `duration`) so ItemSelectionService can play the least recently heard poem
// instead of a uniform random one.
import { describe, it, expect, vi } from 'vitest';

vi.mock('#system/utils/FileIO.mjs', () => ({
  dirExists: vi.fn(() => false),
  listEntries: vi.fn(() => []),
  fileExists: vi.fn(() => true),
  loadYaml: vi.fn(() => null),
  getStats: vi.fn(() => ({ mtimeMs: 1 })),
}));

const { ListAdapter } = await import("../../../../../__capabilities/content-catalog/server/adapters/providers/list/ListAdapter.mjs");

const poems = ['07', '59', '60'].map((n) => ({ id: `readalong:poetry/remedy/${n}`, title: `Poem ${n}` }));
const progress = [
  { contentId: 'readalong:poetry/remedy/07', percent: 100, duration: 19, lastPlayed: '2026-09-27 11:27:31' },
  { contentId: 'readalong:poetry/remedy/59', percent: 100, duration: 20, lastPlayed: '2026-08-16 07:41:26' },
  { contentId: 'readalong:poetry/remedy/60', percent: 100, duration: 17, lastPlayed: '2026-10-02 07:40:53' },
];

function makeAdapter() {
  const resolved = {
    adapter: { source: 'readalong', resolvePlayables: vi.fn(async () => poems), getStoragePath: vi.fn(async () => 'poetry') },
    localId: 'poetry/remedy',
  };
  const adapter = new ListAdapter({
    dataPath: '/fake/data',
    registry: null,
    mediaProgressMemory: { listProgress: vi.fn(async () => progress) },
  });
  return { adapter, resolved };
}

describe('ListAdapter._pickViaStrategy (rotation)', () => {
  it('passes lastPlayed and duration through so an exhausted rotation plays the least recently heard poem', async () => {
    const { adapter, resolved } = makeAdapter();
    for (let i = 0; i < 10; i++) {
      const [picked] = await adapter._pickViaStrategy('rotation', resolved, { id: 'poem:remedy', source: 'poem' });
      expect(picked.id).toBe('readalong:poetry/remedy/59');
      expect(picked.lastPlayed).toBe('2026-08-16 07:41:26');
    }
  });
});

describe('ListAdapter._pickViaStrategy (rotation): skip and served state reach the selection', () => {
  const NOW = new Date('2026-12-23T12:00:00Z');
  const items = ['item-a', 'item-b', 'item-c'].map((id) => ({ id, title: id }));

  function adapterWith(rows) {
    const resolved = {
      adapter: { source: 'readalong', resolvePlayables: vi.fn(async () => items), getStoragePath: vi.fn(async () => 'ns') },
      localId: 'list-test',
    };
    const adapter = new ListAdapter({
      dataPath: '/fake/data',
      registry: null,
      now: () => NOW,
      mediaProgressMemory: { listProgress: vi.fn(async () => rows) },
    });
    return { adapter, resolved };
  }

  it('a stored skip keeps an unfinished item out of the rotation', async () => {
    const { adapter, resolved } = adapterWith([
      { contentId: 'item-a', percent: 15, duration: 120, skipped: true, skippedAt: '2026-11-01T08:00:00.000Z', lastPlayed: '2026-11-01 08:00:00' },
      { contentId: 'item-b', percent: 100, duration: 120, lastPlayed: '2026-10-01 08:00:00' },
    ]);
    for (let i = 0; i < 30; i++) {
      const [picked] = await adapter._pickViaStrategy('rotation', resolved, { id: 'list-test', source: 'ns' });
      expect(picked.id).toBe('item-c');
    }
  });

  it('passes skipped and skippedAt onto the candidate', async () => {
    const { adapter, resolved } = adapterWith([
      { contentId: 'item-a', percent: 15, duration: 120, skipped: true, skippedAt: '2026-11-01T08:00:00.000Z', lastPlayed: '2026-11-01 08:00:00' },
      { contentId: 'item-b', percent: 100, duration: 120, lastPlayed: '2026-10-01 08:00:00' },
      { contentId: 'item-c', percent: 100, duration: 120, lastPlayed: '2026-10-02 08:00:00' },
    ]);
    // All heard (item-a by its skip): the exhausted cycle plays the least
    // recently played, carrying its stored skip.
    const [picked] = await adapter._pickViaStrategy('rotation', resolved, { id: 'list-test', source: 'ns' });
    expect(picked.id).toBe('item-b');
    const { ItemSelectionService } = await import('../../../../../__capabilities/content-catalog/server/domain/services/ItemSelectionService.mjs');
    const spy = vi.spyOn(ItemSelectionService, 'select');
    await adapter._pickViaStrategy('rotation', resolved, { id: 'list-test', source: 'ns' });
    const candidates = spy.mock.calls[0][0];
    spy.mockRestore();
    expect(candidates.find((c) => c.id === 'item-a')).toMatchObject({ skipped: true, skippedAt: '2026-11-01T08:00:00.000Z' });
    expect(candidates.find((c) => c.id === 'item-b').skipped).toBeFalsy();
  });

  it('an unfinished item started yesterday is not served again (uses the injected clock)', async () => {
    const { adapter, resolved } = adapterWith([
      { contentId: 'item-a', percent: 15, duration: 133, completedAt: '2026-05-19 08:15:15', lastPlayed: '2026-12-22 08:02:26' },
      { contentId: 'item-b', percent: 100, duration: 60, lastPlayed: '2026-10-01 08:00:00' },
      { contentId: 'item-c', percent: 100, duration: 60, lastPlayed: '2026-11-01 08:00:00' },
    ]);
    for (let i = 0; i < 30; i++) {
      const [picked] = await adapter._pickViaStrategy('rotation', resolved, { id: 'list-test', source: 'ns' });
      expect(picked.id).toBe('item-b');
    }
  });
});
