import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { sha256Bytes } from '#system/utils/sha256.mjs';
import { encodeCanonicalJson } from '../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';
import { indexStarterCatalog } from '../../../__capabilities/starter-library/server/domain/StarterCatalog.mjs';
import { deny, indexReview, reviewAsset } from '../../../__capabilities/starter-library/server/domain/reviewAsset.mjs';
import { buildRelease, checkPublication, readLocalOriginFile, releaseError, verifyReviewBundle, versionPath } from './build-release.mjs';

// A staging set is everything the offline check needs from the people who hold the
// keys: a signed release, the signed update that follows it, and one signed review that
// withdraws a part of four titles. The check itself never sees a private key.
//
// The withdrawal is for the staging station only. Never publish it.
const WITHDRAWAL = 'staging-withdrawal.bundle.json';
const updated = new Set(['movies', 'tv', 'music']);
const candidateVersion = 1;
const updateVersion = 2;

/** The rights notes of one proposed file. A pack may keep notes that all files of a kind share in one place. */
export const rightsNotes = (pack, asset) => ({ ...pack.reviewCandidate?.shared?.[asset.reviewCandidate.kind], ...asset.reviewCandidate });

/** The part of a proposal that can be signed. The rights notes stay behind; the review records replace them. */
export function packForRelease({ releaseStatus, reviewCandidate, ...pack }) {
  return { ...pack, items: pack.items.map(item => ({
    ...item, assets: item.assets.map(({ reviewCandidate: _notes, ...asset }) => asset),
  })) };
}

function catalogOf(proposals, version, reviewSequence) {
  const packs = proposals.map(({ pack }) => updated.has(pack.category) && version > candidateVersion
    ? { ...packForRelease(pack), version: String(version) } : packForRelease(pack));
  return { schemaVersion: 1, catalogVersion: version, reviewSequence, packs };
}

/** Names each file whose record does not allow a release. An empty list means the records are complete. */
export function reviewProblems(proposals, records, territory = 'WORLDWIDE') {
  const { assets } = indexStarterCatalog({ ...catalogOf(proposals, candidateVersion, 1), reviewSha256: '0'.repeat(64) });
  const review = indexReview({ schemaVersion: 1, reviewSequence: 1, records }, 1);
  const unknown = records.filter(record => !assets.has(record.assetId)).map(record => ({ assetId: record.assetId, reason: 'unknown_asset' }));
  return [...assets.keys()].map(assetId => ({ assetId, ...(review.error ? deny(review.error) : reviewAsset(assetId, assets, review, { territory })) }))
    .filter(result => !result.allowed).map(({ assetId, reason }) => ({ assetId, reason })).concat(unknown);
}

/** The parts that the offline check withdraws, one for each kind of title it follows. */
export function withdrawnParts(catalog) {
  const items = category => catalog.packs.filter(pack => pack.category === category).flatMap(pack => pack.items);
  const part = ({ assets }) => assets.find(asset => asset.role === 'captions') ?? assets.find(asset => asset.role !== 'video');
  const film = part(items('movies').find(item => item.kind === 'movie'));
  const episode = part(items('tv').find(item => item.kind === 'episode'));
  const [picture] = items('artwork')[0].assets;
  const page = items('books')[0].assets.filter(asset => asset.role === 'description')[1];
  return { withdrawnAssetIds: [film.id, picture.id, page.id], withdrawnHashes: [episode.sha256] };
}

/**
 * Sign the two releases and the staging withdrawal. Both signers receive the exact bytes
 * to sign and return a detached Ed25519 signature. Nothing is written or sent.
 */
export async function buildStagingSet({ proposals, records, reviewedAt, trustRoot, signCatalog, signReview }) {
  const [problem] = reviewProblems(proposals, records);
  if (problem) throw Object.assign(releaseError(problem.reason), problem);
  const signedReview = async (sequence, withdrawals) => {
    const update = { sequence, reviewedAt, records, ...withdrawals };
    const signature = Buffer.from(await signReview(encodeCanonicalJson(update))).toString('base64');
    const bundle = encodeCanonicalJson({ ...update, signature });
    verifyReviewBundle(bundle, trustRoot.reviewPublicKey);
    return bundle;
  };
  const reviewBundle = await signedReview(1, { withdrawnAssetIds: [], withdrawnHashes: [] });
  const build = version => {
    const catalog = catalogOf(proposals, version, 1);
    const files = new Map(catalog.packs.flatMap((pack, index) => pack.items.flatMap(item => item.assets.map(asset =>
      ['artifacts/' + [pack.id, pack.version, asset.path].join('/'), proposals[index].files.get(asset.path)]))));
    return buildRelease({ catalog, files, reviewBundle, trustRoot, signCatalog, readExistingFile: async () => null });
  };
  const release = await build(candidateVersion);
  return { release, updateRelease: await build(updateVersion), withdrawal: await signedReview(2, withdrawnParts(release.catalog)) };
}

/** Write a set to a new folder. An existing file is never replaced. */
export async function writeStagingSet(folder, { release, updateRelease, withdrawal }) {
  await mkdir(folder, { mode: 0o700 });
  for (const [key, bytes] of new Map([...release.files, ...updateRelease.files, [WITHDRAWAL, withdrawal]])) {
    await mkdir(dirname(join(folder, key)), { recursive: true, mode: 0o700 });
    await writeFile(join(folder, key), bytes, { flag: 'wx', mode: 0o600 });
  }
}

/** Read a set and verify every file. The keys must reach the operator apart from the folder. */
export async function readStagingSet(folder, trustRoot) {
  const versions = (await readdir(join(folder, 'releases'))).map(Number).sort((left, right) => left - right);
  if (versions.length !== 2) throw releaseError('staging_set_incomplete');
  const need = async key => await readLocalOriginFile(folder, key) ?? (() => { throw releaseError('staging_set_incomplete'); })();
  const read = async version => {
    const prefix = versionPath(String(version));
    const inventory = await need(prefix + 'inventory.json');
    const files = new Map([[prefix + 'inventory.json', inventory]]);
    for (const { key } of JSON.parse(inventory).files) files.set(key, await need(key));
    const release = {
      catalog: JSON.parse(files.get(prefix + 'catalog.json')), review: JSON.parse(files.get(prefix + 'review.json')),
      reviewBundle: files.get(prefix + 'review.bundle.json'), files,
      manifestDigest: sha256Bytes(files.get(prefix + 'catalog.json')),
    };
    checkPublication(release, trustRoot);
    return release;
  };
  const withdrawal = await need(WITHDRAWAL);
  verifyReviewBundle(withdrawal, trustRoot.reviewPublicKey);
  return { release: await read(versions[0]), updateRelease: await read(versions[1]), withdrawal };
}
