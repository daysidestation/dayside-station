// tests/isolated/adapter/content/list/ListAdapter.buildListItems.test.mjs
import { describe, it, expect, vi } from 'vitest';

// Mock FileIO so ListAdapter imports without touching the filesystem.
// _buildListItems only touches FileIO for the uid-thumbnail path, which our
// items deliberately avoid (no uid), so these defaults are never exercised.
vi.mock('#system/utils/FileIO.mjs', () => ({
  dirExists: vi.fn(() => false),
  listEntries: vi.fn(() => []),
  fileExists: vi.fn(() => true),
  loadYaml: vi.fn(() => null),
  getStats: vi.fn(() => ({ mtimeMs: 1 })),
}));

const { ListAdapter } = await import("../../../../../__capabilities/content-catalog/server/adapters/providers/list/ListAdapter.mjs");

// Progress store double. getAll returns one entity per supplied entry,
// keyed by contentId (matching YamlMediaProgressMemory.listProgress's shape).
function makeMemory(entries = []) {
  return {
    findProgress: vi.fn(async () => null),
    listProgress: vi.fn(async () => entries.map((e) => ({ ...e }))),
  };
}

function makeAdapter(mediaProgressMemory, registry = null) {
  return new ListAdapter({
    dataPath: '/fake/data',
    registry,
    mediaProgressMemory: mediaProgressMemory || null,
  });
}

function makeReadalongItems(count) {
  return Array.from({ length: count }, (_, i) => ({
    input: `readalong:scripture/ch${i + 1}`,
    title: `Chapter ${i + 1}`,
  }));
}

describe('ListAdapter._buildListItems progress enrichment', () => {
  it('bulk-loads progress once per namespace instead of once per child', async () => {
    const memory = makeMemory([]);
    const adapter = makeAdapter(memory);
    const items = makeReadalongItems(50);

    const result = await adapter._buildListItems(
      items,
      'watchlist',
      'scriptures2026',
      { namespace: 'scriptures' }
    );

    expect(result).toHaveLength(50);
    expect(memory.listProgress).toHaveBeenCalledTimes(1);
    expect(memory.listProgress).toHaveBeenCalledWith('scriptures');
    expect(memory.findProgress).not.toHaveBeenCalled();
  });

  it('enriches each child with watch state from the bulk-loaded map', async () => {
    const memory = makeMemory([
      { contentId: 'readalong:scripture/ch3', percent: 42, playhead: 99, lastPlayed: '2026-06-20' },
    ]);
    const adapter = makeAdapter(memory);
    const items = [
      { input: 'readalong:scripture/ch1', title: 'Ch 1' },
      { input: 'readalong:scripture/ch3', title: 'Ch 3' },
    ];

    const result = await adapter._buildListItems(
      items,
      'watchlist',
      'scriptures2026',
      { namespace: 'scriptures' }
    );

    const ch3 = result.find((r) => r.localId === 'scripture/ch3');
    expect(ch3.metadata.percent).toBe(42);
    expect(ch3.metadata.playhead).toBe(99);
    expect(ch3.metadata.lastPlayed).toBe('2026-06-20');

    const ch1 = result.find((r) => r.localId === 'scripture/ch1');
    expect(ch1.metadata.percent).toBe(0);
    expect(ch1.metadata.playhead).toBe(0);
    expect(ch1.metadata.lastPlayed).toBeNull();
  });
});

describe('ListAdapter watchlist places', () => {
  const place = (contentId, percent) => ({ contentId, percent, playhead: percent * 6, lastPlayed: '2026-12-20 19:00:00' });
  const progress = async (memory, inputs, registry) => {
    const built = await makeAdapter(memory, registry)._buildListItems(inputs.map((input) => ({ input, title: input })), 'watchlist', 'evening', {});
    return Object.fromEntries(built.map((item) => [item.title, [item.metadata.percent, item.metadata.priority]]));
  };

  it('finds the place of a local file', async () => {
    const memory = makeMemory([place('files:video/show/1.mp4', 100), place('files:video/show/2.mp4', 40)]);
    expect(await progress(memory, ['files:video/show/1.mp4', 'files:video/show/2.mp4', 'files:video/show/3.mp4'])).toEqual({
      'files:video/show/1.mp4': [100, 'in_progress'], 'files:video/show/2.mp4': [40, 'in_progress'], 'files:video/show/3.mp4': [0, 'medium'],
    });
    expect(memory.listProgress).toHaveBeenCalledTimes(1);
  });

  it('follows an alias to the source that owns the item and its store', async () => {
    const memory = makeMemory([place('readalong:talks/a', 40)]);
    const registry = { resolve: vi.fn((id) => ({ localId: `talks/${id.split(':')[1]}`, adapter: { source: 'readalong', getStoragePath: async () => 'talk' } })) };
    expect(await progress(memory, ['speech:a'], registry)).toEqual({ 'speech:a': [40, 'in_progress'] });
    expect(memory.listProgress).toHaveBeenCalledWith('talk');
  });

  it('reads every Plex library once, without asking Plex about each item', async () => {
    const memory = { ...makeMemory(), listSourceProgress: vi.fn(async () => [place('plex:7', 40)]) };
    const getStoragePath = vi.fn();
    const registry = { resolve: vi.fn((id) => ({ localId: id.split(':')[1], adapter: { source: 'plex', getStoragePath } })) };
    expect(await progress(memory, ['plex:7', 'plex:8'], registry)).toEqual({ 'plex:7': [40, 'in_progress'], 'plex:8': [0, 'medium'] });
    expect(memory.listSourceProgress).toHaveBeenCalledTimes(1);
    expect(getStoragePath).not.toHaveBeenCalled();
  });

  it('plays the half-watched episode and passes over the finished one', async () => {
    const files = { source: 'files', getStoragePath: async () => 'files', getItem: vi.fn(async (id) => ({ id, mediaUrl: id, metadata: {} })) };
    const registry = { resolve: vi.fn((id) => ({ localId: id.slice(6), adapter: files })) };
    const adapter = makeAdapter(makeMemory([place('files:1.mp4', 100), place('files:2.mp4', 40)]), registry);
    adapter._listCache.set('watchlists:evening', { mtime: 1, data: { metadata: {}, sections: [{ items: ['3', '1', '2'].map((n) => ({ title: n, input: `files:${n}.mp4` })) }] } });
    expect((await adapter.resolvePlayables('watchlist:evening')).map((item) => item.id)).toEqual(['files:2.mp4', 'files:3.mp4']);
  });
});

describe('ListAdapter._buildListItems display labels', () => {
  it('uses the target adapter thumbnail for a queue tile with no explicit image', async () => {
    const queryAdapter = {
      source: 'query',
      getThumbnailUrl: vi.fn(async () => '/api/v1/proxy/immich/assets/cover/thumbnail?size=preview'),
    };
    const registry = {
      resolve: vi.fn(() => ({ adapter: queryAdapter, localId: 'oct8-videos-photos' })),
    };
    const adapter = makeAdapter(null, registry);

    const [item] = await adapter._buildListItems(
      [{ title: 'Birthday Highlights', queue: { contentId: 'query:oct8-videos-photos' } }],
      'menu',
      'TVApp',
      {}
    );

    expect(queryAdapter.getThumbnailUrl).toHaveBeenCalledWith('oct8-videos-photos');
    expect(item.thumbnail).toBe('/api/v1/proxy/immich/assets/cover/thumbnail?size=preview');
  });

  it.each(['menu', 'program', 'watchlist'])(
    'preserves an admin-authored label instead of replacing it with the stale title for %s items',
    async (listType) => {
      const adapter = makeAdapter();

      const [item] = await adapter._buildListItems(
        [{
          title: 'sticks',
          label: 'Lesson',
          input: 'files:clips/isaiah.mp4',
        }],
        listType,
        'fhe',
        {}
      );

      expect(item.title).toBe('sticks');
      expect(item.label).toBe('Lesson');
    }
  );

  it('falls back to the title when an item has no custom label', async () => {
    const adapter = makeAdapter();

    const [item] = await adapter._buildListItems(
      [{ title: 'Opening Hymn', input: 'singalong:hymn/1020' }],
      'menu',
      'fhe',
      {}
    );

    expect(item.label).toBe('Opening Hymn');
  });
});

describe('ListAdapter ordinary item projection', () => {
  it('preserves UID artwork, playback options and authored action output', async () => {
    const adapter = new ListAdapter({ dataPath: '/fake/data', configService: { getMediaDir: () => '/fake/media' } });
    const items = await adapter._buildListItems([
      { uid: 'one', title: 'Clip', label: 'Watch', input: 'files:clip', resume: false, seconds: 3 },
      { uid: 'two', title: 'App', open: 'welcome', image: '/cover' },
      { uid: 'hidden', title: 'Hidden', input: 'files:hidden', active: false },
    ], 'menu', 'fixture');
    expect(items.map(item => item.metadata.uid)).toEqual(['one', 'two']);
    expect(items[0].thumbnail).toBe('/media/img/lists/one.jpg');
    expect(items[0].label).toBe('Watch');
    expect(items[0].actions.play).toEqual({ files: 'clip', resume: false, seconds: 3 });
    expect(items[1].thumbnail).toBe('/cover');
    expect(items[1].actions.open).toEqual({ app: 'welcome' });
  });
});
