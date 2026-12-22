import { describe, expect, it, vi } from 'vitest';
import { StarterFeaturedArt } from '../../../server/adapters/StarterFeaturedArt.mjs';

const work = id => ({ id: 'starter:' + id, metadata: { title: id, creator: 'Painter', date: '1889' }, credits: [{ assetId: id }],
  assets: [{ id, role: 'artwork', mime: 'image/jpeg', url: '/api/v1/starter-library/assets/' + id + '/digest' }] });
const own = { mode: 'single', panels: [{ image: 'own.jpg' }] };
const source = ({ items = [work('a'), work('b')], household = async () => own, collections } = {}) => {
  const artSource = { selectFeatured: vi.fn(household) };
  return { artSource, featured: new StarterFeaturedArt({ library: { listInstalledItems: async () => items }, artSource, collections }) };
};
const empty = async () => { throw new Error('No artwork available'); };

describe('featured artwork with an installed Starter Library', () => {
  it('leaves a household that has its own artwork alone', async () => {
    const { featured, artSource } = source();
    expect(await featured.selectFeatured({ collection: 'baroque' })).toBe(own);
    expect(artSource.selectFeatured).toHaveBeenCalledWith({ collection: 'baroque' });
  });

  it('shows the installed works in turn when the household has none', async () => {
    const { featured } = source({ household: empty });
    const shown = [];
    for (let i = 0; i < 3; i += 1) shown.push(await featured.selectFeatured());
    expect(shown.map(({ starter }) => starter.id)).toEqual(['starter:a', 'starter:b', 'starter:a']);
    expect(shown[0]).toEqual({ mode: 'single',
      panels: [{ image: '/api/v1/starter-library/assets/a/digest', meta: { title: 'a', artist: 'Painter', date: '1889', width: undefined, height: undefined } }],
      starter: { id: 'starter:a', metadata: work('a').metadata, credits: [{ assetId: 'a' }] } });
  });

  it('answers the starter collection, unless the household named one of its own that', async () => {
    expect((await source().featured.selectFeatured({ collection: 'starter' })).starter.id).toBe('starter:a');
    expect(await source({ collections: { starter: {} } }).featured.selectFeatured({ collection: 'starter' })).toBe(own);
  });

  it('keeps the household error when nothing is installed', async () => {
    await expect(source({ items: [], household: async () => { throw new Error('disk gone'); } }).featured.selectFeatured()).rejects.toThrow('disk gone');
    await expect(source({ items: [] }).featured.selectFeatured({ collection: 'starter' })).rejects.toThrow('No artwork available');
  });
});
