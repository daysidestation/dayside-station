import { fixture } from './catalogFixture.mjs';
import { clip, posterBytes, sha256 } from './filmPack.mjs';

/** A synthetic workout show: two seasons, written out of order. */
const files = new Map();
function asset(id, role, mime, bytes, children = []) {
  const path = id + (role === 'video' ? '.mp4' : '.png');
  files.set(path, bytes);
  return { id, editionId: id + '-v1', path, role, mime, children, bytes: bytes.length, sha256: sha256(bytes) };
}
const poster = id => asset(id, 'poster', 'image/png', posterBytes);
const show = 'starter:fitness/synthetic-drills';
const item = (id, kind, alias, metadata, assets) => ({ id, kind, alias, metadata, assets, reader: 'media', readerVersion: '1' });

const items = [item('drills', 'show', show, { title: 'Synthetic Drills', description: 'Made for a test.' }, [poster('drills-art')])];
for (const season of [2, 1]) {
  const seasonId = `${show}/s0${season}`;
  items.push(item(`drills-s${season}`, 'season', seasonId, { title: `Block ${season}`, showId: show, showTitle: 'Synthetic Drills', index: season }, [poster(`drills-s${season}-art`)]));
  for (const index of [2, 1]) {
    const id = `drills-s${season}-e${index}`;
    items.push(item(id, 'episode', `${seasonId}/e0${index}`, {
      title: `Drill ${season}.${index}`, duration: 1200, index, parentIndex: season,
      showId: show, seasonId, showTitle: 'Synthetic Drills', seasonTitle: `Block ${season}`,
    }, [asset(`${id}-video`, 'video', 'video/mp4', Buffer.concat([clip, Buffer.from(id)]), [`${id}-art`]), poster(`${id}-art`)]));
  }
}
const allAssets = items.flatMap(row => row.assets);
const pack = {
  id: 'synthetic-drills', version: '1', category: 'fitness', requires: [], items,
  bytes: allAssets.reduce((total, row) => total + row.bytes, 0),
};

/** A signed release holding this pack and any others given. */
const candidate = (others = []) => {
  const packs = [pack, ...others];
  return fixture.signFixture({
    value: { ...fixture.catalog, packs },
    review: { ...fixture.completeReview, records: packs.flatMap(one => one.items).flatMap(row => row.assets).map(row => ({
      ...fixture.completeReview.records[0], assetId: row.id, editionId: row.editionId, sha256: row.sha256,
      source: 'https://example.invalid/' + row.editionId, attribution: 'Synthetic Media Workshop, ' + row.editionId + ', CC BY 4.0',
    })) },
  });
};

export { files, show, pack, candidate };
