// Media kinds on the content list answer: every item, and the container.
import { describe, it, expect } from 'vitest';
import { toListItem, describeListResponse, buildListAnswer } from './list.mjs';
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

describe('a playlist or season answered as one show card', () => {
  const tile = (type, metadata, child) => buildListAnswer({
    browseResult: {
      items: [child],
      containerInfo: { id: 'plex:9', title: 'Nine', itemType: 'container', metadata: { type, ...metadata } },
      info: { type, title: 'Nine' },
    },
    source: 'plex', localId: '9', listBrowse: {}, mediaDescriber: new MediaDescriber(),
  }).response;
  it('a playlist card says playlist, with the kind its items share', () => {
    const res = tile('playlist', {}, { id: 'plex:1', title: 'A', itemType: 'leaf', metadata: { defaultKind: 'music' } });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({ type: 'show', terms: { kind: 'music', collection: 'playlist', units: 'tracks', ordinal: null } });
    expect(res.terms).toMatchObject({ kind: 'music', collection: 'playlist' });
  });
  it('a season card says season; a course\'s says course', () => {
    const child = { id: 'plex:1', title: 'A', itemType: 'leaf', metadata: { defaultKind: 'show' } };
    expect(tile('season', { defaultKind: 'show' }, child).items[0].terms).toMatchObject({ kind: 'show', collection: 'season', units: 'episodes' });
    expect(tile('season', { mediaKind: 'course' }, child).items[0].terms).toMatchObject({ kind: 'course', collection: 'course', units: 'lessons' });
  });
  it('a season whose kind could not be read says so on its card as on itself', () => {
    const child = { id: 'plex:1', title: 'A', itemType: 'leaf', metadata: { defaultKind: 'show', kindUnread: true } };
    const unread = tile('season', { defaultKind: 'show', kindUnread: true }, child);
    expect(unread.terms).toMatchObject({ kind: 'show', unsure: true });
    expect(unread.items[0].terms).toMatchObject({ kind: 'show', collection: 'season', unsure: true });
    expect(tile('season', { defaultKind: 'show' }, child).items[0].terms).not.toHaveProperty('unsure');
    expect(tile('season', { mediaKind: 'course', defaultKind: 'show', kindUnread: true }, child).items[0].terms)
      .not.toHaveProperty('unsure');
  });
  it('the card\'s picture has its container\'s shape', () => {
    const child = { id: 'plex:1', title: 'A', itemType: 'leaf', metadata: { defaultKind: 'show' } };
    const res = tile('season', { mediaKind: 'course', artShape: 'tall' }, child);
    expect(res.art.shape).toBe('tall');
    expect(res.items[0].art.shape).toBe('tall');
  });
});
