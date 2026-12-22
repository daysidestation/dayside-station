import { createHash, generateKeyPairSync, sign } from 'node:crypto';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const assetBytes = {
  'episode-v1': Buffer.from('Synthetic episode bytes'),
  'sub-v1': Buffer.from('WEBVTT\n\n00:00.000 --> 00:01.000\nSynthetic caption\n'),
  'caption-credit-v1': Buffer.from('Synthetic caption credit'),
  'poster-v1': Buffer.from('Synthetic poster bytes'),
};

// Independent fixture encoder. Production verification must check these bytes.
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const releaseKey = generateKeyPairSync('ed25519');
const untrustedKey = generateKeyPairSync('ed25519');

function asset(id, editionId, path, mime, children = []) {
  const bytes = assetBytes[id];
  return { id, editionId, path, bytes: bytes.length, sha256: sha256(bytes), mime, children };
}

const episode = asset('episode-v1', 'episode-cut-1', 'episode.mp4', 'video/mp4', ['sub-v1']);
const subtitle = asset('sub-v1', 'sub-en-1', 'subtitles/en.vtt', 'text/vtt', ['caption-credit-v1']);
const credit = asset('caption-credit-v1', 'caption-credit-1', 'subtitles/credit.txt', 'text/plain');
const poster = asset('poster-v1', 'poster-1', 'poster.png', 'image/png');

function record(asset, projectAuthored = false) {
  const { id: assetId, editionId, sha256 } = asset;
  return {
    assetId, editionId, sha256, creator: 'Synthetic Media Workshop',
    title: null, attributionParties: [], notices: [],
    source: `https://example.invalid/editions/${editionId}`, sourceUri: null,
    license: 'CC-BY-4.0', previousChanges: [],
    territories: ['WORLDWIDE'], attribution: `Synthetic Media Workshop, ${editionId}, CC BY 4.0`,
    modified: false, modifications: { allowed: true, conditions: [] },
    redistribution: { allowed: true, conditions: ['attribution'] },
    recordedUse: { allowed: true, conditions: ['attribution'] },
    projectAuthored, grantEvidence: projectAuthored ? 'Synthetic owner’s explicit CC BY 4.0 grant for these bytes' : '',
    reviewer: 'Fixture reviewer', evidence: ['Synthetic edition and grant evidence'], reviewedAt: '2026-12-11',
  };
}

export const completeReview = {
  schemaVersion: 1,
  reviewSequence: 3,
  records: [record(episode), record(subtitle), record(credit, true), record(poster)],
};
export const missingSubtitleReview = {
  ...completeReview,
  records: completeReview.records.filter(({ assetId }) => assetId !== 'sub-v1'),
};

export const catalog = {
  schemaVersion: 1,
  catalogVersion: 2,
  reviewSequence: 3,
  packs: [
    {
      id: 'episodes', version: '1', category: 'television', bytes: episode.bytes + subtitle.bytes + credit.bytes,
      items: [{ id: 'sample-episode', kind: 'episode', reader: 'media', readerVersion: '1', assets: [episode, subtitle, credit] }],
      requires: [{ packId: 'artwork', version: '2' }],
    },
    {
      id: 'artwork', version: '2', category: 'artwork', bytes: poster.bytes,
      items: [{ id: 'sample-artwork', kind: 'image', reader: 'art', readerVersion: '1', assets: [poster] }],
      requires: [],
    },
  ],
};

export function signFixture({ value = catalog, review = completeReview, wrongKey = false, encode = canonical } = {}) {
  const catalogBytes = Buffer.from(encode({ ...value, reviewSha256: sha256(canonical(review)) }));
  const signature = sign(null, catalogBytes, wrongKey ? untrustedKey.privateKey : releaseKey.privateKey);
  return { catalogBytes, signature, publicKey: releaseKey.publicKey, review };
}

export const fixture = { assetBytes, catalog, completeReview, missingSubtitleReview, signFixture };
