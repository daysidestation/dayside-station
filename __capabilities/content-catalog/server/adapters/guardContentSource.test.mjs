import { expect, it } from 'vitest';
import { currentContentAccess, runWithContentAccess } from '#system/runtime/contentAccess.mjs';
import { decideContent } from '../../../iam/server/public.mjs';
import { ContentSourceRegistry } from './ContentSourceRegistry.mjs';

class Photos {
  #assets = [
    { id: 'photos:desk', metadata: { people: [{ name: 'Ada' }] } },
    { id: 'photos:beach', metadata: { people: [{ name: 'Nora' }] } },
  ];
  source = 'photos'; prefixes = [{ prefix: 'photos' }];
  failing = false;
  async getItem(id) { return this.#assets.find(row => row.id === id) ?? null; }
  async getList() { return this.#assets; }
  async resolvePlayables() { return this.getList(); }
  async search() { return { items: await this.getList(), total: 2 }; }
  async resolveSiblings() { return { parent: null, items: this.#assets }; }
  async labelsForItems(items, names) {
    if (this.failing) throw new Error('unreachable');
    return new Map(items.map(item => [item, item.id === 'photos:desk' && names.includes('work') ? ['work'] : []]));
  }
}
const noWork = { labels: ['work'], decide: facts => ({ effect: !facts.labels || facts.labels.includes('work') ? 'deny' : 'allow' }) };
const setup = () => {
  const photos = new Photos(), registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register(photos, { category: 'gallery', provider: 'immich' });
  return { photos, registry };
};
const ids = rows => rows.map(row => row.id);

it('drops a tagged photo from every read, whichever way the source is found', async () => {
  const { registry } = setup();
  await runWithContentAccess(noWork, async () => {
    for (const source of [registry.get('photos'), registry.getEntry('photos').adapter, registry.adapters.get('photos'),
      registry.resolveSource('immich')[0], registry.resolveSource('gallery')[0], registry.resolve('photos:beach').adapter]) {
      expect(ids(await source.getList(''))).toEqual(['photos:beach']);
      expect(ids(await source.resolvePlayables(''))).toEqual(['photos:beach']);
      expect(await source.search({})).toEqual({ items: [expect.objectContaining({ id: 'photos:beach' })], total: 1 });
      expect(ids((await source.resolveSiblings('')).items)).toEqual(['photos:beach']);
      expect(await source.getItem('photos:desk')).toBeNull();
      expect(await source.getItem('photos:beach')).not.toBeNull();
    }
  });
});

it('changes nothing for a caller without limits and keeps two callers apart', async () => {
  const { registry } = setup();
  const source = registry.get('photos');
  expect(await source.getList('')).toHaveLength(2);
  const [limited, open] = await Promise.all([
    runWithContentAccess(noWork, () => source.getList('')), runWithContentAccess(null, () => source.getList('')),
  ]);
  expect([limited.length, open.length]).toEqual([1, 2]);
});

it('hides photos whose tags cannot be read', async () => {
  const { photos, registry } = setup();
  photos.failing = true;
  await runWithContentAccess(noWork, async () => expect(await registry.get('photos').getList('')).toEqual([]));
});

it('leaves hymns and menus alone, and checks a menu row as the source that holds it', async () => {
  const { registry } = setup();
  const plain = (source, rows) => ({ source, prefixes: [{ prefix: source }], getItem: async id => rows.find(row => row.id === id) ?? null,
    getList: async () => rows, resolvePlayables: async () => rows, resolveSiblings: async () => null });
  registry.register(plain('singalong', [{ id: 'singalong:hymn/2' }]), { category: 'local' });
  registry.register(plain('list', [{ id: 'photos:desk' }, { id: 'photos:beach' }, { id: 'singalong:hymn/2' }]), { category: 'list' });
  registry.register(plain('share', [{ id: 'share:clip' }]), { category: 'media' });
  await runWithContentAccess(noWork, async () => {
    expect(ids(await registry.get('singalong').getList(''))).toEqual(['singalong:hymn/2']);
    expect(ids(await registry.get('list').getList(''))).toEqual(['photos:beach', 'singalong:hymn/2']);
  });
  const upToPg = { labels: [], decide: facts => decideContent([{ maxRating: 'PG' }], facts) };
  await runWithContentAccess(upToPg, async () => {
    expect(ids(await registry.get('list').getList(''))).toHaveLength(3);
    expect(ids(await registry.get('photos').getList(''))).toHaveLength(2);
    // Outside video without a rating stays hidden.
    expect(await registry.get('share').getList('')).toEqual([]);
  });
});

it('limits the films a rule finds as it limits a list', async () => {
  const source = {
    source: 'films', prefixes: [{ prefix: 'films' }],
    getItem: async () => null, getList: async () => [],
    getFilms: async () => ({ items: [{ id: 'films:1', metadata: { contentRating: 'G' } }, { id: 'films:2', metadata: { contentRating: 'R' } }] }),
  };
  const registry = new ContentSourceRegistry({ currentAccess: currentContentAccess });
  registry.register(source, { category: 'media', provider: 'films' });
  const family = { labels: [], decide: facts => ({ effect: facts.rating === 'G' ? 'allow' : 'deny' }) };
  expect((await registry.get('films').getFilms({})).items).toHaveLength(2);
  expect(ids((await runWithContentAccess(family, () => registry.get('films').getFilms({}))).items)).toEqual(['films:1']);
});

it('what a list says of itself beside its rows stays on the rows that are left', async () => {
  const { photos, registry } = setup();
  const audio = { contentId: 'songs:1' };
  photos.resolvePlayables = async () => Object.assign(await photos.getList(), { audio, preserveOrder: true });
  const kept = await runWithContentAccess(noWork, () => registry.get('photos').resolvePlayables(''));
  expect(ids(kept)).toEqual(['photos:beach']);
  expect(kept).toMatchObject({ audio, preserveOrder: true });
  photos.resolvePlayables = async () => Object.assign([(await photos.getList())[0]], { audio });
  expect(Object.keys(await runWithContentAccess(noWork, () => registry.get('photos').resolvePlayables('')))).toEqual([]);
});
