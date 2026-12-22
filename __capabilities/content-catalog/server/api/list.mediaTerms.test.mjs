// Media kinds on the content list answer: every item, and the container.
import { describe, it, expect } from 'vitest';
import { toListItem, describeListResponse } from './list.mjs';
import { MediaDescriber } from '../media-describer.mjs';

const poem = (n) => ({
  id: `readalong:poetry/quiet-hours/0${n}`, title: `Poem ${n}`, mediaUrl: `/s/${n}`, itemType: 'leaf',
  metadata: { mediaKind: 'poems', relations: { tree: [], credits: [{ role: 'maker', label: 'Poet', name: 'Wren Halloway' }] } },
});

function answer(items, { container = null, skip = 0, total = items.length, config = {} } = {}) {
  const response = { image: '/cover.jpg', items: items.map((item) => toListItem(item)) };
  return describeListResponse(new MediaDescriber({ readConfig: () => config }), response, { container, items, pageItems: items, skip, total });
}

describe('describeListResponse', () => {
  it('a leaf with no number of its own takes its place in the list: "Poem 70 of 74"', () => {
    const res = answer([poem(1), poem(2)], { skip: 69, total: 74 });
    expect(res.items[0].terms).toMatchObject({ kind: 'poems', ordinal: 'Poem 70 of 74' });
    expect(res.items[1].terms.ordinal).toBe('Poem 71 of 74');
    expect(res.items[0].relations.credits[0].name).toBe('Wren Halloway');
  });
  it('the container takes the kind its items share and the answer\'s image', () => {
    const res = answer([poem(1)], { container: { title: 'Quiet Hours', metadata: {} } });
    expect(res.terms).toMatchObject({ kind: 'poems', collection: 'poem collection', units: 'poems' });
    expect(res.art).toEqual({ url: '/cover.jpg', shape: 'square' });
  });
  it('a container never gives a contained container an ordinal', () => {
    const show = { id: 'plex:5', title: 'S', itemType: 'container', metadata: { defaultKind: 'show' } };
    const res = answer([show], { total: 40 });
    expect(res.items[0].terms).toMatchObject({ kind: 'show', ordinal: null });
  });
  it('the container\'s own declared kind wins over its items', () => {
    const res = answer([poem(1)], { container: { metadata: { mediaKind: 'book' } } });
    expect(res.terms.kind).toBe('book');
  });
  it('mixed kinds leave an unknown container on the default row', () => {
    const res = answer([poem(1), { id: 'x:1', title: 'x', itemType: 'leaf', metadata: { mediaKind: 'hymns' } }]);
    expect(res.terms).toMatchObject({ kind: 'unknown', unit: 'track' });
  });
});
