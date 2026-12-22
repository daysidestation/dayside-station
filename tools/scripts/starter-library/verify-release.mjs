import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { assertReaderRows, canPublishRelease, verifyReleasePointer } from './release-approval.mjs';
import { sha256Bytes } from '#system/utils/sha256.mjs';
import {
  createStarterLibraryInvalidation, createStarterLibraryRuntime, createStarterLibraryServing, snapshotStarterRelease,
} from '../../../__capabilities/starter-library/server/public.mjs';
import { encodeCanonicalJson } from '../../../__capabilities/starter-library/server/adapters/CatalogSignature.mjs';
import { MAX_REVIEW_BUNDLE_BYTES } from '../../../__capabilities/starter-library/server/application/ReviewUpdates.mjs';
import { indexStarterCatalog, isSha256 } from '../../../__capabilities/starter-library/server/domain/StarterCatalog.mjs';
import {
  releaseError, releaseInventory, releaseLayout, verifyReleaseMetadata, verifyReviewBundle, versionPath,
} from './build-release.mjs';

const fixtureArtifactOrigin = new URL('https://starter-release.invalid/artifacts/');
const authorize = () => true;

function localOrigin(value) {
  const origin = new URL(value);
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || origin.username || origin.password
    || origin.search || origin.hash) throw releaseError('local_origin_required');
  if (!origin.pathname.endsWith('/')) origin.pathname += '/';
  return origin;
}

async function getArtifact(origin, key, options = {}) {
  const url = new URL(key, origin);
  if (url.origin !== origin.origin || !url.pathname.startsWith(origin.pathname)) throw releaseError('unsafe_origin_key');
  const response = await fetch(url, {
    ...options, method: 'GET', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
    signal: options.signal ?? AbortSignal.timeout(10_000),
  });
  if (response.redirected || response.url !== url.href) {
    await response.body?.cancel();
    throw releaseError('origin_download_failed');
  }
  return response;
}

async function readBounded(origin, key, maximum, options) {
  const response = await getArtifact(origin, key, options);
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maximum) {
    await response.body?.cancel();
    throw releaseError('origin_download_failed');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > maximum) throw releaseError('origin_download_failed');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

function downloader(origin, expected, verified) {
  // The existing station artifact adapter still sees a fixed HTTPS base. This
  // verifier's transport maps only that namespace to the validated reader origin.
  return async (value, options) => {
    const url = new URL(value);
    const key = url.pathname.slice(1);
    const asset = expected.get(key);
    if (url.origin !== fixtureArtifactOrigin.origin || url.search || url.hash || !asset) {
      throw releaseError('unsafe_origin_key');
    }
    const response = await getArtifact(origin, key, options);
    if (!response.ok || !response.body) return response;
    const hash = createHash('sha256');
    let bytes = 0;
    const body = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        hash.update(chunk);
        bytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
      flush() {
        const sha256 = hash.digest('hex');
        if (bytes === asset.bytes && sha256 === asset.sha256) verified.set(key, { key, bytes, sha256 });
      },
    }));
    return new Response(body, { status: response.status, headers: response.headers });
  };
}

async function verifyInstall(packs, options) {
  const scratch = await mkdtemp(join(await realpath(tmpdir()), 'starter-clean-install-'));
  try {
    const dataRoot = join(scratch, 'data');
    const mediaRoot = join(scratch, 'media');
    const policyRoot = join(scratch, 'policy');
    await Promise.all([dataRoot, mediaRoot, policyRoot].map(path => mkdir(path, { mode: 0o700 })));
    const { release, trustRoot, territory, reviewBundles, artifactFetch, readerVersions, offline, assertDownloads } = options;
    async function boot(fetchArtifacts, readReviewUpdate) {
      const library = createStarterLibraryRuntime({
        release, publicKey: trustRoot.catalogPublicKey, reviewPublicKey: trustRoot.reviewPublicKey,
        context: { territory }, policyRoot, householdRoot: dataRoot, mediaRoot, readReviewUpdate,
      });
      if (!await library.starterLibraryReady) throw releaseError('policy_unavailable');
      const serving = createStarterLibraryServing({
        library, release, dataRoot, mediaRoot, invalidation: createStarterLibraryInvalidation(),
        artifactOrigin: fixtureArtifactOrigin, artifactFetch: fetchArtifacts, readerVersions,
        snapshotRelease: snapshotStarterRelease,
      });
      return { ...library, ...serving };
    }

    const station = await boot(artifactFetch);
    for (const bundle of reviewBundles) {
      const result = await station.reviewUpdates.importReviewBundle(bundle, { authorize });
      if (!result.accepted) throw releaseError(result.reason);
    }
    for (const pack of packs) {
      const result = await station.starterPacks.installPack(pack.id, pack.version, { authorize });
      if (result.status === 'failed') throw releaseError(result.reason);
      if (result.activeVersion !== pack.version) throw releaseError('install_version_mismatch');
    }
    if (offline) {
      assertDownloads();
      let networkAttempts = 0;
      const disconnected = async () => {
        networkAttempts += 1;
        throw releaseError('offline_network_attempt');
      };
      const runtime = await boot(disconnected, disconnected);
      return await exerciseAfterRestart(offline, { runtime, dataRoot, mediaRoot }, () => networkAttempts === 0);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function exerciseAfterRestart({ exercise, catalog, identity }, station, isDisconnected) {
  const { runtime } = station;
  const observation = await exercise({ ...station, identity, installedLibrary: runtime.installedLibrary });
  if (!observation || Object.entries(identity).some(([key, value]) => observation[key] !== value)
    || observation.externalRequests !== 0 || observation.pageErrors !== 0 || !isDisconnected()) {
    throw releaseError('offline_use_unverified');
  }
  const { readers } = observation;
  assertReaderRows(catalog, readers);
  for (const { itemId, credits } of readers) {
    const installed = await runtime.installedLibrary.resolveItem(itemId);
    if (!installed || installed.credits.length !== credits.length || credits.some(credit =>
      !installed.credits.some(entry => entry.assetId === credit.assetId && entry.editionId === credit.editionId
        && entry.sha256 === credit.sha256 && entry.attribution && entry.license))) {
      throw releaseError('offline_use_unverified');
    }
  }
  if (!isDisconnected()) throw releaseError('offline_use_unverified');
  return {
    ...identity, externalRequests: 0, pageErrors: 0,
    readers: readers.map(({ category, itemId, passed, credits }) => ({ category, itemId, passed,
      credits: credits.map(({ assetId, editionId, sha256 }) => ({ assetId, editionId, sha256 })),
    })),
  };
}

/**
 * Verify one immutable catalog version from an explicit loopback origin using
 * separately configured trust material. No current pointer is needed to
 * resolve the version. Supply the latest known signed policy for older pins.
 */
export async function verifyRelease(origin, version, options = {}) {
  return verifyAtOrigin(localOrigin(origin), version, options);
}

// Only the separately authorized, fully bound decision enables a public read.
// Storage credentials and the uploader's own read receipts never enter this path.
export async function verifyApprovedRelease(release, approval, policy, expectedPointer) {
  if (!canPublishRelease(release, approval, policy)) throw releaseError('approval_mismatch');
  const { origin, trustRoot, territory, exerciseOffline } = policy;
  if (typeof exerciseOffline !== 'function') throw releaseError('offline_use_required');
  const currentReviewBundle = Buffer.from(policy.currentReviewBundle);
  const { catalogVersion, manifestDigest, reviewSequence } = approval;
  const identity = { origin, catalogVersion, manifestDigest, reviewSequence };
  const maxPointerBytes = encodeCanonicalJson({ ...identity, signature: Buffer.alloc(64).toString('base64') }).length;
  const target = new URL(origin);
  const assertCurrent = async () => {
    const latest = await policy.readCurrentReview();
    if (!(latest instanceof Uint8Array) || !currentReviewBundle.equals(latest)) throw releaseError('stale_review');
  };
  const readPointer = async () => {
    const bytes = await readBounded(target, 'current.json', maxPointerBytes, { cache: 'no-store' });
    const pointer = verifyReleasePointer(bytes, origin, trustRoot.catalogPublicKey);
    if (pointer.catalogVersion !== catalogVersion || pointer.manifestDigest !== manifestDigest
      || pointer.reviewSequence !== reviewSequence) throw releaseError('pointer_mismatch');
    return bytes;
  };
  await assertCurrent();
  const before = await readPointer();
  if (expectedPointer !== undefined && (!(expectedPointer instanceof Uint8Array) || !before.equals(expectedPointer))) {
    throw releaseError('pointer_mismatch');
  }
  await assertCurrent();
  const receipt = await verifyAtOrigin(target, String(catalogVersion), {
    trustRoot, expectedManifestDigest: manifestDigest, currentReviewBundle, territory, exerciseOffline,
  });
  const after = await readPointer();
  if (!before.equals(after)) throw releaseError('pointer_mismatch');
  await assertCurrent();
  return receipt;
}

async function verifyAtOrigin(target, version, {
  trustRoot, expectedManifestDigest, currentReviewBundle, territory = 'WORLDWIDE', readerVersions = {}, exerciseOffline,
}) {
  const prefix = versionPath(version);
  const catalogVersion = Number(version);
  const verified = new Map();
  const verifiedMetadata = [];
  let manifestDigest = null;
  let offlineUse;
  function receipt(success, reason) {
    return {
      origin: target.href, catalogVersion, manifestDigest, verified: success,
      verifiedDigests: [...verified.values()].sort((a, b) => a.key < b.key ? -1 : Number(a.key > b.key)),
      verifiedMetadata, ...(offlineUse && { offlineUse }), ...(reason && { reason }),
    };
  }

  try {
    const read = (suffix, max = MAX_REVIEW_BUNDLE_BYTES) => readBounded(target, prefix + suffix, max);
    const inventory = await read('inventory.json');
    const [catalogBytes, signature, reviewBytes, reviewBundle] = await Promise.all([
      read('catalog.json'), read('catalog.sig', 64), read('review.json'), read('review.bundle.json'),
    ]);
    const validated = verifyReleaseMetadata({ catalogBytes, signature, reviewBytes, reviewBundle, trustRoot, territory });
    const { catalog, review, update } = validated;
    manifestDigest = validated.manifestDigest;
    if (catalog.catalogVersion !== catalogVersion || (expectedManifestDigest !== undefined
      && (!isSha256(expectedManifestDigest) || expectedManifestDigest !== manifestDigest))) {
      throw releaseError('release_identity_mismatch');
    }

    const { assets, pins } = releaseLayout(catalog);
    const described = new Map(assets);
    function recordMetadata(key, bytes) {
      const entry = { key, bytes: bytes.length, sha256: sha256Bytes(bytes) };
      described.set(key, entry);
      verifiedMetadata.push(entry);
    }
    for (const [name, bytes] of [['catalog.json', catalogBytes], ['catalog.sig', signature],
      ['review.json', reviewBytes], ['review.bundle.json', reviewBundle]]) {
      recordMetadata(prefix + name, bytes);
    }
    for (const [key, expected] of pins) {
      const bytes = await readBounded(target, key, expected.length);
      if (!expected.equals(bytes)) throw releaseError('release_inventory_mismatch');
      recordMetadata(key, bytes);
    }
    if (!inventory.equals(releaseInventory(catalog, manifestDigest, described))) throw releaseError('release_inventory_mismatch');
    recordMetadata(prefix + 'inventory.json', inventory);

    const reviewBundles = [reviewBundle];
    if (currentReviewBundle !== undefined) {
      const currentBytes = Buffer.from(currentReviewBundle);
      const current = verifyReviewBundle(currentBytes, trustRoot.reviewPublicKey);
      if (current.sequence < update.sequence || (current.sequence === update.sequence && !currentBytes.equals(reviewBundle))) {
        throw releaseError('stale_review');
      }
      if (current.sequence > update.sequence) reviewBundles.push(currentBytes);
    }
    const assertDownloads = () => {
      if (verified.size !== assets.size) throw releaseError('asset_verification_incomplete');
    };
    const identity = Object.freeze({ origin: target.href, catalogVersion, manifestDigest,
      reviewSequence: update.sequence, readbackId: randomUUID(),
    });
    const offline = exerciseOffline && { exercise: exerciseOffline, catalog, identity };
    const options = {
      release: { catalogBytes, signature, review }, trustRoot, territory, reviewBundles,
      artifactFetch: downloader(target, assets, verified),
      readerVersions, offline, assertDownloads,
    };
    const { packOrder } = indexStarterCatalog(catalog);
    if (new Set(packOrder.map(pack => pack.id)).size === packOrder.length) {
      offlineUse = await verifyInstall(packOrder, options);
    } else {
      if (offline) throw releaseError('offline_use_unverified');
      // Alternate versions can require incompatible dependency versions.
      for (const pack of packOrder) await verifyInstall([pack], options);
    }
    assertDownloads();
    return receipt(true);
  } catch (error) {
    return receipt(false, error.code ?? 'verification_failed');
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      'catalog-key': { type: 'string' }, 'review-key': { type: 'string' },
      'expect-manifest': { type: 'string' }, 'current-review': { type: 'string' }, territory: { type: 'string' },
    },
  });
  if (positionals.length !== 2 || !values['catalog-key'] || !values['review-key']) {
    process.stderr.write('Usage: verify-release.mjs ORIGIN VERSION --catalog-key PEM --review-key PEM [--expect-manifest SHA256] [--current-review BUNDLE] [--territory TERRITORY]\n');
    process.exitCode = 2;
  } else {
    const [catalogPublicKey, reviewPublicKey, currentReviewBundle] = await Promise.all([
      readFile(values['catalog-key'], 'utf8'), readFile(values['review-key'], 'utf8'),
      values['current-review'] && readFile(values['current-review']),
    ]);
    const result = await verifyRelease(positionals[0], positionals[1], {
      trustRoot: { catalogPublicKey, reviewPublicKey }, expectedManifestDigest: values['expect-manifest'],
      currentReviewBundle, territory: values.territory,
    });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    if (!result.verified) process.exitCode = 1;
  }
}
