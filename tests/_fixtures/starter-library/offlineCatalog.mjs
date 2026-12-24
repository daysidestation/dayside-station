import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { encodeCanonicalJson } from '../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';
import { buildRelease, readLocalOriginFile } from '../../../tools/scripts/starter-library/build-release.mjs';
import { guidedCues, lessonNotes, makeGuidedRelease } from './guidedPacks.mjs';
import { createSchoolPackFixture } from './schoolPack.mjs';
import { artworkFixture, pictureBookFixture } from './picturePacks.mjs';
import * as film from './filmPack.mjs';
import * as television from './televisionPack.mjs';
import * as music from './musicPack.mjs';
import * as score from './syntheticScore.mjs';
import { readRealPacks, realExpectations } from './realPacks.mjs';

/** What each reader should show for the stand-in packs. */
export const standInExpectations = {
  filmTitle: 'Synthetic Film',
  episodeSearch: 'Synthetic Episode', heldTitle: 'Synthetic Episode 3 Held',
  book: {
    alias: 'starter:book/two-colors',
    pages: ['Green', 'Purple'].map((color, index) => ({
      imageId: 'swatch-' + (index + 1), descriptionId: 'swatch-description-' + (index + 1),
      description: color + ' and cream stripes.', transcript: color,
    })),
  },
  artworks: [{ id: 'starter:art/bands-0', title: 'Blue bands' }, { id: 'starter:art/bands-1', title: 'Amber bands' }],
  scoreId: score.scoreId,
  lessonText: 'Place five counters',
  workout: { title: 'Synthetic easy ride', stages: guidedCues.cues.map(cue => cue.name) },
  piano: lessonNotes.map((notes, index) => ({ title: index === 0 ? 'Touch middle C' : null, notes })),
};

// Synthetic reader inputs, unless a rehearsal names a folder of real files. Trust roots are always made here.
async function activities() {
  const guided = makeGuidedRelease();
  const school = await createSchoolPackFixture();
  const single = (signed, files) => ({
    pack: JSON.parse(signed.catalogBytes).packs[0], files, records: signed.review.records,
  });
  return [
    ...guided.packs.map(pack => ({
      pack, files: guided.files, records: guided.signed.review.records.filter(record =>
        pack.items.some(item => item.assets.some(asset => asset.id === record.assetId))),
    })),
    single(film.candidate(), new Map([
      [film.trail.path, film.clip], [film.poster.path, film.posterBytes], [film.caption.path, film.captionBytes],
    ])),
    single(television.candidate(), television.files),
    single(music.candidate(), music.files),
    single(score.signed, new Map([[score.asset.path, score.xml], [score.practice.path, score.plan]])),
    single(school.release, school.bytes),
    artworkFixture(),
    pictureBookFixture(),
  ];
}

// A third episode has bytes and catalog metadata, but no review records.
function heldEpisode({ pack, files: available }, title) {
  const source = pack.items.find(item => item.alias === 'starter:tv/s01/e02');
  const files = new Map();
  const assets = source.assets.map(asset => {
    const id = 'held-' + asset.id;
    const path = 'held-' + asset.path;
    const body = Buffer.concat([available.get(asset.path), Buffer.from('\nHeld episode 3\n')]);
    files.set(path, body);
    return {
      ...asset, id, path, editionId: id + '-v1', bytes: body.length,
      sha256: createHash('sha256').update(body).digest('hex'),
      children: asset.children.map(child => 'held-' + child),
    };
  });
  const item = {
    ...source, id: 'held-episode-3', alias: 'starter:tv/s01/e03', assets,
    metadata: { ...source.metadata, index: 3, title },
  };
  return { item, files, eligibleItemId: source.alias };
}

export async function createOfflineLibrary(origin, { realFiles = null } = {}) {
  const catalogKey = generateKeyPairSync('ed25519');
  const reviewKey = generateKeyPairSync('ed25519');
  const trustRoot = { catalogPublicKey: catalogKey.publicKey, reviewPublicKey: reviewKey.publicKey };
  const inputs = realFiles ? await readRealPacks(realFiles) : await activities();
  const expected = realFiles ? realExpectations(inputs) : standInExpectations;
  const records = inputs.flatMap(entry => entry.records);

  function reviewBundle(sequence, withdrawnAssetIds = [], withdrawnHashes = []) {
    const update = { sequence, reviewedAt: '2026-12-12', records, withdrawnAssetIds, withdrawnHashes };
    const signature = sign(null, encodeCanonicalJson(update), reviewKey.privateKey).toString('base64');
    return encodeCanonicalJson({ ...update, signature });
  }

  function build(version, proposal) {
    const packs = [];
    const files = new Map();
    for (const { pack, files: source } of inputs) {
      let next = ['movies', 'tv', 'music'].includes(pack.category)
        ? { ...pack, version: String(version) } : pack;
      if (proposal && pack.category === 'tv') {
        const { item } = proposal;
        next = { ...next, items: [...next.items, item], bytes: next.bytes + item.assets.reduce((sum, asset) => sum + asset.bytes, 0) };
      }
      packs.push(next);
      for (const item of next.items) {
        for (const asset of item.assets) {
          const key = ['artifacts', pack.id, next.version, asset.path].join('/');
          files.set(key, source.get(asset.path) ?? proposal?.files.get(asset.path));
        }
      }
    }
    return buildRelease({
      catalog: { schemaVersion: 1, catalogVersion: version, reviewSequence: version, packs },
      files, reviewBundle: reviewBundle(version), trustRoot,
      signCatalog: bytes => sign(null, bytes, catalogKey.privateKey),
      readExistingFile: key => readLocalOriginFile(origin, key),
    });
  }

  const proposal = heldEpisode(inputs.find(({ pack }) => pack.category === 'tv'), expected.heldTitle);
  const heldProposal = {
    itemId: proposal.item.alias, eligibleItemId: proposal.eligibleItemId,
    build: () => build(1, proposal),
  };
  return {
    heldProposal, expected, rehearsal: Boolean(realFiles),
    release: await build(1), trustRoot, nextRelease: (version = 2) => build(version),
    withdraw: (ids, hashes) => reviewBundle(3, ids, hashes),
    signPointer: bytes => sign(null, bytes, catalogKey.privateKey),
  };
}
