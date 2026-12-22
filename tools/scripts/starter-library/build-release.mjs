import { constants } from 'node:fs';
import { link, lstat, mkdir, mkdtemp, open, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { sha256Bytes } from '#system/utils/sha256.mjs';
import {
  encodeCanonicalJson, resolveSigningKey, verifySignedCatalog, verifySignedJson,
} from '../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';
import { decodeSignedReviewBundle } from '../../../__capabilities/starter-library/server/application/ReviewUpdates.mjs';
import { indexStarterCatalog, isAssetPath, isSha256 } from '../../../__capabilities/starter-library/server/domain/StarterCatalog.mjs';
import { indexReview, reviewAsset } from '../../../__capabilities/starter-library/server/domain/reviewAsset.mjs';
import { guidedAssetDenials } from '../../../__capabilities/starter-library/server/domain/guidedEligibility.mjs';

export const releaseError = code => Object.assign(new Error('Starter Library release declined: ' + code), { code });
export const versionPath = version => {
  if (typeof version !== 'string' || !/^[1-9][0-9]*$/.test(version) || !Number.isSafeInteger(Number(version))) {
    throw releaseError('invalid_release_version');
  }
  return 'releases/' + version + '/';
};

function readCanonicalJson(bytes, code) {
  try {
    const input = Buffer.from(bytes);
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input));
    if (input.equals(encodeCanonicalJson(value))) return value;
  } catch {
    // All malformed or noncanonical JSON shares the format error.
  }
  throw releaseError(code);
}

export function verifyReviewBundle(bytes, reviewPublicKey) {
  if (!(bytes instanceof Uint8Array)) throw releaseError('invalid_review_bundle');
  const key = resolveSigningKey(reviewPublicKey, 'review');
  return decodeSignedReviewBundle(bytes, {
    encode: encodeCanonicalJson,
    verify: (payload, signature) => verifySignedJson(payload, signature, key, 'review'),
  });
}

const recordsOf = (update, assets) => ({
  schemaVersion: 1, reviewSequence: update.sequence, records: update.records.filter(record => assets.has(record.assetId)),
});

function policyWithdrawals(update) {
  const ids = new Set(update.withdrawnAssetIds);
  const digests = new Set(update.withdrawnHashes);
  for (const record of update.records) if (ids.has(record.assetId)) digests.add(record.sha256);
  return { ids, digests };
}
export function assertReviewContinuity(prior, update) {
  const previous = policyWithdrawals(prior);
  const current = policyWithdrawals(update);
  if ([...previous.ids].some(id => !current.ids.has(id))
    || prior.withdrawnHashes.some(digest => !update.withdrawnHashes.includes(digest))
    || [...previous.digests].some(digest => !current.digests.has(digest))) {
    throw releaseError('missing_prior_withdrawal');
  }
}

const sortedFiles = files => new Map([...files].sort(([left], [right]) => left < right ? -1 : Number(left > right)));
const describeFile = (key, bytes) => ({ key, bytes: bytes.byteLength, sha256: sha256Bytes(bytes) });

function validateRights(catalog, update, territory) {
  const { assets } = indexStarterCatalog(catalog);
  if (!assets.size) throw releaseError('empty_release');
  const draft = value => Object.hasOwn(value, 'reviewCandidate');
  if (catalog.packs.some(pack => draft(pack) || pack.items.some(draft)) || [...assets.values()].some(draft)) {
    throw releaseError('draft_release_input');
  }
  const review = recordsOf(update, assets);
  if (review.reviewSequence !== catalog.reviewSequence) throw releaseError('review_sequence_mismatch');
  const indexed = indexReview(review, catalog.reviewSequence);
  if (indexed.error) throw releaseError(indexed.error);
  const { ids: withdrawnIds, digests: withdrawnHashes } = policyWithdrawals(update);
  for (const [id, asset] of assets) if (withdrawnIds.has(id)) withdrawnHashes.add(asset.sha256);
  const policy = { isWithdrawnId: id => withdrawnIds.has(id) };
  const rights = {
    ...indexed,
    isWithdrawn: asset => withdrawnIds.has(asset.id) || withdrawnHashes.has(asset.sha256),
  };
  const guideDenials = guidedAssetDenials(catalog.packs, policy);
  for (const id of assets.keys()) {
    const decision = reviewAsset(id, assets, rights, { territory });
    if (!decision.allowed) throw releaseError(decision.reason);
    if (guideDenials.has(id)) throw releaseError(guideDenials.get(id));
  }
  return review;
}

/** Artifacts use the same pack/version/path layout as the station's artifact source. */
export function releaseLayout(catalog) {
  const assets = new Map();
  const pins = new Map();
  for (const pack of catalog.packs) {
    pins.set('pack-manifests/' + pack.id + '/' + pack.version + '.json', encodeCanonicalJson(pack));
    for (const item of pack.items) {
      for (const asset of item.assets) {
        const key = 'artifacts/' + [pack.id, pack.version, asset.path].join('/');
        assets.set(key, { key, bytes: asset.bytes, sha256: asset.sha256 });
        pins.set('asset-identities/' + asset.id + '.json', encodeCanonicalJson({
          editionId: asset.editionId, sha256: asset.sha256,
        }));
      }
    }
  }
  return { assets: sortedFiles(assets), pins: sortedFiles(pins) };
}

export function releaseInventory(catalog, manifestDigest, describedFiles) {
  return encodeCanonicalJson({
    schemaVersion: 1, catalogVersion: catalog.catalogVersion, manifestDigest,
    files: [...sortedFiles(describedFiles).values()],
  });
}

const metadataFiles = (prefix, { catalogBytes, signature, reviewBytes, reviewBundle }) => new Map([
  [prefix + 'catalog.json', catalogBytes], [prefix + 'catalog.sig', signature],
  [prefix + 'review.json', reviewBytes], [prefix + 'review.bundle.json', reviewBundle],
]);

export function verifyReleaseMetadata({ catalogBytes, signature, reviewBytes, reviewBundle, trustRoot, territory = 'WORLDWIDE' }) {
  const catalog = verifySignedCatalog(catalogBytes, signature, trustRoot?.catalogPublicKey);
  const update = verifyReviewBundle(reviewBundle, trustRoot?.reviewPublicKey);
  const review = validateRights(catalog, update, territory);
  if (!(reviewBytes instanceof Uint8Array) || !Buffer.from(reviewBytes).equals(encodeCanonicalJson(review))
    || sha256Bytes(reviewBytes) !== catalog.reviewSha256) throw releaseError('review_digest_mismatch');
  return { catalog, review, update, manifestDigest: sha256Bytes(catalogBytes) };
}

async function assertImmutable(files, readExistingFile) {
  for (const [key, bytes] of files) {
    const existing = await readExistingFile(key);
    if (existing != null && (!(existing instanceof Uint8Array) || !Buffer.from(existing).equals(bytes))) {
      throw releaseError('immutable_conflict');
    }
  }
}

async function checkReviewContinuity(readExistingFile, update, bundle, trustRoot, assets) {
  const ids = new Set(update.withdrawnAssetIds);
  const digests = new Set(update.withdrawnHashes);
  const releasing = new Set([...assets.values()].map(asset => asset.sha256));
  for (const id of ids) {
    const bytes = await readExistingFile('asset-identities/' + id + '.json');
    if (bytes == null) continue;
    const pin = readCanonicalJson(bytes, 'invalid_asset_identity');
    if (!isSha256(pin?.sha256)) throw releaseError('invalid_asset_identity');
    if (releasing.has(pin.sha256)) throw releaseError('withdrawn');
    if (!digests.has(pin.sha256)) throw releaseError('missing_withdrawn_digest');
  }

  const current = await readExistingFile('current.json');
  if (current == null) return null;
  const pointer = readCanonicalJson(current, 'invalid_current_pointer');
  if (!Number.isSafeInteger(pointer?.catalogVersion) || !isSha256(pointer.manifestDigest)) {
    throw releaseError('invalid_current_pointer');
  }
  const prefix = versionPath(String(pointer.catalogVersion));
  const [catalogBytes, signature, oldBundle] = await Promise.all([
    readExistingFile(prefix + 'catalog.json'), readExistingFile(prefix + 'catalog.sig'),
    readExistingFile(prefix + 'review.bundle.json'),
  ]);
  const oldCatalog = verifySignedCatalog(catalogBytes, signature, trustRoot.catalogPublicKey);
  const old = verifyReviewBundle(oldBundle, trustRoot.reviewPublicKey);
  const oldReview = recordsOf(old, indexStarterCatalog(oldCatalog).assets);
  if (oldCatalog.catalogVersion !== pointer.catalogVersion || sha256Bytes(catalogBytes) !== pointer.manifestDigest
    || oldCatalog.reviewSequence !== old.sequence || oldCatalog.reviewSha256 !== sha256Bytes(encodeCanonicalJson(oldReview))) {
    throw releaseError('invalid_current_pointer');
  }
  if (update.sequence < old.sequence || (update.sequence === old.sequence && !Buffer.from(oldBundle).equals(bundle))) {
    throw releaseError('stale_review');
  }
  assertReviewContinuity(old, update);
  return pointer;
}

/**
 * Build from a pinned CatalogV1 draft, explicit artifact bytes keyed by origin
 * path, and an already signed review update. The catalog authenticates the
 * approval records for its selected assets. readExistingFile is the target origin's inventory reader and must
 * return null for absent keys. The injected signer receives catalog bytes only.
 */
export async function buildRelease({
  catalog: draft, files: inputFiles, reviewBundle: inputBundle, trustRoot, signCatalog, readExistingFile,
  territory = 'WORLDWIDE',
} = {}) {
  if (!(inputFiles instanceof Map) || typeof signCatalog !== 'function' || typeof readExistingFile !== 'function') {
    throw releaseError('invalid_release_input');
  }
  const prefix = versionPath(String(draft?.catalogVersion));
  if (!(inputBundle instanceof Uint8Array)) throw releaseError('invalid_review_bundle');
  const reviewBundle = Buffer.from(inputBundle);
  const update = verifyReviewBundle(reviewBundle, trustRoot?.reviewPublicKey);
  const catalogKey = resolveSigningKey(trustRoot?.catalogPublicKey);
  // Validate the manifest and select its review records before deriving their digest.
  const draftBytes = encodeCanonicalJson({ ...draft, reviewSha256: '0'.repeat(64) });
  const draftCatalog = readCanonicalJson(draftBytes, 'invalid_catalog');
  const review = validateRights(draftCatalog, update, territory);
  const reviewBytes = encodeCanonicalJson(review);
  const reviewSha256 = sha256Bytes(reviewBytes);
  if (draft.reviewSha256 !== undefined && draft.reviewSha256 !== reviewSha256) throw releaseError('review_digest_mismatch');
  const catalog = Object.freeze({ ...draftCatalog, reviewSha256 });
  const catalogBytes = encodeCanonicalJson(catalog);

  const { assets, pins } = releaseLayout(catalog);
  const files = new Map(pins);
  for (const [key, expected] of assets) {
    const supplied = inputFiles.get(key);
    if (!(supplied instanceof Uint8Array)) throw releaseError('missing_asset_bytes');
    const bytes = Buffer.from(supplied);
    if (bytes.length !== expected.bytes || sha256Bytes(bytes) !== expected.sha256) throw releaseError('asset_digest_mismatch');
    files.set(key, bytes);
  }
  if (inputFiles.size !== assets.size) throw releaseError('unexpected_asset_bytes');

  const manifestDigest = sha256Bytes(catalogBytes);
  // Resolve immutable conflicts before invoking a catalog signing service.
  const unsignedFiles = new Map([...files, [prefix + 'catalog.json', catalogBytes],
    [prefix + 'review.json', reviewBytes], [prefix + 'review.bundle.json', reviewBundle]]);
  await assertImmutable(unsignedFiles, readExistingFile);
  await checkReviewContinuity(readExistingFile, update, reviewBundle, trustRoot, assets);
  const signed = await signCatalog(Buffer.from(catalogBytes));
  verifySignedCatalog(catalogBytes, signed, catalogKey);
  for (const [key, bytes] of metadataFiles(prefix, { catalogBytes, signature: Buffer.from(signed), reviewBytes, reviewBundle })) {
    files.set(key, bytes);
  }
  const described = new Map([...files].map(([key, bytes]) => [key, describeFile(key, bytes)]));
  files.set(prefix + 'inventory.json', releaseInventory(catalog, manifestDigest, described));
  await assertImmutable(files, readExistingFile);
  return { catalog, review, reviewBundle, files: sortedFiles(files), manifestDigest };
}

/** Read an immutable key inside a dedicated, operator-controlled local origin. */
export async function readLocalOriginFile(root, key) {
  if (!isAssetPath(key)) throw releaseError('unsafe_origin_key');
  const segments = key.split('/');
  let path = resolve(root);
  try {
    if (!(await lstat(path)).isDirectory()) throw releaseError('unsafe_origin_key');
    for (const segment of segments.slice(0, -1)) {
      path = join(path, segment);
      if (!(await lstat(path)).isDirectory()) throw releaseError('unsafe_origin_key');
    }
    const file = await open(join(path, segments.at(-1)), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!(await file.stat()).isFile()) throw releaseError('unsafe_origin_key');
      return await file.readFile();
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function checkPublication(release, trustRoot, territory) {
  const prefix = versionPath(String(release.catalog.catalogVersion));
  const files = new Map([...release.files].map(([key, bytes]) => [key, Buffer.from(bytes)]));
  const metadata = {
    catalogBytes: files.get(prefix + 'catalog.json'), signature: files.get(prefix + 'catalog.sig'),
    reviewBytes: files.get(prefix + 'review.json'), reviewBundle: files.get(prefix + 'review.bundle.json'),
  };
  const { catalog, update, manifestDigest } = verifyReleaseMetadata({ ...metadata, trustRoot, territory });
  if (catalog.catalogVersion !== release.catalog.catalogVersion || manifestDigest !== release.manifestDigest) {
    throw releaseError('release_identity_mismatch');
  }
  const { assets, pins } = releaseLayout(catalog);
  const inventoryKey = prefix + 'inventory.json';
  const described = new Map(assets);
  for (const [key, bytes] of [...pins, ...metadataFiles(prefix, metadata)]) {
    if (!files.get(key)?.equals(bytes)) throw releaseError('release_inventory_mismatch');
    described.set(key, describeFile(key, bytes));
  }
  for (const [key, expected] of assets) {
    const bytes = files.get(key);
    if (bytes?.length !== expected.bytes || sha256Bytes(bytes) !== expected.sha256) {
      throw releaseError('asset_digest_mismatch');
    }
  }
  if (files.size !== described.size + 1 || !files.get(inventoryKey)?.equals(releaseInventory(catalog, manifestDigest, described))) {
    throw releaseError('release_inventory_mismatch');
  }
  return { catalog, update, manifestDigest, assets, files, inventoryKey, ...metadata };
}

const writeNew = (path, bytes) => writeFile(path, bytes, { flag: 'wx', mode: 0o600 });

async function withLocalOriginLock(root, operation) {
  if (!(await lstat(root)).isDirectory()) throw releaseError('unsafe_origin_key');
  const lock = join(root, '.starter-release-lock');
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') throw releaseError('publication_busy');
    throw error;
  }
  try {
    return await operation(key => readLocalOriginFile(root, key));
  } finally {
    await rmdir(lock);
  }
}

export async function checkLocalCandidate(candidate, readExistingFile, trustRoot) {
  const current = await checkReviewContinuity(
    readExistingFile, candidate.update, candidate.reviewBundle, trustRoot, candidate.assets,
  );
  const { catalog, manifestDigest } = candidate;
  if (current?.catalogVersion > catalog.catalogVersion) throw releaseError('stale_release_version');
  if (current?.catalogVersion === catalog.catalogVersion && current.manifestDigest !== manifestDigest) {
    throw releaseError('immutable_conflict');
  }
}

function rejection(error, fallback) {
  return { status: 'rejected', reason: /^[a-z_]+$/.test(error.code ?? '') ? error.code : fallback };
}

/** Stage and promote immutable files. The prior current pointer stays in place. */
export async function publishToLocalOrigin(root, release, { trustRoot, territory, upload = writeNew } = {}) {
  let phase = 'publication_failed';
  try {
    const candidate = checkPublication(release, trustRoot, territory);
    const { catalog, files, inventoryKey, manifestDigest } = candidate;
    return await withLocalOriginLock(root, async readExistingFile => {
      await assertImmutable(files, readExistingFile);
      await checkLocalCandidate(candidate, readExistingFile, trustRoot);
      phase = 'stage_failed';
      const stage = await mkdtemp(join(root, '.starter-release-stage-'));
      try {
        // The inventory is the completion marker for readers of an exact version.
        const entries = [...files].filter(([key]) => key !== inventoryKey).concat([[inventoryKey, files.get(inventoryKey)]]);
        for (const [key, bytes] of entries) {
          const path = join(stage, key);
          await mkdir(dirname(path), { recursive: true, mode: 0o700 });
          await upload(path, Buffer.from(bytes));
        }
        for (const [key, bytes] of entries) {
          if (!(await readLocalOriginFile(stage, key))?.equals(bytes)) throw releaseError('stage_failed');
        }
        phase = 'publication_failed';
        for (const [key, bytes] of entries) {
          const existing = await readExistingFile(key);
          if (existing != null) {
            if (!existing.equals(bytes)) throw releaseError('immutable_conflict');
            continue;
          }
          const target = join(root, key);
          await mkdir(dirname(target), { recursive: true, mode: 0o700 });
          try {
            await link(join(stage, key), target);
          } catch (error) {
            if (error.code !== 'EEXIST') throw error;
            if (!(await readExistingFile(key))?.equals(bytes)) throw releaseError('immutable_conflict');
          }
        }
        return { status: 'promoted', catalogVersion: catalog.catalogVersion, manifestDigest };
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
    });
  } catch (error) {
    return rejection(error, phase);
  }
}

async function ensurePromotion(files, readExistingFile) {
  for (const [key, expected] of files) {
    const existing = await readExistingFile(key);
    if (existing === null) throw releaseError('release_not_promoted');
    if (!existing.equals(expected)) throw releaseError('immutable_conflict');
  }
}

export function assertReceipt(receipt, candidate) {
  const { catalog, files, manifestDigest } = candidate;
  if (receipt.catalogVersion !== catalog.catalogVersion || receipt.manifestDigest !== manifestDigest) {
    throw releaseError('release_identity_mismatch');
  }
  const entries = [...receipt.verifiedDigests, ...receipt.verifiedMetadata];
  const byKey = new Map(entries.map(entry => [entry.key, entry]));
  if (entries.length !== files.size || byKey.size !== files.size) throw releaseError('incomplete_verification');
  for (const [key, bytes] of files) {
    const verified = byKey.get(key);
    if (verified?.bytes !== bytes.length || verified.sha256 !== sha256Bytes(bytes)) {
      throw releaseError('incomplete_verification');
    }
  }
}

/** Advertise only after the pinned version installs from the configured local origin. */
export async function advertiseLocalRelease(root, release, {
  origin, trustRoot, territory, currentReviewBundle, readerVersions,
} = {}) {
  if (origin === undefined || origin === null) return { status: 'rejected', reason: 'verification_required' };
  try {
    const { verifyRelease } = await import('./verify-release.mjs');
    const candidate = checkPublication(release, trustRoot, territory);
    const { catalog: { catalogVersion }, files, manifestDigest } = candidate;
    return await withLocalOriginLock(root, async readExistingFile => {
      await checkLocalCandidate(candidate, readExistingFile, trustRoot);
      await ensurePromotion(files, readExistingFile);
      const receipt = await verifyRelease(origin, String(catalogVersion), {
        trustRoot, territory, currentReviewBundle, readerVersions, expectedManifestDigest: manifestDigest,
      });
      if (!receipt.verified) return { status: 'rejected', reason: receipt.reason, receipt };
      assertReceipt(receipt, candidate);
      await ensurePromotion(files, readExistingFile);

      const stage = await mkdtemp(join(root, '.starter-release-pointer-'));
      try {
        const pointer = join(stage, 'current.json');
        await writeNew(pointer, encodeCanonicalJson({ catalogVersion, manifestDigest }));
        await rename(pointer, join(root, 'current.json'));
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
      return { status: 'published', catalogVersion, manifestDigest, receipt };
    });
  } catch (error) {
    return rejection(error, 'advertisement_failed');
  }
}
