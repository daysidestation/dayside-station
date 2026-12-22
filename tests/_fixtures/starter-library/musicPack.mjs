import { createHash } from 'node:crypto';
import { fixture } from './catalogFixture.mjs';
import { syntheticTone } from './syntheticAudio.mjs';

const files = new Map();
function asset(id, role, mime, bytes, children = []) {
  const path = id + (mime === 'audio/wav' ? '.wav' : '.txt');
  files.set(path, bytes);
  return { id, editionId: id + '-v1', path, role, mime, children, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}
const art = asset('synthetic-cover', 'cover', 'image/png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64'));
const items = [{ id: 'music-first-album', alias: 'starter:music/first-album', kind: 'album', metadata: { title: 'Synthetic Album' }, assets: [art] }];
for (const i of [1, 2]) {
  const composition = asset(`music-composition-0${i}`, 'composition', 'text/plain', Buffer.from(`Synthetic composition ${i}`));
  const master = asset(`music-master-0${i}`, 'audio', 'audio/wav', syntheticTone(200 + i * 100), [composition.id]);
  items.push({ id: `music-track-0${i}`, alias: `starter:music/track-0${i}`, kind: 'track', metadata: { title: `Synthetic Track ${i}`, artist: 'Synthetic Performer', album: 'Synthetic Album', albumId: 'starter:music/first-album', duration: 1, index: i }, assets: [master, composition] });
}
for (const item of items) Object.assign(item, { reader: 'media', readerVersion: '1' });
const allAssets = items.flatMap(item => item.assets);
const candidate = (omitted) => fixture.signFixture({
  value: { ...fixture.catalog, packs: [{ id: 'music', version: '1', category: 'music', bytes: allAssets.reduce((n, a) => n + a.bytes, 0), requires: [], items }] },
  review: { ...fixture.completeReview, records: allAssets.filter(a => a.id !== omitted).map(asset => ({ ...fixture.completeReview.records[0], assetId: asset.id, editionId: asset.editionId, sha256: asset.sha256, source: 'https://example.invalid/' + asset.editionId, licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', previousChanges: ['Synthetic earlier change'], modified: true, changes: 'Synthetic edit', attribution: 'Synthetic Workshop, ' + asset.editionId + ', CC BY 4.0' })) },
});

export { files, items, asset, candidate };
