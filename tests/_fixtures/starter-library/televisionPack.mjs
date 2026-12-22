import { createHash } from 'node:crypto';
import { fixture } from './catalogFixture.mjs';
import { clip, posterBytes, captionBytes } from './filmPack.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const makeAsset = (id, role, mime, bytes, children = []) => ({ id, editionId: id + '-v1', path: id + (role === 'video' ? '.mp4' : role === 'poster' ? '.png' : '.vtt'), role, mime, children, bytes: bytes.length, sha256: sha256(bytes), ...(role === 'captions' ? { language: 'en' } : {}) });
const files = new Map();
function asset(id, role, mime, bytes, children = []) { const a = makeAsset(id, role, mime, bytes, children); files.set(a.path, bytes); return a; }
const showArt = asset('show-art', 'poster', 'image/png', posterBytes);
const seasonArt = asset('season-art', 'poster', 'image/png', posterBytes);
const items = [{ id: 'tv-series', alias: 'starter:tv/series', kind: 'show', metadata: { title: 'Synthetic Series' }, assets: [showArt] }, { id: 'tv-season', alias: 'starter:tv/s01', kind: 'season', metadata: { title: 'Season 1', showId: 'starter:tv/series', index: 1 }, assets: [seasonArt] }];
for (const index of [1, 2]) {
  const id = `episode-${index}`;
  const video = asset(id + '-video', 'video', 'video/mp4', index === 1 ? clip : Buffer.concat([clip, Buffer.from('two')]), [id + '-art', id + '-caption']);
  const art = asset(id + '-art', 'poster', 'image/png', posterBytes);
  const caption = asset(id + '-caption', 'captions', 'text/vtt', index === 1 ? captionBytes : Buffer.concat([captionBytes, Buffer.from('\n')]));
  items.push({ id, alias: `starter:tv/s01/e0${index}`, kind: 'episode', metadata: { title: `Synthetic Episode ${index}`, duration: 1200, showId: 'starter:tv/series', seasonId: 'starter:tv/s01', showTitle: 'Synthetic Series', seasonTitle: 'Season 1', parentIndex: 1, index }, assets: [video, art, caption] });
}
for (const item of items) Object.assign(item, { reader: 'media', readerVersion: '1' });
const allAssets = items.flatMap(item => item.assets);
const candidate = () => fixture.signFixture({
  value: { ...fixture.catalog, packs: [{ id: 'television', version: '1', category: 'tv', bytes: allAssets.reduce((n, a) => n + a.bytes, 0), requires: [], items }] },
  review: { ...fixture.completeReview, records: allAssets.map(asset => ({ ...fixture.completeReview.records[0], assetId: asset.id, editionId: asset.editionId, sha256: asset.sha256, source: 'https://example.invalid/' + asset.editionId, attribution: 'Synthetic Media Workshop, ' + asset.editionId + ', CC BY 4.0' })) },
});

export { files, items, allAssets, candidate };
